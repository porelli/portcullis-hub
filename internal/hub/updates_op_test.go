package hub

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/state"
)

// The update op (updates_op.go, contract §11.7 "update") against the fake
// engine: a git-backed grafana on updOldImage with one data volume; the
// new revision's up writes "v2" into it (the new version migrating its
// data), so a rollback is seen in the volume.

var updAdmin = directory.Human("root")

const updVol = "portcullis-grafana_data"

type updOp struct {
	f *syncFixture
	h *Hub
	t *testing.T

	mu        sync.Mutex
	unhealthy bool
	hookExit  int
	hookGate  chan struct{}
	hookIn    chan struct{}
}

func newUpdOp(t *testing.T) *updOp {
	t.Helper()
	withReadyWait(t, time.Second, 10*time.Millisecond)
	old := updateHealthWait
	updateHealthWait = 300 * time.Millisecond
	t.Cleanup(func() { updateHealthWait = old })
	f, h := newUpdFixture(t)
	u := &updOp{f: f, h: h, t: t}
	f.engine.addVolume(updVol, "portcullis-grafana", "data", 1000, fakeFile{Name: "doc.txt", Mode: 0644, UID: 1000, GID: 1000, Body: "v1"})
	f.runner.upHook = func(project string) {
		if project != "portcullis-grafana" {
			return
		}
		f.engine.mu.Lock()
		var keep []docker.Container
		for _, c := range f.engine.containers {
			if c.Labels[docker.LabelProject] != project {
				keep = append(keep, c)
			}
		}
		f.engine.containers = append(keep, container("gf-web", project, "web", "running"))
		f.engine.mu.Unlock()
		if v := h.Template("grafana"); v != nil && strings.Contains(string(v.ReadCompose()), updNewImage) {
			f.engine.setVolumeFile(updVol, "doc.txt", "v2", 1000)
		}
	}
	f.runner.onDown = func(project string) {
		f.engine.mu.Lock()
		var keep []docker.Container
		for _, c := range f.engine.containers {
			if c.Labels[docker.LabelProject] != project {
				keep = append(keep, c)
			}
		}
		f.engine.containers = keep
		f.engine.mu.Unlock()
	}
	f.engine.mu.Lock()
	f.engine.stateHook = func(id string, st docker.State) docker.State {
		u.mu.Lock()
		defer u.mu.Unlock()
		if u.unhealthy {
			st.Health = "unhealthy"
		}
		return st
	}
	f.engine.execStdin = func(id string, in docker.ExecInput) (*docker.ExecResult, error) {
		if len(in.Cmd) > 0 && in.Cmd[0] == "update-check" {
			u.mu.Lock()
			gate, entered, code := u.hookGate, u.hookIn, u.hookExit
			u.mu.Unlock()
			if entered != nil {
				close(entered)
			}
			if gate != nil {
				<-gate
			}
			return &docker.ExecResult{ExitCode: code, Output: []byte("checked\n")}, nil
		}
		return &docker.ExecResult{Output: []byte("ok\n")}, nil
	}
	f.engine.mu.Unlock()
	if err := h.RestartApp("grafana"); err != nil {
		t.Fatal(err)
	}
	return u
}

// bump commits the new pin (with an updated hook when hook) and syncs.
func (u *updOp) bump(hook bool) {
	u.t.Helper()
	m := grafanaManifest
	if hook {
		m += "hooks:\n  - name: update-check\n    service: web\n    command: [\"update-check\"]\n    when: [updated]\n"
	}
	writeFile(u.t, filepath.Join(u.f.upstream, "grafana", "manifest.yaml"), m)
	u.f.commitFile(u.t, "grafana/compose.yml", updCompose(updNewImage))
	u.h.SyncSourcesAs(SyncAPI)
	if v, _ := u.h.UpdateViewOf("grafana"); v.Status != UpdateAvailable {
		u.t.Fatalf("not available: %+v", v)
	}
}

func (u *updOp) start(req UpdateRequest) (OpRecord, error) {
	u.t.Helper()
	pv, err := u.h.UpdatePreviewOf("grafana")
	if err != nil {
		u.t.Fatal(err)
	}
	if req.PlanHash == "" {
		req.PlanHash = pv.PlanHash
	}
	a, err := u.h.StartUpdate("grafana", req, updAdmin)
	if err != nil {
		return OpRecord{}, err
	}
	return waitOp(u.t, u.h, "grafana", a.OpID), nil
}

func (u *updOp) doc() string {
	b, _ := u.f.engine.volumeFile(updVol, "doc.txt")
	return b
}

func (u *updOp) state() (state.Revision, *state.KeptTemplate, *state.UpdateFailure) {
	u.h.mu.RLock()
	defer u.h.mu.RUnlock()
	var k *state.KeptTemplate
	if kk, ok := u.h.st.KeptTemplates["grafana"]; ok {
		k = &kk
	}
	var f *state.UpdateFailure
	if ff, ok := u.h.st.UpdateFailed["grafana"]; ok {
		f = &ff
	}
	return u.h.st.Revisions["grafana"], k, f
}

func TestUpdateOpApplies(t *testing.T) {
	u := newUpdOp(t)
	u.bump(true)
	rec, err := u.start(UpdateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if !rec.OK || rec.Result["result"] != "ok" || rec.Result["kind"] != "minor" {
		t.Fatalf("record %+v", rec)
	}
	for _, k := range []string{StepPreflight, StepPull, StepBackup, StepSwitch, StepStart, StepHealthy, StepDBVerify, StepFinalize} {
		if s := stepStates(rec)[k]; s != StepDone {
			t.Errorf("step %s: %s", k, s)
		}
	}
	r, k, f := u.state()
	if k != nil || f != nil || r.Commit != git(t, u.f.clone, "rev-parse", "HEAD") || r.Images["web"] != updNewImage {
		t.Fatalf("record %+v kept %+v failed %+v", r, k, f)
	}
	if _, err := os.Stat(u.h.keptDir("grafana")); !os.IsNotExist(err) {
		t.Fatal("the old snapshot is left")
	}
	if _, err := os.Stat(u.h.updateMarkerPath("grafana")); !os.IsNotExist(err) {
		t.Fatal("the marker is left")
	}
	if !strings.Contains(viewImage(t, u.h, "grafana"), updNewImage) || u.doc() != "v2" {
		t.Fatal("not on the new version")
	}
	backups, _ := u.h.ListBackups("grafana")
	if len(backups) != 1 || backups[0].Reason != BackupUpdate || rec.Result["archive"] != backups[0].Archive {
		t.Fatalf("backups %+v", backups)
	}
	if v, _ := u.h.UpdateViewOf("grafana"); v.Status != UpdateCurrent {
		t.Fatalf("status %s", v.Status)
	}
	// A restart keeps what it was updated to.
	if err := u.h.RestartApp("grafana"); err != nil || !strings.Contains(viewImage(t, u.h, "grafana"), updNewImage) {
		t.Fatalf("restart: %v", err)
	}
}

func (u *updOp) assertRolledBack(rec OpRecord) {
	u.t.Helper()
	if rec.OK || !rec.RolledBack || rec.Result["result"] != "rolled_back" {
		u.t.Fatalf("record %+v", rec)
	}
	r, k, _ := u.state()
	if k == nil || k.Kind != state.KeptUpdate || r.Images["web"] != updOldImage {
		u.t.Fatalf("not held again: %+v %+v", r, k)
	}
	if !strings.Contains(viewImage(u.t, u.h, "grafana"), updOldImage) {
		u.t.Fatal("not on the old pins")
	}
	if u.doc() != "v1" {
		u.t.Fatalf("data %q, want v1 (from the backup)", u.doc())
	}
	if c := u.f.runner.Calls(); c[len(c)-1] != "up:portcullis-grafana" {
		u.t.Fatalf("not started again: %v", c)
	}
	for _, k := range []string{UndoHold, UndoRestoreDB, UndoStartOld} {
		if s := stepStates(rec)[k]; s != StepDone {
			u.t.Errorf("undo step %s: %s", k, s)
		}
	}
}

func TestUpdateOpFailedHookRollsBackAndPauses(t *testing.T) {
	u := newUpdOp(t)
	u.bump(true)
	u.hookExit = 1
	rec, err := u.start(UpdateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	u.assertRolledBack(rec)
	if !strings.Contains(rec.Error, "hook update-check") {
		t.Fatalf("error %q", rec.Error)
	}
	_, _, f := u.state()
	if f == nil || f.Archive != rec.Result["archive"] || f.OpID != rec.OpID {
		t.Fatalf("failure %+v", f)
	}
	v, _ := u.h.UpdateViewOf("grafana")
	if v.Status != UpdateFailedSt || v.Automatic {
		t.Fatalf("view %+v", v)
	}
	u.h.mu.RLock()
	din := u.h.doctorUpdatesLocked()
	u.h.mu.RUnlock()
	if len(din) != 1 || din[0].Failed == "" || din[0].Archive != rec.Result["archive"] {
		t.Fatalf("doctor inputs %+v", din)
	}
	// Paused: the window doesn't try it.
	u.h.srvT.now = func() time.Time { return time.Date(2026, 12, 10, 3, 30, 0, 0, time.Local) }
	if a := u.h.autoUpdatesTick(u.h.now()); a != nil {
		t.Fatal("the window ran a paused instance")
	}
	// An administrator resumes it.
	if err := u.h.ResumeUpdates("grafana", updAdmin); err != nil {
		t.Fatal(err)
	}
	if err := u.h.ResumeUpdates("grafana", updAdmin); errStatus(err) != 409 {
		t.Fatalf("second resume: %v", err)
	}
	if v, _ := u.h.UpdateViewOf("grafana"); v.Status != UpdateAvailable || !v.Automatic {
		t.Fatalf("view %+v", v)
	}
	// A successful update by hand ends a pause too.
	u.hookExit = 0
	u.h.recordUpdateFailure("grafana", state.UpdateFailure{At: time.Now(), Error: "x"})
	if rec, _ := u.start(UpdateRequest{}); !rec.OK {
		t.Fatalf("second update %+v", rec)
	}
	if _, _, f := u.state(); f != nil {
		t.Fatal("still paused")
	}
}

func TestUpdateOpUnhealthyRollsBack(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	u.mu.Lock()
	u.unhealthy = true
	u.mu.Unlock()
	rec, err := u.start(UpdateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	u.mu.Lock()
	u.unhealthy = false
	u.mu.Unlock()
	if !strings.Contains(rec.Error, "not healthy after") {
		t.Fatalf("error %q", rec.Error)
	}
	u.assertRolledBack(rec)
}

func TestUpdateOpStopRollsBackWithoutPausing(t *testing.T) {
	u := newUpdOp(t)
	u.bump(true)
	gate, in := make(chan struct{}), make(chan struct{})
	u.mu.Lock()
	u.hookGate, u.hookIn = gate, in
	u.mu.Unlock()
	pv, _ := u.h.UpdatePreviewOf("grafana")
	a, err := u.h.StartUpdate("grafana", UpdateRequest{PlanHash: pv.PlanHash}, updAdmin)
	if err != nil {
		t.Fatal(err)
	}
	<-in
	if _, err := u.h.StopOp("grafana", updAdmin); err != nil {
		t.Fatal(err)
	}
	close(gate)
	rec := waitOp(t, u.h, "grafana", a.OpID)
	if rec.OK || rec.StoppedBy == "" {
		t.Fatalf("record %+v", rec)
	}
	r, k, f := u.state()
	if k == nil || r.Images["web"] != updOldImage || f != nil || u.doc() != "v1" {
		t.Fatalf("record %+v kept %+v failure %+v doc %q", r, k, f, u.doc())
	}
}

func TestUpdateOpStopBeforeTheBackupChangesNothing(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	entered, release := make(chan struct{}), make(chan struct{})
	u.f.engine.mu.Lock()
	u.f.engine.pullFn = nil
	u.f.engine.mu.Unlock()
	var once sync.Once
	u.h.testHookAwaitDelivery = func(string) {
		once.Do(func() { close(entered); <-release })
	}
	pv, _ := u.h.UpdatePreviewOf("grafana")
	a, err := u.h.StartUpdate("grafana", UpdateRequest{PlanHash: pv.PlanHash}, updAdmin)
	if err != nil {
		t.Fatal(err)
	}
	<-entered
	if _, err := u.h.StopOp("grafana", updAdmin); err != nil {
		t.Fatal(err)
	}
	close(release)
	rec := waitOp(t, u.h, "grafana", a.OpID)
	if rec.OK || rec.StoppedBy == "" {
		t.Fatalf("record %+v", rec)
	}
	r, k, _ := u.state()
	if k == nil || r.Images["web"] != updOldImage || u.doc() != "v1" {
		t.Fatalf("record %+v kept %+v", r, k)
	}
	if c := u.f.runner.Calls(); c[len(c)-1] != "up:portcullis-grafana" {
		t.Fatalf("not started again: %v", c)
	}
}

func TestUpdateOpRefusals(t *testing.T) {
	u := newUpdOp(t)
	if _, err := u.h.StartUpdate("grafana", UpdateRequest{PlanHash: "x"}, updAdmin); errStatus(err) != 409 || !strings.Contains(err.Error(), "no update available") {
		t.Fatalf("no update: %v", err)
	}
	u.bump(false)
	if _, err := u.h.StartUpdate("grafana", UpdateRequest{PlanHash: "0000"}, updAdmin); errStatus(err) != 409 || !strings.Contains(err.Error(), "changed since the preview") {
		t.Fatalf("plan hash: %v", err)
	}
	if _, err := u.h.StartUpdate("nope", UpdateRequest{}, updAdmin); errStatus(err) != 404 {
		t.Fatalf("unknown: %v", err)
	}
	// The database flow's kept version: its upgrade applies the update.
	u.h.mu.Lock()
	k := u.h.st.KeptTemplates["grafana"]
	k.Kind = state.KeptDatabase
	u.h.st.KeptTemplates["grafana"] = k
	u.h.mu.Unlock()
	pv, _ := u.h.UpdatePreviewOf("grafana")
	if pv.Status != UpdateDatabase || len(pv.Refusals) == 0 || !strings.Contains(pv.Refusals[0], "database upgrade applies this update") {
		t.Fatalf("preview %+v", pv)
	}
	if _, err := u.h.StartUpdate("grafana", UpdateRequest{PlanHash: pv.PlanHash}, updAdmin); errStatus(err) != 409 {
		t.Fatalf("database: %v", err)
	}
}

func TestUpdateRecoverAfterCrash(t *testing.T) {
	for _, step := range []string{"stopped", "switched", "finalizing"} {
		t.Run(step, func(t *testing.T) {
			u := newUpdOp(t)
			u.bump(false)
			u.h.mu.RLock()
			kept, prior := u.h.st.KeptTemplates["grafana"], u.h.st.Revisions["grafana"]
			u.h.mu.RUnlock()
			entry, err := u.h.backupCtx(t.Context(), "grafana", BackupUpdate, true)
			if err != nil {
				t.Fatal(err)
			}
			next := prior
			next.Commit, next.Images = git(t, u.f.clone, "rev-parse", "HEAD"), map[string]string{"web": updNewImage}
			m := &updateMarker{Archive: entry.Archive, Kept: kept, Prior: prior, Target: next, Running: true, Step: step}
			if step != "stopped" {
				u.h.mu.Lock()
				u.h.dropKeptLocked("grafana")
				u.h.st.Revisions["grafana"] = next
				u.h.rebuildLocked()
				u.h.mu.Unlock()
				u.f.engine.setVolumeFile(updVol, "doc.txt", "v2", 1000)
			}
			if err := u.h.writeUpdateMarker("grafana", m); err != nil {
				t.Fatal(err)
			}
			u.h.RecoverUpdates()
			deadline := time.Now().Add(10 * time.Second)
			for time.Now().Before(deadline) {
				if _, err := os.Stat(u.h.updateMarkerPath("grafana")); errors.Is(err, os.ErrNotExist) {
					break
				}
				time.Sleep(10 * time.Millisecond)
			}
			u.h.Wait()
			r, k, f := u.state()
			if step == "finalizing" {
				if k != nil || r.Images["web"] != updNewImage || f != nil {
					t.Fatalf("not finished: %+v %+v %+v", r, k, f)
				}
				return
			}
			if k == nil || r.Images["web"] != updOldImage || u.doc() != "v1" || f == nil {
				t.Fatalf("not rolled back: %+v %+v %+v doc %q", r, k, f, u.doc())
			}
			if c := u.f.runner.Calls(); c[len(c)-1] != "up:portcullis-grafana" {
				t.Fatalf("not started: %v", c)
			}
		})
	}
}

func TestUpdateModes(t *testing.T) {
	u := newUpdOp(t)
	if err := u.h.SetUpdateMode("grafana", "sometimes", updAdmin); errStatus(err) != 400 {
		t.Fatalf("bad mode: %v", err)
	}
	if err := u.h.SetUpdateMode("nope", state.UpdateManual, updAdmin); errStatus(err) != 404 {
		t.Fatalf("unknown: %v", err)
	}
	u.bump(false)
	if v, _ := u.h.UpdateViewOf("grafana"); v.Mode != state.UpdateAutoMinor || !v.Automatic {
		t.Fatalf("default %+v", v)
	}
	if err := u.h.SetUpdateMode("grafana", state.UpdateManual, updAdmin); err != nil {
		t.Fatal(err)
	}
	if v, _ := u.h.UpdateViewOf("grafana"); v.Mode != state.UpdateManual || v.Automatic {
		t.Fatalf("manual %+v", v)
	}
	if err := u.h.SetUpdateMode("grafana", state.UpdateAutoMinor, updAdmin); err != nil {
		t.Fatal(err)
	}
	u.h.mu.RLock()
	_, stored := u.h.st.UpdateModes["grafana"]
	u.h.mu.RUnlock()
	if stored {
		t.Fatal("the default is stored")
	}
}

func TestUpdateMajorNeedsAutoAll(t *testing.T) {
	u := newUpdOp(t)
	m := grafanaManifest + "updates:\n  major: 2\n"
	writeFile(t, filepath.Join(u.f.upstream, "grafana", "manifest.yaml"), m)
	u.f.commitFile(t, "grafana/compose.yml", updCompose(updNewImage))
	u.h.SyncSourcesAs(SyncAPI)
	v, _ := u.h.UpdateViewOf("grafana")
	if v.Kind != "major" || v.Automatic || v.TemplateMajor == nil || v.TemplateMajor.To != 2 {
		t.Fatalf("view %+v", v)
	}
	if err := u.h.SetUpdateMode("grafana", state.UpdateAutoAll, updAdmin); err != nil {
		t.Fatal(err)
	}
	if v, _ := u.h.UpdateViewOf("grafana"); !v.Automatic {
		t.Fatalf("auto_all %+v", v)
	}
}

func TestUpdateSecurityOverdue(t *testing.T) {
	u := newUpdOp(t)
	m := grafanaManifest + "updates:\n  security:\n    - service: web\n      fixed_in: \"3.24\"\n      advisories: [CVE-2026-12345]\n"
	writeFile(t, filepath.Join(u.f.upstream, "grafana", "manifest.yaml"), m)
	u.f.commitFile(t, "grafana/compose.yml", updCompose(updNewImage))
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	u.h.srvT.now = func() time.Time { return now }
	u.h.SyncSourcesAs(SyncAPI)
	v, _ := u.h.UpdateViewOf("grafana")
	if v.Security == nil || v.Security.Since == nil || !v.Security.Since.Equal(now) || v.Security.Overdue || strings.Join(v.Security.Advisories, ",") != "CVE-2026-12345" {
		t.Fatalf("security %+v", v.Security)
	}
	now = now.Add(8 * 24 * time.Hour)
	if v, _ := u.h.UpdateViewOf("grafana"); !v.Security.Overdue {
		t.Fatal("not overdue after 8 days")
	}
	if err := u.h.SetUpdateSettings(state.UpdateSettings{WindowStart: "03:00", WindowEnd: "05:00", SecurityDays: 10}, updAdmin); err != nil {
		t.Fatal(err)
	}
	if v, _ := u.h.UpdateViewOf("grafana"); v.Security.Overdue {
		t.Fatal("overdue under a 10-day delay")
	}
}

func TestUpdateSettingsValidation(t *testing.T) {
	_, h := newUpdFixture(t)
	if s := h.UpdateSettingsOf(); s.WindowStart != "03:00" || s.WindowEnd != "05:00" || s.SecurityDays != 7 {
		t.Fatalf("defaults %+v", s)
	}
	for _, bad := range []state.UpdateSettings{
		{WindowStart: "3:00", WindowEnd: "05:00", SecurityDays: 7},
		{WindowStart: "03:00", WindowEnd: "24:00", SecurityDays: 7},
		{WindowStart: "03:00", WindowEnd: "03:00", SecurityDays: 7},
		{WindowStart: "03:00", WindowEnd: "05:00", SecurityDays: 0},
		{WindowStart: "03:00", WindowEnd: "05:00", SecurityDays: 91},
	} {
		if err := h.SetUpdateSettings(bad, updAdmin); errStatus(err) != 400 {
			t.Errorf("%+v: %v", bad, err)
		}
	}
	if err := h.SetUpdateSettings(state.UpdateSettings{WindowStart: "23:00", WindowEnd: "01:30", SecurityDays: 3}, updAdmin); err != nil {
		t.Fatal(err)
	}
	if s := h.UpdateSettingsOf(); s.WindowStart != "23:00" || s.SecurityDays != 3 {
		t.Fatalf("saved %+v", s)
	}
}

// The run re-checks the plan under the instance's lock (the batch and a
// start that raced a sync reach it with a stale hash).
func TestUpdateRunRechecksThePlan(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	_, _, err := u.h.runOpSync("grafana", OpUpdate, updAdmin, updateSteps(true), func(ctx context.Context, ready func()) (map[string]string, []string, error) {
		return u.h.runUpdate(ctx, "grafana", UpdateRequest{PlanHash: "stale"}, updAdmin, ready)
	})
	if errStatus(err) != 409 || !strings.Contains(err.Error(), "changed since the preview") {
		t.Fatalf("stale hash: %v", err)
	}
	if backups, _ := u.h.ListBackups("grafana"); len(backups) != 0 {
		t.Fatal("a backup for a refused update")
	}
}

// A sync that moves the template during the update (after its preflight)
// fails the switch: rolled back, never switched to an unpreviewed version.
func TestUpdateSyncDuringTheUpdateRollsBack(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	var once sync.Once
	u.h.testHookAwaitDelivery = func(string) {
		once.Do(func() {
			u.f.commitFile(t, "grafana/compose.yml", updCompose(strings.Replace(updNewImage, "2222", "5555", 1)))
			u.h.SyncSourcesAs(SyncAPI)
		})
	}
	rec, err := u.start(UpdateRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if rec.OK || !strings.Contains(rec.Error, "the template changed during the update") {
		t.Fatalf("record %+v", rec)
	}
	r, k, _ := u.state()
	if k == nil || r.Images["web"] != updOldImage || !strings.Contains(viewImage(t, u.h, "grafana"), updOldImage) {
		t.Fatalf("not kept on the old pins: %+v %+v", r, k)
	}
}
