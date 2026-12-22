package hub

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/state"
)

func TestInWindow(t *testing.T) {
	at := func(h, m int) time.Time { return time.Date(2026, 12, 10, h, m, 0, 0, time.UTC) }
	def := state.UpdateSettings{}
	night := state.UpdateSettings{WindowStart: "23:30", WindowEnd: "01:00"}
	for _, c := range []struct {
		s    state.UpdateSettings
		at   time.Time
		in   bool
		slot string
	}{
		{def, at(2, 59), false, ""},
		{def, at(3, 0), true, "2026-12-10"},
		{def, at(4, 59), true, "2026-12-10"},
		{def, at(5, 0), false, ""},
		{night, at(23, 29), false, ""},
		{night, at(23, 30), true, "2026-12-10"},
		{night, at(0, 59), true, "2026-12-09"},
		{night, at(1, 0), false, ""},
		{state.UpdateSettings{WindowStart: "bad", WindowEnd: "05:00"}, at(4, 0), false, ""},
	} {
		if got := inWindow(c.s, c.at); got != c.in {
			t.Errorf("%+v at %s: %v", c.s, c.at.Format("15:04"), got)
		}
		if c.in {
			if got := windowSlot(c.s, c.at); got != c.slot {
				t.Errorf("%+v at %s: slot %s, want %s", c.s, c.at.Format("15:04"), got, c.slot)
			}
		}
	}
}

func TestAutoUpdatesRunInTheWindowOnce(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	now := time.Date(2026, 12, 10, 2, 0, 0, 0, time.Local)
	u.h.srvT.now = func() time.Time { return now }
	if a := u.h.autoUpdatesTick(now); a != nil {
		t.Fatal("ran outside the window")
	}
	now = now.Add(90 * time.Minute)
	a := u.h.autoUpdatesTick(now)
	if a == nil {
		t.Fatal("the window didn't run it")
	}
	rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
	if !rec.OK || rec.Result["updated"] != "grafana" || rec.Op != OpUpdateBatch {
		t.Fatalf("batch %+v", rec)
	}
	inst := u.h.LastOp("grafana")
	if inst == nil || !inst.OK || inst.Op != OpUpdate {
		t.Fatalf("instance record %+v", inst)
	}
	if !strings.Contains(viewImage(t, u.h, "grafana"), updNewImage) {
		t.Fatal("not updated")
	}
	// Once per window: a new update in the same window waits.
	u.f.commitFile(t, "grafana/compose.yml", updCompose(strings.Replace(updNewImage, "2222", "3333", 1)))
	u.h.SyncSourcesAs(SyncAPI)
	if a := u.h.autoUpdatesTick(now.Add(time.Minute)); a != nil {
		t.Fatal("tried twice in one window")
	}
	if a := u.h.autoUpdatesTick(now.Add(24 * time.Hour)); a == nil {
		t.Fatal("the next window didn't run it")
	} else {
		waitOp(t, u.h, opKeyUpdates, a.OpID)
	}
}

func TestAutoUpdatesSkip(t *testing.T) {
	inside := time.Date(2026, 12, 10, 3, 30, 0, 0, time.Local)
	t.Run("manual", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(false)
		if err := u.h.SetUpdateMode("grafana", state.UpdateManual, updAdmin); err != nil {
			t.Fatal(err)
		}
		if a := u.h.autoUpdatesTick(inside); a != nil {
			t.Fatal("ran a manual instance")
		}
	})
	t.Run("disabled", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(false)
		u.h.mu.Lock()
		u.h.st.SetEnabled("grafana", false)
		u.h.mu.Unlock()
		if a := u.h.autoUpdatesTick(inside); a != nil {
			t.Fatal("ran a disabled instance")
		}
	})
	t.Run("major", func(t *testing.T) {
		u := newUpdOp(t)
		u.f.commitFile(t, "grafana/compose.yml", updCompose("docker.io/library/busybox:1.38.0@sha256:4444444444444444444444444444444444444444444444444444444444444444"))
		u.h.SyncSourcesAs(SyncAPI)
		if a := u.h.autoUpdatesTick(inside); a != nil {
			t.Fatal("ran a major under auto_minor")
		}
	})
}

func TestUpdateBatch(t *testing.T) {
	u := newUpdOp(t)
	if _, err := u.h.StartUpdateBatch("minor", updAdmin); errStatus(err) != 409 {
		t.Fatalf("nothing to do: %v", err)
	}
	if _, err := u.h.StartUpdateBatch("major", updAdmin); errStatus(err) != 409 {
		t.Fatalf("major, nothing to do: %v", err)
	}
	if _, err := u.h.StartUpdateBatch("patch", updAdmin); errStatus(err) != 400 {
		t.Fatalf("patch: %v", err)
	}
	u.bump(false)
	// Manual instances too: the batch is the administrator's.
	if err := u.h.SetUpdateMode("grafana", state.UpdateManual, updAdmin); err != nil {
		t.Fatal(err)
	}
	a, err := u.h.StartUpdateBatch("minor", updAdmin)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
	if !rec.OK || rec.Result["updated"] != "grafana" || rec.Actor != "root" {
		t.Fatalf("batch %+v", rec)
	}
	if l := u.h.Updates(); l.Counts[UpdateCurrent] != 1 || l.Batch == nil || l.Batch.OpID != a.OpID {
		t.Fatalf("list %+v", l)
	}
}

// TestUpdateBatchMajors: "update all minors" leaves a major alone; the
// majors-too batch applies it.
func TestUpdateBatchMajors(t *testing.T) {
	u := newUpdOp(t)
	writeFile(t, filepath.Join(u.f.upstream, "grafana", "manifest.yaml"), grafanaManifest+"updates:\n  major: 2\n")
	u.f.commitFile(t, "grafana/compose.yml", updCompose(updNewImage))
	u.h.SyncSourcesAs(SyncAPI)
	if v, _ := u.h.UpdateViewOf("grafana"); v.Kind != "major" || v.Status != UpdateAvailable {
		t.Fatalf("view %+v", v)
	}
	if _, err := u.h.StartUpdateBatch("minor", updAdmin); errStatus(err) != 409 {
		t.Fatalf("minor batch took a major: %v", err)
	}
	a, err := u.h.StartUpdateBatch("major", updAdmin)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
	if !rec.OK || rec.Result["updated"] != "grafana" {
		t.Fatalf("batch %+v", rec)
	}
	if v, _ := u.h.UpdateViewOf("grafana"); v.Status != UpdateCurrent {
		t.Fatalf("after %+v", v)
	}
}

// TestUpdateLabelledInstance: an instance with its own record (a label)
// updates like any other — its preview's plan hash is stable from the
// preview to the run (test server 2026-12-12: homeassistant, nextcloud
// and vikunja, each labelled, failed "the update changed since the
// preview").
func TestUpdateLabelledInstance(t *testing.T) {
	u := newUpdOp(t)
	if err := u.h.SetLabel(t.Context(), "grafana", "dashboards", updAdmin); err != nil {
		t.Fatal(err)
	}
	// The record as state.yaml had it: `hosts: {}` (empty, not absent).
	u.h.mu.Lock()
	e := u.h.st.Instances["grafana"]
	e.Hosts = map[string]string{}
	u.h.st.Instances["grafana"] = e
	u.h.mu.Unlock()
	u.bump(false)
	p1, err := u.h.UpdatePreviewOf("grafana")
	if err != nil {
		t.Fatal(err)
	}
	p2, err := u.h.UpdatePreviewOf("grafana")
	if err != nil {
		t.Fatal(err)
	}
	if p1.PlanHash == "" || p1.PlanHash != p2.PlanHash {
		t.Fatalf("plan hash %q then %q (refusals %v)", p1.PlanHash, p2.PlanHash, p1.Refusals)
	}
	a, err := u.h.StartUpdateBatch("minor", updAdmin)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
	if !rec.OK || rec.Result["updated"] != "grafana" {
		t.Fatalf("batch %+v (steps %+v)", rec, rec.Steps)
	}
}

// TestUpdateBatchSkipsBusyApp: an app another operation holds (an update
// started by hand moments before the window, test server 2026-12-17) is
// skipped, not failed — nothing was changed.
func TestUpdateBatchSkipsBusyApp(t *testing.T) {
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
	if !rec.OK || rec.Result["skipped"] != "grafana" || rec.Result["failed"] != "" || rec.Result["updated"] != "" {
		t.Fatalf("batch %+v", rec)
	}
}

// TestUpdateBatchStepOutcome: each app's step says what happened to it as
// an outcome, next to the same words in its detail (unchanged).
func TestUpdateBatchStepOutcome(t *testing.T) {
	run := func(t *testing.T, u *updOp, ids ...string) OpRecord {
		t.Helper()
		a, err := u.h.startUpdateBatch(ids, updAdmin, false)
		if err != nil {
			t.Fatal(err)
		}
		return waitOp(t, u.h, opKeyUpdates, a.OpID)
	}
	check := func(t *testing.T, rec OpRecord, id, outcome, detail string) {
		t.Helper()
		s := stepOf(rec, batchStepKey(id))
		if s.Outcome != outcome || !strings.HasPrefix(s.Detail, detail) {
			t.Fatalf("%s's step %+v, want outcome %q, detail %q…", id, s, outcome, detail)
		}
		if outcome != OutcomeUpdated && s.Changes != nil {
			t.Fatalf("%s's %s step carries changes %+v", id, outcome, s.Changes)
		}
	}
	t.Run("updated", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(false)
		// One of grafana's secrets is in the new image's ref (its digest):
		// the batch's record never shows it.
		secret := strings.Repeat("2", 64)
		env, _ := os.ReadFile(u.h.envPath("grafana")) // none yet: grafana has no env
		writeFile(t, u.h.envPath("grafana"), string(env)+"GF_SECURITY_ADMIN_PASSWORD="+secret+"\n")
		pv, err := u.h.UpdatePreviewOf("grafana")
		if err != nil || len(pv.Changes) != 1 || pv.Changes[0].To != updNewImage {
			t.Fatalf("preview %+v %v", pv, err)
		}
		rec := run(t, u, "grafana")
		check(t, rec, "grafana", OutcomeUpdated, "updated (minor)")
		want := []UpdateChange{{Service: "web", Change: "minor", From: updOldImage, To: strings.Replace(updNewImage, secret, "[redacted]", 1)}}
		if s := stepOf(rec, batchStepKey("grafana")); !reflect.DeepEqual(s.Changes, want) {
			t.Fatalf("changes %+v, want %+v", s.Changes, want)
		}
		if raw, _ := os.ReadFile(u.h.opPath(opKeyUpdates)); strings.Contains(string(raw), secret) || !strings.Contains(string(raw), `"changes"`) {
			t.Fatalf("the batch's record: %s", raw)
		}
	})
	t.Run("failed", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(true)
		u.hookExit = 1
		check(t, run(t, u, "grafana"), "grafana", OutcomeFailed, "failed: ")
	})
	t.Run("skipped", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(false)
		unlock, err := u.h.lockApp("grafana")
		if err != nil {
			t.Fatal(err)
		}
		// "nope" is refused by its preview (unknown); grafana is busy.
		rec := run(t, u, "nope", "grafana")
		unlock()
		check(t, rec, "nope", OutcomeSkipped, "skipped: ")
		check(t, rec, "grafana", OutcomeSkipped, "skipped: another operation on grafana was running (its own result is on the app's page)")
	})
	t.Run("stopped with the batch, then not started", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(true)
		gate, in := make(chan struct{}), make(chan struct{})
		u.mu.Lock()
		u.hookGate, u.hookIn = gate, in
		u.mu.Unlock()
		a, err := u.h.startUpdateBatch([]string{"grafana", "later"}, updAdmin, false)
		if err != nil {
			t.Fatal(err)
		}
		select {
		case <-in:
		case <-time.After(20 * time.Second):
			t.Fatal("the update never reached its hook")
		}
		stopping, stopErr := u.h.StopUpdateBatch(updAdmin, a.OpID)
		u.mu.Lock()
		u.hookGate, u.hookIn = nil, nil
		u.mu.Unlock()
		close(gate)
		if stopErr != nil {
			t.Fatal(stopErr)
		}
		// The Stop's own answer already says it.
		if s := stepOf(*stopping, batchStepKey("grafana")); s.State != StepStopped || s.Outcome != OutcomeStopped {
			t.Fatalf("the stopping record's step %+v", s)
		}
		rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
		check(t, rec, "grafana", OutcomeStopped, "")
		check(t, rec, "later", OutcomeNotStarted, "not started: the batch was stopped")
		if s := stepOf(rec, batchStepKey("grafana")); s.State != StepStopped || s.Detail != "" || !OpIDRe.MatchString(s.OpID) {
			t.Fatalf("the app whose turn it was %+v", s)
		}
	})
	t.Run("its own operation stopped", func(t *testing.T) {
		u := newUpdOp(t)
		u.bump(false)
		pulling := make(chan struct{})
		var once sync.Once
		u.setPull(func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
			if ref != updNewImage {
				return nil
			}
			once.Do(func() { close(pulling) })
			<-ctx.Done()
			return ctx.Err()
		})
		a, err := u.h.startUpdateBatch([]string{"grafana"}, updAdmin, false)
		if err != nil {
			t.Fatal(err)
		}
		select {
		case <-pulling:
		case <-time.After(10 * time.Second):
			t.Fatal("the update never pulled")
		}
		if _, err := u.h.StopOp("grafana", updAdmin); err != nil {
			t.Fatal(err)
		}
		rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
		// The words as before: its own record says it was stopped.
		check(t, rec, "grafana", OutcomeStopped, "failed: the operation was stopped")
	})
}
