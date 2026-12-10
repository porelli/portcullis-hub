package hub

import (
	"context"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/state"
)

// TestMeshBlindJudgeKeepsVerdict (ruling R-FU7-REACH, VM run 48231531491):
// main's only public node n1 is judged only by edge's e1. When e1's
// nodeagent doesn't answer the Hub, its silence is no evidence: n1's
// reachable verdict is kept past MeshReachableStale (never offered again,
// never found unreachable), so main keeps its gateway. Once e1 answers
// again it decides as before: n1's endpoint closed → offered again, then
// unreachable.
func TestMeshBlindJudgeKeepsVerdict(t *testing.T) {
	cf := newClusterFixture(t, twoSites()...)
	advance := fakeClockHub(cf)
	ctx := context.Background()
	confirmAll(t, cf, "n1", "e1")
	cf.na.setRefuse("health:e1", context.DeadlineExceeded) // the only judge is blind
	for i := 0; i < 4; i++ {
		advance(MeshReachableStale)
		_ = cf.h.pushMesh(ctx) // e1's push may fail too: retried every tick
		if r := cf.meshRecord("n1"); r.Reach != state.ReachReachable {
			t.Fatalf("round %d: n1 %s with its only judge blind (want reachable kept)", i, r.Reach)
		}
	}
	if st := cf.h.MeshStatus(); len(st.NoGateway) != 0 {
		t.Fatalf("a site lost its gateway on a blind judge: %v", st.NoGateway)
	}
	// The judge answers again, and n1's endpoint doesn't: it decides.
	cf.na.setRefuse("health:e1", nil)
	cf.closeEndpoint("203.0.113.1:51830")
	advance(MeshReachableStale + time.Second)
	pushN(t, cf, 1)
	if r := cf.meshRecord("n1"); r.Reach != state.ReachOffered {
		t.Fatalf("an answering judge's stale proof: n1 %s (want offered again)", r.Reach)
	}
	advance(MeshConfirmWait + time.Second)
	pushN(t, cf, 2)
	if r := cf.meshRecord("n1"); r.Reach != state.ReachUnreachable {
		t.Fatalf("an answering judge found nothing: n1 %s (want unreachable)", r.Reach)
	}
}

// TestMeshBlindJudgeNoUnreachable: an offered endpoint whose only judge
// doesn't answer stays offered (planned as before) however long it waits;
// it is judged once the judge answers.
func TestMeshBlindJudgeNoUnreachable(t *testing.T) {
	cf := newClusterFixture(t, twoSites()...)
	advance := fakeClockHub(cf)
	ctx := context.Background()
	cf.na.setRefuse("health:e1", context.DeadlineExceeded)
	cf.closeEndpoint("203.0.113.1:51830")
	for i := 0; i < 3; i++ {
		_ = cf.h.pushMesh(ctx)
		advance(MeshConfirmWait + time.Second)
	}
	_ = cf.h.pushMesh(ctx)
	if r := cf.meshRecord("n1"); r.Reach != state.ReachOffered {
		t.Fatalf("n1 %s with its only judge blind (want offered kept)", r.Reach)
	}
	cf.na.setRefuse("health:e1", nil)
	_ = cf.h.pushMesh(ctx)
	advance(MeshConfirmWait + time.Second)
	pushN(t, cf, 2)
	if r := cf.meshRecord("n1"); r.Reach != state.ReachUnreachable {
		t.Fatalf("n1 %s once its judge answers (want unreachable)", r.Reach)
	}
}
