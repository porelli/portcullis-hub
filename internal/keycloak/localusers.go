package keycloak

import (
	"context"
	"log"
	"strings"

	"github.com/Nerzal/gocloak/v14"
)

// LocalUser is a Keycloak account of the realm that isn't linked to its
// LDAP federation (LocalUsers).
type LocalUser struct {
	ID       string
	Username string // lowercase
	// LDAPID is its LDAP_ID attribute ("" = none): LLDAP's account uuid
	// when the account was imported from the directory once and has lost
	// its link since.
	LDAPID  string
	Enabled bool
	// Credentials is how many credentials it holds (any type: password,
	// passkey, authenticator code); -1 when they couldn't be read.
	Credentials int
}

// serviceAccountPrefix starts the username Keycloak gives a client's
// service-account user ("service-account-<clientId>").
const serviceAccountPrefix = "service-account-"

// LocalUsers lists the realm's sign-in accounts that aren't linked to its
// LDAP federation (no federationLink, or one that isn't an LDAP provider):
// accounts made in Keycloak itself, or unlinked from the directory since,
// which the directory doesn't manage (contract §14.5 "Keycloak's own
// accounts"). A client's service account is left out: serviceAccountClientId
// set, or the service-account- name alone (it signs in with its client's
// secret only). Paged (pagedUsers); a failed page or federation read is an
// error, never a partial list; a failed credential read is that account's
// Credentials -1 (logged).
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
	err = c.pagedUsers(ctx, tok, func(u *gocloak.User) {
		if fl := str(u.FederationLink); fl != "" && ldap[fl] {
			return
		}
		name := strings.ToLower(str(u.Username))
		if name == "" || str(u.ServiceAccountClientID) != "" || strings.HasPrefix(name, serviceAccountPrefix) {
			return
		}
		lu := LocalUser{ID: str(u.ID), Username: name, Enabled: u.Enabled != nil && *u.Enabled}
		if v := u.Attributes["LDAP_ID"]; len(v) > 0 {
			lu.LDAPID = strings.TrimSpace(v[0])
		}
		out = append(out, lu)
	})
	if err != nil {
		return nil, err
	}
	for i := range out {
		creds, err := c.credentials(ctx, tok, out[i].ID)
		if err != nil {
			log.Printf("keycloak: %s's credentials can't be read (%v): counted as holding some", out[i].Username, err)
			out[i].Credentials = -1
			continue
		}
		out[i].Credentials = len(creds)
	}
	return out, nil
}

// pagedUsers calls each with every realm user once (by id; nil, invalid ids
// and duplicates skipped), usersByIDPage at a time. Only an empty page
// ends the list: Keycloak can answer a short page before the end (it drops
// a federated user whose LDAP entry is gone while listing). A page that
// adds no new id also ends it (a server ignoring first would repeat it).
func (c *Client) pagedUsers(ctx context.Context, tok string, each func(*gocloak.User)) error {
	seen := map[string]bool{}
	for first := 0; ; first += usersByIDPage {
		users, err := c.api().GetUsers(ctx, tok, Realm, gocloak.GetUsersParams{First: gocloak.IntP(first), Max: gocloak.IntP(usersByIDPage), BriefRepresentation: gocloak.BoolP(false)})
		if err != nil {
			return opErr("list users", err)
		}
		fresh := 0
		for _, u := range users {
			if u == nil || !ValidUserID(str(u.ID)) || seen[str(u.ID)] {
				continue
			}
			seen[str(u.ID)] = true
			fresh++
			each(u)
		}
		if len(users) == 0 || fresh == 0 {
			return nil
		}
	}
}
