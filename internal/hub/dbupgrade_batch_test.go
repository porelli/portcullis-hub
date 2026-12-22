package hub

import (
	"context"
	"fmt"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/docker"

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

// multiVikFiles is the db fixture's vik, multi-instance.
func multiVikFiles() map[string]string {
	f := vikFiles(18, "[17, 18]", "[17]")
	f["manifest.yaml"] += "instances: multi\n"
	f["compose.yml"] = strings.Replace(f["compose.yml"], "Host(`vik.${PORTCULLIS_DOMAIN}`)", "Host(`${PORTCULLIS_HOST_VIK:-vik.portcullis.local}`)", 1)
	return f
}

// addVikB adds a second instance of vik to d ("vik-b", its data 17 in a
// fake volume, enabled and running; vik multi-instance: multiVikFiles),
// upgradable in the same batch after vik.
func addVikB(t *testing.T, d *dbOpFixture) {
	t.Helper()
	if err := d.h.CreateInstance("vik", "vik-b", map[string]string{"vik": "vik-b.example.org"}); err != nil {
		t.Fatal(err)
	}
	// A multi-instance template's volumes are named per instance: the
	// single-instance name newDBOpFixture made for vik goes.
	if err := d.engine.RemoveVolume(context.Background(), vikVol); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"vik", "vik-b"} {
		name := d.h.Template("vik").NamesFor(id).Volumes["vik-db-data"]
		d.engine.addVolume(name, projectName(id), "vik-db-data", 70, fakeFile{Name: "PG_VERSION", Mode: 0600, UID: 70, GID: 70, Body: "17\n"}, fakeFile{Name: "base", Dir: true, Mode: 0700, UID: 70, GID: 70})
	}
	project := projectName("vik-b")
	setDataVersion(d.h, "vik-b", 17, pg17Img, "/var/lib/postgresql/data")
	up, down := d.runner.upHook, d.runner.onDown
	d.runner.upHook = func(p string) {
		if p != project {
			up(p)
			return
		}
		d.engine.mu.Lock()
		var keep []docker.Container
		for _, c := range d.engine.containers {
			if c.Labels["com.docker.compose.project"] != p {
				keep = append(keep, c)
			}
		}
		d.engine.containers = append(keep, container("vikb-web", p, "web", "running"), container("vikb-db1", p, "vik-db", "running"))
		d.engine.mu.Unlock()
	}
	d.runner.onDown = down
	if err := d.h.Enable("vik-b"); err != nil {
		t.Fatal(err)
	}
	if p := d.h.DBUpgradeBatchPreview(); len(p.Items) != 2 || p.Items[0].Instance != "vik" || p.Items[1].Instance != "vik-b" || p.PlanHash == "" {
		t.Fatalf("the two apps' preview %+v", p)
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
		s := stepOf(rec, dbBatchStepKey("vik"))
		if s.Outcome != outcome || !strings.HasPrefix(s.Detail, detail) {
			t.Fatalf("vik's step %+v, want outcome %q, detail %q…", s, outcome, detail)
		}
		if outcome != OutcomeUpdated && s.Changes != nil {
			t.Fatalf("vik's %s step carries changes %+v", outcome, s.Changes)
		}
	}
	t.Run("upgraded", func(t *testing.T) {
		d := newDBOpFixture(t, nil)
		rec := run(t, d)
		check(t, rec, OutcomeUpdated, "upgraded")
		s := stepOf(rec, dbBatchStepKey("vik"))
		if want := []UpdateChange{{Service: "vik-db", Change: ChangeDatabase, From: pg17Img, To: pg18Img}}; s.Detail != "upgraded" || !reflect.DeepEqual(s.Changes, want) {
			t.Fatalf("step %+v, want changes %+v", s, want)
		}
	})
	t.Run("upgraded, a secret in the new image redacted", func(t *testing.T) {
		d := newDBOpFixture(t, nil)
		// One of vik's secrets is in the new image's ref (its digest): the
		// batch's record never shows it.
		secret := strings.Repeat("c", 64)
		env, _ := os.ReadFile(d.h.envPath("vik"))
		writeFile(t, d.h.envPath("vik"), string(env)+"EXTRA_API_TOKEN="+secret+"\n")
		rec := run(t, d)
		check(t, rec, OutcomeUpdated, "upgraded")
		want := []UpdateChange{{Service: "vik-db", Change: ChangeDatabase, From: pg17Img, To: strings.Replace(pg18Img, secret, "[redacted]", 1)}}
		if s := stepOf(rec, dbBatchStepKey("vik")); !reflect.DeepEqual(s.Changes, want) {
			t.Fatalf("changes %+v, want %+v", s.Changes, want)
		}
		if raw, _ := os.ReadFile(d.h.opPath(opKeyUpdates)); strings.Contains(string(raw), secret) || !strings.Contains(string(raw), `"changes"`) {
			t.Fatalf("the batch's record: %s", raw)
		}
	})
	t.Run("failed", func(t *testing.T) {
		d := newDBOpFixture(t, nil)
		d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
			return &runtime.JobResult{ExitCode: 5, Output: []byte("PCU error=pg_upgrade failed\nPCU result=untouched\n")}, nil
		}
		check(t, run(t, d), OutcomeFailed, "failed: ")
	})
	t.Run("not started after a failure", func(t *testing.T) {
		d := newDBOpFixture(t, multiVikFiles())
		addVikB(t, d)
		d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
			return &runtime.JobResult{ExitCode: 5, Output: []byte("PCU error=pg_upgrade failed\nPCU result=untouched\n")}, nil
		}
		rec := run(t, d)
		check(t, rec, OutcomeFailed, "failed: ")
		if s := stepOf(rec, dbBatchStepKey("vik")); !strings.Contains(s.Detail, "pg_upgrade failed") {
			t.Fatalf("vik failed for another reason: %+v", s)
		}
		if s := stepOf(rec, dbBatchStepKey("vik-b")); s.Outcome != OutcomeNotStarted || s.Detail != "not started: an earlier upgrade failed" || s.OpID != "" {
			t.Fatalf("vik-b's step %+v", s)
		}
	})
	t.Run("not started after a Stop", func(t *testing.T) {
		d := newDBOpFixture(t, multiVikFiles())
		addVikB(t, d)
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
		if s := stepOf(rec, dbBatchStepKey("vik-b")); s.Outcome != OutcomeNotStarted || s.Detail != "not started: the batch was stopped" || s.OpID != "" {
			t.Fatalf("vik-b's step %+v", s)
		}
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
