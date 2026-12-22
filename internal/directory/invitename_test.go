package directory_test

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/keycloak/kctest"
)

// dnSpecialNames are accepted by LLDAP's own UI and API but break
// enroll's protected-group lookup (its DN-based group search finds no
// groups, so "never a link for an administrator" would pass).
var dnSpecialNames = []string{`a=b`, `a,b`, `a+b`, `a\b`, `#a`, `a"b`, `a;b`}

// otherBadNames are harmless to LDAP but outside the Hub's username rule
// too: refused the same way.
var otherBadNames = []string{`Bob`, `bob@corp`}

const badInviteName = "This username can't get a setup link. Usernames may use only lowercase letters, digits, '.', '_' and '-'; add the person again with a valid username."

// checkBadName: a 400 with the fixed message, never quoting the name,
// and core's invite API never asked.
func checkBadName(t *testing.T, e *env, path, name string, err error) {
	t.Helper()
	if status(err) != 400 {
		t.Errorf("%s %q: %v (status %d), want 400", path, name, err, status(err))
		return
	}
	var de *directory.Error
	if !errors.As(err, &de) || de.Msg != badInviteName {
		t.Errorf("%s %q: message %q, want %q", path, name, err.Error(), badInviteName)
	}
	if strings.Contains(err.Error(), name) {
		t.Errorf("%s %q: the error echoes the name: %q", path, name, err.Error())
	}
	e.invites.mu.Lock()
	defer e.invites.mu.Unlock()
	if len(e.invites.bodies) != 0 {
		t.Errorf("%s %q: core's invite API was asked: %v", path, name, e.invites.bodies)
	}
}

func TestInviteRefusesNonHubUsernames(t *testing.T) {
	for _, name := range append(append([]string{}, dnSpecialNames...), otherBadNames...) {
		t.Run(name, func(t *testing.T) {
			// Create: the Hub's username rule refuses first; no account, no link.
			e := newEnv(t)
			_, err := e.svc.CreateUser(ctx, asRoot, directory.CreateRequest{Username: name, Email: "x@example.org"})
			if status(err) != 400 || e.ll.HasUser(name) {
				t.Errorf("create %q: %v (created=%v), want 400", name, err, e.ll.HasUser(name))
			}
			e.invites.mu.Lock()
			if len(e.invites.bodies) != 0 {
				t.Errorf("create %q: core's invite API was asked", name)
			}
			e.invites.mu.Unlock()

			// An account made in LLDAP's own UI, already in Keycloak with a
			// passkey.
			e.ll.AddUser(name, "x@example.org", "X", "xpassword-12345")
			e.kc.Import(name, kctest.Credential{ID: "w", Type: "webauthn-passwordless"})

			// Re-invite.
			_, err = e.svc.SendInvite(ctx, asRoot, name, false)
			checkBadName(t, e, "re-invite", name, err)
			e.svc.AuthenticatorMethodOn = func() bool { return true }
			_, err = e.svc.SendInvite(ctx, asRoot, name, true)
			checkBadName(t, e, "re-invite with authenticator", name, err)

			// Remove passkeys + new invite: refused before any passkey goes.
			_, err = e.svc.RemovePasskeys(ctx, asRoot, name, name, true)
			checkBadName(t, e, "reset keys with invite", name, err)
			if u := e.kc.Get(name); u == nil || len(u.Credentials) != 1 {
				t.Errorf("reset keys with invite %q: passkeys removed although no link could follow: %+v", name, u)
			}
		})
	}
}

func TestInviteValidNameStillWorks(t *testing.T) {
	e := newEnv(t)
	res, err := e.svc.CreateUser(ctx, asRoot, directory.CreateRequest{Username: "dave.o-k_1", Email: "dave@example.org"})
	if err != nil || res.Invite == nil {
		t.Fatalf("create: %+v %v", res, err)
	}
	e.kc.Import("alice", kctest.Credential{ID: "w", Type: "webauthn-passwordless"})
	if res, err := e.svc.SendInvite(ctx, asRoot, "alice", false); err != nil || res.Invite == nil {
		t.Errorf("re-invite: %+v %v", res, err)
	}
	if res, err := e.svc.RemovePasskeys(ctx, asRoot, "alice", "alice", true); err != nil || res.Invite == nil || res.Count != 1 {
		t.Errorf("reset keys with invite: %+v %v", res, err)
	}
	e.invites.mu.Lock()
	defer e.invites.mu.Unlock()
	if want := []string{"dave.o-k_1", "alice", "alice"}; strings.Join(e.invites.users, " ") != strings.Join(want, " ") {
		t.Errorf("invites = %v, want %v", e.invites.users, want)
	}
}

// A refused re-invite leaves directory.yaml alone: the created_by entry an
// admin's re-invite would clear (clearCreatedBy) is still there.
func TestInviteRefusalKeepsCreatedBy(t *testing.T) {
	e := newEnv(t)
	e.svc.Store = &directory.Store{Path: filepath.Join(t.TempDir(), "directory.yaml")}
	const name = "a=b"
	e.ll.AddUser(name, "x@example.org", "X", "xpassword-12345")
	cfg, err := e.svc.Store.Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.CreatedBy == nil {
		cfg.CreatedBy = map[string]string{}
	}
	cfg.CreatedBy[name] = "ivy"
	if err := e.svc.Store.Save(cfg); err != nil {
		t.Fatal(err)
	}
	_, err = e.svc.SendInvite(ctx, asRoot, name, false)
	checkBadName(t, e, "re-invite", name, err)
	if cfg, err = e.svc.Store.Load(); err != nil || cfg.CreatedBy[name] != "ivy" {
		t.Errorf("created_by after a refused re-invite = %v (%v), want %s: ivy", cfg.CreatedBy, err, name)
	}

	// Control: a valid name's entry is cleared by the same admin re-invite.
	cfg.CreatedBy["alice"] = "ivy"
	if err := e.svc.Store.Save(cfg); err != nil {
		t.Fatal(err)
	}
	if _, err := e.svc.SendInvite(ctx, asRoot, "alice", false); err != nil {
		t.Fatal(err)
	}
	if cfg, err = e.svc.Store.Load(); err != nil || cfg.CreatedBy["alice"] != "" {
		t.Errorf("created_by after a valid re-invite = %v (%v), want alice cleared", cfg.CreatedBy, err)
	}
}
