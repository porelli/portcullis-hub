package hub

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/invite"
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
// wg-canary) gets one finding, for testuser; a local michele is a shadow,
// a local michele holding the directory's uuid as LDAP_ID is michele's
// own unlinked account; none without Keycloak, while Keycloak can't be
// read, or while the directory can't be read.
func TestDoctorKeycloakLocalAccounts(t *testing.T) {
	f, p, src := reportedSignIn(t)
	ctx := context.Background()
	run := func() map[string][]doctor.Finding {
		t.Helper()
		r, err := f.h.Doctor(ctx)
		if err != nil {
			t.Fatal(err)
		}
		out := map[string][]doctor.Finding{}
		for _, x := range r.Findings {
			switch x.Kind {
			case doctor.KindSignInKeycloakLocal, doctor.KindSignInKeycloakShadow, doctor.KindSignInKeycloakUnlinked:
				out[x.Kind] = append(out[x.Kind], x)
			}
		}
		return out
	}
	if got := run(); len(got) != 0 {
		t.Errorf("no Keycloak wired: %+v", got)
	}
	testuser := keycloak.LocalUser{ID: "00000000-0000-0000-0000-000000000003", Username: "testuser", Enabled: true}
	kc := &fakeKCAccounts{users: []keycloak.LocalUser{testuser}}
	f.h.SetKeycloakAccounts(kc)
	// No inventory cached yet: the doctor never loads one (a slow load's
	// error would stay cached for Settings → Sign-in and the lockout
	// guard); the certificates are unknown, which counts as a way in.
	if g := run()[doctor.KindSignInKeycloakLocal]; len(g) != 1 || g[0].Severity != doctor.Warning {
		t.Errorf("no cached inventory = %+v", g)
	}
	src.mu.Lock()
	calls := src.calls
	src.mu.Unlock()
	if calls != 0 {
		t.Errorf("the doctor read Keycloak's passkeys %d times, want 0 (cached inventory only)", calls)
	}
	if _, err := f.h.SignInInventory(ctx, true); err != nil {
		t.Fatal(err)
	}
	got := run()[doctor.KindSignInKeycloakLocal]
	if len(got) != 1 || got[0].Title != "Keycloak has a sign-in account that isn't in the directory: testuser" ||
		got[0].Severity != doctor.Info || got[0].FP != doctor.Fingerprint(doctor.KindSignInKeycloakLocal, "testuser") {
		t.Fatalf("testuser without credentials = %+v", got)
	}
	kc.users[0].Credentials = 1
	if g := run()[doctor.KindSignInKeycloakLocal]; len(g) != 1 || g[0].Severity != doctor.Warning {
		t.Errorf("testuser with a credential = %+v", g)
	}
	// No credential but a valid enroll certificate for the name (x509
	// signs in by the CN): a way in.
	kc.users[0].Credentials = 0
	src.set(func(s *fakeSignInSrc) {
		s.certs = []invite.CertRecord{{User: "testuser", Kind: invite.KindYubiKey, NotBefore: time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC), NotAfter: time.Date(2100, 1, 1, 0, 0, 0, 0, time.UTC)}}
	})
	f.h.MarkInventoryStale()
	if _, err := f.h.SignInInventory(ctx, true); err != nil {
		t.Fatal(err)
	}
	if g := run()[doctor.KindSignInKeycloakLocal]; len(g) != 1 || g[0].Severity != doctor.Warning {
		t.Errorf("testuser with a certificate = %+v", g)
	}
	// Certificates unknown: counted as a way in (fail closed).
	src.set(func(s *fakeSignInSrc) { s.certs, s.certErr = nil, errors.New("enroll: down") })
	f.h.MarkInventoryStale()
	if _, err := f.h.SignInInventory(ctx, true); err != nil {
		t.Fatal(err)
	}
	if g := run()[doctor.KindSignInKeycloakLocal]; len(g) != 1 || g[0].Severity != doctor.Warning {
		t.Errorf("testuser with certificates unknown = %+v", g)
	}
	src.set(func(s *fakeSignInSrc) { s.certErr = nil })
	f.h.MarkInventoryStale()
	if _, err := f.h.SignInInventory(ctx, true); err != nil {
		t.Fatal(err)
	}
	kc.users[0].Credentials = 1

	// A local michele: a shadow Problem; one holding the directory's uuid
	// for michele: their own unlinked account.
	kc.users = append(kc.users, keycloak.LocalUser{ID: "00000000-0000-0000-0000-000000000005", Username: "michele", Enabled: true, Credentials: 2})
	k := run()
	if s := k[doctor.KindSignInKeycloakShadow]; len(s) != 1 || s[0].Severity != doctor.Problem ||
		s[0].Title != "Keycloak has a local account named michele that isn't the directory's michele: it can sign in as them" {
		t.Errorf("shadow = %+v", s)
	}
	if l := k[doctor.KindSignInKeycloakLocal]; len(l) != 1 || l[0].Severity != doctor.Warning {
		t.Errorf("local beside the shadow = %+v", l)
	}
	kc.users[1].LDAPID = p.uuidOf("michele")
	k = run()
	if len(k[doctor.KindSignInKeycloakShadow]) != 0 || len(k[doctor.KindSignInKeycloakUnlinked]) != 1 ||
		k[doctor.KindSignInKeycloakUnlinked][0].Title != "michele's Keycloak account is unlinked from the directory" {
		t.Errorf("unlinked = %+v", k)
	}
	kc.users = kc.users[:1]

	// Muted through the Hub's own mute path (the report's token).
	cur := run()[doctor.KindSignInKeycloakLocal][0]
	if err := f.h.MuteFinding(ctx, cur.FP, "a Keycloak-only test account", siAdmin, cur.Token); err != nil {
		t.Fatal(err)
	}
	if again := run()[doctor.KindSignInKeycloakLocal]; len(again) != 1 || again[0].Muted == nil {
		t.Errorf("muted: %+v", again)
	}
	kc.err = errors.New("keycloak: connection refused")
	if got := run(); len(got) != 0 {
		t.Errorf("Keycloak down: %+v", got)
	}
	kc.err = nil
	// The directory down: Doctor's own membership read fails, so no
	// account is judged (Keycloak alone can't tell who is in it).
	p.set(func(p *fakePeople) { p.err = errors.New("lldap: connection refused") })
	if got := run(); len(got) != 0 {
		t.Errorf("directory down: %+v", got)
	}
}
