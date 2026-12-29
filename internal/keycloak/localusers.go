package keycloak

import (
	"context"
	"fmt"
	"log"
	"net/url"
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
	// FederatedIdentities is how many identity providers it is linked to
	// (the portcullis-invite setup link signs in through one, with no
	// stored credential); -1 when they couldn't be read.
	FederatedIdentities int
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
// secret only). An account whose id isn't a UUID is listed with both
// counts -1: its id never goes into a URL path. Paged (pagedUsers); a failed page or federation read is an
// error, never a partial list; a failed credential or linked-identity read
// is that count -1 (logged).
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
		if !ValidUserID(out[i].ID) {
			// An id that isn't a UUID never goes into a URL path: its
			// counts stay unknown, which counts as a way in (fail closed).
			out[i].Credentials, out[i].FederatedIdentities = -1, -1
			continue
		}
		if creds, err := c.credentials(ctx, tok, out[i].ID); err != nil {
			log.Printf("keycloak: %s's credentials can't be read (%v): counted as holding some", out[i].Username, err)
			out[i].Credentials = -1
		} else {
			out[i].Credentials = len(creds)
		}
		if ids, err := c.api().GetUserFederatedIdentities(ctx, tok, Realm, url.PathEscape(out[i].ID)); err != nil {
			log.Printf("keycloak: %s's linked identities can't be read (%v): counted as linked", out[i].Username, opErr("list federated identities", err))
			out[i].FederatedIdentities = -1
		} else {
			out[i].FederatedIdentities = len(ids)
		}
	}
	return out, nil
}

// usersMaxPages bounds pagedUsers (a million users at usersByIDPage).
const usersMaxPages = 5000

// pagedUsers calls each with every realm user once (by id: nil, an empty
// id and duplicates skipped; any other id is passed on, callers that put
// it into a path check it), usersByIDPage at a time. Only an empty page
// ends the list: Keycloak can answer a short page before the end (it drops
// a federated user whose LDAP entry is gone while listing). A page whose
// every user was already seen also ends it (a server ignoring first
// repeats a page); past usersMaxPages it is an error.
func (c *Client) pagedUsers(ctx context.Context, tok string, each func(*gocloak.User)) error {
	seen := map[string]bool{}
	for page := 0; page < usersMaxPages; page++ {
		users, err := c.api().GetUsers(ctx, tok, Realm, gocloak.GetUsersParams{First: gocloak.IntP(page * usersByIDPage), Max: gocloak.IntP(usersByIDPage), BriefRepresentation: gocloak.BoolP(false)})
		if err != nil {
			return opErr("list users", err)
		}
		repeated := len(users) > 0
		for _, u := range users {
			id := ""
			if u != nil {
				id = str(u.ID)
			}
			if id == "" || !seen[id] {
				repeated = false
			}
			if id == "" || seen[id] {
				continue
			}
			seen[id] = true
			each(u)
		}
		if len(users) == 0 || repeated {
			return nil
		}
	}
	return fmt.Errorf("list users: more than %d pages", usersMaxPages)
}
