package directory_test

import (
	"path/filepath"
	"testing"

	"github.com/portcullis/hub/internal/directory"
)

// canEnv: root and gina are administrators; dana holds edit_details,
// invite, remove and sign_in_help through "helpers" (hank is the other
// member); carol was created by dana and has a verified email; bob is
// ordinary; "admin" is the bootstrap admin; portcullis-hooks is a reserved
// internal account; family is a manual group.
func canEnv(t *testing.T) *env {
	t.Helper()
	e := newEnv(t)
	e.svc.Store = &directory.Store{Path: filepath.Join(t.TempDir(), "directory.yaml")}
	cfg, err := e.svc.Store.Load()
	if err != nil {
		t.Fatal(err)
	}
	cfg.Permissions = map[string]string{
		directory.PermEditDetails: "helpers",
		directory.PermInvite:      "helpers",
		directory.PermRemove:      "helpers",
		directory.PermSignInHelp:  "helpers",
	}
	cfg.CreatedBy = map[string]string{"carol": "dana"}
	if err := e.svc.Store.Save(cfg); err != nil {
		t.Fatal(err)
	}
	e.ll.AddGroup("helpers")
	e.ll.AddGroup("family")
	e.ll.AddUser("gina", "gina@example.org", "Gina", "", "lldap_admin")
	e.ll.AddUser("dana", "dana@example.org", "Dana", "", "helpers")
	e.ll.AddUser("hank", "hank@example.org", "Hank", "", "helpers")
	e.ll.AddUser("carol", "carol@example.org", "Carol", "")
	e.ll.AddUser("bob", "bob@example.org", "Bob", "")
	e.ll.AddUser("admin", "admin@example.org", "Admin", "", "lldap_admin")
	e.ll.AddUser("portcullis-hooks", "hooks@example.org", "Hooks", "")
	if err := e.svc.MarkEmailVerified(ctx, asRoot, "carol"); err != nil {
		t.Fatal(err)
	}
	return e
}

// canOf is target's can in caller's GET /api/directory view (the
// handler's choice: OverviewFor for administrators, else PeopleOverview).
func canOf(t *testing.T, e *env, caller, target string) (directory.PersonCan, bool) {
	t.Helper()
	c := callerFor(t, e, caller)
	if c.Admin {
		ov, err := e.svc.OverviewFor(ctx, c)
		if err != nil {
			t.Fatal(err)
		}
		for _, u := range ov.Users {
			if u.Username == target {
				return u.Can, true
			}
		}
		return directory.PersonCan{}, false
	}
	ov, err := e.svc.PeopleOverview(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	for _, u := range ov.Users {
		if u.Username == target {
			return u.Can, true
		}
	}
	return directory.PersonCan{}, false
}

// TestPersonCanMatchesAuthorize: each flag equals whether the matching
// operation succeeds, run on a fresh copy of the same directory.
func TestPersonCanMatchesAuthorize(t *testing.T) {
	callers := []string{"root", "dana", "bob"}
	targets := []string{"bob", "carol", "gina", "hank", "dana", "admin", "portcullis-hooks"}
	display := "New Name"
	runs := map[string]func(e *env, c *directory.Caller, u string) error{
		"edit": func(e *env, c *directory.Caller, u string) error {
			return e.svc.UpdateUser(ctx, c, u, nil, &display)
		},
		"mark_verified": func(e *env, c *directory.Caller, u string) error {
			return e.svc.MarkEmailVerified(ctx, c, u)
		},
		"delete": func(e *env, c *directory.Caller, u string) error {
			_, err := e.svc.DeleteUser(ctx, c, u, u)
			return err
		},
		"add_to_group": func(e *env, c *directory.Caller, u string) error {
			return e.svc.AddMember(ctx, c, "family", directory.MemberAdd{Username: u})
		},
		"invite": func(e *env, c *directory.Caller, u string) error {
			_, err := e.svc.SendInvite(ctx, c, u, false)
			return err
		},
		"sign_in": func(e *env, c *directory.Caller, u string) error {
			return e.svc.CheckHelp(ctx, c, u)
		},
	}
	flag := func(p directory.PersonCan, k string) bool {
		return map[string]bool{"edit": p.Edit, "mark_verified": p.MarkVerified, "delete": p.Delete,
			"add_to_group": p.AddToGroup, "invite": p.Invite, "sign_in": p.SignIn}[k]
	}
	view := canEnv(t)
	got := map[string]directory.PersonCan{}
	for _, cn := range callers {
		for _, tn := range targets {
			p, ok := canOf(t, view, cn, tn)
			if !ok {
				t.Fatalf("%s's view lacks %s", cn, tn)
			}
			got[cn+">"+tn] = p
			// Apps and history are administrators' reads, never on the
			// bootstrap admin.
			if want := cn == "root" && tn != "admin"; p.Apps != want || p.History != want {
				t.Errorf("%s on %s: apps/history = %v/%v, want %v", cn, tn, p.Apps, p.History, want)
			}
			for k, run := range runs {
				e := canEnv(t)
				err := run(e, callerFor(t, e, cn), tn)
				want := err == nil
				if k == "mark_verified" && tn == "carol" {
					want = false // already verified: the operation is a no-op, nothing to offer
				}
				if flag(p, k) != want {
					t.Errorf("%s on %s: can.%s = %v, but the operation answered %v", cn, tn, k, flag(p, k), err)
				}
			}
		}
	}
	spot := []struct {
		key  string
		want directory.PersonCan
	}{
		{"dana>carol", directory.PersonCan{Edit: true, Delete: true, Invite: true, SignIn: true}},
		{"dana>gina", directory.PersonCan{}},
		{"bob>bob", directory.PersonCan{}},
		{"root>admin", directory.PersonCan{SignIn: true}},
		{"root>bob", directory.PersonCan{Edit: true, MarkVerified: true, Delete: true, AddToGroup: true, Invite: true, SignIn: true, Apps: true, History: true}},
	}
	for _, s := range spot {
		if got[s.key] != s.want {
			t.Errorf("%s = %+v, want %+v", s.key, got[s.key], s.want)
		}
	}
	// The Hub's own service account is never listed, so it has no can.
	if _, ok := canOf(t, view, "root", "portcullis-hub"); ok {
		t.Error("the service account is listed")
	}
}
