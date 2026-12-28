package keycloak

import (
	"context"
	"strings"

	"github.com/Nerzal/gocloak/v14"
)

// LocalUser is a Keycloak account of the realm that isn't linked to its
// LDAP federation (LocalUsers).
type LocalUser struct {
	ID       string
	Username string // lowercase
}

// serviceAccountPrefix starts the username Keycloak gives a client's
// service-account user ("service-account-<clientId>").
const serviceAccountPrefix = "service-account-"

// LocalUsers lists the realm's sign-in accounts that aren't linked to its
// LDAP federation (no federationLink, or one that isn't an LDAP provider):
// accounts made in Keycloak itself, which the directory never manages
// (contract §14.5 signin_keycloak_local_account). A client's service
// account is left out (serviceAccountClientId set, or Keycloak's
// service-account- name): it signs in with its client's secret only.
// Paged like UsernamesByID; any failed read is an error (never a partial
// list).
func (c *Client) LocalUsers(ctx context.Context) ([]LocalUser, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return nil, err
	}
	ldap, err := c.ldapProviders(ctx, tok)
	if err != nil {
		return nil, err
	}
	var out []LocalUser
	for first := 0; ; first += usersByIDPage {
		users, err := c.api().GetUsers(ctx, tok, Realm, gocloak.GetUsersParams{First: gocloak.IntP(first), Max: gocloak.IntP(usersByIDPage), BriefRepresentation: gocloak.BoolP(false)})
		if err != nil {
			return nil, opErr("list users", err)
		}
		for _, u := range users {
			if u == nil || !ValidUserID(str(u.ID)) || str(u.Username) == "" {
				continue
			}
			if fl := str(u.FederationLink); fl != "" && ldap[fl] {
				continue
			}
			name := strings.ToLower(str(u.Username))
			if str(u.ServiceAccountClientID) != "" || strings.HasPrefix(name, serviceAccountPrefix) {
				continue
			}
			out = append(out, LocalUser{ID: str(u.ID), Username: name})
		}
		if len(users) < usersByIDPage {
			return out, nil
		}
	}
}
