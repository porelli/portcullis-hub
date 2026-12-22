package hub

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/templates"
)

func TestDBUpgradeBatch(t *testing.T) {
	d := newDBOpFixture(t, nil)
	p := d.h.DBUpgradeBatchPreview()
	if len(p.Items) != 1 || p.Items[0].Instance != "vik" || len(p.Items[0].Refusals) != 0 || len(p.PlanHash) != 64 || p.Typed != "upgrade the database of 1 app" {
		t.Fatalf("preview %+v", p)
	}
	for name, c := range map[string]struct {
		req  DBBatchRequest
		code int
	}{
		"stale hash": {DBBatchRequest{PlanHash: "x", Typed: p.Typed}, 409},
		"typed":      {DBBatchRequest{PlanHash: p.PlanHash, Typed: "upgrade"}, 400},
	} {
		if _, err := d.h.StartDBUpgradeBatch(c.req, dbAdmin); errStatus(err) != c.code {
			t.Errorf("%s: %v", name, err)
		}
	}
	a, err := d.h.StartDBUpgradeBatch(DBBatchRequest{PlanHash: p.PlanHash, Typed: " " + p.Typed + " "}, dbAdmin)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, d.h, opKeyUpdates, a.OpID)
	if !rec.OK || rec.Op != OpDBUpgradeBatch || rec.Result["upgraded"] != "vik" || rec.Result["failed"] != "" {
		t.Fatalf("batch %+v", rec)
	}
	if inst := d.h.LastOp("vik"); inst == nil || !inst.OK || inst.Op != OpDBUpgrade {
		t.Fatalf("instance record %+v", inst)
	}
	if v := d.record(); v.Major != templates.PG(18) {
		t.Fatalf("record %+v", v)
	}
	// Nothing left: the preview lists none, the start refuses.
	if p := d.h.DBUpgradeBatchPreview(); len(p.Items) != 0 || p.PlanHash != "" {
		t.Fatalf("after %+v", p)
	}
	if _, err := d.h.StartDBUpgradeBatch(DBBatchRequest{}, dbAdmin); errStatus(err) != 409 {
		t.Fatalf("empty batch: %v", err)
	}
}

// TestDBUpgradeBatchFailure: a failed (rolled back) upgrade is the
// batch's failure, its reason in the step.
func TestDBUpgradeBatchFailure(t *testing.T) {
	d := newDBOpFixture(t, nil)
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		return &runtime.JobResult{ExitCode: 5, Output: []byte("PCU error=pg_upgrade failed\nPCU result=untouched\n")}, nil
	}
	p := d.h.DBUpgradeBatchPreview()
	a, err := d.h.StartDBUpgradeBatch(DBBatchRequest{PlanHash: p.PlanHash, Typed: p.Typed}, dbAdmin)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, d.h, opKeyUpdates, a.OpID)
	if rec.Result["failed"] != "vik" || rec.Result["upgraded"] != "" || len(rec.Warnings) != 1 {
		t.Fatalf("batch %+v", rec)
	}
	if v := d.record(); v.Major != templates.PG(17) {
		t.Fatalf("record %+v", v)
	}
}

// TestDBUpgradeBatchBusy: an app another operation holds is listed with
// why and left out of the batch.
func TestDBUpgradeBatchBusy(t *testing.T) {
	d := newDBOpFixture(t, nil)
	unlock, err := d.h.lockApp("vik")
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	if q := d.h.DBUpgradeBatchPreview(); q.PlanHash != "" || q.Typed != "" || len(q.Items) != 1 || len(q.Items[0].Refusals) == 0 {
		t.Fatalf("busy preview %+v", q)
	}
	if _, err := d.h.StartDBUpgradeBatch(DBBatchRequest{}, dbAdmin); errStatus(err) != 409 {
		t.Fatalf("busy start: %v", err)
	}
}

// TestDBBatchStepOutcome: each app's step of the database batch says what
// happened to it as an outcome (updated stands for upgraded), next to the
// same words in its detail (unchanged).
func TestDBBatchStepOutcome(t *testing.T) {
	run := func(t *testing.T, d *dbOpFixture) OpRecord {
		t.Helper()
		p := d.h.DBUpgradeBatchPreview()
		a, err := d.h.StartDBUpgradeBatch(DBBatchRequest{PlanHash: p.PlanHash, Typed: p.Typed}, dbAdmin)
		if err != nil {
			t.Fatal(err)
		}
		return waitOp(t, d.h, opKeyUpdates, a.OpID)
	}
	check := func(t *testing.T, rec OpRecord, outcome, detail string) {
		t.Helper()
		if s := stepOf(rec, dbBatchStepKey("vik")); s.Outcome != outcome || !strings.HasPrefix(s.Detail, detail) {
			t.Fatalf("vik's step %+v, want outcome %q, detail %q…", s, outcome, detail)
		}
	}
	t.Run("upgraded", func(t *testing.T) {
		d := newDBOpFixture(t, nil)
		rec := run(t, d)
		check(t, rec, OutcomeUpdated, "upgraded")
		if s := stepOf(rec, dbBatchStepKey("vik")); s.Detail != "upgraded" {
			t.Fatalf("detail %q", s.Detail)
		}
	})
	t.Run("failed", func(t *testing.T) {
		d := newDBOpFixture(t, nil)
		d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
			return &runtime.JobResult{ExitCode: 5, Output: []byte("PCU error=pg_upgrade failed\nPCU result=untouched\n")}, nil
		}
		check(t, run(t, d), OutcomeFailed, "failed: ")
	})
	t.Run("skipped", func(t *testing.T) {
		d := newDBOpFixture(t, nil)
		var unlock func()
		d.h.testHookStepStart = func(op, key string) {
			if op == OpDBUpgradeBatch && key == dbBatchStepKey("vik") && unlock == nil {
				var err error
				if unlock, err = d.h.lockApp("vik"); err != nil {
					t.Error(err)
				}
			}
		}
		rec := run(t, d)
		if unlock != nil {
			unlock()
		}
		check(t, rec, OutcomeSkipped, "skipped: another operation on vik was running (its own result is on the app's page)")
	})
	t.Run("stopped with the batch", func(t *testing.T) {
		d := newDBOpFixture(t, nil)
		stopped := make(chan error, 1)
		d.h.testHookStepStart = func(op, key string) {
			if op == OpDBUpgradeBatch && key == dbBatchStepKey("vik") {
				_, err := d.h.StopUpdateBatch(dbAdmin, "")
				stopped <- err
			}
		}
		rec := run(t, d)
		if err := <-stopped; err != nil {
			t.Fatal(err)
		}
		check(t, rec, OutcomeStopped, "")
		if s := stepOf(rec, dbBatchStepKey("vik")); s.State != StepStopped || s.Detail != "" {
			t.Fatalf("the app whose turn it was %+v", s)
		}
	})
	t.Run("its own operation stopped", func(t *testing.T) {
		d := newDBOpFixture(t, nil)
		pulling := make(chan struct{})
		var once sync.Once
		d.engine.mu.Lock()
		d.engine.pullFn = func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
			if ref != pg18Img {
				return nil
			}
			once.Do(func() { close(pulling) })
			<-ctx.Done()
			return fmt.Errorf("pull %s: %w", ref, ctx.Err())
		}
		d.engine.mu.Unlock()
		p := d.h.DBUpgradeBatchPreview()
		a, err := d.h.StartDBUpgradeBatch(DBBatchRequest{PlanHash: p.PlanHash, Typed: p.Typed}, dbAdmin)
		if err != nil {
			t.Fatal(err)
		}
		select {
		case <-pulling:
		case <-time.After(10 * time.Second):
			t.Fatal("the upgrade never pulled")
		}
		if _, err := d.h.StopOp("vik", dbAdmin); err != nil {
			t.Fatal(err)
		}
		// The words as before ("failed: context canceled").
		check(t, waitOp(t, d.h, opKeyUpdates, a.OpID), OutcomeStopped, "failed: ")
	})
}
