package keycloak_test

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/keycloak/kctest"
)

// TestLocalUsers: the realm's accounts that aren't linked to its LDAP
// federation, without the clients' service accounts, over more than one
// page, lowercase.
func TestLocalUsers(t *testing.T) {
	f := kctest.New(t)
	f.Import("admin")
	f.Import("michele")
	test := f.Import("TestUser")
	f.Update("TestUser", func(u *kctest.User) { u.FederationLink = "" })
	f.Import("other")
	f.Update("other", func(u *kctest.User) { u.FederationLink = "not-ldap" })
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
	slices.SortFunc(got, func(a, b keycloak.LocalUser) int {
		if a.Username < b.Username {
			return -1
		}
		return 1
	})
	want := []keycloak.LocalUser{{ID: f.Get("other").ID, Username: "other"}, {ID: test.ID, Username: "testuser"}}
	if !slices.Equal(got, want) {
		t.Errorf("local users = %+v, want %+v", got, want)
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
