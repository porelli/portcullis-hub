package hub

import (
	"context"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/nodeadm"
	"github.com/portcullis/hub/internal/nodeagent"
	"github.com/portcullis/hub/internal/state"
)

// fourPublic: n1, n3 at main and e1, e3 at edge, all public: every pair
// direct, every endpoint confirmable from the other site.
func fourPublic() []nodeadm.Node {
	return []nodeadm.Node{
		siteNode("n1", "server", "main", "10.215.0.1", "192.0.2.1", "203.0.113.1"),
		siteNode("n3", "server", "main", "10.215.0.3", "192.0.2.3", "203.0.113.3"),
		siteNode("e1", "server", "edge", "10.215.0.5", "198.18.0.5", "203.0.113.5"),
		siteNode("e3", "agent", "edge", "10.215.0.7", "198.18.0.7", "203.0.113.7"),
	}
}

func (cf *clusterFixture) setSilent(a, b string, on bool) {
	cf.na.mu.Lock()
	defer cf.na.mu.Unlock()
	if cf.na.silent == nil {
		cf.na.silent = map[string]bool{}
	}
	cf.na.silent[relayKey(a, b)] = on
}

func (cf *clusterFixture) relayRec(a, b string) (state.MeshRelay, bool) {
	cf.h.mu.RLock()
	defer cf.h.mu.RUnlock()
	r, ok := cf.h.st.MeshRelays[relayKey(a, b)]
	return r, ok
}

// pushN runs n mesh rounds.
func pushN(t *testing.T, cf *clusterFixture, n int) {
	t.Helper()
	for i := 0; i < n; i++ {
		if err := cf.h.pushMesh(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
}

// pairWire: how a's pushed plan reaches b ("direct", "via:<g>", "").
func pairWire(cf *clusterFixture, a, b, bIP string) string {
	p, _ := cf.na.meshOf(a)
	return heldMode(p, b, bIP)
}

// assertPair: both pushed plans of a ↔ b are mode, and a relay forwards.
func assertPair(t *testing.T, cf *clusterFixture, a, aIP, b, bIP, mode string) {
	t.Helper()
	if ab, ba := pairWire(cf, a, b, bIP), pairWire(cf, b, a, aIP); ab != mode || ba != mode {
		t.Fatalf("%s → %s %q, %s → %s %q, want %q both ways", a, b, ab, b, a, ba, mode)
	}
	if len(mode) > 4 && mode[:4] == "via:" {
		if p, _ := cf.na.meshOf(mode[4:]); !p.Forward {
			t.Fatalf("the relay %s doesn't forward", mode[4:])
		}
	}
}

// TestMeshRelaySilentPair (relay B): n3 ↔ e1's direct path drops
// everything while both answer e3 and n1: not before it was held direct
// and silent for 3 min; then both plans go through e3 (the lowest id of
// the common reachable nodes), which forwards. 30 min later the direct
// path is tried again; still silent, relayed again for 60 min (back-off);
// once it answers, the record goes and the pair stays direct.
func TestMeshRelaySilentPair(t *testing.T) {
	cf := newClusterFixture(t, fourPublic()...)
	advance := fakeClockHub(cf)
	confirmAll(t, cf, "n1", "n3", "e1", "e3")
	cf.setSilent("n3", "e1", true)
	pushN(t, cf, 2)
	advance(MeshPairSilent - 10*time.Second)
	pushN(t, cf, 1)
	if _, ok := cf.relayRec("n3", "e1"); ok {
		t.Fatal("relayed before the pair was silent for 3 min")
	}
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "direct")
	advance(20 * time.Second)
	pushN(t, cf, 1)
	r, ok := cf.relayRec("n3", "e1")
	if !ok || r.Via != "e3" || r.Trial || r.BackoffMin != 30 || !r.RetryAt.Equal(r.Since.Add(MeshRelayRetry)) {
		t.Fatalf("record %+v %v", r, ok)
	}
	pushN(t, cf, 1)
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "via:e3")
	// Other pairs untouched.
	assertPair(t, cf, "n1", "10.215.0.1/32", "e1", "10.215.0.5/32", "direct")
	assertPair(t, cf, "n3", "10.215.0.3/32", "e3", "10.215.0.7/32", "direct")
	// The retry: direct again, judged afresh (3 min held), relayed again
	// for twice as long.
	advance(MeshRelayRetry)
	pushN(t, cf, 2)
	if r, _ := cf.relayRec("n3", "e1"); !r.Trial {
		t.Fatalf("no trial at the retry: %+v", r)
	}
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "direct")
	advance(MeshPairSilent + time.Second)
	pushN(t, cf, 2)
	r, _ = cf.relayRec("n3", "e1")
	if r.Trial || r.Via != "e3" || r.BackoffMin != 60 || !r.RetryAt.Equal(r.Since.Add(60*time.Minute)) {
		t.Fatalf("relayed again: %+v", r)
	}
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "via:e3")
	// It answers again: at the next retry the direct path holds.
	cf.setSilent("n3", "e1", false)
	advance(30 * time.Minute)
	pushN(t, cf, 2)
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "via:e3")
	advance(30 * time.Minute)
	pushN(t, cf, 3)
	if r, ok := cf.relayRec("n3", "e1"); ok {
		t.Fatalf("the record stayed: %+v", r)
	}
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "direct")
	advance(MeshPairSilent + time.Minute)
	pushN(t, cf, 2)
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "direct")
}

// TestMeshRelayBackoffCapped: the back-off doubles up to 4 h.
func TestMeshRelayBackoffCapped(t *testing.T) {
	cf := newClusterFixture(t, fourPublic()...)
	advance := fakeClockHub(cf)
	confirmAll(t, cf, "n1", "n3", "e1", "e3")
	cf.setSilent("n3", "e1", true)
	pushN(t, cf, 1)
	advance(MeshPairSilent + time.Second)
	pushN(t, cf, 1)
	for _, want := range []int{60, 120, 240, 240} {
		r, _ := cf.relayRec("n3", "e1")
		advance(time.Duration(r.BackoffMin) * time.Minute)
		pushN(t, cf, 2)
		advance(MeshPairSilent + time.Second)
		pushN(t, cf, 2)
		if r, _ := cf.relayRec("n3", "e1"); r.Trial || r.BackoffMin != want {
			t.Fatalf("want %d min: %+v", want, r)
		}
	}
}

// TestMeshRelayNeedsEvidence: no relay without a common node both hold a
// fresh handshake with, when one side's nodeagent doesn't answer (no
// evidence), or in a single-site mesh.
func TestMeshRelayNeedsEvidence(t *testing.T) {
	t.Run("no common fresh node", func(t *testing.T) {
		cf := newClusterFixture(t, fourPublic()...)
		advance := fakeClockHub(cf)
		confirmAll(t, cf, "n1", "n3", "e1", "e3")
		cf.setSilent("n3", "e1", true)
		cf.setSilent("e1", "n1", true) // e1 answers neither n1 …
		cf.setSilent("n3", "e3", true) // … and n3 not e3
		pushN(t, cf, 1)
		advance(MeshPairSilent + time.Second)
		pushN(t, cf, 2)
		if r, ok := cf.relayRec("n3", "e1"); ok {
			t.Fatalf("relayed through %+v", r)
		}
		assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "direct")
	})
	t.Run("one side silent to the Hub", func(t *testing.T) {
		cf := newClusterFixture(t, fourPublic()...)
		advance := fakeClockHub(cf)
		confirmAll(t, cf, "n1", "n3", "e1", "e3")
		cf.setSilent("n3", "e1", true)
		pushN(t, cf, 1)
		cf.na.setRefuse("health:e1", context.DeadlineExceeded)
		advance(MeshPairSilent + time.Second)
		pushN(t, cf, 2)
		if r, ok := cf.relayRec("n3", "e1"); ok {
			t.Fatalf("relayed on one side's word: %+v", r)
		}
	})
	t.Run("one handshake fresh", func(t *testing.T) {
		cf := newClusterFixture(t, fourPublic()...)
		advance := fakeClockHub(cf)
		confirmAll(t, cf, "n1", "n3", "e1", "e3")
		pushN(t, cf, 1)
		cf.na.mu.Lock()
		cf.na.claims = map[string]map[string]string{"e1": {}} // e1 sees n3 fresh: not silent both ways
		cf.na.mu.Unlock()
		cf.setSilent("n3", "e1", true)
		cf.na.mu.Lock()
		cf.na.claims["e1"]["n3"] = "203.0.113.3:51830"
		cf.na.mu.Unlock()
		advance(MeshPairSilent + time.Second)
		pushN(t, cf, 2)
		if r, ok := cf.relayRec("n3", "e1"); ok {
			t.Fatalf("relayed with e1 holding a fresh handshake: %+v", r)
		}
	})
	t.Run("one site", func(t *testing.T) {
		cf := newClusterFixture(t,
			siteNode("n1", "server", "main", "10.215.0.1", "192.0.2.1", "203.0.113.1"),
			siteNode("n2", "server", "main", "10.215.0.2", "192.0.2.2", "203.0.113.2"),
			siteNode("n3", "server", "main", "10.215.0.3", "192.0.2.3", "203.0.113.3"))
		advance := fakeClockHub(cf)
		pushN(t, cf, 2)
		cf.setSilent("n2", "n3", true)
		advance(MeshPairSilent + time.Second)
		pushN(t, cf, 2)
		if r, ok := cf.relayRec("n2", "n3"); ok {
			t.Fatalf("a same-site pair relayed: %+v", r)
		}
	})
}

// TestMeshRelayLost: a relay whose path through via goes silent is given
// up for the direct path at once (no waiting out the retry).
func TestMeshRelayLost(t *testing.T) {
	cf := newClusterFixture(t, fourPublic()...)
	advance := fakeClockHub(cf)
	confirmAll(t, cf, "n1", "n3", "e1", "e3")
	cf.setSilent("n3", "e1", true)
	pushN(t, cf, 1)
	advance(MeshPairSilent + time.Second)
	pushN(t, cf, 2)
	if r, _ := cf.relayRec("n3", "e1"); r.Via != "e3" {
		t.Fatalf("%+v", r)
	}
	cf.setSilent("e1", "e3", true)
	advance(MeshPairSilent + time.Second)
	pushN(t, cf, 2)
	if r, _ := cf.relayRec("n3", "e1"); !r.Trial {
		t.Fatalf("the silent relay kept: %+v", r)
	}
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "direct")
	// Still silent direct: relayed again, through n1 now (e3 no longer
	// answers e1).
	advance(MeshPairSilent + time.Second)
	pushN(t, cf, 2)
	if r, _ := cf.relayRec("n3", "e1"); r.Trial || r.Via != "n1" || r.BackoffMin != 60 {
		t.Fatalf("%+v", r)
	}
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "via:n1")
}

// TestMeshRelayPersisted: a Hub restart (or a new leader) keeps the relay
// in the plan; a removed node's relays go.
func TestMeshRelayPersisted(t *testing.T) {
	cf := newClusterFixture(t, fourPublic()...)
	advance := fakeClockHub(cf)
	confirmAll(t, cf, "n1", "n3", "e1", "e3")
	cf.setSilent("n3", "e1", true)
	pushN(t, cf, 1)
	advance(MeshPairSilent + time.Second)
	pushN(t, cf, 2)
	cf.h.cl.ms = meshState{allowDoc: true} // a restart
	pushN(t, cf, 1)
	assertPair(t, cf, "n3", "10.215.0.3/32", "e1", "10.215.0.5/32", "via:e3")
	cf.na.mu.Lock()
	var keep []nodeadm.Node
	for _, n := range cf.na.snap.Nodes {
		if n.Name != "e1" {
			keep = append(keep, n)
		}
	}
	cf.na.snap.Nodes = keep
	cf.na.mu.Unlock()
	pushN(t, cf, 2)
	if r, ok := cf.relayRec("n3", "e1"); ok {
		t.Fatalf("a removed node's relay kept: %+v", r)
	}
	_ = nodeagent.MeshPlan{}
}

// TestMeshRelayNotWhileOffered: a node whose endpoint is being judged
// (offered: it waits to be dialled) gives no relay verdict for its pairs.
func TestMeshRelayNotWhileOffered(t *testing.T) {
	cf := newClusterFixture(t, fourPublic()...)
	advance := fakeClockHub(cf)
	confirmAll(t, cf, "n1", "n3", "e1", "e3")
	cf.setSilent("n3", "e1", true)
	pushN(t, cf, 1)
	advance(MeshPairSilent + time.Second)
	cf.closeEndpoint("203.0.113.3:51830")
	cf.h.mu.Lock()
	r := cf.h.st.Mesh["n3"]
	r.Reach, r.OfferedAt, r.Recheck = state.ReachOffered, cf.h.now().UTC(), false
	cf.h.st.Mesh["n3"] = r
	cf.h.mu.Unlock()
	pushN(t, cf, 1)
	if r, ok := cf.relayRec("n3", "e1"); ok {
		t.Fatalf("relayed while n3 is offered: %+v", r)
	}
}

// TestMeshRelayTrialKeptAcrossRestart: a trial's record (its back-off) is
// kept across a Hub restart, before the new Hub holds any plan.
func TestMeshRelayTrialKeptAcrossRestart(t *testing.T) {
	cf := newClusterFixture(t, fourPublic()...)
	advance := fakeClockHub(cf)
	confirmAll(t, cf, "n1", "n3", "e1", "e3")
	cf.setSilent("n3", "e1", true)
	pushN(t, cf, 1)
	advance(MeshPairSilent + time.Second)
	pushN(t, cf, 1)
	advance(MeshRelayRetry)
	pushN(t, cf, 1)
	if r, _ := cf.relayRec("n3", "e1"); !r.Trial {
		t.Fatalf("%+v", r)
	}
	advance(10 * time.Minute)
	cf.h.cl.ms = meshState{allowDoc: true} // a restart: no plan held yet
	cf.na.setRefuse("health:e1", context.DeadlineExceeded)
	pushN(t, cf, 1)
	if r, ok := cf.relayRec("n3", "e1"); !ok || r.BackoffMin != 30 {
		t.Fatalf("the trial's record lost at a restart: %+v %v", r, ok)
	}
}
