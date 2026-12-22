package hub

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/state"
)

// Backups, restores, restores into a new id, creates and deletes report
// their steps and can be stopped (contract §11.4–11.7).

// auditEntry is a's first entry with action (zero when none).
func auditEntry(a *fakeAudit, action string) directory.AuditEntry {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, e := range a.entries {
		if e.Action == action {
			return e
		}
	}
	return directory.AuditEntry{}
}

// grafanaRunning: grafana-b's project has a running container.
func grafanaRunning(f *fixture) bool {
	f.engine.mu.Lock()
	defer f.engine.mu.Unlock()
	for _, c := range f.engine.containers {
		if c.Project() == projectName("grafana-b") && c.State == "running" {
			return true
		}
	}
	return false
}

func allDone(t *testing.T, r OpRecord) {
	t.Helper()
	for _, s := range r.Steps {
		if s.State != StepDone {
			t.Errorf("step %s: %s (%s)", s.Key, s.State, s.Detail)
		}
	}
}

// partialLeftovers are the .partial archives and staging directories in
// id's backup directory.
func partialLeftovers(f *fixture, id string) []string {
	var out []string
	es, _ := os.ReadDir(filepath.Join(f.data, "backups", id))
	for _, e := range es {
		if strings.HasSuffix(e.Name(), ".partial") || strings.HasPrefix(e.Name(), ".staging-") {
			out = append(out, e.Name())
		}
	}
	return out
}

func TestBackupSteps(t *testing.T) {
	f, _, _ := grafanaB(t)
	a, err := f.h.StartBackup("grafana-b", directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := waitOp(t, f.h, "grafana-b", a.OpID)
	if !r.OK {
		t.Fatalf("record %+v", r)
	}
	if got := stepKeys(r); !slices.Equal(got, []string{StepStop, "volume:grafana-data", StepArchive, StepStart}) {
		t.Fatalf("steps %v", got)
	}
	allDone(t, r)
	if r.Before["running"] != "true" || r.Stoppable {
		t.Errorf("before %v stoppable %v", r.Before, r.Stoppable)
	}
	// Not running: no stop / start.
	f.runner.onDown(projectName("grafana-b"))
	a, err = f.h.StartBackup("grafana-b", directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(1100 * time.Millisecond) // another second: another archive name
	r = waitOp(t, f.h, "grafana-b", a.OpID)
	if got := stepKeys(r); !r.OK || !slices.Equal(got, []string{"volume:grafana-data", StepArchive}) {
		t.Fatalf("steps %v (%+v)", got, r)
	}
}

// TestStopBackup: a Stop while a volume is copied deletes the partial
// archive and starts the app again; no archive is listed.
func TestStopBackup(t *testing.T) {
	f, audit, _ := grafanaB(t)
	reached, release := blockStep(t, f.h, "volume:grafana-data")
	a, err := f.h.StartBackup("grafana-b", directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := stopAndWait(t, f.h, "grafana-b", a.OpID, reached, release)
	if !r.Stopped() || r.Error != "" || r.Stoppable {
		t.Fatalf("record %+v", r)
	}
	if l, _ := f.h.ListBackups("grafana-b"); len(l) != 0 {
		t.Errorf("archives %+v", l)
	}
	if lo := partialLeftovers(f, "grafana-b"); len(lo) != 0 {
		t.Errorf("leftovers %v", lo)
	}
	if !grafanaRunning(f) || !f.h.IsEnabled("grafana-b") {
		t.Error("not running again")
	}
	if stepOf(r, StepStop).State != StepUndone || stepOf(r, UndoStart).State != StepDone || stepOf(r, UndoArchive).State != StepDone {
		t.Errorf("steps %+v", r.Steps)
	}
	if e := auditEntry(audit, "backup.stop"); e.Result != "ok" || e.Detail != "volume:grafana-data" || e.Actor != "bob" {
		t.Errorf("audit %+v", e)
	}
}

// TestStopInterruptedBackup: a backup the Hub stopped half-way is
// stoppable; the Stop removes its partial archive and starts the app.
func TestStopInterruptedBackup(t *testing.T) {
	f, _, _ := grafanaB(t)
	f.runner.onDown(projectName("grafana-b"))
	dir := filepath.Join(f.data, "backups", "grafana-b")
	os.MkdirAll(filepath.Join(dir, ".staging-123"), 0700)
	os.WriteFile(filepath.Join(dir, "20261107T100000Z.tar.partial"), []byte("x"), 0600)
	t0 := time.Date(2026, 11, 7, 10, 0, 0, 0, time.UTC)
	f.h.recordOp("grafana-b", OpRecord{Op: OpBackup, OpID: "crashed2", At: t0, Running: true, Actor: "alice", Stoppable: true,
		Before: map[string]string{"running": "true", "stopped": "true"},
		Steps: []Step{{Key: StepStop, Label: "s", State: StepDone}, {Key: "volume:grafana-data", Label: "v", State: StepRunning},
			{Key: StepArchive, Label: "a", State: StepWaiting}, {Key: StepStart, Label: "st", State: StepWaiting}},
		Created: &Created{}})
	reloadOps(f.h)
	if r := f.h.LastOp("grafana-b"); !r.Interrupted || !r.Stoppable {
		t.Fatalf("interrupted %+v", r)
	}
	if _, err := f.h.StopOp("grafana-b", directory.Human("bob")); err != nil {
		t.Fatal(err)
	}
	r := waitOp(t, f.h, "grafana-b", "crashed2")
	if !r.Stopped() {
		t.Fatalf("record %+v", r)
	}
	if lo := partialLeftovers(f, "grafana-b"); len(lo) != 0 {
		t.Errorf("leftovers %v", lo)
	}
	if !grafanaRunning(f) {
		t.Error("not started again")
	}
}

func TestRestoreSteps(t *testing.T) {
	f, _, _ := grafanaB(t)
	entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(1100 * time.Millisecond)
	a, err := f.h.StartRestore("grafana-b", entry.Archive, directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := waitOp(t, f.h, "grafana-b", a.OpID)
	if !r.OK {
		t.Fatalf("record %+v", r)
	}
	if got := stepKeys(r); !slices.Equal(got, []string{StepVerify, StepPreBackup, StepVolumes, StepConfig, StepStart}) {
		t.Fatalf("steps %v", got)
	}
	allDone(t, r)
	for _, k := range []string{StepVerify, StepVolumes} {
		if s := stepOf(r, k); s.Percent == nil || *s.Percent != 100 {
			t.Errorf("%s percent %v", k, s.Percent)
		}
	}
}

// TestStopRestore: a Stop once the volumes were replaced rolls the
// restore back from the pre-restore backup (rolled_back), which stays
// listed; the app runs with its previous data.
func TestStopRestore(t *testing.T) {
	f, audit, _ := grafanaB(t)
	entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(1100 * time.Millisecond)
	putFiles(f, "portcullis_grafana-b-grafana-data", fakeFile{Name: "grafana.db", Mode: 0600, UID: 472, Body: "current"})
	reached, release := blockStep(t, f.h, StepConfig)
	a, err := f.h.StartRestore("grafana-b", entry.Archive, directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	<-reached
	if got := f.engine.volumeFiles("portcullis_grafana-b-grafana-data")["grafana.db"].Body; got != "v1" {
		t.Fatalf("volume not replaced yet: %q", got)
	}
	r := stopAndWait(t, f.h, "grafana-b", a.OpID, reached, release)
	if !r.Stopped() || !r.RolledBack || r.Error != "" {
		t.Fatalf("record %+v", r)
	}
	if got := f.engine.volumeFiles("portcullis_grafana-b-grafana-data")["grafana.db"].Body; got != "current" {
		t.Errorf("volume %q", got)
	}
	if l, _ := f.h.ListBackups("grafana-b"); len(l) != 2 {
		t.Errorf("backups %+v", l)
	}
	f.h.mu.RLock()
	st := f.h.st.Instances["grafana-b"].State
	f.h.mu.RUnlock()
	if st == state.InstanceRestoring || !f.h.IsEnabled("grafana-b") || !grafanaRunning(f) {
		t.Errorf("state %q enabled %v running %v", st, f.h.IsEnabled("grafana-b"), grafanaRunning(f))
	}
	if stepOf(r, StepVolumes).State != StepUndone || stepOf(r, UndoRollback).State != StepDone {
		t.Errorf("steps %+v", r.Steps)
	}
	if e := auditEntry(audit, "restore.stop"); e.Result != "ok" || e.Detail != StepConfig {
		t.Errorf("audit %+v", e)
	}
}

// TestStopRestoreBeforePreBackup: stopped before the pre-restore backup,
// nothing changed and nothing is rolled back.
func TestStopRestoreBeforePreBackup(t *testing.T) {
	f, _, _ := grafanaB(t)
	entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(1100 * time.Millisecond)
	putFiles(f, "portcullis_grafana-b-grafana-data", fakeFile{Name: "grafana.db", Mode: 0600, UID: 472, Body: "current"})
	reached, release := blockStep(t, f.h, StepPreBackup)
	a, err := f.h.StartRestore("grafana-b", entry.Archive, directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := stopAndWait(t, f.h, "grafana-b", a.OpID, reached, release)
	if !r.Stopped() || r.RolledBack {
		t.Fatalf("record %+v", r)
	}
	if got := f.engine.volumeFiles("portcullis_grafana-b-grafana-data")["grafana.db"].Body; got != "current" {
		t.Errorf("volume %q", got)
	}
	if l, _ := f.h.ListBackups("grafana-b"); len(l) != 1 {
		t.Errorf("backups %+v", l)
	}
	if !grafanaRunning(f) || !f.h.IsEnabled("grafana-b") {
		t.Error("not running")
	}
}

// TestStopRestoreAs: a Stop removes the new instance completely: its
// state, files, and the volumes and groups of the record's ledger.
func TestStopRestoreAs(t *testing.T) {
	f, audit, groups := grafanaB(t)
	entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	reached, release := blockStep(t, f.h, StepConfig)
	a, err := f.h.StartRestoreAs(entry.Archive, "grafana-c", directory.Human("alice"), nil, "")
	if err != nil {
		t.Fatal(err)
	}
	r := stopAndWait(t, f.h, "grafana-c", a.OpID, reached, release)
	if !r.Stopped() {
		t.Fatalf("record %+v", r)
	}
	if got := stepKeys(r)[:5]; !slices.Equal(got, []string{StepVerify, StepInstance, StepGroups, StepVolumes, StepConfig}) {
		t.Errorf("steps %v", got)
	}
	if !slices.Equal(r.Created.Groups, []string{"users_grafana-c", "admin_grafana-c"}) || !slices.Equal(r.Created.Volumes, []string{"portcullis_grafana-c-grafana-data"}) {
		t.Errorf("created %+v", r.Created)
	}
	if f.h.Template("grafana-c") != nil {
		t.Error("grafana-c still there")
	}
	f.h.mu.RLock()
	_, inState := f.h.st.Instances["grafana-c"]
	f.h.mu.RUnlock()
	if inState || slices.Contains(f.engine.volumeNames(), "portcullis_grafana-c-grafana-data") {
		t.Error("state or volume left")
	}
	if _, err := os.Stat(f.h.envPath("grafana-c")); !os.IsNotExist(err) {
		t.Errorf("env left: %v", err)
	}
	calls := groups.Calls()
	if !slices.Contains(calls, "-users_grafana-c:bob") || !slices.Contains(calls, "-admin_grafana-c:bob") {
		t.Errorf("groups %v", calls)
	}
	if e := auditEntry(audit, "restore.stop"); e.Result != "ok" || e.Target != "grafana-c" {
		t.Errorf("audit %+v", e)
	}
}

// blockingGroups blocks the creation of one group (outside the fake's
// lock) until release is closed.
type blockingGroups struct {
	*fakeGroups
	name             string
	reached, release chan struct{}
}

func (b *blockingGroups) CreateInstanceGroup(ctx context.Context, actor directory.Actor, name string) (bool, []string, error) {
	if name == b.name {
		close(b.reached)
		<-b.release
	}
	return b.fakeGroups.CreateInstanceGroup(ctx, actor, name)
}

// TestSyncWrappersKeepResult: the synchronous methods' records carry
// the same result and warnings as the background operations'.
func TestSyncWrappersKeepResult(t *testing.T) {
	f, _, _ := grafanaB(t)
	e, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	if r := f.h.LastOp("grafana-b"); r.Result["archive"] != e.Archive {
		t.Errorf("backup record %+v", r)
	}
	if _, err := f.h.RestoreInstanceAs(e.Archive, "grafana-c", directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	if r := f.h.LastOp("grafana-c"); r.Result["instance"] != "grafana-c" || r.Result["archive"] != e.Archive {
		t.Errorf("restore-as record %+v", r)
	}
	if _, err := f.h.CreateInstanceAs(CreateRequest{Template: "grafana", ID: "grafana-d", Label: "Test"}, directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	if r := f.h.LastOp("grafana-d"); r.Result["instance"] != "grafana-d" {
		t.Errorf("create record %+v", r)
	}
	res, err := f.h.DeleteInstance("grafana-c", "grafana-c", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	if r := f.h.LastOp("grafana-c"); r.Result["backup"] != res.Backup || r.Op != OpDelete {
		t.Errorf("delete record %+v", r)
	}
}

func TestCreateSteps(t *testing.T) {
	f := newInstanceFixture(t, nil)
	g := &fakeGroups{}
	f.h.SetGroups(g)
	a, err := f.h.StartCreate(CreateRequest{Template: "grafana", ID: "grafana-b", Label: "Test"}, directory.Human("alice"))
	if err != nil || a.Op != OpCreate || a.Instance != "grafana-b" {
		t.Fatalf("%+v %v", a, err)
	}
	r := waitOp(t, f.h, "grafana-b", a.OpID)
	if !r.OK || r.Result["instance"] != "grafana-b" {
		t.Fatalf("record %+v", r)
	}
	if got := stepKeys(r); !slices.Equal(got, []string{StepInstance, StepGroups}) {
		t.Fatalf("steps %v", got)
	}
	allDone(t, r)
	if !slices.Equal(r.Created.Groups, []string{"users_grafana-b", "admin_grafana-b"}) {
		t.Errorf("created %+v", r.Created)
	}
	// Refusals stay synchronous, nothing recorded.
	if _, err := f.h.StartCreate(CreateRequest{Template: "grafana", ID: "grafana-b", Label: "Test"}, directory.Human("alice")); statusOf(err) != 409 {
		t.Errorf("exists: %v", err)
	}
	if _, err := f.h.StartCreate(CreateRequest{Template: "grafana", ID: "Bad", Label: "Test"}, directory.Human("alice")); statusOf(err) != 400 {
		t.Errorf("bad id: %v", err)
	}
}

// TestStopCreate: a Stop removes the new instance and exactly the groups
// it created.
func TestStopCreate(t *testing.T) {
	f := newInstanceFixture(t, nil)
	audit := &fakeAudit{}
	f.h.SetAudit(audit)
	g := &blockingGroups{fakeGroups: &fakeGroups{}, name: "admin_grafana-b", reached: make(chan struct{}), release: make(chan struct{})}
	f.h.SetGroups(g)
	a, err := f.h.StartCreate(CreateRequest{Template: "grafana", ID: "grafana-b", Label: "Test"}, directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := stopAndWait(t, f.h, "grafana-b", a.OpID, g.reached, g.release)
	if !r.Stopped() {
		t.Fatalf("record %+v", r)
	}
	if f.h.Template("grafana-b") != nil {
		t.Error("instance still there")
	}
	calls := g.Calls()
	if !slices.Contains(calls, "-users_grafana-b:bob") || !slices.Contains(calls, "-admin_grafana-b:bob") {
		t.Errorf("groups %v (created %+v)", calls, r.Created)
	}
	if stepOf(r, StepInstance).State != StepUndone || stepOf(r, UndoInstance).State != StepDone {
		t.Errorf("steps %+v", r.Steps)
	}
	if e := auditEntry(audit, "create.stop"); e.Result != "ok" {
		t.Errorf("audit %+v", e)
	}
}

func TestDeleteSteps(t *testing.T) {
	f, _, _ := grafanaB(t)
	a, err := f.h.StartDelete("grafana-b", "grafana-b", directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := waitOp(t, f.h, "grafana-b", a.OpID)
	if !r.OK || !r.PointOfNoReturn || r.Stoppable {
		t.Fatalf("record %+v", r)
	}
	if got := stepKeys(r); !slices.Equal(got, []string{StepBackup, StepStop, StepVolumes, StepKeycloak, StepGroups, StepFiles}) {
		t.Fatalf("steps %v", got)
	}
	allDone(t, r)
}

// TestStopDeleteBeforeNoReturn: the delete is cancelled and the app is
// back as before; the delete's backup stays listed.
// seedPersonState gives grafana-b a credential's metadata and an AI
// state entry (removed only from the volumes step on).
func seedPersonState(f *fixture) {
	f.h.mu.Lock()
	defer f.h.mu.Unlock()
	f.h.st.Credentials["grafana-b"] = map[string]map[string]state.Credential{"pw": {"alice": {ID: "c1", Version: 1, UUID: "u1", CreatedBy: "alice"}}}
	if f.h.st.AIInstances == nil {
		f.h.st.AIInstances = map[string]state.AIInstance{}
	}
	f.h.st.AIInstances["grafana-b"] = state.AIInstance{Providers: []string{"p1"}}
	f.h.saveLocked()
}

// personStateKept: seedPersonState's entries are still there.
func personStateKept(t *testing.T, f *fixture) {
	t.Helper()
	f.h.mu.RLock()
	defer f.h.mu.RUnlock()
	if c := f.h.st.Credentials["grafana-b"]["pw"]["alice"]; c.ID != "c1" {
		t.Errorf("credential gone: %+v", f.h.st.Credentials)
	}
	if _, ok := f.h.st.AIInstances["grafana-b"]; !ok {
		t.Error("AI state gone")
	}
}

func TestStopDeleteBeforeNoReturn(t *testing.T) {
	f, audit, groups := grafanaB(t)
	seedPersonState(f)
	reached, release := blockStep(t, f.h, StepStop)
	a, err := f.h.StartDelete("grafana-b", "grafana-b", directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := stopAndWait(t, f.h, "grafana-b", a.OpID, reached, release)
	if !r.Stopped() || r.PointOfNoReturn {
		t.Fatalf("record %+v", r)
	}
	f.h.mu.RLock()
	e := f.h.st.Instances["grafana-b"]
	f.h.mu.RUnlock()
	if e.State == state.InstanceDeleting || e.Backup != "" || !f.h.IsEnabled("grafana-b") || !grafanaRunning(f) {
		t.Errorf("entry %+v enabled %v running %v", e, f.h.IsEnabled("grafana-b"), grafanaRunning(f))
	}
	if l, _ := f.h.ListBackups("grafana-b"); len(l) != 1 || l[0].Reason != BackupDelete {
		t.Errorf("backups %+v", l)
	}
	if f.engine.volumeFiles("portcullis_grafana-b-grafana-data")["grafana.db"].Body != "v1" || len(groups.Calls()) != 0 {
		t.Error("data or groups touched")
	}
	if e := auditEntry(audit, "delete.stop"); e.Result != "ok" || e.Detail != StepStop {
		t.Errorf("audit %+v", e)
	}
	personStateKept(t, f)
}

// TestStopDeleteAtVolumesStart: a Stop accepted at the start of the
// volumes step before NoReturn leaves NoReturn without effect and the
// delete is cancelled (nothing removed); one after NoReturn is refused
// 409 and the delete completes.
func TestStopDeleteAtVolumesStart(t *testing.T) {
	t.Run("stop first", func(t *testing.T) {
		f, _, _ := grafanaB(t)
		seedPersonState(f)
		reached, release := blockStep(t, f.h, StepVolumes) // Start runs the hook before NoReturn
		a, err := f.h.StartDelete("grafana-b", "grafana-b", directory.Human("alice"))
		if err != nil {
			t.Fatal(err)
		}
		r := stopAndWait(t, f.h, "grafana-b", a.OpID, reached, release)
		if !r.Stopped() || r.PointOfNoReturn {
			t.Fatalf("record %+v", r)
		}
		personStateKept(t, f)
		if f.engine.volumeFiles("portcullis_grafana-b-grafana-data")["grafana.db"].Body != "v1" || !f.h.IsEnabled("grafana-b") || !grafanaRunning(f) {
			t.Error("not back as before")
		}
	})
	t.Run("no return first", func(t *testing.T) {
		f, _, _ := grafanaB(t)
		reached, release := make(chan struct{}), make(chan struct{})
		f.h.testHookCommit = func(id, stage string) {
			if stage == "no_return" {
				close(reached)
				<-release
			}
		}
		a, err := f.h.StartDelete("grafana-b", "grafana-b", directory.Human("alice"))
		if err != nil {
			t.Fatal(err)
		}
		<-reached
		rec, err := f.h.StopOp("grafana-b", directory.Human("bob"))
		if statusOf(err) != 409 || !strings.Contains(err.Error(), "past the point of no return") || rec == nil || !rec.PointOfNoReturn {
			t.Errorf("stop: %+v %v", rec, err)
		}
		close(release)
		r := waitOp(t, f.h, "grafana-b", a.OpID)
		if !r.OK || r.StoppedAt != nil || f.h.Template("grafana-b") != nil {
			t.Fatalf("record %+v", r)
		}
	})
}

// TestStopDeleteAfterNoReturn: from the volumes step a Stop is refused
// 409 "past the point of no return — finishing"; the delete completes.
func TestStopDeleteAfterNoReturn(t *testing.T) {
	f, audit, _ := grafanaB(t)
	reached, release := blockStep(t, f.h, StepKeycloak)
	a, err := f.h.StartDelete("grafana-b", "grafana-b", directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	<-reached
	rec, err := f.h.StopOp("grafana-b", directory.Human("bob"))
	if statusOf(err) != 409 || !strings.Contains(err.Error(), "past the point of no return — finishing") || rec == nil || !rec.PointOfNoReturn {
		t.Fatalf("stop: %+v %v", rec, err)
	}
	close(release)
	r := waitOp(t, f.h, "grafana-b", a.OpID)
	if !r.OK || r.StoppedAt != nil {
		t.Fatalf("record %+v", r)
	}
	if f.h.Template("grafana-b") != nil {
		t.Error("not deleted")
	}
	if e := auditEntry(audit, "delete.stop"); e.Result != "refused" {
		t.Errorf("audit %+v", e)
	}
}

// TestStopInterruptedDeleteBeforeNoReturn: a delete the Hub stopped
// before its point of no return is stoppable and undone from its record.
func TestStopInterruptedDeleteBeforeNoReturn(t *testing.T) {
	f, _, _ := grafanaB(t)
	f.h.mu.Lock()
	e := f.h.st.Instances["grafana-b"]
	e.State, e.Backup = state.InstanceDeleting, "grafana-b/20261107T100000Z.tar"
	f.h.st.Instances["grafana-b"] = e
	f.h.st.SetEnabled("grafana-b", false)
	f.h.rebuildLocked()
	f.h.saveLocked()
	f.h.mu.Unlock()
	f.runner.onDown(projectName("grafana-b"))
	t0 := time.Date(2026, 11, 7, 10, 0, 0, 0, time.UTC)
	f.h.recordOp("grafana-b", OpRecord{Op: OpDelete, OpID: "crashed3", At: t0, Running: true, Actor: "alice", Stoppable: true,
		Before: map[string]string{"running": "true", "stopped": "true", "enabled": "true", "state": "", "had_entry": "true"},
		Steps: []Step{{Key: StepBackup, Label: "b", State: StepDone}, {Key: StepStop, Label: "s", State: StepRunning},
			{Key: StepVolumes, Label: "v", State: StepWaiting}},
		Created: &Created{}})
	reloadOps(f.h)
	if r := f.h.LastOp("grafana-b"); !r.Stoppable {
		t.Fatalf("not stoppable %+v", r)
	}
	if _, err := f.h.StopOp("grafana-b", directory.Human("bob")); err != nil {
		t.Fatal(err)
	}
	r := waitOp(t, f.h, "grafana-b", "crashed3")
	if !r.Stopped() {
		t.Fatalf("record %+v", r)
	}
	f.h.mu.RLock()
	e = f.h.st.Instances["grafana-b"]
	f.h.mu.RUnlock()
	if e.State == state.InstanceDeleting || !f.h.IsEnabled("grafana-b") || !grafanaRunning(f) {
		t.Errorf("entry %+v enabled %v", e, f.h.IsEnabled("grafana-b"))
	}
}

// TestInterruptedNotStoppable: the three cases recovered at start are
// stoppable false; a backup, a create and a delete before its point of
// no return are stoppable.
func TestInterruptedNotStoppable(t *testing.T) {
	steps := []Step{{Key: "x", State: StepRunning}}
	for _, c := range []struct {
		r    OpRecord
		want bool
	}{
		{OpRecord{Op: OpRestore, Steps: steps}, false},
		{OpRecord{Op: OpRestore, Steps: steps, Before: map[string]string{"new_id": "true"}}, false},
		{OpRecord{Op: OpDelete, Steps: steps, PointOfNoReturn: true}, false},
		{OpRecord{Op: OpDelete, Steps: steps}, true},
		{OpRecord{Op: OpBackup, Steps: steps}, true},
		{OpRecord{Op: OpCreate, Steps: steps}, true},
	} {
		r := c.r
		r.Running, r.Stoppable = true, true
		markInterrupted(&r)
		if r.Stoppable != c.want {
			t.Errorf("%s %v: stoppable %v", c.r.Op, c.r.Before, r.Stoppable)
		}
	}
	// A record whose gate was closed (it committed: stoppable false while
	// running, not stopping) stays not stoppable, whatever the op; one
	// interrupted while its undo ran (stopping) is stoppable again.
	for _, op := range []string{OpCreate, OpBackup, OpDelete, OpEnable, OpDisable} {
		r := OpRecord{Op: op, Steps: steps, Running: true}
		markInterrupted(&r)
		if r.Stoppable {
			t.Errorf("committed %s: stoppable", op)
		}
		r = OpRecord{Op: op, Steps: steps, Running: true, Stopping: true}
		markInterrupted(&r)
		if !r.Stoppable {
			t.Errorf("stopping %s: not stoppable", op)
		}
	}
}

// TestInterruptedBatchOutcomes: a batch the Hub stopped mid-run comes
// back from its stored record with every per-app step's outcome: the
// app whose turn it was stopped, the ones never reached not started, an
// ended one keeps its own (contract §11.7 "The op record").
func TestInterruptedBatchOutcomes(t *testing.T) {
	for _, op := range []string{OpUpdateBatch, OpDBUpgradeBatch} {
		f := newInstanceFixture(t, nil)
		h := f.h
		rec := OpRecord{Op: op, OpID: "0123456789abcdef", Running: true, Stoppable: true, Steps: []Step{
			{Key: "a", State: StepDone, Outcome: OutcomeUpdated, Detail: "updated (minor)"},
			{Key: "b", State: StepRunning, OpID: "fedcba9876543210"},
			{Key: "c", State: StepWaiting},
			{Key: "d", State: StepWaiting, Outcome: OutcomeNotStarted, Detail: "not started: an earlier upgrade failed"},
		}}
		data, err := json.Marshal(rec)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(h.opsDir(), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(h.opsDir(), opKeyUpdates+".json"), data, 0o600); err != nil {
			t.Fatal(err)
		}
		reloadOps(h)
		r := h.LastOp(opKeyUpdates)
		if r == nil || r.Running || !r.Interrupted {
			t.Fatalf("%s: record = %+v", op, r)
		}
		want := []struct{ state, outcome, detail string }{
			{StepDone, OutcomeUpdated, "updated (minor)"},
			{StepStopped, OutcomeStopped, ""},
			{StepWaiting, OutcomeNotStarted, "not started: the Hub stopped"},
			{StepWaiting, OutcomeNotStarted, "not started: an earlier upgrade failed"},
		}
		for i, w := range want {
			s := r.Steps[i]
			if s.State != w.state || s.Outcome != w.outcome || s.Detail != w.detail {
				t.Errorf("%s step %s = %s/%s/%q, want %s/%s/%q", op, s.Key, s.State, s.Outcome, s.Detail, w.state, w.outcome, w.detail)
			}
		}
	}
	// Any other operation's steps get no outcome.
	r := OpRecord{Op: OpBackup, Running: true, Steps: []Step{{Key: "x", State: StepRunning}, {Key: "y", State: StepWaiting}}}
	markInterrupted(&r)
	for _, s := range r.Steps {
		if s.Outcome != "" || s.Detail != "" {
			t.Errorf("backup step %s: outcome %q detail %q", s.Key, s.Outcome, s.Detail)
		}
	}
}

// TestCommittedCreateNotStoppableAfterRestart: a create interrupted
// after its gate closed comes back stoppable false (the gate persisted).
func TestCommittedCreateNotStoppableAfterRestart(t *testing.T) {
	f := newInstanceFixture(t, nil)
	f.h.SetGroups(&fakeGroups{})
	a, err := f.h.StartCreate(CreateRequest{Template: "grafana", ID: "grafana-b", Label: "Test"}, directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := waitOp(t, f.h, "grafana-b", a.OpID)
	// A restart: the op's goroutine is gone (its record ended before
	// finishAsync's last reads), then the records are read again.
	if !f.h.WaitTimeout(20 * time.Second) {
		t.Fatal("the create's goroutine never ended")
	}
	// As written while it ran past its gate: running, stoppable false.
	r.Running, r.OK = true, false
	f.h.recordOp("grafana-b", r)
	reloadOps(f.h)
	if got := f.h.LastOp("grafana-b"); !got.Interrupted || got.Stoppable {
		t.Fatalf("record %+v", got)
	}
	if _, err := f.h.StopOp("grafana-b", directory.Human("bob")); statusOf(err) != 409 {
		t.Errorf("stop: %v", err)
	}
	if f.h.Template("grafana-b") == nil {
		t.Error("the committed instance was removed")
	}
}

// TestStopBackupNotRunningStartsNothing: a backup that never took the
// app down (it wasn't running) starts nothing when stopped.
func TestStopBackupNotRunningStartsNothing(t *testing.T) {
	f, _, _ := grafanaB(t)
	f.runner.onDown(projectName("grafana-b"))
	reached, release := blockStep(t, f.h, "volume:grafana-data")
	a, err := f.h.StartBackup("grafana-b", directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	n := len(f.runner.Calls())
	r := stopAndWait(t, f.h, "grafana-b", a.OpID, reached, release)
	if !r.Stopped() || r.Before["stopped"] != "" || stepOf(r, UndoStart).Key != "" {
		t.Fatalf("record %+v", r)
	}
	if calls := f.runner.Calls()[n:]; len(calls) != 0 || grafanaRunning(f) {
		t.Errorf("started: %v", calls)
	}
}

// TestBackupRestartFailsKeepsRecord: a backup whose start-again fails
// ends with its own record — op backup, its op id, its steps (start
// failed), the archive as its result — and the restart's failure as its
// error; no separate restart record replaces it.
func TestBackupRestartFailsKeepsRecord(t *testing.T) {
	f, _, _ := grafanaB(t)
	f.runner.mu.Lock()
	f.runner.upErr = errors.New("up failed")
	f.runner.mu.Unlock()
	// Every record written while it runs is the backup's (the start
	// step's Start is the last one before the failure).
	var foreign []string
	var mu sync.Mutex
	f.h.testHookStepStart = func(op, key string) {
		if key != StepStart {
			return
		}
		go func() {
			for i := 0; i < 2000; i++ {
				if lo := f.h.LastOp("grafana-b"); lo != nil && lo.Op != OpBackup {
					mu.Lock()
					foreign = append(foreign, lo.Op+":"+lo.OpID)
					mu.Unlock()
					return
				}
				time.Sleep(50 * time.Microsecond)
			}
		}()
	}
	a, err := f.h.StartBackup("grafana-b", directory.Human("alice"))
	if err != nil {
		t.Fatal(err)
	}
	r := waitOp(t, f.h, "grafana-b", a.OpID)
	time.Sleep(150 * time.Millisecond)
	mu.Lock()
	if len(foreign) > 0 {
		t.Errorf("another record replaced the running backup's: %v", foreign)
	}
	mu.Unlock()
	if r.Op != OpBackup || r.OpID != a.OpID || r.OK || r.Running || r.Actor != "alice" {
		t.Fatalf("record %+v", r)
	}
	if !strings.Contains(r.Error, "was written, but starting grafana-b again failed") || !strings.Contains(r.Error, "up failed") {
		t.Errorf("error %q", r.Error)
	}
	if got := stepKeys(r); !slices.Equal(got, []string{StepStop, "volume:grafana-data", StepArchive, StepStart}) {
		t.Fatalf("steps %v", got)
	}
	if s := stepOf(r, StepStart); s.State != StepFailed {
		t.Errorf("start step %+v", s)
	}
	if stepOf(r, StepArchive).State != StepDone || r.Result["archive"] == "" {
		t.Errorf("archive step %+v, result %v", stepOf(r, StepArchive), r.Result)
	}
	if lo := f.h.LastOp("grafana-b"); lo == nil || lo.OpID != a.OpID || lo.Op != OpBackup {
		t.Errorf("last op %+v", lo)
	}
}
