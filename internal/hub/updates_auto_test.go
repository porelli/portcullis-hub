package hub

import (
	"path/filepath"
	"strings"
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
