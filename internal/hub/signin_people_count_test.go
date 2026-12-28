package hub

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/signin"
)

// reportedSignIn is the reported server: Keycloak lists admin, michele,
// testuser (made in Keycloak itself) and wg-canary (a service account);
// the directory has michele and wg-canary.
func reportedSignIn(t *testing.T) (*fixture, *fakePeople, *fakeSignInSrc) {
	t.Helper()
	f, _ := signInFixture(t)
	p := newFakePeople("michele", "wg-canary")
	p.set(func(p *fakePeople) { delete(p.users, "admin") })
	src := &fakeSignInSrc{keys: map[string][]signin.Method{
		"admin":     {signin.SecurityKey},
		"michele":   {signin.SecurityKey, signin.PasskeySynced},
		"testuser":  {signin.PasskeySynced},
		"wg-canary": {},
	}}
	wireSignIn(f.h, p, src)
	return f, p, src
}

// TestSignInPeopleTotalIsTheDirectory: people_total and every method's
// count are the People page's people (the directory's, without the Hub's
// service account), never every account Keycloak lists.
func TestSignInPeopleTotalIsTheDirectory(t *testing.T) {
	f, _, _ := reportedSignIn(t)
	v, err := f.h.SignInView(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if v.PeopleTotal != 2 {
		t.Errorf("people_total = %d, want 2 (michele, wg-canary)", v.PeopleTotal)
	}
	if n := methodRow(v, signin.SecurityKey).People; n != 1 {
		t.Errorf("security key: %d people, want 1 (michele; admin isn't in the directory)", n)
	}
	if n := methodRow(v, signin.PasskeySynced).People; n != 1 {
		t.Errorf("synced passkey: %d people, want 1 (michele; testuser isn't in the directory)", n)
	}
}

// TestSignInPeopleTotalFollowsThePeoplePage: LLDAP's bootstrap admin is
// on the People page (a protected account): it counts; the Hub's service
// account never does, even with a Keycloak record.
func TestSignInPeopleTotalFollowsThePeoplePage(t *testing.T) {
	f, _ := signInFixture(t)
	p := newFakePeople("michele") // the directory has admin and portcullis-hub too
	src := &fakeSignInSrc{keys: map[string][]signin.Method{"admin": {signin.SecurityKey}, "michele": {}, "portcullis-hub": {signin.SecurityKey}, "testuser": {}}}
	wireSignIn(f.h, p, src)
	v, err := f.h.SignInView(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if v.PeopleTotal != 2 || methodRow(v, signin.SecurityKey).People != 1 {
		t.Errorf("people_total %d, security key %d: want 2 and 1 (admin, michele)", v.PeopleTotal, methodRow(v, signin.SecurityKey).People)
	}
}

// TestSignInPeopleTotalUnknownDirectory: a refresh that couldn't read the
// directory leaves the total and every count unknown (-1), never
// Keycloak's own list.
func TestSignInPeopleTotalUnknownDirectory(t *testing.T) {
	f, p, _ := reportedSignIn(t)
	p.set(func(p *fakePeople) { p.err = errors.New("lldap: connection refused") })
	v, err := f.h.SignInView(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if v.PeopleTotal != -1 {
		t.Errorf("people_total = %d, want -1", v.PeopleTotal)
	}
	for _, m := range v.Methods {
		if m.People != -1 {
			t.Errorf("%s: %d people, want -1", m.ID, m.People)
		}
	}
}

// TestSignInBlockedListsAreTheDirectory: who a change would block is the
// directory's people only: testuser (Keycloak-local) and admin (not in
// this directory) are never named.
func TestSignInBlockedListsAreTheDirectory(t *testing.T) {
	f, _, _ := reportedSignIn(t)
	ctx := context.Background()
	imp := f.h.NewlyBlocked(ctx, SignInDraft{Method: signin.SecurityKey, On: false})
	if imp.Unknown != "" {
		t.Fatalf("unknown: %s", imp.Unknown)
	}
	for _, a := range imp.Affected {
		for _, b := range a.Blocked {
			if b.User == "testuser" || b.User == "admin" {
				t.Errorf("%s names %s (%s)", a.Instance, b.User, b.Why)
			}
		}
	}
}

// TestSignInLockoutGuardKeepsEveryAdmin: the guard judges every unexpired
// lldap_admin member who signs in, the bootstrap admin included, with
// the inventory's every account. An inventory refreshed while the
// directory couldn't be read (people unknown) still refuses a change that
// would leave no administrator able, once the guard can read the admins:
// the guard never narrows to the counted people.
func TestSignInLockoutGuardKeepsEveryAdmin(t *testing.T) {
	f, _ := signInFixture(t)
	ctx := context.Background()
	p := newFakePeople("michele")
	p.addGroup(lldap.AdminGroup, "admin")
	src := &fakeSignInSrc{keys: map[string][]signin.Method{"admin": {signin.SecurityKey}, "michele": {}, "testuser": {signin.YubiKeyCert}}}
	wireSignIn(f.h, p, src)
	refused := func(what string, err error) {
		t.Helper()
		if statusOf(err) != 409 || !strings.Contains(err.Error(), "no administrator") || !strings.Contains(err.Error(), "admin (") {
			t.Errorf("%s: %v, want the guard's 409 naming admin", what, err)
		}
	}
	_, err := f.h.SaveTemplate(ctx, "strong", TemplateInput{Name: "Strong", Rule: siLeaves("all", "yubikey_cert")}, false, siAdmin)
	refused("directory read", err)
	// The inventory's own directory read fails; the guard's next one works.
	p.set(func(p *fakePeople) {
		p.err = errors.New("lldap: connection refused")
		p.onMembership = func() { p.set(func(p *fakePeople) { p.err = nil }) }
	})
	_, err = f.h.SaveTemplate(ctx, "strong", TemplateInput{Name: "Strong", Rule: siLeaves("all", "yubikey_cert")}, false, siAdmin)
	refused("inventory without the directory", err)
	f.h.mu.RLock()
	_, total := f.h.methodPeopleLocked()
	f.h.mu.RUnlock()
	if total != -1 {
		t.Errorf("the guard's inventory counted %d people, want -1 (it was read without the directory)", total)
	}
}
