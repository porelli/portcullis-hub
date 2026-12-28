package doctor

import (
	"strings"
	"testing"
)

// The reported scenario: Keycloak lists admin, michele, testuser (made in
// Keycloak) and wg-canary (a service account); the directory has michele
// and wg-canary. The Hub hands the doctor the Keycloak-local accounts
// without the service accounts (keycloak.Client.LocalUsers): testuser.
func scenarioAccounts() *SignInAccountsIn {
	return &SignInAccountsIn{
		Local:     []KeycloakAccount{{User: "testuser", ID: "00000000-0000-0000-0000-000000000003"}},
		Directory: map[string]bool{"michele": true, "wg-canary": true},
	}
}

// TestDoctorKeycloakLocalAccount: a Keycloak-local account the directory
// doesn't have is a Warning naming it, explain-only (deleted in
// Keycloak's console), one per account.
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
	steps := strings.Join(f.Steps, " ")
	if !strings.Contains(steps, "https://auth.example.org/admin/portcullis/console/") || !strings.Contains(steps, "testuser") {
		t.Errorf("steps = %q", steps)
	}
	if !strings.Contains(f.Why, "can sign in") {
		t.Errorf("why = %q", f.Why)
	}
	// Re-created under the same name (another Keycloak id): the same
	// finding, other inputs (a mute doesn't carry over).
	again := scenarioAccounts()
	again.Local[0].ID = "00000000-0000-0000-0000-000000000009"
	if g := of(t, KindSignInKeycloakLocal, &Inputs{Domain: "example.org", SignInAccounts: again}); len(g) != 1 || g[0].FP != f.FP || g[0].Inputs == f.Inputs {
		t.Errorf("re-created: %+v", g)
	}
}

// TestDoctorKeycloakLocalAccountQuiet: an account the directory has (a
// local copy under a directory name is someone else's check), no input,
// or a directory that couldn't be read: nothing.
func TestDoctorKeycloakLocalAccountQuiet(t *testing.T) {
	in := scenarioAccounts()
	in.Directory["testuser"] = true
	for name, si := range map[string]*SignInAccountsIn{"in the directory": in, "no input": nil, "directory unknown": {Local: scenarioAccounts().Local}} {
		if got := of(t, KindSignInKeycloakLocal, &Inputs{SignInAccounts: si}); len(got) != 0 {
			t.Errorf("%s: %+v", name, got)
		}
	}
	// Case: the directory's names and Keycloak's are compared lowercase.
	up := scenarioAccounts()
	up.Local[0].User = "TestUser"
	up.Directory["testuser"] = true
	if got := of(t, KindSignInKeycloakLocal, &Inputs{SignInAccounts: up}); len(got) != 0 {
		t.Errorf("case: %+v", got)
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
