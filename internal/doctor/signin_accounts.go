package doctor

import (
	"fmt"
	"sort"
	"strings"
)

// Keycloak's own accounts (contract §14.5 "Sign-in"): a sign-in account
// made in Keycloak itself, not in the directory, signs in without being
// managed in the Hub (no People page, no groups, no offboarding).

// KeycloakAccount is one Keycloak-local account of the portcullis realm:
// its username and Keycloak id.
type KeycloakAccount struct {
	User string
	ID   string
}

// SignInAccountsIn is signin_keycloak_local_account's input (nil: it
// couldn't be gathered, nothing fires). Local: the realm's accounts not
// linked to its LDAP federation, the clients' service accounts left out
// (keycloak.Client.LocalUsers). Directory: the directory's people
// (directory.Membership.Users, lowercase); nil = unknown, nothing fires.
// Admins: the directory's administrators (Membership.Administrators;
// only the shadow finding's words).
type SignInAccountsIn struct {
	Local     []KeycloakAccount
	Directory map[string]bool
	Admins    map[string]bool
}

const (
	// KindSignInKeycloakLocal: a Keycloak-local account the directory
	// doesn't have.
	KindSignInKeycloakLocal = "signin_keycloak_local_account"
	// KindSignInKeycloakShadow: a Keycloak-local account named like a
	// directory person: it signs in under their name, with their rights.
	KindSignInKeycloakShadow = "signin_keycloak_shadow_account"
)

func init() {
	Register(signInKeycloakLocalCheck{})
	Register(signInKeycloakShadowCheck{})
}

// keycloakConsole is where the steps send the admin.
func keycloakConsole(in *Inputs) string {
	if in.Domain != "" {
		return fmt.Sprintf("Keycloak's admin console (https://auth.%s/admin/portcullis/console/)", in.Domain)
	}
	return "Keycloak's admin console for the portcullis realm"
}

// localAccounts are a's local accounts, lowercase, sorted (nil while the
// directory is unknown).
func localAccounts(a *SignInAccountsIn) []KeycloakAccount {
	if a == nil || a.Directory == nil {
		return nil
	}
	var out []KeycloakAccount
	for _, acc := range a.Local {
		if u := strings.ToLower(strings.TrimSpace(acc.User)); u != "" {
			out = append(out, KeycloakAccount{User: u, ID: acc.ID})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].User < out[j].User })
	return out
}

type signInKeycloakLocalCheck struct{}

func (signInKeycloakLocalCheck) Kind() string { return KindSignInKeycloakLocal }

// Run: one Warning per account, Fingerprint(kind, <user>); the inputs
// digest holds its Keycloak id, so a mute ends when the name is made
// again. Explain-only: the Hub never deletes an account it doesn't manage
// (directory.Service.RemoveStaleKeycloakUser refuses Keycloak-local ones
// alike).
func (signInKeycloakLocalCheck) Run(in *Inputs) []Finding {
	a := in.SignInAccounts
	console := keycloakConsole(in)
	var out []Finding
	for _, acc := range localAccounts(a) {
		u := acc.User
		if a.Directory[u] {
			continue // signin_keycloak_shadow_account
		}
		out = append(out, Finding{
			FP: Fingerprint(KindSignInKeycloakLocal, u), Kind: KindSignInKeycloakLocal, Severity: Warning,
			Title: "Keycloak has a sign-in account that isn't in the directory: " + u,
			Why: fmt.Sprintf("%s was made in Keycloak itself, not in Users & Groups, so the Hub doesn't manage it: it isn't on the People page, "+
				"in any group or in the sign-in counts, and removing people never reaches it. It can sign in to Keycloak and to every app that lets any signed-in account in.", u),
			Class: FixExplain,
			Steps: []string{
				fmt.Sprintf("If nobody needs %s, delete it in %s: Users → %s → Delete.", u, console, u),
				fmt.Sprintf("If it is a person, delete the Keycloak account %s first, then add them in People: while it exists, a directory account under that name can't sign in.", u),
				"If it must stay (a Keycloak-only test account), mute this finding with the reason.",
			},
			Inputs: Digest([]string{u, acc.ID}),
		})
	}
	return out
}

type signInKeycloakShadowCheck struct{}

func (signInKeycloakShadowCheck) Kind() string { return KindSignInKeycloakShadow }

// Run: one Problem per Keycloak-local account whose name (any case) is a
// directory person's, Fingerprint(kind, <user>). Keycloak signs it in
// under that name, and the Hub, group-gate and the apps key on the name:
// it gets the person's groups (an administrator's: the Hub), and while it
// exists the directory's account can't be imported, so the person can't
// sign in. Explain-only, like the plain local account.
func (signInKeycloakShadowCheck) Run(in *Inputs) []Finding {
	a := in.SignInAccounts
	console := keycloakConsole(in)
	var out []Finding
	for _, acc := range localAccounts(a) {
		u := acc.User
		if !a.Directory[u] {
			continue
		}
		admin := a.Admins[u]
		why := fmt.Sprintf("The Keycloak account %s was made in Keycloak itself, not imported from the directory, but it has the directory person's name. "+
			"Whoever signs in with it is %s to the Hub, group-gate and every app: they get %s's groups and access", u, u, u)
		if admin {
			why += fmt.Sprintf(", and %s is an administrator, so it can run the Hub", u)
		}
		why += fmt.Sprintf(". While it exists the directory's %s can't sign in: Keycloak finds the local account first.", u)
		out = append(out, Finding{
			FP: Fingerprint(KindSignInKeycloakShadow, u), Kind: KindSignInKeycloakShadow, Severity: Problem,
			Title:   fmt.Sprintf("Keycloak has a local account named %s that isn't the directory's %s: it can sign in as them", u, u),
			Why:     why,
			Persons: []string{u},
			Class:   FixExplain,
			Steps: []string{
				fmt.Sprintf("Delete it in %s: Users → %s (the one with no user federation link) → Delete. The directory's %s is imported again at their next sign-in.", console, u, u),
				"Then read the realm's sign-in events for that account to see whether it was used.",
			},
			Inputs: Digest([]any{u, acc.ID, admin}),
		})
	}
	return out
}
