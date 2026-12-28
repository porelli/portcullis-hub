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
)

// KeycloakAccounts is the Keycloak side of signin_keycloak_local_account
// (implemented by *keycloak.Client).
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
// accounts (no service accounts), the directory's people (m.Users, the
// People page's set) and its administrators (m.Administrators: the shadow
// finding's words). No Keycloak wired, no directory (m nil) or an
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
	in := &doctor.SignInAccountsIn{Directory: make(map[string]bool, len(m.Users)), Admins: map[string]bool{}}
	for u := range m.Users {
		in.Directory[strings.ToLower(u)] = true
	}
	for u, ok := range m.Administrators {
		if ok {
			in.Admins[strings.ToLower(u)] = true
		}
	}
	for _, u := range users {
		in.Local = append(in.Local, doctor.KeycloakAccount{User: strings.ToLower(u.Username), ID: u.ID})
	}
	return in
}
