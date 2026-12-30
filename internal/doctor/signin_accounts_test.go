package doctor

import (
	"strings"
	"testing"
)

// The reported scenario: Keycloak lists admin, michele, testuser (made in
// Keycloak) and wg-canary (a service account); the directory has michele
// and wg-canary. The Hub hands the doctor the Keycloak-local accounts
// without the service accounts (keycloak.Client.LocalUsers): testuser,
// here with a passkey (core's own testuser has none).
func scenarioAccounts() *SignInAccountsIn {
	return &SignInAccountsIn{
		Local:     []KeycloakAccount{{User: "testuser", ID: "00000000-0000-0000-0000-000000000003", Enabled: true, Credentials: 1}},
		Directory: map[string]bool{"michele": true, "wg-canary": true},
		UUIDs:     map[string]string{"michele": "uuid-michele", "wg-canary": "uuid-wg-canary"},
	}
}

func kindsOf(t *testing.T, in *Inputs) map[string][]Finding {
	t.Helper()
	out := map[string][]Finding{}
	for _, k := range []string{KindSignInKeycloakLocal, KindSignInKeycloakShadow, KindSignInKeycloakUnlinked} {
		if got := of(t, k, in); len(got) > 0 {
			out[k] = got
		}
	}
	return out
}

func joined(f Finding) string { return f.Why + " " + strings.Join(f.Steps, " ") }

// TestDoctorKeycloakLocalAccount: a Keycloak-local account the directory
// doesn't have is a Warning naming it while it can sign in, explain-only
// (deleted in Keycloak's console, which removes its credentials), one per
// account.
func TestDoctorKeycloakLocalAccount(t *testing.T) {
	got := of(t, KindSignInKeycloakLocal, &Inputs{Domain: "example.org", SignInAccounts: scenarioAccounts()})
	if len(got) != 1 {
		t.Fatalf("findings: %+v", got)
	}
	f := got[0]
	if f.Severity != Warning || f.Class != FixExplain || f.FixKind != "" {
		t.Errorf("severity/class = %s/%s %q", f.Severity, f.Class, f.FixKind)
	}
	if f.Title != "Keycloak has a sign-in account that isn't in the directory: testuser" {
		t.Errorf("title = %q", f.Title)
	}
	if f.FP != Fingerprint(KindSignInKeycloakLocal, "testuser") {
		t.Errorf("fp = %s", f.FP)
	}
	all := joined(f)
	for _, want := range []string{"https://auth.example.org/admin/portcullis/console/", "can sign in", "removes its passkeys and authenticator codes"} {
		if !strings.Contains(all, want) {
			t.Errorf("why/steps lack %q: %q", want, all)
		}
	}
	// Re-created under the same name (another Keycloak id): the same
	// finding, other inputs (a mute doesn't carry over).
	again := scenarioAccounts()
	again.Local[0].ID = "00000000-0000-0000-0000-000000000009"
	if g := of(t, KindSignInKeycloakLocal, &Inputs{Domain: "example.org", SignInAccounts: again}); len(g) != 1 || g[0].FP != f.FP || g[0].Inputs == f.Inputs {
		t.Errorf("re-created: %+v", g)
	}
}

// TestDoctorKeycloakLocalAccountIdle: with no stored credential, no
// linked identity provider and no valid enroll certificate (core's
// testuser), or disabled, it is still reported, as Info, without claiming
// it can't sign in: anyone with Keycloak admin rights could add a way in.
// A linked identity (the setup link) or a certificate makes it active, and
// so does any of them unknown (fail closed).
func TestDoctorKeycloakLocalAccountIdle(t *testing.T) {
	active := of(t, KindSignInKeycloakLocal, &Inputs{SignInAccounts: scenarioAccounts()})[0]
	bare := scenarioAccounts()
	bare.Local[0].Credentials = 0
	got := of(t, KindSignInKeycloakLocal, &Inputs{SignInAccounts: bare})
	if len(got) != 1 || got[0].Severity != Info || got[0].FP != active.FP || got[0].Inputs == active.Inputs ||
		!strings.Contains(got[0].Why, "no stored credential, no linked identity provider") || strings.Contains(got[0].Why, "can't sign in") ||
		!strings.Contains(got[0].Why, "Keycloak admin rights") {
		t.Errorf("no way in: %+v", got)
	}
	for name, set := range map[string]func(a *KeycloakAccount){
		"linked identity":      func(a *KeycloakAccount) { a.FederatedIdentities = 1 },
		"certificate":          func(a *KeycloakAccount) { a.Certs = 1 },
		"credentials unknown":  func(a *KeycloakAccount) { a.Credentials = -1 },
		"identities unknown":   func(a *KeycloakAccount) { a.FederatedIdentities = -1 },
		"certificates unknown": func(a *KeycloakAccount) { a.Certs = -1 },
	} {
		in := scenarioAccounts()
		in.Local[0].Credentials = 0
		set(&in.Local[0])
		if got := of(t, KindSignInKeycloakLocal, &Inputs{SignInAccounts: in}); len(got) != 1 || got[0].Severity != Warning || got[0].Inputs != active.Inputs {
			t.Errorf("%s: %+v", name, got)
		}
	}
	off := scenarioAccounts()
	off.Local[0].Enabled = false
	got = of(t, KindSignInKeycloakLocal, &Inputs{SignInAccounts: off})
	if len(got) != 1 || got[0].Severity != Info || !strings.Contains(got[0].Why, "disabled") {
		t.Errorf("disabled: %+v", got)
	}
}

// TestDoctorKeycloakLocalAccountQuiet: no input, or a directory that
// couldn't be read: nothing of any of the three kinds.
func TestDoctorKeycloakLocalAccountQuiet(t *testing.T) {
	for name, si := range map[string]*SignInAccountsIn{"no input": nil, "directory unknown": {Local: scenarioAccounts().Local}} {
		if got := kindsOf(t, &Inputs{SignInAccounts: si}); len(got) != 0 {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

// TestDoctorKeycloakLocalAccountMute: muted with its inputs, the finding
// stays muted until the account changes.
func TestDoctorKeycloakLocalAccountMute(t *testing.T) {
	in := &Inputs{SignInAccounts: scenarioAccounts()}
	r := Run(in, nil)
	var f *Finding
	for i := range r.Findings {
		if r.Findings[i].Kind == KindSignInKeycloakLocal {
			f = &r.Findings[i]
		}
	}
	if f == nil {
		t.Fatalf("no finding in %+v", r.Findings)
	}
	mutes := map[string]Mute{f.FP: {Reason: "Keycloak test account", Actor: "ann", Inputs: f.Inputs}}
	muted := func(in *Inputs) bool {
		for _, g := range Run(in, mutes).Findings {
			if g.FP == f.FP {
				return g.Muted != nil
			}
		}
		t.Fatal("finding gone")
		return false
	}
	if !muted(in) {
		t.Error("not muted")
	}
	other := scenarioAccounts()
	other.Local[0].ID = "00000000-0000-0000-0000-000000000009"
	if muted(&Inputs{SignInAccounts: other}) {
		t.Error("a re-created account stays muted")
	}
}

// TestDoctorKeycloakShadowAccount: a Keycloak-local account named like a
// directory person (any case), not their own copy, is a Problem of its
// own kind while it can sign in: apps that match on the username give it
// the person's data, it keeps the person out, and the counts and the
// lockout guard may take its passkeys as theirs. Its groups come only
// from Keycloak. Without credentials it stays a Problem (x509 or a setup
// link sign in without one); disabled, a Warning. The plain local account
// keeps its Warning.
func TestDoctorKeycloakShadowAccount(t *testing.T) {
	in := scenarioAccounts()
	in.Local = append(in.Local, KeycloakAccount{User: "Michele", ID: "00000000-0000-0000-0000-000000000005", Enabled: true, Credentials: 2})
	all := &Inputs{Domain: "example.org", SignInAccounts: in}
	got := kindsOf(t, all)
	sh := got[KindSignInKeycloakShadow]
	if len(sh) != 1 || len(got[KindSignInKeycloakUnlinked]) != 0 {
		t.Fatalf("findings: %+v", got)
	}
	f := sh[0]
	if f.Severity != Problem || f.Class != FixExplain || f.FixKind != "" || f.FP != Fingerprint(KindSignInKeycloakShadow, "michele") {
		t.Errorf("shadow = %+v", f)
	}
	if f.Title != "Keycloak has a local account named michele that isn't the directory's michele: it can sign in as them" {
		t.Errorf("title = %q", f.Title)
	}
	text := joined(f)
	for _, want := range []string{"preferred_username", "groups claim", "can't sign in", "lockout guard", "removes", "https://auth.example.org/admin/portcullis/console/"} {
		if !strings.Contains(text, want) {
			t.Errorf("shadow lacks %q: %q", want, text)
		}
	}
	if strings.Contains(text, "run the Hub") {
		t.Errorf("claims Hub administration: %q", text)
	}
	if local := got[KindSignInKeycloakLocal]; len(local) != 1 || local[0].Severity != Warning || !strings.HasSuffix(local[0].Title, ": testuser") {
		t.Errorf("local findings = %+v", local)
	}
	// No credentials: still a Problem.
	in.Local[1].Credentials = 0
	if g := of(t, KindSignInKeycloakShadow, all); len(g) != 1 || g[0].Severity != Problem {
		t.Errorf("shadow without credentials = %+v", g)
	}
	// Disabled: a Warning that it could sign in as them.
	in.Local[1].Enabled = false
	if g := of(t, KindSignInKeycloakShadow, all); len(g) != 1 || g[0].Severity != Warning || !strings.Contains(g[0].Why, "disabled") ||
		!strings.HasSuffix(g[0].Title, "it could sign in as them") {
		t.Errorf("disabled shadow = %+v", g)
	}
}

// TestDoctorKeycloakUnlinkedAccount: a local account whose LDAP_ID is the
// directory's account uuid for that name is most likely the person's own
// account, unlinked from the directory (a Keycloak administrator can set
// the attribute, so it says "most likely"): its own kind, a Warning (Info
// only while disabled, never for lack of credentials). The steps delete it
// (no resync: Keycloak doesn't relink an existing account), warning that
// this removes their passkeys and authenticator codes, then read the
// sign-in events.
func TestDoctorKeycloakUnlinkedAccount(t *testing.T) {
	in := scenarioAccounts()
	in.Local = append(in.Local, KeycloakAccount{User: "michele", ID: "00000000-0000-0000-0000-000000000005", LDAPID: "UUID-michele", Enabled: true, Credentials: 2})
	all := &Inputs{Domain: "example.org", SignInAccounts: in}
	got := kindsOf(t, all)
	if len(got[KindSignInKeycloakShadow]) != 0 || len(got[KindSignInKeycloakUnlinked]) != 1 {
		t.Fatalf("findings: %+v", got)
	}
	f := got[KindSignInKeycloakUnlinked][0]
	if f.Title != "michele's Keycloak account is unlinked from the directory" || f.Severity != Warning || f.Class != FixExplain ||
		f.FP != Fingerprint(KindSignInKeycloakUnlinked, "michele") {
		t.Errorf("unlinked = %+v", f)
	}
	if !strings.Contains(f.Why, "its LDAP_ID matches michele's directory id, so it is most likely their own account (a Keycloak administrator can set this attribute)") {
		t.Errorf("why = %q", f.Why)
	}
	text := joined(f)
	if strings.Contains(text, "Sync") || !strings.Contains(text, "removes michele's passkeys and authenticator codes") || !strings.Contains(text, "sign-in events") {
		t.Errorf("steps = %q", text)
	}
	in.Local[1].Credentials = 0
	if g := of(t, KindSignInKeycloakUnlinked, all); len(g) != 1 || g[0].Severity != Warning {
		t.Errorf("unlinked without credentials = %+v", g)
	}
	in.Local[1].Enabled = false
	if g := of(t, KindSignInKeycloakUnlinked, all); len(g) != 1 || g[0].Severity != Info {
		t.Errorf("disabled unlinked = %+v", g)
	}
	// Another LDAP_ID: not theirs, a shadow.
	in.Local[1].LDAPID = "uuid-someone-else"
	if g := kindsOf(t, &Inputs{SignInAccounts: in}); len(g[KindSignInKeycloakShadow]) != 1 || len(g[KindSignInKeycloakUnlinked]) != 0 {
		t.Errorf("other LDAP_ID: %+v", g)
	}
}
