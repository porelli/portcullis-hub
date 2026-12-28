package hub

import (
	"context"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/signin"
)

// KeycloakAccounts is the Keycloak side of the Keycloak account kinds
// (signin_keycloak_local/shadow/unlinked_account; *keycloak.Client).
type KeycloakAccounts interface {
	LocalUsers(ctx context.Context) ([]keycloak.LocalUser, error)
}

// kcAccountsDoctor is its wiring (its own leaf lock: read before the
// doctor takes mu).
type kcAccountsDoctor struct {
	mu sync.Mutex
	kc KeycloakAccounts
}

// SetKeycloakAccounts wires the Keycloak-local accounts check's read
// (main: the Keycloak client; nil: the kind never fires).
func (h *Hub) SetKeycloakAccounts(k KeycloakAccounts) {
	h.kcAccountsDoc.mu.Lock()
	defer h.kcAccountsDoc.mu.Unlock()
	h.kcAccountsDoc.kc = k
}

// kcAccountsTimeout bounds the Keycloak read (a var: tests shorten it).
var kcAccountsTimeout = 10 * time.Second

// doctorKCAccountsIn is the kind's input, outside mu: Keycloak's local
// accounts (no service accounts, with their LDAP_ID, enabled state,
// credential and linked-identity counts, and whether enroll has a valid
// certificate for the name), the directory's people (m.Users, the People page's
// set) and their account uuids (m.UUIDs: a person's own unlinked account
// from a shadow). No Keycloak wired, no directory (m nil) or an
// unreadable Keycloak list: nil, no finding (the cause logged).
func (h *Hub) doctorKCAccountsIn(ctx context.Context, m *directory.Membership) *doctor.SignInAccountsIn {
	h.kcAccountsDoc.mu.Lock()
	kc := h.kcAccountsDoc.kc
	h.kcAccountsDoc.mu.Unlock()
	if kc == nil || m == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, kcAccountsTimeout)
	defer cancel()
	users, err := kc.LocalUsers(ctx)
	if err != nil {
		log.Printf("doctor: Keycloak's accounts can't be read (%v): no check for accounts outside the directory", err)
		return nil
	}
	in := &doctor.SignInAccountsIn{Directory: make(map[string]bool, len(m.Users)), UUIDs: make(map[string]string, len(m.UUIDs))}
	for u := range m.Users {
		in.Directory[strings.ToLower(u)] = true
	}
	for u, id := range m.UUIDs {
		in.UUIDs[strings.ToLower(u)] = id
	}
	// Valid enroll certificates by username (x509 signs in by the CN, with
	// no Keycloak credential): the cached sign-in inventory's only. The
	// doctor never loads one (a load that timed out would leave its error
	// cached for Settings → Sign-in and the lockout guard); none cached,
	// or certificates unknown in it: -1 for everyone (fail closed).
	var certs map[string][]signin.Method
	if base := h.signInInv.currentBase(); base != nil && base.certsKnown {
		certs = base.certs
	}
	for _, u := range users {
		name := strings.ToLower(u.Username)
		acc := doctor.KeycloakAccount{User: name, ID: u.ID, LDAPID: u.LDAPID, Enabled: u.Enabled, Credentials: u.Credentials,
			FederatedIdentities: u.FederatedIdentities, Certs: -1}
		if certs != nil {
			acc.Certs = min(len(certs[name]), 1)
		}
		in.Local = append(in.Local, acc)
	}
	return in
}
