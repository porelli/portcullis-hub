package hub

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/aigate"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/publish"
)

// Directory changes made straight in LLDAP fire no Hub trigger: the
// directory sync loop's resync check must bring the gate's populations
// in step within one tick (contract §15.4 "Directory changes outside the
// Hub").

const (
	resyncTick     = 20 * time.Millisecond
	resyncGiteaURL = "https://gitea.example.com/mcp"
	resyncAllURL   = "https://mcp.example.com/mcp"
)

// withResyncTick shortens gateResyncInterval for one test.
func withResyncTick(t *testing.T) {
	t.Helper()
	old := gateResyncInterval
	gateResyncInterval = resyncTick
	t.Cleanup(func() { gateResyncInterval = old })
}

// runDirSync runs RunDirectorySync until the test ends.
func runDirSync(t *testing.T, h *Hub) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { h.RunDirectorySync(ctx); close(done) }()
	t.Cleanup(func() { cancel(); <-done })
}

func (g *gateFixture) gateBytes(t *testing.T) []byte {
	t.Helper()
	b, _ := os.ReadFile(filepath.Join(g.data, aigate.GateFileName))
	return b
}

// population is url's population in the gate file on disk (nil: no file
// or no such resource).
func (g *gateFixture) population(t *testing.T, url string) []string {
	t.Helper()
	b := g.gateBytes(t)
	if b == nil {
		return nil
	}
	f, err := aigate.DecodeFile(b)
	if err != nil {
		t.Fatalf("gate file: %v", err)
	}
	if r := resourceByURL(f, url); r != nil {
		return r.Population
	}
	return nil
}

// waitFor polls ok for at most d.
func waitFor(t *testing.T, d time.Duration, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(d)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out after %s waiting for %s", d, what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// directoryCalls is how many times the fake directory was read.
func (g *gateFixture) directoryCalls() int {
	var n int
	g.people.set(func(p *fakePeople) { n = p.calls })
	return n
}

// withinTicks: a change must reach the gate within one tick; a few more
// are allowed for a loaded race-detector run (a policy write is slow
// under -race).
const withinTicks = 150 * resyncTick

func TestGateResyncFollowsDirectoryBehindHub(t *testing.T) {
	withResyncTick(t)
	g := newGateFixture(t, nil)
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice", "bob"})
	})

	t.Run("removal", func(t *testing.T) {
		g.people.removeMember("users_gitea", "bob")
		waitFor(t, withinTicks, "bob out of gitea's population", func() bool {
			return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice"})
		})
	})
	t.Run("deletion", func(t *testing.T) {
		g.people.addGroup("users_gitea", "bob")
		waitFor(t, withinTicks, "bob back in gitea's population", func() bool {
			return slices.Contains(g.population(t, resyncGiteaURL), "bob")
		})
		g.people.deleteUser("bob")
		waitFor(t, withinTicks, "bob out of every population", func() bool {
			return !slices.Contains(g.population(t, resyncGiteaURL), "bob") &&
				!slices.Contains(g.population(t, resyncAllURL), "bob")
		})
		// The name created again: a new account in no group is only in
		// the everyone population, never in gitea's from a stale entry.
		g.people.createUser("bob")
		waitFor(t, withinTicks, "the new bob in the aggregate population", func() bool {
			return slices.Contains(g.population(t, resyncAllURL), "bob")
		})
		if slices.Contains(g.population(t, resyncGiteaURL), "bob") {
			t.Errorf("the re-created bob is in gitea's population: %v", g.population(t, resyncGiteaURL))
		}
	})
	t.Run("addition", func(t *testing.T) {
		g.people.addGroup("users_gitea", "carol")
		waitFor(t, withinTicks, "carol in gitea's population", func() bool {
			return slices.Contains(g.population(t, resyncGiteaURL), "carol")
		})
	})
}

// An unchanged directory is read at every tick but nothing is written:
// neither the gate file nor the policy file is replaced.
func TestGateResyncUnchangedNoRewrite(t *testing.T) {
	withResyncTick(t)
	g := newGateFixture(t, nil)
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool { return g.population(t, resyncGiteaURL) != nil })
	// The start-up write and the reconcile it kicks have settled.
	g.h.policyWriteMu.Lock()
	g.h.policyWriteMu.Unlock()
	gatePath := filepath.Join(g.data, aigate.GateFileName)
	gate0, err := os.Stat(gatePath)
	if err != nil {
		t.Fatal(err)
	}
	pol0, err := os.Stat(g.h.policyPath())
	if err != nil {
		t.Fatal(err)
	}
	n := g.directoryCalls()
	waitFor(t, 5*time.Second, "five resync checks", func() bool { return g.directoryCalls() >= n+5 })
	gate1, err1 := os.Stat(gatePath)
	pol1, err2 := os.Stat(g.h.policyPath())
	if err1 != nil || err2 != nil || !os.SameFile(gate0, gate1) || !os.SameFile(pol0, pol1) {
		t.Errorf("an unchanged directory rewrote the files (gate same %v, policy same %v)", os.SameFile(gate0, gate1), os.SameFile(pol0, pol1))
	}
}

// A policy write whose gate file has the published bytes doesn't replace
// the file (no ConfigMap update, no watcher reload).
func TestGateFileIdenticalBytesNotRewritten(t *testing.T) {
	g := newGateFixture(t, nil)
	if err := g.h.WritePolicy(); err != nil {
		t.Fatal(err)
	}
	gatePath := filepath.Join(g.data, aigate.GateFileName)
	st0, err := os.Stat(gatePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := g.h.WritePolicy(); err != nil {
		t.Fatal(err)
	}
	st1, err := os.Stat(gatePath)
	if err != nil || !os.SameFile(st0, st1) {
		t.Errorf("identical bytes were written again (%v)", err)
	}
	// Another mode is put right by the next write; so is a change.
	if err := os.Chmod(gatePath, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := g.h.WritePolicy(); err != nil {
		t.Fatal(err)
	}
	st2, err := os.Stat(gatePath)
	if err != nil || st2.Mode().Perm() != aigate.FileMode {
		t.Errorf("mode %v not restored (%v)", st2.Mode().Perm(), err)
	}
	g.people.removeMember("users_gitea", "bob")
	if err := g.h.WritePolicy(); err != nil {
		t.Fatal(err)
	}
	if got := g.population(t, resyncGiteaURL); !slices.Equal(got, []string{"alice"}) {
		t.Errorf("after a change: %v", got)
	}
}

// A directory that can't be read never widens the published file: while
// it fails, the file stays byte for byte as published (carol, added
// meanwhile, isn't admitted; bob, removed, stays — he was already
// enforced, and the file narrows when the directory is back).
func TestGateResyncDirectoryDownNoWiden(t *testing.T) {
	withResyncTick(t)
	g := newGateFixture(t, nil)
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice", "bob"})
	})
	g.h.policyWriteMu.Lock()
	g.h.policyWriteMu.Unlock()
	before := g.gateBytes(t)
	g.people.set(func(p *fakePeople) { p.err = &directory.Error{Status: 502, Msg: "unreachable"} })
	g.people.addGroup("users_gitea", "carol")
	g.people.removeMember("users_gitea", "bob")
	n := g.directoryCalls()
	waitFor(t, 5*time.Second, "five failed checks", func() bool { return g.directoryCalls() >= n+5 })
	g.h.policyWriteMu.Lock()
	after := g.gateBytes(t)
	g.h.policyWriteMu.Unlock()
	if !bytes.Equal(before, after) {
		t.Errorf("the gate file changed while the directory failed: %v", g.population(t, resyncGiteaURL))
	}
	g.people.set(func(p *fakePeople) { p.err = nil })
	waitFor(t, withinTicks, "the directory's populations after recovery", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice", "carol"})
	})
}

// The check sees a change but the write's own read fails: the file keeps
// the last populations (never one it couldn't compute), the write is
// marked stale for its retry, and checks stop reading meanwhile.
func TestGateResyncWriteReadFailsKeepsFile(t *testing.T) {
	withResyncTick(t)
	g := newGateFixture(t, nil)
	var reads, failFrom atomic.Int64
	failFrom.Store(-1)
	g.h.SetDirectory(func(ctx context.Context) (DirectorySnapshot, error) {
		n := reads.Add(1)
		if f := failFrom.Load(); f >= 0 && n >= f {
			return DirectorySnapshot{}, errors.New("unreachable")
		}
		m, err := g.people.Membership(ctx, time.Now().UTC())
		if err != nil {
			return DirectorySnapshot{}, err
		}
		return DirectorySnapshot{Membership: m}, nil
	}, nil)
	// No kick queued from the set-up: after the start write the only
	// directory reads are the resync checks'.
	select {
	case <-g.h.dirKick:
	default:
	}
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice", "bob"})
	})
	waitFor(t, 5*time.Second, "the start write recorded", func() bool { return g.h.gateBuiltFrom.Load() != nil })
	g.h.policyWriteMu.Lock()
	if len(g.h.dirKick) != 0 {
		t.Fatal("a policy write is queued")
	}
	before := g.gateBytes(t)
	// The next read (a check) sees carol; every read after it fails.
	g.people.addGroup("users_gitea", "carol")
	failFrom.Store(reads.Load() + 2)
	g.h.policyWriteMu.Unlock()
	waitFor(t, 5*time.Second, "the stale write", func() bool { return g.h.gateStale.Load() })
	g.h.policyWriteMu.Lock()
	after := g.gateBytes(t)
	g.h.policyWriteMu.Unlock()
	if !bytes.Equal(before, after) {
		t.Errorf("the gate file changed though the write's read failed: %v", g.population(t, resyncGiteaURL))
	}
	n := reads.Load()
	time.Sleep(10 * resyncTick)
	if d := reads.Load() - n; d != 0 {
		t.Errorf("checks read the directory %d times while the stale retry is pending", d)
	}
}

// A name deleted and created again within one tick, back in the same
// groups: only the account uuid differs, and that alone is a change — a
// policy write runs (the gate file's bytes may be the same; the policy
// file is rewritten and the new membership recorded).
func TestGateResyncUUIDOnlyChange(t *testing.T) {
	withResyncTick(t)
	g := newGateFixture(t, nil)
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool { return g.h.gateBuiltFrom.Load() != nil })
	g.h.policyWriteMu.Lock()
	first := *g.h.gateBuiltFrom.Load()
	pol0, err := os.Stat(g.h.policyPath())
	g.h.policyWriteMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	g.people.set(func(p *fakePeople) {
		if p.uuids == nil {
			p.uuids = map[string]string{}
		}
		p.uuids["bob"] = "uuid-bob-recreated"
	})
	waitFor(t, withinTicks, "a write for the new account", func() bool {
		g.h.policyWriteMu.Lock()
		defer g.h.policyWriteMu.Unlock()
		pol1, err := os.Stat(g.h.policyPath())
		fp := g.h.gateBuiltFrom.Load()
		return err == nil && !os.SameFile(pol0, pol1) && fp != nil && *fp != first
	})
}

// After a publish that failed (on Kubernetes an update that errored may
// still have reached the object), equal bytes on disk aren't trusted: the
// next write publishes again.
func TestPublishIfChangedAfterFailedPublish(t *testing.T) {
	g := newGateFixture(t, nil)
	if err := g.h.WritePolicy(); err != nil {
		t.Fatal(err)
	}
	gatePath := filepath.Join(g.data, aigate.GateFileName)
	data := mustRead(t, gatePath)
	fs, ok := g.h.pub.Sink.(publish.FileSink)
	if !ok {
		t.Fatalf("sink %T", g.h.pub.Sink)
	}
	dir := fs.Dirs[publish.MCPGate]
	fs.Dirs[publish.MCPGate] = filepath.Join(g.data, "missing", "dir")
	other := append(bytes.TrimRight(slices.Clone(data), "\n"), ' ', '\n')
	if err := g.h.publishIfChanged(publish.MCPGate, other, aigate.FileMode); err == nil {
		t.Fatal("the publish into a missing directory succeeded")
	}
	fs.Dirs[publish.MCPGate] = dir
	st0, err := os.Stat(gatePath)
	if err != nil {
		t.Fatal(err)
	}
	if err := g.h.publishIfChanged(publish.MCPGate, data, aigate.FileMode); err != nil {
		t.Fatal(err)
	}
	st1, err := os.Stat(gatePath)
	if err != nil || os.SameFile(st0, st1) {
		t.Errorf("equal bytes after a failed publish weren't published again (%v)", err)
	}
	// Published with success now: the next equal write is skipped.
	if err := g.h.publishIfChanged(publish.MCPGate, data, aigate.FileMode); err != nil {
		t.Fatal(err)
	}
	if st2, err := os.Stat(gatePath); err != nil || !os.SameFile(st1, st2) {
		t.Errorf("equal bytes after a successful publish were written again (%v)", err)
	}
}
