package hub

import (
	"testing"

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
