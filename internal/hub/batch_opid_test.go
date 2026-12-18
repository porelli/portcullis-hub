package hub

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/runtime"
)

// TestRunOpSyncAccepted: the callback gets the accepted operation's op
// id while it still runs; a refusal before ready never calls it.
func TestRunOpSyncAccepted(t *testing.T) {
	f := newFixture(t)
	called := 0
	boom := statusErr(409, "busy")
	if _, _, err := f.h.runOpSyncAccepted("grafana", OpEnable, directory.Human("alice"), enableSteps(), func(string) { called++ }, func(ctx context.Context, ready func()) (map[string]string, []string, error) {
		return nil, nil, boom
	}); err != boom || called != 0 {
		t.Fatalf("refusal: %v, callback called %d times", err, called)
	}
	gate := make(chan struct{})
	var got string
	var runningThen bool
	done := make(chan error, 1)
	go func() {
		_, _, err := f.h.runOpSyncAccepted("grafana", OpEnable, directory.Human("alice"), enableSteps(), func(opID string) {
			called++
			got = opID
			r := f.h.LastOp("grafana")
			runningThen = r != nil && r.Running && r.OpID == opID
			close(gate)
		}, func(ctx context.Context, ready func()) (map[string]string, []string, error) {
			ready()
			<-gate
			return nil, nil, nil
		})
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("never ended")
	}
	r := f.h.LastOp("grafana")
	if called != 1 || !OpIDRe.MatchString(got) || !runningThen || r == nil || r.OpID != got || !r.OK {
		t.Fatalf("called %d, op id %q, running when called %v, record %+v", called, got, runningThen, r)
	}
}

// TestProgressLink: Link writes a planned step's op_id at once (memory
// and file), also on a stopped step; a bad op id or an unknown key
// changes nothing; a reload keeps it; a record without it still loads.
func TestProgressLink(t *testing.T) {
	f := newFixture(t)
	var nilP *Progress
	nilP.Link("instance:grafana", "0123456789abcdef") // no-op
	p := f.h.newProgress(opKeyUpdates, OpUpdateBatch, []Step{{Key: "instance:grafana", Label: "Updating grafana"}, {Key: "instance:gitea", Label: "Updating gitea"}})
	p.begin("aaaaaaaaaaaaaaaa", "root", nil)
	p.Start("instance:grafana")
	p.Link("instance:grafana", "0123456789abcdef")
	p.Link("instance:gitea", "NOT-AN-OP-ID")
	p.Link("instance:nope", "0123456789abcdef")
	if s := stepOf(opFile(t, f.h, opKeyUpdates), "instance:grafana"); s.OpID != "0123456789abcdef" || s.State != StepRunning {
		t.Fatalf("linked step on file %+v", s)
	}
	r := f.h.LastOp(opKeyUpdates)
	if stepOf(*r, "instance:grafana").OpID != "0123456789abcdef" || stepOf(*r, "instance:gitea").OpID != "" || len(r.Steps) != 2 {
		t.Fatalf("record %+v", r.Steps)
	}
	// A stopped (frozen) step is still linked.
	p.Start("instance:gitea")
	p.mu.Lock()
	p.stepLocked("instance:gitea", false).State = StepStopped
	p.mu.Unlock()
	p.Link("instance:gitea", "fedcba9876543210")
	if s := stepOf(*f.h.LastOp(opKeyUpdates), "instance:gitea"); s.OpID != "fedcba9876543210" || s.State != StepStopped {
		t.Fatalf("stopped step %+v", s)
	}
	p.finish(OpRecord{Op: OpUpdateBatch, OK: true}, nil)
	reloadOps(f.h)
	if s := stepOf(*f.h.LastOp(opKeyUpdates), "instance:grafana"); s.OpID != "0123456789abcdef" {
		t.Fatalf("after reload %+v", s)
	}
	// An old record (no op_id on its steps) loads as it was.
	old := `{"op":"update_batch","op_id":"bbbbbbbbbbbbbbbb","ok":true,"at":"2026-12-10T03:00:00Z","steps":[{"key":"instance:grafana","label":"Updating grafana","state":"done","detail":"updated (minor)"}]}`
	if err := os.WriteFile(f.h.opPath(opKeyUpdates), []byte(old), 0600); err != nil {
		t.Fatal(err)
	}
	reloadOps(f.h)
	if r := f.h.LastOp(opKeyUpdates); r == nil || r.OpID != "bbbbbbbbbbbbbbbb" || stepOf(*r, "instance:grafana").Detail != "updated (minor)" || stepOf(*r, "instance:grafana").OpID != "" {
		t.Fatalf("old record %+v", r)
	}
}

// TestUpdateBatchLinksOpID: an updated app's step carries its update's
// op id, whose record the op route answers after the batch.
func TestUpdateBatchLinksOpID(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	a, err := u.h.StartUpdateBatch("minor", updAdmin)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
	s := stepOf(rec, batchStepKey("grafana"))
	if !rec.OK || !OpIDRe.MatchString(s.OpID) || s.OpID == a.OpID {
		t.Fatalf("step %+v (batch %+v)", s, rec)
	}
	child := u.h.OpByID("grafana", s.OpID)
	if child == nil || child.Op != OpUpdate || !child.OK || child.OpID != s.OpID {
		t.Fatalf("child record %+v", child)
	}
	reloadOps(u.h)
	if s := stepOf(*u.h.LastOp(opKeyUpdates), batchStepKey("grafana")); s.OpID != child.OpID {
		t.Fatalf("after reload %+v", s)
	}
}

// TestUpdateBatchLinksFailedOpID: a failed (rolled back) app's step
// carries its update's op id too; the record has the error.
func TestUpdateBatchLinksFailedOpID(t *testing.T) {
	u := newUpdOp(t)
	u.bump(true)
	u.hookExit = 1
	a, err := u.h.startUpdateBatch([]string{"grafana"}, updAdmin, false)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
	s := stepOf(rec, batchStepKey("grafana"))
	if rec.Result["failed"] != "grafana" || !strings.HasPrefix(s.Detail, "failed: ") || !OpIDRe.MatchString(s.OpID) {
		t.Fatalf("step %+v (batch %+v)", s, rec)
	}
	if child := u.h.OpByID("grafana", s.OpID); child == nil || child.OK || child.Error == "" {
		t.Fatalf("child record %+v", child)
	}
}

// TestUpdateBatchNoOpIDWithoutOp: a preview refusal, a busy skip and a
// "not started" step carry no op id (no operation of theirs exists).
func TestUpdateBatchNoOpIDWithoutOp(t *testing.T) {
	t.Run("refused and not started", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(true)
		gate, in := make(chan struct{}), make(chan struct{})
		u.mu.Lock()
		u.hookGate, u.hookIn = gate, in
		u.mu.Unlock()
		// "nope" is refused by its preview (unknown); "later" is after
		// the Stop.
		a, err := u.h.startUpdateBatch([]string{"nope", "grafana", "later"}, updAdmin, false)
		if err != nil {
			t.Fatal(err)
		}
		select {
		case <-in:
		case <-time.After(20 * time.Second):
			t.Fatal("the update never reached its hook")
		}
		_, stopErr := u.h.StopUpdateBatch(updAdmin, a.OpID)
		// Later runs of the hook (the update's own delivery) don't wait.
		u.mu.Lock()
		u.hookGate, u.hookIn = nil, nil
		u.mu.Unlock()
		close(gate)
		if stopErr != nil {
			t.Fatal(stopErr)
		}
		rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
		nope, gf, later := stepOf(rec, batchStepKey("nope")), stepOf(rec, batchStepKey("grafana")), stepOf(rec, batchStepKey("later"))
		if !strings.HasPrefix(nope.Detail, "skipped: ") || nope.OpID != "" {
			t.Fatalf("refused step %+v", nope)
		}
		if !strings.HasPrefix(later.Detail, "not started") || later.OpID != "" {
			t.Fatalf("not started step %+v", later)
		}
		if !OpIDRe.MatchString(gf.OpID) || u.h.OpByID("grafana", gf.OpID) == nil {
			t.Fatalf("the stopped batch's current app %+v", gf)
		}
	})
	t.Run("busy", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(false)
		unlock, err := u.h.lockApp("grafana")
		if err != nil {
			t.Fatal(err)
		}
		a, err := u.h.startUpdateBatch([]string{"grafana"}, updAdmin, false)
		if err != nil {
			unlock()
			t.Fatal(err)
		}
		rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
		unlock()
		if s := stepOf(rec, batchStepKey("grafana")); rec.Result["skipped"] != "grafana" || s.OpID != "" {
			t.Fatalf("busy step %+v", s)
		}
	})
}

// TestDBUpgradeBatchLinksOpID: the database batch links each app's
// db_upgrade, upgraded or failed.
func TestDBUpgradeBatchLinksOpID(t *testing.T) {
	for _, fail := range []bool{false, true} {
		d := newDBOpFixture(t, nil)
		if fail {
			d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
				return &runtime.JobResult{ExitCode: 5, Output: []byte("PCU error=pg_upgrade failed\nPCU result=untouched\n")}, nil
			}
		}
		p := d.h.DBUpgradeBatchPreview()
		a, err := d.h.StartDBUpgradeBatch(DBBatchRequest{PlanHash: p.PlanHash, Typed: p.Typed}, dbAdmin)
		if err != nil {
			t.Fatal(err)
		}
		rec := waitOp(t, d.h, opKeyUpdates, a.OpID)
		s := stepOf(rec, dbBatchStepKey("vik"))
		child := d.h.OpByID("vik", s.OpID)
		if !OpIDRe.MatchString(s.OpID) || child == nil || child.Op != OpDBUpgrade || child.OK == fail {
			t.Fatalf("fail=%v: step %+v child %+v", fail, s, child)
		}
	}
}
