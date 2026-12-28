package hub

import (
	"context"
	"errors"
	"testing"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/keycloak"
)

type fakeKCAccounts struct {
	users []keycloak.LocalUser
	err   error
}

func (f *fakeKCAccounts) LocalUsers(context.Context) ([]keycloak.LocalUser, error) {
	return f.users, f.err
}

// TestDoctorKeycloakLocalAccounts: the reported server (Keycloak: admin,
// michele, testuser made in Keycloak, wg-canary a service account —
// LocalUsers leaves service accounts out; directory: michele and
// wg-canary) gets one finding, for testuser; none without Keycloak,
// without the directory, or while Keycloak can't be read.
func TestDoctorKeycloakLocalAccounts(t *testing.T) {
	f, p, _ := reportedSignIn(t)
	ctx := context.Background()
	local := func(r *doctor.Report) []doctor.Finding {
		var out []doctor.Finding
		for _, x := range r.Findings {
			if x.Kind == doctor.KindSignInKeycloakLocal {
				out = append(out, x)
			}
		}
		return out
	}
	run := func() []doctor.Finding {
		t.Helper()
		r, err := f.h.Doctor(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return local(r)
	}
	if got := run(); len(got) != 0 {
		t.Errorf("no Keycloak wired: %+v", got)
	}
	kc := &fakeKCAccounts{users: []keycloak.LocalUser{{ID: "00000000-0000-0000-0000-000000000003", Username: "testuser"}}}
	f.h.SetKeycloakAccounts(kc)
	got := run()
	if len(got) != 1 || got[0].Title != "Keycloak has a sign-in account that isn't in the directory: testuser" ||
		got[0].Severity != doctor.Warning || got[0].FP != doctor.Fingerprint(doctor.KindSignInKeycloakLocal, "testuser") {
		t.Fatalf("findings = %+v", got)
	}
	// A local account under a directory person's name: the shadow
	// Problem, not the plain Warning.
	kc.users = append(kc.users, keycloak.LocalUser{ID: "00000000-0000-0000-0000-000000000005", Username: "michele"})
	r, err := f.h.Doctor(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var shadow []doctor.Finding
	for _, x := range r.Findings {
		if x.Kind == doctor.KindSignInKeycloakShadow {
			shadow = append(shadow, x)
		}
	}
	if len(shadow) != 1 || shadow[0].Severity != doctor.Problem ||
		shadow[0].Title != "Keycloak has a local account named michele that isn't the directory's michele: it can sign in as them" {
		t.Errorf("shadow = %+v", shadow)
	}
	if l := local(r); len(l) != 1 || l[0].Title != got[0].Title {
		t.Errorf("local after the shadow = %+v", l)
	}
	kc.users = kc.users[:1]
	// Muted through the Hub's own mute path (the report's token).
	if err := f.h.MuteFinding(ctx, got[0].FP, "a Keycloak-only test account", siAdmin, got[0].Token); err != nil {
		t.Fatal(err)
	}
	if again := run(); len(again) != 1 || again[0].Muted == nil {
		t.Errorf("muted: %+v", again)
	}
	kc.err = errors.New("keycloak: connection refused")
	if got := run(); len(got) != 0 {
		t.Errorf("Keycloak down: %+v", got)
	}
	kc.err = nil
	p.set(func(p *fakePeople) { p.err = errors.New("lldap: connection refused") })
	if in := f.h.doctorKCAccountsIn(ctx, nil); in != nil {
		t.Errorf("no directory: %+v", in)
	}
}
