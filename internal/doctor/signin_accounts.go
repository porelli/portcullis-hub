package doctor

import (
	"fmt"
	"sort"
	"strings"
)

// Keycloak's own accounts (contract §14.5 "Keycloak's own accounts"): an
// account of the portcullis realm that isn't linked to the directory. One
// the directory doesn't have signs in unmanaged
// (signin_keycloak_local_account); one named like a directory person is
// either that person's own, unlinked (signin_keycloak_unlinked_account),
// or someone else's under their name (signin_keycloak_shadow_account).

// KeycloakAccount is one Keycloak-local account of the portcullis realm
// (keycloak.LocalUser): its username, Keycloak id, LDAP_ID ("" = none),
// whether it is enabled, how many credentials it holds and identity
// providers it is linked to, and whether enroll has a valid certificate
// for its username (Certs 1; 0 none). Each count is -1 when it couldn't
// be read, and counts as some (fail closed).
type KeycloakAccount struct {
	User                string
	ID                  string
	LDAPID              string
	Enabled             bool
	Credentials         int
	FederatedIdentities int
	Certs               int
}

// active: it has a way in now. Enabled, and a stored credential, a linked
// identity provider (the portcullis-invite setup link signs in with none)
// or a valid certificate (x509 maps the certificate's CN to the username,
// with no stored credential), or any of them unknown.
func (a KeycloakAccount) active() bool {
	return a.Enabled && (a.Credentials != 0 || a.FederatedIdentities != 0 || a.Certs != 0)
}

// idle says why an account has no usual way in now ("" when it has one):
// disabled, or none of the three set up. It never claims the account
// can't sign in: a Keycloak administrator can add a way in at any time.
func (a KeycloakAccount) idle() string {
	switch {
	case !a.Enabled:
		return "It is disabled in Keycloak, so it can't sign in while it stays disabled; anyone with Keycloak admin rights could enable it."
	case !a.active():
		return "It holds no stored credential, no linked identity provider (a setup link) and no valid certificate, so none of the usual ways in is set up for it yet; anyone with Keycloak admin rights could add one."
	}
	return ""
}

// disabled is idle for the kinds lowered only while disabled.
func (a KeycloakAccount) disabled() string {
	if !a.Enabled {
		return a.idle()
	}
	return ""
}

// SignInAccountsIn is the Keycloak account kinds' input (nil: it couldn't
// be gathered, nothing fires). Local: the realm's accounts not linked to
// its LDAP federation, the clients' service accounts left out
// (keycloak.Client.LocalUsers). Directory: the directory's people
// (directory.Membership.Users, lowercase); nil = unknown, nothing fires.
// UUIDs: their LLDAP account uuids (Membership.UUIDs), against which an
// account's LDAP_ID tells the person's own unlinked account from a
// shadow.
type SignInAccountsIn struct {
	Local     []KeycloakAccount
	Directory map[string]bool
	UUIDs     map[string]string
}

const (
	// KindSignInKeycloakLocal: a Keycloak-local account the directory
	// doesn't have.
	KindSignInKeycloakLocal = "signin_keycloak_local_account"
	// KindSignInKeycloakShadow: a Keycloak-local account named like a
	// directory person that isn't theirs: it signs in under their name.
	KindSignInKeycloakShadow = "signin_keycloak_shadow_account"
	// KindSignInKeycloakUnlinked: a directory person's own Keycloak
	// account (its LDAP_ID is their uuid) that lost its directory link.
	KindSignInKeycloakUnlinked = "signin_keycloak_unlinked_account"
)

func init() {
	for _, k := range []string{KindSignInKeycloakLocal, KindSignInKeycloakShadow, KindSignInKeycloakUnlinked} {
		Register(keycloakAccountCheck{kind: k})
	}
}

// keycloakConsole is where the steps send the admin.
func keycloakConsole(in *Inputs) string {
	if in.Domain != "" {
		return fmt.Sprintf("Keycloak's admin console (https://auth.%s/admin/portcullis/console/)", in.Domain)
	}
	return "Keycloak's admin console for the portcullis realm"
}

// accountKind is the kind a's account acc is reported under.
func accountKind(a *SignInAccountsIn, acc KeycloakAccount) string {
	switch {
	case !a.Directory[acc.User]:
		return KindSignInKeycloakLocal
	case acc.LDAPID != "" && a.UUIDs[acc.User] != "" && strings.EqualFold(acc.LDAPID, a.UUIDs[acc.User]):
		return KindSignInKeycloakUnlinked
	}
	return KindSignInKeycloakShadow
}

type keycloakAccountCheck struct{ kind string }

func (c keycloakAccountCheck) Kind() string { return c.kind }

// Run: one finding per account of c's kind, Fingerprint(kind, <user>),
// sorted by user. local is a Warning, Info while it has no way in
// (active); shadow a Problem and unlinked a Warning, one lower only while
// disabled (never for lack of a credential: x509 and the setup link need
// none). The inputs digest holds its id, LDAP_ID, enabled state and
// whether it has a way in, so a mute lapses when the name is made again
// or the account gains one. Explain-only: the Hub never deletes an account it
// doesn't manage (DELETE /api/directory/keycloak-stale/{username} refuses
// Keycloak-local ones alike).
func (c keycloakAccountCheck) Run(in *Inputs) []Finding {
	a := in.SignInAccounts
	if a == nil || a.Directory == nil {
		return nil
	}
	var local []KeycloakAccount
	for _, acc := range a.Local {
		if acc.User = strings.ToLower(strings.TrimSpace(acc.User)); acc.User != "" && accountKind(a, acc) == c.kind {
			local = append(local, acc)
		}
	}
	sort.Slice(local, func(i, j int) bool { return local[i].User < local[j].User })
	console := keycloakConsole(in)
	var out []Finding
	for _, acc := range local {
		f := Finding{FP: Fingerprint(c.kind, acc.User), Kind: c.kind, Class: FixExplain,
			Inputs: Digest([]any{acc.User, acc.ID, acc.LDAPID, acc.Enabled, acc.active()})}
		switch c.kind {
		case KindSignInKeycloakLocal:
			localFinding(&f, acc, console)
		case KindSignInKeycloakShadow:
			shadowFinding(&f, acc, console)
		default:
			unlinkedFinding(&f, acc, console)
		}
		out = append(out, f)
	}
	return out
}

func localFinding(f *Finding, acc KeycloakAccount, console string) {
	u := acc.User
	f.Severity, f.Title = Warning, "Keycloak has a sign-in account that isn't in the directory: "+u
	f.Why = fmt.Sprintf("%s was made in Keycloak itself, not in Users & Groups, so the Hub doesn't manage it: it isn't on the People page, "+
		"in any directory group or in the sign-in counts, and removing people never reaches it. ", u)
	if why := acc.idle(); why != "" {
		f.Severity = Info
		f.Why += why + " Once it can, it gets into every app that lets any signed-in account in."
	} else {
		f.Why += "It can sign in to Keycloak and to every app that lets any signed-in account in."
	}
	f.Steps = []string{
		fmt.Sprintf("If nobody needs %s, delete it in %s: Users → %s → Delete. Deleting it removes its passkeys and authenticator codes.", u, console, u),
		fmt.Sprintf("If it is a person, delete the Keycloak account %s first, then add them in People: while it exists, a directory account under that name can't sign in.", u),
		"If it must stay (a Keycloak-only test account), mute this finding with the reason.",
	}
}

func shadowFinding(f *Finding, acc KeycloakAccount, console string) {
	u := acc.User
	f.Severity, f.Persons = Problem, []string{u}
	f.Title = fmt.Sprintf("Keycloak has a local account named %s that isn't the directory's %s: it can sign in as them", u, u)
	f.Why = fmt.Sprintf("The Keycloak account %s was made in Keycloak itself (no link to the directory, and not the directory's %s's account), but it has their name. ", u, u)
	if why := acc.disabled(); why != "" {
		f.Severity = Warning
		f.Title = fmt.Sprintf("Keycloak has a local account named %s that isn't the directory's %s: it could sign in as them", u, u)
		f.Why += why + " "
	}
	f.Why += fmt.Sprintf("Keycloak signs it in as %s, so apps that match accounts on the username (the token's preferred_username, or the forwarded user) "+
		"treat it as %s and give it %s's data there. Its groups come only from Keycloak: group-gate reads the token's groups claim, which the directory's "+
		"group mapper fills for directory accounts only, so unless someone added it to Keycloak groups by hand it has none and group-gated apps, the Hub "+
		"included, refuse it. While it exists the directory's %s can't sign in: Keycloak finds the local account first and never imports theirs. "+
		"Settings → Sign-in's counts and the lockout guard may also count its passkeys as %s's.", u, u, u, u, u)
	f.Steps = []string{
		fmt.Sprintf("Delete it in %s: Users → %s (its user federation link is empty) → Delete. That removes the passkeys and authenticator codes set up on it; "+
			"the directory's %s is imported at their next sign-in and sets up their own (send a setup link from People).", console, u, u),
		fmt.Sprintf("Then read the realm's sign-in events for %s to see whether it was used.", u),
	}
}

func unlinkedFinding(f *Finding, acc KeycloakAccount, console string) {
	u := acc.User
	f.Severity, f.Persons = Warning, []string{u}
	f.Title = u + "'s Keycloak account is unlinked from the directory"
	f.Why = fmt.Sprintf("This Keycloak account isn't linked to the directory, but its LDAP_ID matches %s's directory id, so it is most likely their own account "+
		"(a Keycloak administrator can set this attribute), unlinked since (a user federation that was re-created, or an unlink in Keycloak). "+
		"Keycloak no longer reads %s from the directory: deleting or disabling %s there doesn't reach this account, and its groups no longer come "+
		"from the directory, so group-gated apps may refuse it.", u, u, u)
	if why := acc.disabled(); why != "" {
		f.Severity = Info
		f.Why += " " + why
	}
	f.Steps = []string{
		fmt.Sprintf("Delete it in %s: Users → %s → Delete. That removes %s's passkeys and authenticator codes; Keycloak imports %s from the directory "+
			"at the next sign-in, and a setup link (People → %s) lets them set up new ones.", console, u, u, u, u),
		fmt.Sprintf("Then read the realm's sign-in events for %s to see who used it.", u),
	}
}
