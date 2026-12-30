package directory_test

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
)

// vpnView is what the VPN's owner check reads from a Membership: whether
// user is in the directory and (group set) a current member of group not
// past an expiry, and the account's uuid.
func vpnView(m *directory.Membership, group, user string) (bool, string) {
	gs, ok := m.Users[user]
	if !ok {
		return false, ""
	}
	if group != "" {
		if _, in := gs[group]; !in || m.Expired[user][group] {
			return false, ""
		}
	}
	return true, m.UUIDs[user]
}

// sameVPNView checks GroupMembership(group) against a fresh whole
// Membership, person by person.
func sameVPNView(t *testing.T, e *env, group string, now time.Time) *directory.Membership {
	t.Helper()
	e.svc.Invalidate()
	full, err := e.svc.Membership(ctx, now)
	if err != nil {
		t.Fatal(err)
	}
	narrow, err := e.svc.GroupMembership(ctx, group, now)
	if err != nil {
		t.Fatal(err)
	}
	people := append(e.ll.UserIDs(), "portcullis-hub", "nobody")
	for _, u := range people {
		fok, fid := vpnView(full, group, u)
		nok, nid := vpnView(narrow, group, u)
		if fok != nok || fid != nid {
			t.Errorf("group %q, %s: narrow = %v %q, whole directory = %v %q", group, u, nok, nid, fok, fid)
		}
	}
	return narrow
}

func saveConfig(t *testing.T, store *directory.Store, edit func(cfg *directory.Config)) {
	t.Helper()
	cfg, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	edit(cfg)
	if err := store.Save(cfg); err != nil {
		t.Fatal(err)
	}
}

// GroupMembership answers the VPN's question exactly as Membership does
// — LLDAP membership, manual expiries, grace entries, "added" exception
// ends (kept by rule or not), the service account, group "" — and in the
// common case with one read of that group only.
func TestGroupMembershipMatchesMembership(t *testing.T) {
	e, store := evalEnv(t)
	now := time.Now().UTC().Truncate(time.Second)
	past, future := now.Add(-time.Minute), now.Add(time.Hour)
	e.ll.AddGroup("vpn_users", "alice", "bob", "carol", "dave", "portcullis-hub")
	saveConfig(t, store, func(cfg *directory.Config) {
		cfg.Groups["vpn_users"] = &directory.GroupConfig{
			Expiry: map[string]time.Time{"alice": past, "bob": future},
			// carol's "added" entry ended (no rule: it ends the membership);
			// root's ended but root isn't a member.
			Exceptions: []directory.Exception{
				{User: "carol", Reason: "x", By: "root", Include: true, Until: &past, At: past.Add(-time.Hour)},
				{User: "root", Reason: "x", By: "root", Include: true, Until: &past, At: past.Add(-time.Hour)},
			},
		}
		cfg.Grace = append(cfg.Grace, directory.GraceEntry{User: "dave", Group: "vpn_users", At: past, Until: future})
	})
	t.Run("manual group", func(t *testing.T) {
		m := sameVPNView(t, e, "vpn_users", now)
		if ok, _ := vpnView(m, "vpn_users", "bob"); !ok {
			t.Error("bob (expiry ahead) is not a VPN user")
		}
		for _, u := range []string{"alice", "carol", "dave", "portcullis-hub"} {
			if ok, _ := vpnView(m, "vpn_users", u); ok {
				t.Errorf("%s is a VPN user", u)
			}
		}
		// The common case: one read of the group, nothing else.
		before := e.ll.Reads()
		sameVPNView(t, e, "vpn_users", now)
		e.svc.GroupMembership(ctx, "vpn_users", now)
		after := e.ll.Reads()
		if after["group"]-before["group"] != 2 || after["groups-narrow"] != before["groups-narrow"] {
			t.Errorf("reads %v → %v: want one group read per call, no re-listing", before, after)
		}
		if after["users"]-before["users"] != 1 || after["groups"]-before["groups"] != 1 {
			t.Errorf("reads %v → %v: only the comparison's whole read may read the directory", before, after)
		}
	})
	t.Run("no group named", func(t *testing.T) {
		before := e.ll.Reads()
		sameVPNView(t, e, "", now)
		if r := e.ll.Reads(); r["users-narrow"]-before["users-narrow"] != 1 || r["group"] != before["group"] {
			t.Errorf("reads %v → %v", before, r)
		}
	})
	t.Run("missing group", func(t *testing.T) {
		m := sameVPNView(t, e, "no_such_group", now)
		if len(m.Users) != 0 {
			t.Errorf("users of a missing group: %v", m.Users)
		}
	})
	t.Run("rule group, ended added entry of a member", func(t *testing.T) {
		setRule(t, store, "milan", `city = "Milan"`,
			directory.Exception{User: "bob", Reason: "x", By: "root", Include: true, Until: &future, At: now},
			directory.Exception{User: "dave", Reason: "x", By: "root", Include: true, Until: &future, At: now})
		evaluate(t, e, now)
		// The entries end; bob still matches the rule (kept), dave doesn't.
		later := future.Add(time.Minute)
		before := e.ll.Reads()
		m := sameVPNView(t, e, "milan", later)
		if ok, _ := vpnView(m, "milan", "bob"); !ok {
			t.Error("bob (kept by the rule) is not in milan")
		}
		if ok, _ := vpnView(m, "milan", "dave"); ok {
			t.Error("dave (added entry ended) is in milan")
		}
		// Answered from a whole-directory read of its own.
		if r := e.ll.Reads(); r["users"]-before["users"] != 2 {
			t.Errorf("reads %v → %v: want the whole-directory fallback", before, r)
		}
		// Before the end: the group read alone decides.
		before = e.ll.Reads()
		sameVPNView(t, e, "milan", now)
		if r := e.ll.Reads(); r["users"]-before["users"] != 1 {
			t.Errorf("reads %v → %v: the fallback without an ended entry", before, r)
		}
	})
}

// An edit straight in LLDAP is seen at the next call, even while a
// recent shared read is kept; a group deleted and re-created under the
// same name is read under its new id, never as the old one.
func TestGroupMembershipReadsNow(t *testing.T) {
	e := newEnv(t)
	e.ll.AddUser("bob", "bob@example.org", "Bob", "")
	e.ll.AddGroup("vpn_users", "alice", "bob")
	now := time.Now().UTC()
	if _, err := e.svc.Membership(ctx, now); err != nil { // a kept shared read
		t.Fatal(err)
	}
	m, err := e.svc.GroupMembership(ctx, "vpn_users", now)
	if err != nil || !slices.Equal(m.Groups["vpn_users"].Members, []string{"alice", "bob"}) {
		t.Fatalf("members = %+v, %v", m, err)
	}
	e.ll.RemoveMember("vpn_users", "bob")
	if m, _ = e.svc.GroupMembership(ctx, "vpn_users", now); m.Users["bob"] != nil {
		t.Fatal("bob's removal straight in LLDAP was not seen")
	}
	// Deleted and re-created: a new id, only the new members.
	old := m.Groups["vpn_users"].ID
	if err := e.svc.LLDAP.DeleteGroup(ctx, old); err != nil {
		t.Fatal(err)
	}
	e.ll.AddGroup("vpn_users", "bob")
	m, err = e.svc.GroupMembership(ctx, "vpn_users", now)
	if err != nil || m.Groups["vpn_users"].ID == old || !slices.Equal(m.Groups["vpn_users"].Members, []string{"bob"}) || m.Users["alice"] != nil {
		t.Fatalf("re-created group = %+v, %v", m, err)
	}
	// A re-created account has a new uuid.
	uuid := m.UUIDs["bob"]
	if err := e.svc.LLDAP.DeleteUser(ctx, "bob"); err != nil {
		t.Fatal(err)
	}
	e.ll.AddUser("bob", "bob@example.org", "Bob", "", "vpn_users")
	if m, _ = e.svc.GroupMembership(ctx, "vpn_users", now); m.UUIDs["bob"] == "" || m.UUIDs["bob"] == uuid {
		t.Fatalf("re-created bob's uuid = %q (was %q)", m.UUIDs["bob"], uuid)
	}
	// Deleted: nobody is in it.
	if err := e.svc.LLDAP.DeleteGroup(ctx, m.Groups["vpn_users"].ID); err != nil {
		t.Fatal(err)
	}
	if m, err = e.svc.GroupMembership(ctx, "vpn_users", now); err != nil || len(m.Users) != 0 {
		t.Fatalf("deleted group = %+v, %v", m, err)
	}
}

// writeCheck records every LLDAP write made outside a mutation bracket.
type writeCheck struct {
	directory.Directory
	svc     *directory.Service
	mu      sync.Mutex
	writes  int
	outside []string
}

func (w *writeCheck) note(op string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.writes++
	if !w.svc.MutatingForTest() {
		w.outside = append(w.outside, op)
	}
}

func (w *writeCheck) CreateUser(ctx context.Context, id, email, dn string) error {
	w.note("CreateUser")
	return w.Directory.CreateUser(ctx, id, email, dn)
}
func (w *writeCheck) UpdateUser(ctx context.Context, id string, email, dn *string) error {
	w.note("UpdateUser")
	return w.Directory.UpdateUser(ctx, id, email, dn)
}
func (w *writeCheck) DeleteUser(ctx context.Context, id string) error {
	w.note("DeleteUser")
	return w.Directory.DeleteUser(ctx, id)
}
func (w *writeCheck) CreateGroup(ctx context.Context, name string) (int, error) {
	w.note("CreateGroup")
	return w.Directory.CreateGroup(ctx, name)
}
func (w *writeCheck) DeleteGroup(ctx context.Context, id int) error {
	w.note("DeleteGroup")
	return w.Directory.DeleteGroup(ctx, id)
}
func (w *writeCheck) AddUserToGroup(ctx context.Context, user string, group int) error {
	w.note("AddUserToGroup")
	return w.Directory.AddUserToGroup(ctx, user, group)
}
func (w *writeCheck) RemoveUserFromGroup(ctx context.Context, user string, group int) error {
	w.note("RemoveUserFromGroup")
	return w.Directory.RemoveUserFromGroup(ctx, user, group)
}
func (w *writeCheck) SetPassword(ctx context.Context, user, pw string) error {
	w.note("SetPassword")
	return w.Directory.SetPassword(ctx, user, pw)
}
func (w *writeCheck) AddUserAttribute(ctx context.Context, name string, isList bool) error {
	w.note("AddUserAttribute")
	return w.Directory.AddUserAttribute(ctx, name, isList)
}
func (w *writeCheck) DeleteUserAttribute(ctx context.Context, name string) error {
	w.note("DeleteUserAttribute")
	return w.Directory.DeleteUserAttribute(ctx, name)
}
func (w *writeCheck) SetUserAttributes(ctx context.Context, user string, set map[string][]string, remove []string) error {
	w.note("SetUserAttributes")
	return w.Directory.SetUserAttributes(ctx, user, set, remove)
}

// Every LLDAP write the directory makes is inside a mutation bracket,
// which moves the load generation: no Hub-made change is ever served
// from the shared recent read (contract §15.4 "Directory reads").
func TestLLDAPWritesInsideMutations(t *testing.T) {
	e, store := evalEnv(t)
	w := &writeCheck{Directory: e.svc.LLDAP, svc: e.svc}
	e.svc.LLDAP = w
	now := time.Now().UTC()
	must := func(what string, err error) {
		t.Helper()
		if err != nil {
			t.Fatalf("%s: %v", what, err)
		}
	}
	_, err := e.svc.CreateUser(ctx, asRoot, directory.CreateRequest{Username: "zed", Email: "zed@example.org", DisplayName: "Zed", Onboarding: "password", Generate: true})
	must("CreateUser", err)
	must("UpdateUser", e.svc.UpdateUser(ctx, asRoot, "bob", strptr("bob2@example.org"), nil))
	must("SetDetails", e.svc.SetDetails(ctx, asRoot, "bob", map[string][]string{"city": {"Rome"}}))
	_, err = e.svc.CreateGroup(ctx, asRoot, "team")
	must("CreateGroup", err)
	must("AddMember", e.svc.AddMember(ctx, asRoot, "team", directory.MemberAdd{Username: "bob"}))
	_, err = e.svc.RemoveMember(ctx, asRoot, "team", "bob")
	must("RemoveMember", err)
	setRule(t, store, "milan", `city = "Milan"`)
	evaluate(t, e, now)
	must("CreateField", e.svc.CreateField(ctx, asRoot, directory.Field{Name: "dept", Label: "Dept", Kind: directory.FieldKindText}))
	must("DeleteField", e.svc.DeleteField(ctx, asRoot, "dept", "dept"))
	_, err = e.svc.SetPassword(ctx, asRoot, "carol", "", true, "")
	must("SetPassword", err)
	_, err = e.svc.DeleteGroup(ctx, asRoot, "team", "team")
	must("DeleteGroup", err)
	_, err = e.svc.DeleteUser(ctx, asRoot, "zed", "zed")
	must("DeleteUser", err)
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.writes < 10 {
		t.Fatalf("only %d LLDAP writes seen", w.writes)
	}
	if len(w.outside) != 0 {
		t.Fatalf("LLDAP writes outside a mutation (never dropping the shared read): %v", w.outside)
	}
}
