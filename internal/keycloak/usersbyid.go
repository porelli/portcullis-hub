package keycloak

import (
	"context"
	"strings"

	"github.com/Nerzal/gocloak/v14"
)

// usersByIDPage is the page size of UsernamesByID and LocalUsers
// (pagedUsers).
const usersByIDPage = 200

// UsernamesByID maps every LDAP-federated Keycloak user's id (the OIDC
// sub an app keys its users on) to the lowercase LLDAP username: how a
// VPN provider's oidc_sub owners resolve to Portcullis people (contract
// §3.3, identity = the LLDAP username, never an email). Users that
// aren't linked to the realm's LDAP federation are left out. Paged by
// pagedUsers (only an empty page ends the list).
func (c *Client) UsernamesByID(ctx context.Context) (map[string]string, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return nil, err
	}
	ldap, err := c.ldapProviders(ctx, tok)
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	err = c.pagedUsers(ctx, tok, func(u *gocloak.User) {
		if str(u.Username) == "" {
			return
		}
		if fl := str(u.FederationLink); fl == "" || !ldap[fl] {
			return
		}
		out[str(u.ID)] = strings.ToLower(str(u.Username))
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}
