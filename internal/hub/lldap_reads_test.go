package hub

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/aigate"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/lldap/lldaptest"
)

// LLDAP's load (2026-12-30): the VPN loop reads nothing without devices
// (fix 1) and only the VPN users group with them (fix 2); whole-directory
// reads are shared for 5 s (fix 4) and the gate's population resync
// rides on that (≤ 10 s for an edit made straight in LLDAP).

// vpnDirectory wires a real directory service over a fake LLDAP into v:
// alice and bob in vpn_users, the VPN users group. Edits the test makes
// on the fake are behind the Hub's back (no OnEdit): they reach the Hub
// as they would in production.
func vpnDirectory(t *testing.T, v *vpnFixture) (*directory.Service, *lldaptest.Server) {
	t.Helper()
	ll := lldaptest.New(t, "portcullis-hub", "service-password-0123456789")
	ll.AddUser("root", "root@example.org", "Root", "rootpass-123456", "lldap_admin")
	ll.AddUser("alice", "alice@example.org", "Alice", "")
	ll.AddUser("bob", "bob@example.org", "Bob", "")
	ll.AddGroup("vpn_users", "alice", "bob")
	credDir := t.TempDir()
	os.WriteFile(filepath.Join(credDir, "username"), []byte("portcullis-hub\n"), 0o600)
	os.WriteFile(filepath.Join(credDir, "password"), []byte("service-password-0123456789\n"), 0o600)
	dir := &directory.Service{
		LLDAP: lldap.New(ll.HTTP.URL, ll.LDAPURL(), ll.BaseDN, credDir),
		Audit: &directory.AuditLog{Path: filepath.Join(t.TempDir(), "audit.jsonl")},
		Apps:  v.h.DirectoryApps,
	}
	v.h.SetPeople(dir)
	v.h.mu.Lock()
	v.h.st.VPN.UsersGroup = "vpn_users"
	v.h.mu.Unlock()
	return dir, ll
}

// readsSince is the fake's reads of each kind since before.
func readsSince(ll *lldaptest.Server, before map[string]int) map[string]int {
	out := map[string]int{}
	for k, n := range ll.Reads() {
		if d := n - before[k]; d != 0 {
			out[k] = d
		}
	}
	return out
}

func wholeReads(r map[string]int) int { return r["users"] + r["groups"] }

func vpnDeviceUsers(t *testing.T, v *vpnFixture) []string {
	t.Helper()
	var out []string
	for _, d := range v.doc(t).Devices {
		out = append(out, d.User)
	}
	slices.Sort(out)
	return out
}

// Fix 1: no device of any kind — nothing to cut off — and the VPN loop
// (the tick's publish, the expiry pass) reads nothing at all.
func TestVPNLoopNoDevicesNoRead(t *testing.T) {
	v := newDeviceFixture(t, nil)
	_, ll := vpnDirectory(t, v)
	ctx := context.Background()
	before := ll.Reads()
	for range 12 { // a minute of ticks
		v.h.vpnTick(ctx)
		v.h.Wait()
		v.h.vpnExpireOnce(ctx)
	}
	if r := readsSince(ll, before); len(r) != 0 {
		t.Fatalf("GraphQL reads with no VPN device: %v, want none", r)
	}
	// The fake directory: no Membership, no group read either.
	p := newFakePeople("alice")
	v.h.SetPeople(p)
	for range 3 {
		v.h.vpnTick(ctx)
		v.h.Wait()
		v.h.vpnExpireOnce(ctx)
	}
	if p.calls != 0 || p.groupCalls != 0 {
		t.Fatalf("directory reads with no VPN device: %d whole, %d group", p.calls, p.groupCalls)
	}
}

// Fix 1: with no device the owner snapshot is empty (never stale, never
// "everyone"): a device that appears without a read of its own is left
// out until the next publish reads.
func TestVPNNoDevicesSnapshotIsEmpty(t *testing.T) {
	v := newDeviceFixture(t, nil)
	vpnDirectory(t, v)
	ctx := context.Background()
	v.h.TriggerVPNPublish()
	v.h.Wait()
	v.h.vpnrt.mu.Lock()
	m := v.h.vpnrt.members
	v.h.vpnrt.mu.Unlock()
	if m == nil || len(m.Users) != 0 {
		t.Fatalf("owner snapshot with no devices = %+v, want empty", m)
	}
	if _, err := v.h.AddVPNDevice(ctx, "alice", "laptop", keyOf(2), okProof); err != nil {
		t.Fatal(err)
	}
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice"}) {
		t.Fatalf("devices = %v, want alice's", got)
	}
}

// Fix 2: with devices each publish reads the VPN users group only, an
// edit made straight in LLDAP is cut off at the next publish (one tick,
// 5 s) even while a recent whole read is shared, and the expiry pass
// revokes it from the same narrow reads.
func TestVPNPublishReadsOnlyTheGroup(t *testing.T) {
	v := newDeviceFixture(t, nil)
	dir, ll := vpnDirectory(t, v)
	ctx := context.Background()
	for i, u := range []string{"alice", "bob"} {
		if _, err := v.h.AddVPNDevice(ctx, u, "laptop", keyOf(byte(2+i)), okProof); err != nil {
			t.Fatal(err)
		}
	}
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice", "bob"}) {
		t.Fatalf("devices = %v", got)
	}
	before := ll.Reads()
	for range 12 { // a minute of ticks
		v.h.vpnTick(ctx)
		v.h.Wait()
	}
	if r := readsSince(ll, before); r["group"] != 12 || wholeReads(r) != 0 {
		t.Fatalf("a minute of VPN ticks read %v, want 12 group reads and no whole-directory read", r)
	}
	// A whole read is kept (shared for 5 s); bob leaves the group in
	// LLDAP's own UI: the next publish cuts him off all the same.
	if _, err := dir.Membership(ctx, time.Now()); err != nil {
		t.Fatal(err)
	}
	ll.RemoveMember("vpn_users", "bob")
	v.h.TriggerVPNPublish()
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice"}) {
		t.Fatalf("devices after bob's removal outside the Hub = %v, want alice's only", got)
	}
	before = ll.Reads()
	v.h.vpnExpireOnce(ctx)
	if n := len(v.h.VPNDevices(ctx, "bob")); n != 0 {
		t.Fatalf("bob still has %d devices after the expiry pass", n)
	}
	if !v.audited("vpn.device_removed", "reason=not a VPN user") {
		t.Error("no vpn.device_removed (not a VPN user)")
	}
	if r := readsSince(ll, before); wholeReads(r) != 0 {
		t.Errorf("the expiry pass read the whole directory: %v", r)
	}
}

// Fix 2: a failed read never widens vpn.json — the last owner snapshot
// stays — and a re-created account (new uuid, back in the group) never
// inherits the old one's devices.
func TestVPNNarrowReadFailClosed(t *testing.T) {
	v := newDeviceFixture(t, nil)
	p := v.people
	p.addGroup("vpn_users", "alice", "bob")
	v.h.mu.Lock()
	v.h.st.VPN.UsersGroup = "vpn_users"
	v.h.mu.Unlock()
	ctx := context.Background()
	for i, u := range []string{"alice", "bob"} {
		if _, err := v.h.AddVPNDevice(ctx, u, "laptop", keyOf(byte(2+i)), okProof); err != nil {
			t.Fatal(err)
		}
	}
	p.removeMember("vpn_users", "bob")
	v.h.TriggerVPNPublish()
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice"}) {
		t.Fatalf("devices = %v", got)
	}
	// The directory fails; bob is back in the group meanwhile: not
	// published until a read succeeds.
	p.set(func(p *fakePeople) { p.err = errors.New("lldap down") })
	p.addGroup("vpn_users", "alice", "bob")
	calls := p.groupCalls
	v.h.TriggerVPNPublish()
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice"}) {
		t.Fatalf("devices while the directory fails = %v, want alice's only (the last snapshot)", got)
	}
	if p.groupCalls == calls {
		t.Fatal("the publish didn't read the group")
	}
	p.set(func(p *fakePeople) { p.err = nil })
	v.h.TriggerVPNPublish()
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice", "bob"}) {
		t.Fatalf("devices once the directory is back = %v", got)
	}

	// Re-created straight in LLDAP, put back in the group: a new uuid.
	v2 := newDeviceFixture(t, nil)
	_, ll := vpnDirectory(t, v2)
	if _, err := v2.h.AddVPNDevice(ctx, "alice", "laptop", keyOf(4), okProof); err != nil {
		t.Fatal(err)
	}
	if got := vpnDeviceUsers(t, v2); !slices.Equal(got, []string{"alice"}) {
		t.Fatalf("devices = %v", got)
	}
	old := ll.UUIDOf("alice")
	if err := v2.h.people.(*directory.Service).LLDAP.DeleteUser(ctx, "alice"); err != nil {
		t.Fatal(err)
	}
	ll.AddUser("alice", "alice@example.org", "Alice", "", "vpn_users")
	if ll.UUIDOf("alice") == old {
		t.Fatal("the fake kept the uuid")
	}
	v2.h.TriggerVPNPublish()
	if got := vpnDeviceUsers(t, v2); len(got) != 0 {
		t.Fatalf("the re-created alice inherited devices: %v", got)
	}
	v2.h.vpnExpireOnce(ctx)
	if n := len(v2.h.VPNDevices(ctx, "alice")); n != 0 || !v2.audited("vpn.device_removed", "reason=account re-created") {
		t.Fatalf("after the expiry pass: %d devices, audited %v", n, v2.audited("vpn.device_removed", "reason=account re-created"))
	}
}

// audited: an audit entry with action whose detail contains want.
func (v *vpnFixture) audited(action, want string) bool {
	v.audit.mu.Lock()
	defer v.audit.mu.Unlock()
	for _, e := range v.audit.entries {
		if e.Action == action && strings.Contains(e.Detail, want) {
			return true
		}
	}
	return false
}

// Fix 4: the resync's bound for an edit made straight in LLDAP is its
// tick plus the shared read's window: ≤ 10 s (60 s before).
func TestGateResyncBound(t *testing.T) {
	if gateResyncInterval+directory.DefaultRecentReadMaxAge > gateResyncBound || gateResyncBound != 10*time.Second {
		t.Fatalf("resync %s + shared read %s > bound %s", gateResyncInterval, directory.DefaultRecentReadMaxAge, gateResyncBound)
	}
}

// wholeOnlyPeople answers the narrow read from a whole one: the VPN loop
// reads the whole directory, as before 2026-12-30.
type wholeOnlyPeople struct{ People }

func (p wholeOnlyPeople) GroupMembership(ctx context.Context, group string, now time.Time) (*directory.Membership, error) {
	m, err := p.Membership(ctx, now)
	if err != nil {
		return nil, err
	}
	return m.Narrowed(group), nil
}

// TestLLDAPReadsPerMinute measures one minute of the Hub's directory
// readers on a fake clock: the VPN tick (5 s), the VPN expiry pass
// (10 s), the gate's population resync (60 s before, 5 s now) and one
// admin tab (an admin API call every 9 s: 7 a minute — with the rest,
// the 26 reads a minute measured on the test server 2026-12-30). Before:
// no shared recent read, the whole directory on every VPN read. Now:
// the 5 s shared read and the VPN users group only. A read here is one
// whole-directory read (ListUsers + ListGroups) or one narrow read.
func TestLLDAPReadsPerMinute(t *testing.T) {
	type result struct{ whole, narrow int }
	run := func(t *testing.T, now, devices bool) result {
		v := newDeviceFixture(t, nil)
		dir, ll := vpnDirectory(t, v)
		ctx := context.Background()
		start := time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)
		clock := start
		dir.Clock = func() time.Time { return clock }
		if devices {
			for i, u := range []string{"alice", "bob"} {
				if _, err := v.h.AddVPNDevice(ctx, u, "laptop", keyOf(byte(2+i)), okProof); err != nil {
					t.Fatal(err)
				}
			}
			v.h.Wait()
		}
		resync := 60 * time.Second
		if now {
			resync = gateResyncInterval
		} else {
			dir.RecentReadMaxAge = -1
			v.h.SetPeople(wholeOnlyPeople{dir})
		}
		before := ll.Reads()
		for ms := 0; ms < 60_000; ms += 100 {
			clock = start.Add(time.Duration(ms) * time.Millisecond)
			at := func(every time.Duration, offset int) bool {
				return (ms-offset) >= 0 && (ms-offset)%int(every.Milliseconds()) == 0
			}
			if at(5*time.Second, 0) {
				v.h.vpnTick(ctx)
				v.h.Wait()
			}
			if at(10*time.Second, 200) {
				v.h.vpnExpireOnce(ctx)
			}
			if at(resync, 100) {
				if _, err := v.h.readGateMembership(ctx); err != nil {
					t.Fatal(err)
				}
			}
			if at(9*time.Second, 300) {
				if _, err := dir.CallerFor(ctx, "root"); err != nil {
					t.Fatal(err)
				}
			}
		}
		r := readsSince(ll, before)
		if r["users"] != r["groups"] {
			t.Fatalf("reads %v: a whole read is one of each", r)
		}
		return result{whole: r["users"], narrow: r["group"] + r["groups-narrow"] + r["users-narrow"]}
	}
	was := run(t, false, true)
	is := run(t, true, true)
	idle := run(t, true, false)
	t.Logf("LLDAP reads a minute (VPN devices, one admin tab): before %d whole; now %d whole + %d narrow (one group)", was.whole, is.whole, is.narrow)
	t.Logf("LLDAP reads a minute (no VPN device, one admin tab): now %d whole + %d narrow", idle.whole, idle.narrow)
	if was.whole != 26 || was.narrow != 0 {
		t.Errorf("before = %+v, want 26 whole reads (12 VPN, 6 expiry, 1 resync, 7 admin)", was)
	}
	// Plain whole reads share any read that began ≤ 5 s ago: at most 12
	// a minute, whatever the callers.
	if is.whole > 12 || is.narrow != 12+6 || idle.narrow != 0 || idle.whole > 12 {
		t.Errorf("now = %+v (devices), %+v (none)", is, idle)
	}
}

// Fix 4 end to end (timings scaled down): the gate's populations follow
// a removal and a deletion made straight in LLDAP through the shared
// recent read, and an unchanged directory writes nothing. A real
// directory over a fake LLDAP replaces the fixture's fake people.
func TestGateResyncThroughSharedRead(t *testing.T) {
	withResyncTick(t)
	g := newGateFixture(t, nil)
	ll := lldaptest.New(t, "portcullis-hub", "service-password-0123456789")
	ll.AddUser("root", "root@example.org", "Root", "rootpass-123456", "lldap_admin")
	for _, u := range []string{"alice", "bob", "carol"} {
		ll.AddUser(u, u+"@example.org", u, "")
	}
	ll.AddGroup("users_gitea", "alice", "bob")
	ll.AddGroup("users_headers", "alice")
	ll.AddGroup("users_native", "alice")
	ll.AddGroup("design", "alice")
	credDir := t.TempDir()
	os.WriteFile(filepath.Join(credDir, "username"), []byte("portcullis-hub\n"), 0o600)
	os.WriteFile(filepath.Join(credDir, "password"), []byte("service-password-0123456789\n"), 0o600)
	dir := &directory.Service{
		LLDAP:            lldap.New(ll.HTTP.URL, ll.LDAPURL(), ll.BaseDN, credDir),
		Audit:            &directory.AuditLog{Path: filepath.Join(t.TempDir(), "audit.jsonl")},
		Apps:             g.h.DirectoryApps,
		RecentReadMaxAge: resyncTick, // the 5 s window, scaled as the tick is
	}
	g.h.SetPeople(dir)
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice", "bob"})
	})
	ll.RemoveMember("users_gitea", "bob")
	waitFor(t, withinTicks, "bob out of gitea's population", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice"})
	})
	if err := dir.LLDAP.DeleteUser(context.Background(), "alice"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, withinTicks, "alice out of every population", func() bool {
		return !slices.Contains(g.population(t, resyncGiteaURL), "alice") && !slices.Contains(g.population(t, resyncAllURL), "alice")
	})
	// Settled: further checks read (shared) but write nothing.
	g.h.policyWriteMu.Lock()
	g.h.policyWriteMu.Unlock()
	gatePath := filepath.Join(g.data, aigate.GateFileName)
	gate0, err := os.Stat(gatePath)
	if err != nil {
		t.Fatal(err)
	}
	n := ll.Reads()["users"]
	waitFor(t, 5*time.Second, "more resync checks", func() bool { return ll.Reads()["users"] >= n+3 })
	if gate1, err := os.Stat(gatePath); err != nil || !os.SameFile(gate0, gate1) {
		t.Errorf("an unchanged directory rewrote the gate file (%v)", err)
	}
}

// No owner snapshot yet (the first read since the start fails): nothing
// is published — a publish without one would let every device through.
func TestVPNNoSnapshotNoPublish(t *testing.T) {
	v := newDeviceFixture(t, nil)
	p := v.people
	p.addGroup("vpn_users", "alice", "bob")
	v.h.mu.Lock()
	v.h.st.VPN.UsersGroup = "vpn_users"
	v.h.mu.Unlock()
	ctx := context.Background()
	for i, u := range []string{"alice", "bob"} {
		if _, err := v.h.AddVPNDevice(ctx, u, "laptop", keyOf(byte(2+i)), okProof); err != nil {
			t.Fatal(err)
		}
	}
	p.removeMember("vpn_users", "bob")
	v.h.TriggerVPNPublish()
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice"}) {
		t.Fatalf("devices = %v", got)
	}
	// As after a restart: no snapshot, and the directory fails.
	v.h.vpnrt.mu.Lock()
	v.h.vpnrt.members = nil
	v.h.vpnrt.mu.Unlock()
	p.set(func(p *fakePeople) { p.err = errors.New("lldap down") })
	v.h.TriggerVPNPublish()
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice"}) {
		t.Fatalf("devices published without an owner snapshot = %v, want alice's only (unchanged)", got)
	}
	p.set(func(p *fakePeople) { p.err = nil })
	v.h.TriggerVPNPublish()
	if got := vpnDeviceUsers(t, v); !slices.Equal(got, []string{"alice"}) {
		t.Fatalf("devices once the directory is back = %v", got)
	}
}
