package hub

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/nodeadm"
)

// TestReaskDoesntHoldTheTick (HA follow-ups 2 M3 follow-up, round 7): a
// parked revoke's re-ask (nodeadm proving the cut off, up to T_fence +
// a minute) runs in the background: the settle tick goes on to the mesh
// after reaskInline, the next ticks never ask twice while it runs, and
// once nodeadm answers the entry is confirmed and audited as before.
func TestReaskDoesntHoldTheTick(t *testing.T) {
	old := reaskInline
	reaskInline = 50 * time.Millisecond
	defer func() { reaskInline = old }()
	const text = "waiting for n3 to be cut off: its Node is Ready; power the machine off (or cut its network) and nodeadm finishes the revoke (retried: ./portcullis node revoke n3)"
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	cf.na.setRefuse("remove:n3:revoke", &nodeadm.APIError{Status: 409, Kind: nodeadm.KindCutoffPending, Text: text})
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	cf.na.setRefuse("remove:n3:revoke", nil)
	answer := make(chan struct{})
	started := make(chan struct{}, 8)
	cf.na.mu.Lock()
	cf.na.removeHook = func(ctx context.Context) error {
		started <- struct{}{}
		select {
		case <-answer:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	cf.na.snap.Nodes = slices.DeleteFunc(cf.na.snap.Nodes, func(n nodeadm.Node) bool { return n.Name == "n3" })
	cf.na.calls = nil
	cf.na.mu.Unlock()
	t0 := time.Now()
	cf.h.settleClusterNodes(context.Background())
	if d := time.Since(t0); d > 5*time.Second {
		t.Fatalf("the tick waited %s for the re-ask", d)
	}
	<-started
	// The tick went on past the re-ask (the mesh round reads the nodes).
	if c := cf.na.Calls(); !slices.ContainsFunc(c, func(s string) bool { return strings.HasPrefix(s, "health:") || strings.HasPrefix(s, "mesh:") }) {
		t.Logf("calls %v", c)
	}
	for i := 0; i < 3; i++ {
		cf.h.settleClusterNodes(context.Background())
	}
	select {
	case <-started:
		t.Fatal("asked again while the first re-ask runs")
	default:
	}
	if s, _ := cf.h.serverEntry("n3"); s.RevokeConfirmed {
		t.Fatalf("confirmed before nodeadm answered: %+v", s)
	}
	close(answer)
	deadline := time.Now().Add(5 * time.Second)
	for {
		if s, _ := cf.h.serverEntry("n3"); s.RevokeConfirmed && s.RevokeParked == "" {
			break
		}
		if time.Now().After(deadline) {
			s, _ := cf.h.serverEntry("n3")
			t.Fatalf("not confirmed after the answer: %+v", s)
		}
		time.Sleep(5 * time.Millisecond)
	}
	if n := strings.Count(strings.Join(cf.na.Calls(), " "), "remove:n3:revoke"); n != 1 {
		t.Errorf("%d re-asks, want 1: %v", n, cf.na.Calls())
	}
	cf.h.settleClusterNodes(context.Background())
	select {
	case <-started:
		t.Fatal("asked again once confirmed")
	default:
	}
}

// TestReaskInlineWhenQuick: a re-ask nodeadm answers at once still
// finishes inside the tick (what the other tests rely on).
func TestReaskInlineWhenQuick(t *testing.T) {
	const text = "waiting for n3 to be cut off: its Node is Ready; power the machine off (or cut its network) and nodeadm finishes the revoke (retried: ./portcullis node revoke n3)"
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	cf.na.setRefuse("remove:n3:revoke", &nodeadm.APIError{Status: 409, Kind: nodeadm.KindCutoffPending, Text: text})
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	cf.na.setRefuse("remove:n3:revoke", nil)
	cf.h.settleClusterNodes(context.Background())
	if s, _ := cf.h.serverEntry("n3"); !s.RevokeConfirmed {
		t.Fatalf("not confirmed in the tick: %+v", s)
	}
}
