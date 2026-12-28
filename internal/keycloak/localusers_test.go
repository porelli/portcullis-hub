package keycloak_test

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/keycloak/kctest"
)

// TestLocalUsers: the realm's accounts that aren't linked to its LDAP
// federation, without the clients' service accounts, over more than one
// page, lowercase, with their LDAP_ID, enabled state and how many
// credentials they hold.
func TestLocalUsers(t *testing.T) {
	f := kctest.New(t)
	f.Import("admin")
	f.Import("michele")
	test := f.Import("TestUser")
	f.Update("TestUser", func(u *kctest.User) {
		u.FederationLink, u.LDAPID, u.FederatedIdentities = "", "", []string{"portcullis-invite"}
	})
	f.Import("other", kctest.Credential{ID: "c1", Type: "password"}, kctest.Credential{ID: "c2", Type: "otp"})
	f.Update("other", func(u *kctest.User) { u.FederationLink, u.Enabled = "not-ldap", false })
	// A client's service account, by its link and by Keycloak's name.
	f.Import("wg-canary")
	f.Update("wg-canary", func(u *kctest.User) { u.FederationLink, u.ServiceAccountClientID = "", "client-uuid-1" })
	f.Import("service-account-portcullis-enroll")
	f.Update("service-account-portcullis-enroll", func(u *kctest.User) { u.FederationLink = "" })
	for i := 0; i < 450; i++ { // more than two pages
		f.Import(fmt.Sprintf("u%03d", i))
	}
	c := keycloak.New(f.HTTP.URL, "admin", "admin")
	got, err := c.LocalUsers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	slices.SortFunc(got, func(a, b keycloak.LocalUser) int { return strings.Compare(a.Username, b.Username) })
	o := f.Get("other")
	want := []keycloak.LocalUser{
		{ID: o.ID, Username: "other", LDAPID: o.LDAPID, Enabled: false, Credentials: 2},
		{ID: test.ID, Username: "testuser", Enabled: true, Credentials: 0, FederatedIdentities: 1},
	}
	if !slices.Equal(got, want) {
		t.Errorf("local users = %+v, want %+v", got, want)
	}
}

// TestLocalUsersShortPage: a page shorter than asked (Keycloak dropped
// federated users whose LDAP entry is gone while listing it) isn't the
// end: only an empty page is. UsernamesByID pages alike.
func TestLocalUsersShortPage(t *testing.T) {
	f := kctest.New(t)
	f.RemoveInvalid = true
	for i := 0; i < 400; i++ {
		f.Import(fmt.Sprintf("a%03d", i))
	}
	gone := map[string]bool{}
	for i := 0; i < 10; i++ {
		gone[fmt.Sprintf("a%03d", i)] = true
	}
	f.Importable = func(name string) bool { return !gone[name] }
	f.Import("zlocal")
	f.Update("zlocal", func(u *kctest.User) { u.FederationLink = "" })
	f.Import("zzfed")
	zz := f.Get("zzfed")
	c := keycloak.New(f.HTTP.URL, "admin", "admin")
	got, err := c.LocalUsers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Username != "zlocal" {
		t.Errorf("local users after a short page = %+v", got)
	}
	names, err := c.UsernamesByID(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if names[zz.ID] != "zzfed" {
		t.Errorf("UsernamesByID stopped at the short page: %d users, no zzfed", len(names))
	}
}

// TestLocalUsersDown: Keycloak unreachable is an error, never an empty
// list.
func TestLocalUsersDown(t *testing.T) {
	c := keycloak.New("http://127.0.0.1:1", "admin", "admin")
	if got, err := c.LocalUsers(context.Background()); err == nil {
		t.Errorf("down: %+v, want an error", got)
	}
}

// TestUsersNonUUIDIDs: UsernamesByID keeps ids that aren't UUIDs (an
// app's sub is whatever Keycloak says), and a page made of them only
// doesn't end the list; LocalUsers lists them too, but never puts such an
// id into a URL path: their credentials and linked identities are unknown.
func TestUsersNonUUIDIDs(t *testing.T) {
	f := kctest.New(t)
	for i := 0; i < 200; i++ { // one full page, every id odd
		n := fmt.Sprintf("a%03d", i)
		f.Import(n)
		f.Update(n, func(u *kctest.User) { u.ID = "odd-" + n })
	}
	f.Import("odd-local")
	f.Update("odd-local", func(u *kctest.User) { u.ID, u.FederationLink, u.LDAPID = "../odd", "", "" })
	zz := f.Import("zzfed")
	c := keycloak.New(f.HTTP.URL, "admin", "admin")
	names, err := c.UsernamesByID(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if names["odd-a000"] != "a000" || names[zz.ID] != "zzfed" || len(names) != 201 {
		t.Errorf("UsernamesByID: %d users, a000 %q, zzfed %q", len(names), names["odd-a000"], names[zz.ID])
	}
	local, err := c.LocalUsers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	// Listed, without the per-account reads (the id would go into a URL
	// path): both counts unknown, which counts as a way in.
	want := []keycloak.LocalUser{{ID: "../odd", Username: "odd-local", Enabled: true, Credentials: -1, FederatedIdentities: -1}}
	if !slices.Equal(local, want) {
		t.Errorf("LocalUsers with a non-UUID id = %+v, want %+v", local, want)
	}
}
