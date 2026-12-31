package hub

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"github.com/portcullis/hub/internal/templates"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/runtime/kube"
	"github.com/portcullis/hub/internal/state"
)

// The db_upgrade op (contract §11.7, §13.19) against the fake engine: the
// helper's jobs are a fake that edits the fake volume as the real one
// edits the data.

var dbAdmin = directory.Human("root")

const helper1718 = "ghcr.io/porelli/portcullis-pg-upgrade:17-to-18@sha256:" + "1111111111111111111111111111111111111111111111111111111111111111"

// dbOpFixture: vik at 18 (runs_with [17, 18]: pending), its data 17 in a
// fake volume, enabled and running (pinned), with containers the fake
// runner's up makes.
type dbOpFixture struct {
	*fixture
	t       *testing.T
	mu      sync.Mutex
	upgrade func(s runtime.JobSpec) (*runtime.JobResult, error)
	cmds    []string
	version string // what psql answers
}

func newDBOpFixture(t *testing.T, files map[string]string) *dbOpFixture {
	t.Helper()
	if files == nil {
		files = vikFiles(18, "[17, 18]", "[17]")
	}
	d := &dbOpFixture{fixture: newFixtureExtra(t, map[string]map[string]string{"vik": files}, nil), t: t, version: "18"}
	restore := dbupgrade.SetHelperForTest("postgres", 17, 18, helper1718)
	t.Cleanup(restore)
	d.engine.addVolume(vikVol, "portcullis-vik", "vik-db-data", 70, fakeFile{Name: "PG_VERSION", Mode: 0600, UID: 70, GID: 70, Body: "17\n"}, fakeFile{Name: "base", Dir: true, Mode: 0700, UID: 70, GID: 70})
	d.engine.addVolume("portcullis-vik_files", "portcullis-vik", "files", 1000, fakeFile{Name: "doc.txt", Mode: 0644, UID: 1000, GID: 1000, Body: "hello"})
	setDataVersion(d.h, "vik", 17, pg17Img, "/var/lib/postgresql/data")
	d.engine.fx().inspectListed = true
	d.runner.upHook = func(project string) {
		if project != "portcullis-vik" {
			return
		}
		d.engine.mu.Lock()
		var keep []docker.Container
		for _, c := range d.engine.containers {
			if c.Labels["com.docker.compose.project"] != project {
				keep = append(keep, c)
			}
		}
		d.engine.containers = append(keep, container("vik-web", project, "web", "running"), container("vik-db1", project, "vik-db", "running"))
		d.engine.mu.Unlock()
	}
	d.runner.onDown = func(project string) {
		d.engine.mu.Lock()
		var keep []docker.Container
		for _, c := range d.engine.containers {
			if c.Labels["com.docker.compose.project"] != project {
				keep = append(keep, c)
			}
		}
		d.engine.containers = keep
		d.engine.mu.Unlock()
	}
	d.engine.setExec(func(id string, in docker.ExecInput) (*docker.ExecResult, error) {
		if slices.Contains(in.Cmd, "psql") {
			d.mu.Lock()
			defer d.mu.Unlock()
			return &docker.ExecResult{Output: []byte("1 " + d.version + "\n")}, nil
		}
		return &docker.ExecResult{Output: []byte("ok\n")}, nil
	})
	d.engine.setJob(func(s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error) {
		d.mu.Lock()
		d.cmds = append(d.cmds, s.Cmd[0]+" "+s.Volume.Name)
		up := d.upgrade
		d.mu.Unlock()
		switch s.Cmd[0] {
		case dbupgrade.CmdTrial:
			if body, ok := d.engine.volumeFile(s.Volume.Name, "PG_VERSION"); !ok || body != "17\n" {
				return &runtime.JobResult{ExitCode: 2, Output: []byte("PCU refused=no PostgreSQL 17 data in the copy\n")}, nil
			}
			return &runtime.JobResult{Output: []byte("PCU result=ok databases=4\n")}, nil
		case dbupgrade.CmdUpgrade:
			if up != nil {
				return up(s)
			}
			onLine("PCU phase=check pct=30")
			d.toUpgraded(s.Volume.Name, "done")
			return &runtime.JobResult{Output: []byte("PCU superuser=vik\nPCU phase=done pct=100\nPCU result=ok method=link from=17 to=18 layout=flat\n")}, nil
		case dbupgrade.CmdReverse:
			if j, _ := d.engine.volumeFile(s.Volume.Name, dbupgrade.JournalPath); dbupgrade.JournalCommitted(j) {
				return &runtime.JobResult{ExitCode: 5, Output: []byte("PCU refused=the new cluster started on linked files: restore the backup\n")}, nil
			}
			d.toOld(s.Volume.Name)
			return &runtime.JobResult{Output: []byte("PCU result=reversed\n")}, nil
		case dbupgrade.CmdFinalize:
			d.engine.setVolumeFile(s.Volume.Name, "17/docker/PG_VERSION", "\x00", 70)
			d.engine.setVolumeFile(s.Volume.Name, dbupgrade.JournalPath, "\x00", 70)
			return &runtime.JobResult{Output: []byte("PCU result=finalized\n")}, nil
		}
		return nil, errors.New("unexpected job " + s.Cmd[0])
	})
	if strings.Contains(files["manifest.yaml"], "\ninstances: multi\n") {
		// A multi-instance template has no default instance of its own.
		if err := d.h.CreateInstance("vik", "vik", nil); err != nil {
			t.Fatal(err)
		}
	}
	if err := d.h.Enable("vik"); err != nil {
		t.Fatal(err)
	}
	return d
}

// toUpgraded: the volume as the helper leaves it (step = journal step;
// "done" keeps the journal for finalize).
func (d *dbOpFixture) toUpgraded(vol, step string) {
	d.engine.setVolumeFile(vol, "PG_VERSION", "\x00", 70)
	d.engine.setVolumeFile(vol, "17/docker/PG_VERSION", "17\n", 70)
	d.engine.setVolumeFile(vol, "18/docker/PG_VERSION", "18\n", 70)
	d.engine.setVolumeFile(vol, dbupgrade.JournalPath, "from=17\nto=18\nlayout=flat\nmethod=link\nstep="+step+"\n", 70)
}

func (d *dbOpFixture) toOld(vol string) {
	d.engine.setVolumeFile(vol, "PG_VERSION", "17\n", 70)
	for _, n := range []string{"17/docker/PG_VERSION", "18/docker/PG_VERSION", dbupgrade.JournalPath} {
		d.engine.setVolumeFile(vol, n, "\x00", 70)
	}
}

func (d *dbOpFixture) jobCmds() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]string(nil), d.cmds...)
}

func (d *dbOpFixture) start(req DBUpgradeRequest) (OpRecord, error) {
	d.t.Helper()
	pv, err := d.h.DBUpgradePreview("vik")
	if err != nil {
		d.t.Fatal(err)
	}
	if req.PlanHash == "" {
		req.PlanHash = pv.PlanHash
	}
	if req.Typed == "" {
		req.Typed = pv.Typed
	}
	a, err := d.h.StartDBUpgrade("vik", req, dbAdmin)
	if err != nil {
		return OpRecord{}, err
	}
	return waitOp(d.t, d.h, "vik", a.OpID), nil
}

func (d *dbOpFixture) record() state.DataVersion {
	d.h.mu.RLock()
	defer d.h.mu.RUnlock()
	return d.h.st.DataVersions["vik"]["vik-db"]
}

func stepStates(r OpRecord) map[string]string {
	out := map[string]string{}
	for _, s := range r.Steps {
		out[s.Key] = s.State
	}
	return out
}

func TestDBUpgradePreview(t *testing.T) {
	d := newDBOpFixture(t, nil)
	pv, err := d.h.DBUpgradePreview("vik")
	if err != nil {
		t.Fatal(err)
	}
	if len(pv.Refusals) != 0 || len(pv.Services) != 1 || pv.Typed != "upgrade vik vik-db postgres 17 to 18" || len(pv.PlanHash) != 64 {
		t.Fatalf("%+v", pv)
	}
	s := pv.Services[0]
	if s.From != templates.PG(17) || s.To != templates.PG(18) || s.FromImage != pg17Img || s.ToImage != pg18Img || s.Helper != helper1718 || s.Volume != vikVol || s.FromPath != "/var/lib/postgresql/data" || s.ToPath != "/var/lib/postgresql" {
		t.Fatalf("%+v", s)
	}
	if !slices.Equal(pv.BackupScopes, []string{ScopeInstance}) || pv.DataCheckSkippable {
		t.Fatalf("scopes %v skippable %v", pv.BackupScopes, pv.DataCheckSkippable)
	}
	if !slices.ContainsFunc(pv.Steps, func(s Step) bool { return s.Key == "upgrade:vik-db:17-18" }) {
		t.Fatalf("steps %+v", pv.Steps)
	}
}

func TestDBUpgradeSteps(t *testing.T) {
	d := newDBOpFixture(t, nil)
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if !rec.OK || rec.Result["result"] != "ok" || rec.Result["archive"] == "" {
		t.Fatalf("record %+v", rec)
	}
	for k, st := range stepStates(rec) {
		if st != StepDone {
			t.Errorf("step %s %s", k, st)
		}
	}
	for _, k := range []string{StepPreflight, StepPull, StepBackup, StepVerifyBackup, "upgrade:vik-db:17-18", StepStart, StepHealthy, StepDBVerify, StepFinalize} {
		if _, ok := stepStates(rec)[k]; !ok {
			t.Errorf("no step %s", k)
		}
	}
	if v := d.record(); v.Major != templates.PG(18) || v.Image != pg18Img || v.DataPath != "/var/lib/postgresql" || v.Source != state.DataOp {
		t.Fatalf("record %+v", v)
	}
	// The helper, the target and the old image: through the streaming
	// pull (pullOpImages, no fixed deadline), one detail entry each.
	pulls := d.engine.Pulls()
	pull := stepOf(rec, StepPull)
	for _, ref := range []string{helper1718, pg18Img, pg17Img} {
		if !slices.Contains(pulls, ref) || !strings.Contains(pull.Detail, imageLabel(ref)+" — done") {
			t.Errorf("%s not pulled: pulls %v, detail %q", ref, pulls, pull.Detail)
		}
	}
	cmds := d.jobCmds()
	if len(cmds) != 3 || !strings.HasPrefix(cmds[0], "trial portcullis-dbtrial-vik-") || cmds[1] != "upgrade "+vikVol || cmds[2] != "finalize "+vikVol {
		t.Fatalf("jobs %v", cmds)
	}
	// The job's isolation as dbupgrade.PGJob builds it.
	calls := d.engine.jobCalls()
	if s := calls[1].Spec; s.User != "70:70" || s.Image != helper1718 || !slices.Contains(s.Env, "PCU_AMCHECK=1") {
		t.Fatalf("job %+v", s)
	}
	// The scratch volume is gone; the old cluster's files too.
	d.engine.vol().vmu.Lock()
	for name := range d.engine.vol().volumes {
		if strings.HasPrefix(name, "portcullis-dbtrial-") {
			t.Errorf("scratch volume %s left", name)
		}
	}
	d.engine.vol().vmu.Unlock()
	if _, ok := d.engine.volumeFile(vikVol, "17/docker/PG_VERSION"); ok {
		t.Fatal("finalize didn't run")
	}
	// The backup is listed with its reason, the marker gone.
	bs, _ := d.h.ListBackups("vik")
	if len(bs) != 1 || bs[0].Reason != BackupDBUpgrade || bs[0].Archive != rec.Result["archive"] {
		t.Fatalf("backups %+v", bs)
	}
	if _, err := os.Stat(d.h.dbMarkerPath("vik")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("marker left")
	}
	// The app runs on 18, unpinned.
	d.h.mu.RLock()
	out, _ := d.h.renderOverrideLocked(d.h.findLocked("vik"), d.h.st.Settings["vik"])
	d.h.mu.RUnlock()
	if strings.Contains(out, pg17Img) || strings.Contains(out, "!override") {
		t.Fatalf("still pinned:\n%s", out)
	}
	if dbs := d.h.InstanceDatabases("vik"); len(dbs) != 1 || dbs[0].Status != dbupgrade.StatusCurrent {
		t.Fatalf("%+v", dbs)
	}
}

func TestDBUpgradeRefusals(t *testing.T) {
	d := newDBOpFixture(t, nil)
	pv, _ := d.h.DBUpgradePreview("vik")
	for name, c := range map[string]struct {
		req    DBUpgradeRequest
		status int
		text   string
	}{
		"hash":       {DBUpgradeRequest{PlanHash: strings.Repeat("0", 64), Typed: pv.Typed}, 409, "the plan changed"},
		"typed":      {DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: "upgrade vik"}, 400, "type exactly"},
		"typed case": {DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: strings.ToUpper(pv.Typed)}, 400, "type exactly"},
		"scope":      {DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed, Backup: ScopeDatabase}, 400, "database-only backup isn't offered"},
		"scope bad":  {DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed, Backup: "none"}, 400, "backup must be"},
		"skip small": {DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed, SkipDataCheck: true}, 400, "only for databases of 20 GiB"},
		"skip ai":    {DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed, SkipDataCheck: true, ViaAI: true}, 400, "from the AI"},
	} {
		_, err := d.h.StartDBUpgrade("vik", c.req, dbAdmin)
		if errStatus(err) != c.status || err == nil || !strings.Contains(err.Error(), c.text) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if len(d.jobCmds()) != 0 {
		t.Fatal("a refused start ran a job")
	}
	if bs, _ := d.h.ListBackups("vik"); len(bs) != 0 {
		t.Fatal("a refused start took a backup")
	}
}

// The helper refuses (nothing changed): the app starts again on its old
// server, the records as they were, the backup kept.
func TestDBUpgradeRefusedJobStartsOld(t *testing.T) {
	d := newDBOpFixture(t, nil)
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		return &runtime.JobResult{ExitCode: 2, Output: []byte("PCU refused=pg_upgrade --check found a blocker (see the job output)\n")}, nil
	}
	ups := len(d.runner.Calls())
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if rec.OK || !strings.Contains(rec.Error, "found a blocker") || !strings.Contains(rec.Error, "rolled back") || !rec.RolledBack {
		t.Fatalf("record %+v", rec)
	}
	if v := d.record(); v.Major != templates.PG(17) || v.Image != pg17Img {
		t.Fatalf("record %+v", v)
	}
	if st := stepStates(rec); st["upgrade:vik-db:17-18"] != StepFailed || st[UndoStartOld] != StepDone || st[UndoRestoreDB] != "" {
		t.Fatalf("steps %v", st)
	}
	calls := d.runner.Calls()[ups:]
	if calls[len(calls)-1] != "up:portcullis-vik" {
		t.Fatalf("not started again: %v", calls)
	}
	if bs, _ := d.h.ListBackups("vik"); len(bs) != 1 {
		t.Fatal("the backup is gone")
	}
	if body, _ := d.engine.volumeFile(vikVol, "PG_VERSION"); body != "17\n" {
		t.Fatal("the data changed")
	}
}

// A failure past the commit point: the volume is refilled from the
// backup, byte for byte; the app runs on 17 again.
func TestDBUpgradeCommittedFailureRestores(t *testing.T) {
	d := newDBOpFixture(t, nil)
	d.engine.setVolumeFile(vikVol, "base/1", "rows", 70)
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toUpgraded(s.Volume.Name, "started")
		d.engine.setVolumeFile(s.Volume.Name, "base/1", "half-written", 70)
		return &runtime.JobResult{ExitCode: 5, Output: []byte("PCU error=vacuumdb failed\nPCU result=committed\n")}, nil
	}
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if rec.OK || !rec.RolledBack || stepStates(rec)[UndoRestoreDB] != StepDone {
		t.Fatalf("record %+v", rec)
	}
	if body, _ := d.engine.volumeFile(vikVol, "PG_VERSION"); body != "17\n" {
		t.Fatalf("PG_VERSION %q after the restore", body)
	}
	if body, _ := d.engine.volumeFile(vikVol, "base/1"); body != "rows" {
		t.Fatalf("data %q after the restore", body)
	}
	if _, ok := d.engine.volumeFile(vikVol, "18/docker/PG_VERSION"); ok {
		t.Fatal("the new cluster survived the restore")
	}
	if body, _ := d.engine.volumeFile("portcullis-vik_files", "doc.txt"); body != "hello" {
		t.Fatal("another volume was touched")
	}
	if v := d.record(); v.Major != templates.PG(17) {
		t.Fatalf("record %+v", v)
	}
}

// The app's check fails after the start: rolled back from the backup.
func TestDBUpgradeVerifyFailureRestores(t *testing.T) {
	d := newDBOpFixture(t, nil)
	d.version = "17"
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if rec.OK || !strings.Contains(rec.Error, "runs PostgreSQL 17, not 18") || stepStates(rec)[UndoRestoreDB] != StepDone {
		t.Fatalf("record %+v", rec)
	}
	if body, _ := d.engine.volumeFile(vikVol, "PG_VERSION"); body != "17\n" || d.record().Major != templates.PG(17) {
		t.Fatal("not restored")
	}
}

// A Stop while the job runs: the job is ended, the journal reversed, the
// app back on 17.
func TestDBUpgradeStopDuringJob(t *testing.T) {
	d := newDBOpFixture(t, nil)
	entered, release := make(chan struct{}), make(chan struct{})
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toUpgraded(s.Volume.Name, "linked")
		close(entered)
		<-release
		return &runtime.JobResult{ExitCode: 137}, errors.New("job cancelled: context canceled")
	}
	pv, _ := d.h.DBUpgradePreview("vik")
	a, err := d.h.StartDBUpgrade("vik", DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed}, dbAdmin)
	if err != nil {
		t.Fatal(err)
	}
	<-entered
	if _, err := d.h.StopOp("vik", dbAdmin); err != nil {
		t.Fatal(err)
	}
	close(release)
	rec := waitOp(t, d.h, "vik", a.OpID)
	if rec.OK || rec.StoppedBy == "" {
		t.Fatalf("record %+v", rec)
	}
	if !slices.Contains(d.jobCmds(), "reverse "+vikVol) {
		t.Fatalf("no reverse: %v", d.jobCmds())
	}
	if body, _ := d.engine.volumeFile(vikVol, "PG_VERSION"); body != "17\n" || d.record().Major != templates.PG(17) {
		t.Fatal("not as before")
	}
	if c := d.runner.Calls(); c[len(c)-1] != "up:portcullis-vik" {
		t.Fatalf("not started again: %v", c)
	}
}

// A rollback that fails holds the instance and names the backup.
func TestDBUpgradeRollbackFailureHolds(t *testing.T) {
	d := newDBOpFixture(t, nil)
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toUpgraded(s.Volume.Name, "started")
		d.engine.vol().vmu.Lock()
		d.engine.vol().copyToErr = func(string) error { return errors.New("disk full") }
		d.engine.vol().vmu.Unlock()
		return &runtime.JobResult{ExitCode: 5}, nil
	}
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if rec.OK || !strings.Contains(rec.Error, "the rollback failed") || !strings.Contains(rec.Error, "restore backup vik/") {
		t.Fatalf("record %+v", rec)
	}
	err = prepareErr(t, d.fixture)
	if errStatus(err) != 409 || !strings.Contains(err.Error(), "restore backup vik/") {
		t.Fatalf("held: %v", err)
	}
	if dbs := d.h.InstanceDatabases("vik"); dbs[0].Status != "failed" {
		t.Fatalf("%+v", dbs)
	}
}

// A Hub stop mid-way: the next start reverses (or restores) and starts
// the app on 17.
func TestDBUpgradeRecoverAfterCrash(t *testing.T) {
	for _, committed := range []bool{false, true} {
		d := newDBOpFixture(t, nil)
		pv, _ := d.h.DBUpgradePreview("vik")
		entry, err := d.h.backupCtxScoped(t.Context(), "vik", BackupDBUpgrade, true, nil)
		if err != nil {
			t.Fatal(err)
		}
		plan := dbupgrade.Plan{Instance: "vik", Template: "vik", Services: pv.Services}
		m := &dbMarker{Archive: entry.Archive, Plan: plan, Owners: map[string][2]int{"vik-db": {70, 70}}, Prior: map[string]state.DataVersion{"vik-db": d.record()}, Running: true, Step: "stopped"}
		if err := d.h.writeDBMarker("vik", m); err != nil {
			t.Fatal(err)
		}
		step := "linked"
		if committed {
			step = "started"
		}
		d.toUpgraded(vikVol, step)
		d.h.RecoverDBUpgrades()
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			if _, err := os.Stat(d.h.dbMarkerPath("vik")); errors.Is(err, os.ErrNotExist) {
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		d.h.Wait()
		if body, _ := d.engine.volumeFile(vikVol, "PG_VERSION"); body != "17\n" {
			t.Fatalf("committed=%v: PG_VERSION %q", committed, body)
		}
		// Past the commit point the journal isn't reversed: the backup is.
		if got := slices.Contains(d.jobCmds(), "reverse "+vikVol); got == committed {
			t.Fatalf("committed=%v: reverse jobs %v", committed, d.jobCmds())
		}
		if _, ok := d.engine.volumeFile(vikVol, "18/docker/PG_VERSION"); ok {
			t.Fatalf("committed=%v: the new cluster is left", committed)
		}
		if c := d.runner.Calls(); c[len(c)-1] != "up:portcullis-vik" {
			t.Fatalf("committed=%v: not started: %v", committed, c)
		}
	}
}

// A template that allows it: a database-only backup (scope database, the
// database volume alone); its restore keeps the other volumes.
func TestDBUpgradeDatabaseScope(t *testing.T) {
	files := vikFiles(18, "[17, 18]", "[17]")
	files["manifest.yaml"] = strings.Replace(files["manifest.yaml"], "    clients: [vik-init]\n", "    clients: [vik-init]\n    database_only_backup: true\n", 1)
	d := newDBOpFixture(t, files)
	pv, _ := d.h.DBUpgradePreview("vik")
	if !slices.Equal(pv.BackupScopes, []string{ScopeInstance, ScopeDatabase}) {
		t.Fatalf("scopes %v", pv.BackupScopes)
	}
	rec, err := d.start(DBUpgradeRequest{Backup: ScopeDatabase})
	if err != nil || !rec.OK {
		t.Fatalf("%v %+v", err, rec)
	}
	m, err := readManifest(filepath.Join(d.h.backupsDir(), filepath.FromSlash(rec.Result["archive"])))
	if err != nil {
		t.Fatal(err)
	}
	if m.Scope != ScopeDatabase || len(m.Volumes) != 1 || m.Volumes["vik-db-data"] != vikVol || m.Reason != BackupDBUpgrade {
		t.Fatalf("manifest %+v", m)
	}
	// Its manual restore keeps the files volume as it is now.
	d.engine.setVolumeFile("portcullis-vik_files", "doc.txt", "changed", 1000)
	if _, err := d.h.RestoreInstance("vik", rec.Result["archive"], dbAdmin); err != nil {
		t.Fatal(err)
	}
	if body, _ := d.engine.volumeFile("portcullis-vik_files", "doc.txt"); body != "changed" {
		t.Fatalf("the restore of a database-only backup emptied another volume (%q)", body)
	}
}

// A kept instance: the upgrade moves it onto the catalog's version.
func TestDBUpgradeKeptFinalizes(t *testing.T) {
	d := newDBOpFixture(t, nil)
	// Kept: its view is the 17 version, the catalog's 18 (no runs_with 17).
	keptDir := filepath.Join(d.h.keptDir("vik"), "vik")
	writeTpl(t, keptDir, vikFiles(17, "", ""))
	writeTpl(t, filepath.Join(d.src, "vik"), vikFiles(18, "", "[17]"))
	d.h.mu.Lock()
	d.h.st.KeptTemplates["vik"] = state.KeptTemplate{Template: "vik", Source: "local", Commit: "abc", Reason: "x"}
	d.h.mu.Unlock()
	// A git source (app updates, §11.12): the op re-records what it runs.
	git(t, d.src, "init", "-q", "-b", "main")
	git(t, d.src, "add", "-A")
	git(t, d.src, "commit", "-qm", "18")
	head := git(t, d.src, "rev-parse", "HEAD")
	d.h.mu.Lock()
	for i := range d.h.st.Sources {
		if d.h.st.Sources[i].Name == "local" {
			d.h.st.Sources[i].URL = d.src
		}
	}
	d.h.mu.Unlock()
	d.h.Discover()
	if vikMajor(d.h) != 17 {
		t.Fatal("not kept")
	}
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil || !rec.OK {
		t.Fatalf("%v %+v", err, rec)
	}
	if vikMajor(d.h) != 18 {
		t.Fatal("still on the kept version")
	}
	d.h.mu.RLock()
	_, kept := d.h.st.KeptTemplates["vik"]
	d.h.mu.RUnlock()
	if kept {
		t.Fatal("still recorded as kept")
	}
	if _, err := os.Stat(d.h.keptDir("vik")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("the snapshot is left")
	}
	d.h.mu.RLock()
	r := d.h.st.Revisions["vik"]
	d.h.mu.RUnlock()
	if r.Commit != head || !strings.Contains(r.Images["vik-db"], "postgres:18") {
		t.Fatalf("record after the upgrade %+v (head %s)", r, head)
	}
}

// The marker is JSON a later Hub reads back.
func TestDBMarkerRoundTrip(t *testing.T) {
	d := newDBOpFixture(t, nil)
	m := &dbMarker{OpID: "x", Archive: "vik/20260101T000000Z.tar", Owners: map[string][2]int{"vik-db": {70, 70}}, Step: "stopped"}
	if err := d.h.writeDBMarker("vik", m); err != nil {
		t.Fatal(err)
	}
	got, err := d.h.readDBMarker("vik")
	if err != nil || got.Archive != m.Archive || got.Owners["vik-db"] != [2]int{70, 70} {
		t.Fatalf("%+v %v", got, err)
	}
	b, _ := os.ReadFile(d.h.dbMarkerPath("vik"))
	var raw map[string]any
	if json.Unmarshal(b, &raw) != nil {
		t.Fatal("not JSON")
	}
}

// An archive is input: its data versions reach the override's pin (image,
// mount target). Only what the template allows is restored; the rest is
// dropped and the instance held until an administrator releases it.
func TestRestoreDataVersionsSanitized(t *testing.T) {
	good := state.DataVersion{Engine: "postgres", Major: templates.PG(17), Image: pg17Img, DataPath: "/var/lib/postgresql/data", Source: state.DataStart}
	for name, c := range map[string]struct {
		svc  string
		v    state.DataVersion
		want string
	}{
		"foreign image":     {"vik-db", state.DataVersion{Engine: "postgres", Major: templates.PG(17), Image: "evil.example/x:17@sha256:" + strings.Repeat("e", 64), Source: state.DataStart}, "isn't the engine's"},
		"non-digest image":  {"vik-db", state.DataVersion{Engine: "postgres", Major: templates.PG(17), Image: "postgres:17", Source: state.DataStart}, "isn't pinned by digest"},
		"unknown path":      {"vik-db", state.DataVersion{Engine: "postgres", Major: templates.PG(17), Image: pg17Img, DataPath: "/etc", Source: state.DataStart}, "unknown data path"},
		"undeclared":        {"web", good, "not a database service"},
		"other engine":      {"vik-db", state.DataVersion{Engine: "mysql", Major: templates.PG(17), Source: state.DataStart}, "another engine"},
		"not a major":       {"vik-db", state.DataVersion{Engine: "postgres", Major: templates.PG(1000), Source: state.DataStart}, "not a major"},
		"unknown source":    {"vik-db", state.DataVersion{Engine: "postgres", Major: templates.PG(17), Source: "archive"}, "unknown source"},
		"accepted (as is)":  {"vik-db", good, ""},
		"accepted (no img)": {"vik-db", state.DataVersion{Engine: "postgres", Major: templates.PG(17), Source: state.DataProbe}, ""},
	} {
		f := vikFixture(t, 18, "[17, 18]", "[17]")
		f.h.mu.Lock()
		f.h.applyConfigLocked("vik", instanceConfig{ID: "vik", Template: "vik", Default: true, DataVersions: map[string]state.DataVersion{c.svc: c.v}})
		got, ok := f.h.st.DataVersions["vik"][c.svc]
		hold := f.h.st.DBUpgradeFailed["vik"]
		f.h.mu.Unlock()
		if c.want == "" {
			if !ok || got != c.v || hold != "" {
				t.Errorf("%s: refused (%v %q)", name, ok, hold)
			}
			continue
		}
		if ok || !strings.Contains(hold, c.want) || !strings.HasPrefix(hold, DBArchiveHoldText) {
			t.Errorf("%s: kept=%v hold=%q", name, ok, hold)
		}
		if err := prepareErr(t, f); errStatus(err) != 409 {
			t.Errorf("%s: not held: %v", name, err)
		}
		// An administrator releases it (typed id), audited.
		if err := f.h.ReleaseDBHold("vik", "nope", dbAdmin); errStatus(err) != 400 {
			t.Errorf("%s: release without the typed id: %v", name, err)
		}
		if err := f.h.ReleaseDBHold("vik", "vik", dbAdmin); err != nil {
			t.Errorf("%s: release: %v", name, err)
		}
		if err := f.h.ReleaseDBHold("vik", "vik", dbAdmin); errStatus(err) != 409 {
			t.Errorf("%s: a second release: %v", name, err)
		}
	}
}

// The same through a real restore of a crafted archive: an enabled
// instance's restore fails (its start is held) and is rolled back to the
// pre-restore backup; a disabled one's completes with the record dropped
// and the instance held. The crafted image never reaches the override.
func TestRestoreCraftedArchiveDataVersions(t *testing.T) {
	for _, enabled := range []bool{true, false} {
		d := newDBOpFixture(t, nil)
		entry, err := d.h.BackupInstance("vik", dbAdmin)
		if err != nil {
			t.Fatal(err)
		}
		p := filepath.Join(d.h.backupsDir(), filepath.FromSlash(entry.Archive))
		names, data, _ := readArchive(t, p)
		inst := string(data["config/instance.yaml"])
		if !strings.Contains(inst, "data_versions:") {
			t.Fatalf("no data_versions archived:\n%s", inst)
		}
		inst = strings.Replace(inst, pg17Img, "evil.example/pwn:17@sha256:"+strings.Repeat("f", 64), 1)
		data["config/instance.yaml"] = []byte(inst)
		var m BackupManifest
		if err := json.Unmarshal(data[manifestMember], &m); err != nil {
			t.Fatal(err)
		}
		m.Files["config/instance.yaml"] = sha256Hex(string(data["config/instance.yaml"]))
		data[manifestMember], _ = json.Marshal(m)
		writeArchive(t, p, names, data)
		if !enabled {
			if err := d.h.Disable("vik"); err != nil {
				t.Fatal(err)
			}
		}
		_, rerr := d.h.RestoreInstance("vik", entry.Archive, dbAdmin)
		d.h.mu.RLock()
		v := d.h.st.DataVersions["vik"]["vik-db"]
		hold := d.h.st.DBUpgradeFailed["vik"]
		out, _ := d.h.renderOverrideLocked(d.h.findLocked("vik"), d.h.st.Settings["vik"])
		d.h.mu.RUnlock()
		if strings.Contains(v.Image, "evil.example") || strings.Contains(out, "evil.example") {
			t.Fatalf("enabled=%v: the crafted image survived: %+v\n%s", enabled, v, out)
		}
		if enabled {
			if rerr == nil || !strings.Contains(rerr.Error(), DBArchiveHoldText) || !strings.Contains(rerr.Error(), "put back") {
				t.Fatalf("enabled: restore %v", rerr)
			}
			continue
		}
		if rerr != nil || !strings.Contains(hold, "isn't the engine's") || v.Major != templates.PG(0) {
			t.Fatalf("disabled: restore %v, hold %q, record %+v", rerr, hold, v)
		}
		if err := prepareErr(t, d.fixture); errStatus(err) != 409 {
			t.Fatalf("disabled: not held: %v", err)
		}
	}
}

// Plan 4 part C: an instance on a worker is refused with the reason and
// the way around it (move it to the primary); on Kubernetes the op isn't
// refused for its runtime.
func TestDBUpgradeRuntimeRefusals(t *testing.T) {
	d := newDBOpFixture(t, nil)
	pv, err := d.h.DBUpgradePreview("vik")
	if err != nil || slices.ContainsFunc(pv.Refusals, func(r string) bool { return strings.Contains(r, "worker") || strings.Contains(r, "Kubernetes") }) {
		t.Fatalf("primary Docker: %v %v", pv.Refusals, err)
	}
	r := d.h.reg()
	r.mu.Lock()
	r.override = map[string]string{"vik": "w1"}
	r.mu.Unlock()
	pv, _ = d.h.DBUpgradePreview("vik")
	if !slices.Contains(pv.Refusals, workerDBUpgradeRefusal) {
		t.Fatalf("worker: %v", pv.Refusals)
	}
	r.mu.Lock()
	r.override = nil
	r.mu.Unlock()
	d.h.cfg.Runtime = runtime.KindKubernetes
	pv, _ = d.h.DBUpgradePreview("vik")
	if slices.ContainsFunc(pv.Refusals, func(r string) bool { return strings.Contains(r, "primary server") || strings.Contains(r, "for now") }) {
		t.Fatalf("kubernetes refused for its runtime: %v", pv.Refusals)
	}
}

// On Kubernetes the backup's trial start runs on one of the instance's own
// PVCs (<instance>--dbtrial-<hex>, compose labels, the data's owner, sized
// for the copy), removed after it.
func TestDBTrialVolumeOnKubernetes(t *testing.T) {
	d := newDBOpFixture(t, nil)
	d.h.cfg.Runtime = runtime.KindKubernetes
	tarPath := filepath.Join(t.TempDir(), "v.tar")
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	_ = tw.WriteHeader(&tar.Header{Name: "data/", Typeflag: tar.TypeDir, Mode: 0700, Uid: 70, Gid: 70})
	_ = tw.WriteHeader(&tar.Header{Name: "data/PG_VERSION", Typeflag: tar.TypeReg, Mode: 0600, Uid: 70, Gid: 70, Size: 3})
	_, _ = tw.Write([]byte("17\n"))
	_ = tw.Close()
	if err := os.WriteFile(tarPath, buf.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	var made []docker.Volume
	d.engine.onCreateVolume = func(v docker.Volume) { made = append(made, v) }
	pv, _ := d.h.DBUpgradePreview("vik")
	if _, err := d.h.trialStart(context.Background(), "vik", pv.Services[0], [2]int{70, 70}, tarPath); err != nil {
		t.Fatal(err)
	}
	if len(made) != 1 {
		t.Fatalf("volumes made: %+v", made)
	}
	v := made[0]
	if !regexp.MustCompile(`^vik--dbtrial-[0-9a-f]{12}$`).MatchString(v.Name) || v.Labels[docker.LabelProject] != "portcullis-vik" ||
		v.Labels[docker.LabelVolume] != strings.TrimPrefix(v.Name, "vik--") || v.Labels[docker.LabelHelper] != "" {
		t.Fatalf("the scratch PVC: %+v", v)
	}
	if v.Options[kube.AnnotationUID] != "70" || v.Options[kube.AnnotationGID] != "70" || v.Options[kube.AnnotationMode] != "0700" || v.Options[kube.OptionSize] == "" {
		t.Fatalf("its options: %v", v.Options)
	}
	if _, ok := d.engine.volumeFile(v.Name, "PG_VERSION"); ok {
		t.Fatal("the scratch volume is still there")
	}
}

// The helper's reason reaches the op's error and the failed step's
// detail: pg_amcheck's summary (error=), and — a job that said none — the
// phase it stopped in and its last line, never "see the job output"
// (contract §13.19: the job's output is discarded).
func TestDBUpgradeFailureReason(t *testing.T) {
	const amErr = `pg_amcheck before the upgrade: 1 failing object: btree index "vik.public.items_bad": ERROR: heap tuple (0,1) from table "items" lacks matching index tuple within index "items_bad"`
	for name, c := range map[string]struct {
		out  string
		want []string
	}{
		"said": {
			out:  "PCU phase=amcheck-before pct=12\nbtree index \"vik.public.items_bad\":\n    ERROR: …\nPCU amcheck=failed stage=before\nPCU error=" + amErr + "\nPCU reversed=moved\nPCU result=reversed\n",
			want: []string{"failed and reversed", amErr},
		},
		"unsaid": {
			out:  "PCU phase=amcheck-before pct=12\npg_amcheck: error: connection to server failed\nPCU result=reversed\n",
			want: []string{"failed and reversed", "the job gave no reason", "checking the data (pg_amcheck) before the upgrade", "pg_amcheck: error: connection to server failed"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			d := newDBOpFixture(t, nil)
			d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
				return &runtime.JobResult{ExitCode: dbupgrade.ExitReversed, Output: []byte(c.out)}, nil
			}
			rec, err := d.start(DBUpgradeRequest{})
			if err != nil {
				t.Fatal(err)
			}
			if rec.OK || !rec.RolledBack {
				t.Fatalf("record %+v", rec)
			}
			step := stepDetail(&rec, "upgrade:vik-db:17-18")
			for _, w := range c.want {
				if !strings.Contains(rec.Error, w) || !strings.Contains(step, w) {
					t.Errorf("want %q in the op's error %q and the step's detail %q", w, rec.Error, step)
				}
			}
			if strings.Contains(rec.Error, "see the job output") {
				t.Errorf("a dead end: %s", rec.Error)
			}
		})
	}
}

// The helper rebuilt indexes with a stale "deduplication is safe"
// metapage before the upgrade (contract §13.19): the step's detail and
// the audit name them; the upgrade goes on.
func TestDBUpgradeReindexedShown(t *testing.T) {
	d := newDBOpFixture(t, nil)
	audit := &fakeAudit{}
	d.h.SetAudit(audit)
	const list = "vik.public.schema_version_lock_key,vik.public.pads_v"
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toUpgraded(s.Volume.Name, "done")
		return &runtime.JobResult{Output: []byte("PCU superuser=vik\nPCU phase=amcheck-before pct=12\nPCU amcheck=failed stage=before\nPCU reindexed=" + list + "\nPCU amcheck=ok stage=before reindexed=2\nPCU phase=done pct=100\nPCU result=ok method=link from=17 to=18 layout=flat\n")}, nil
	}
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if !rec.OK {
		t.Fatalf("record %+v", rec)
	}
	if dt := stepDetail(&rec, "upgrade:vik-db:17-18"); !strings.Contains(dt, "done (link)") || !strings.Contains(dt, list) || !strings.Contains(dt, "stale deduplication flag") {
		t.Fatalf("step detail %q", dt)
	}
	if e := audit.last(); e.Action != "instance.db_upgrade" || !strings.Contains(e.Detail, "reindexed=vik-db:"+list) || !strings.HasSuffix(e.Detail, " result=ok") {
		t.Fatalf("audit %+v", e)
	}
}

// A failure after the rebuild: the op's error says the indexes were
// rebuilt (a reverse keeps them), and so does the audit.
func TestDBUpgradeReindexedThenFailed(t *testing.T) {
	d := newDBOpFixture(t, nil)
	audit := &fakeAudit{}
	d.h.SetAudit(audit)
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		return &runtime.JobResult{ExitCode: dbupgrade.ExitReversed, Output: []byte("PCU reindexed=vik.public.pads_v\nPCU error=pg_upgrade failed\nPCU result=reversed\n")}, nil
	}
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if rec.OK || !strings.Contains(rec.Error, "pg_upgrade failed") || !strings.Contains(rec.Error, "vik.public.pads_v") {
		t.Fatalf("record %+v", rec)
	}
	if e := audit.last(); !strings.Contains(e.Detail, "reindexed=vik-db:vik.public.pads_v") {
		t.Fatalf("audit %+v", e)
	}
}
