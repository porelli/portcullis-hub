package hub

import (
	"errors"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// The db_upgrade op for MariaDB and MySQL (contract §13.19, plan 2)
// against the fake engine: mysql.sh's jobs are a fake that edits the fake
// volume as the real one edits the data (the real script runs in
// dbupgrade_docker_test.go).

const (
	my84Img = "mysql:8.4.13@sha256:8484848484848484848484848484848484848484848484848484848484848484"
	my97Img = "mysql:9.7.4@sha256:9797979797979797979797979797979797979797979797979797979797979797"
	gqVol   = "portcullis-gq_gq-db-data"
	gqInv   = "1a1b3e03afe7e3a7c02481c2f8730041029958c4e77951c29d9f676354f9115b"
)

func gqFiles(engine, major, image, runsWith, upgradeFrom string) map[string]string {
	m := "name: Gq\ncategory: productivity\nai: {unsupported: \"test fixture\"}\nauth:\n  method: forward-auth\n  group_access: true\n  access_group: users_gq\n" +
		"databases:\n  - service: gq-db\n    engine: " + engine + "\n    major: \"" + major + "\"\n    volume: gq-db-data\n    data_path: /var/lib/mysql\n"
	if runsWith != "" {
		m += "    runs_with: " + runsWith + "\n"
	}
	if upgradeFrom != "" {
		m += "    upgrade_from: " + upgradeFrom + "\n"
	}
	c := "services:\n  web:\n    image: nginx\n    labels:\n      traefik.http.routers.gq.rule: Host(`gq.${PORTCULLIS_DOMAIN}`)\n      traefik.http.routers.gq.entrypoints: websecure\n      traefik.http.routers.gq.middlewares: portcullis-auth@docker,portcullis-groups@docker\n" +
		"  gq-db:\n    image: " + image + "\n    volumes:\n      - gq-db-data:/var/lib/mysql\nvolumes:\n  gq-db-data: {}\n"
	return map[string]string{"manifest.yaml": m, "compose.yml": c}
}

func mysqlHistory(versions ...string) string {
	parts := make([]string, len(versions))
	for i, v := range versions {
		parts[i] = `{"date":"2026-12-08 12:11:31","version":"` + v + `","maturity":"LTS"}`
	}
	return `{"file_format":"1","upgrade_history":[` + strings.Join(parts, ",") + `]}`
}

type myOpFixture struct {
	*fixture
	t       *testing.T
	engineN string
	mu      sync.Mutex
	upgrade func(s runtime.JobSpec) (*runtime.JobResult, error)
	cmds    []string // "<cmd> <image> <volume> <from>-<to>"
}

// newMyOpFixture: gq on MySQL 9.7 (runs_with 8.4: pending), its data 8.4
// (mysql_upgrade_history) owned by 999, enabled and running pinned.
func newMyOpFixture(t *testing.T, files map[string]string, dataVersion, oldImage string) *myOpFixture {
	t.Helper()
	if files == nil {
		files = gqFiles("mysql", "9.7", my97Img, `["8.4", "9.7"]`, `["8.4"]`)
	}
	d := &myOpFixture{fixture: newFixtureExtra(t, map[string]map[string]string{"gq": files}, nil), t: t, engineN: "mysql"}
	if strings.Contains(files["manifest.yaml"], "engine: mariadb") {
		d.engineN = "mariadb"
	}
	if dataVersion == "" {
		dataVersion = "8.4.13"
	}
	if d.engineN == "mysql" {
		d.engine.addVolume(gqVol, "portcullis-gq", "gq-db-data", 999, fakeFile{Name: "mysql_upgrade_history", Mode: 0640, UID: 999, GID: 999, Body: mysqlHistory(dataVersion)}, fakeFile{Name: "auto.cnf", Mode: 0640, UID: 999, GID: 999, Body: "[auto]\n"}, fakeFile{Name: "ibdata1", Mode: 0640, UID: 999, GID: 999, Body: "rows"})
	} else {
		d.engine.addVolume(gqVol, "portcullis-gq", "gq-db-data", 999, fakeFile{Name: "mariadb_upgrade_info", Mode: 0644, UID: 999, GID: 999, Body: dataVersion + "-MariaDB"}, fakeFile{Name: "aria_log_control", Mode: 0660, UID: 999, GID: 999, Body: "x"}, fakeFile{Name: "ibdata1", Mode: 0640, UID: 999, GID: 999, Body: "rows"})
	}
	if oldImage == "" {
		oldImage = my84Img
	}
	d.h.mu.Lock()
	d.h.recordDataVersionLocked("gq", "gq-db", state.DataVersion{Engine: d.engineN, Major: dbupgrade.ParseSeries(dataVersion), Image: oldImage, DataPath: "/var/lib/mysql", Source: state.DataStart})
	d.h.mu.Unlock()
	d.runner.upHook = func(project string) {
		if project != "portcullis-gq" {
			return
		}
		d.engine.mu.Lock()
		var keep []docker.Container
		for _, c := range d.engine.containers {
			if c.Labels["com.docker.compose.project"] != project {
				keep = append(keep, c)
			}
		}
		d.engine.containers = append(keep, container("gq-web", project, "web", "running"), container("gq-db1", project, "gq-db", "running"))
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
	d.engine.setJob(func(s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error) {
		env := map[string]string{}
		for _, e := range s.Env {
			k, v, _ := strings.Cut(e, "=")
			env[k] = v
		}
		d.mu.Lock()
		d.cmds = append(d.cmds, s.Cmd[0]+" "+s.Image+" "+s.Volume.Name+" "+env["PCU_FROM"]+"-"+env["PCU_TO"])
		up := d.upgrade
		d.mu.Unlock()
		switch s.Cmd[0] {
		case dbupgrade.CmdTrial:
			if d.dataSeries(s.Volume.Name) != env["PCU_FROM"] {
				return &runtime.JobResult{ExitCode: 2, Output: []byte("PCU refused=the copy is not " + env["PCU_FROM"] + "\n")}, nil
			}
			return &runtime.JobResult{Output: []byte("PCU phase=trial-done pct=100\nPCU inventory=" + gqInv + " databases=1\nPCU result=ok\n")}, nil
		case dbupgrade.CmdUpgrade:
			if up != nil {
				return up(s)
			}
			if j, ok := d.engine.volumeFile(s.Volume.Name, dbupgrade.MySQLJournal); ok && !strings.Contains(j, "step=done\n") {
				return &runtime.JobResult{ExitCode: 2, Output: []byte("PCU refused=an earlier upgrade stopped part-way\n")}, nil
			}
			if d.dataSeries(s.Volume.Name) != env["PCU_FROM"] {
				return &runtime.JobResult{ExitCode: 2, Output: []byte("PCU refused=the data is not " + env["PCU_FROM"] + "\n")}, nil
			}
			onLine("PCU phase=upgrade pct=20")
			d.toSeries(s.Volume.Name, env["PCU_FROM"], env["PCU_TO"], "done")
			return &runtime.JobResult{Output: []byte("PCU phase=check pct=60\nPCU check=ok tables=3\nPCU inventory=" + gqInv + " databases=1\nPCU phase=done pct=100\nPCU result=ok method=server_upgrade\n")}, nil
		case dbupgrade.CmdFinalize:
			d.engine.setVolumeFile(s.Volume.Name, dbupgrade.MySQLJournal, "\x00", 999)
			return &runtime.JobResult{Output: []byte("PCU result=ok\n")}, nil
		}
		return nil, errors.New("unexpected job " + s.Cmd[0])
	})
	if err := d.h.Enable("gq"); err != nil {
		t.Fatal(err)
	}
	return d
}

func (d *myOpFixture) dataSeries(vol string) string {
	files := map[string]runtime.VolumeFile{}
	for _, n := range dbupgrade.ProbePathsFor(d.engineN) {
		if b, ok := d.engine.volumeFile(vol, n); ok {
			files[n] = runtime.VolumeFile{Data: []byte(b)}
		}
	}
	p, err := dbupgrade.ReadProbeFor(d.engineN, files)
	if err != nil {
		return "unreadable"
	}
	return p.Major.String()
}

// toSeries: the volume as mysql.sh leaves it after a hop (step: the
// journal's).
func (d *myOpFixture) toSeries(vol, from, to, step string) {
	if d.engineN == "mysql" {
		d.engine.setVolumeFile(vol, "mysql_upgrade_history", mysqlHistory(from+".13", to+".4"), 999)
	} else {
		d.engine.setVolumeFile(vol, "mariadb_upgrade_info", to+".4-MariaDB", 999)
	}
	d.engine.setVolumeFile(vol, "ibdata1", "rows upgraded to "+to, 999)
	d.engine.setVolumeFile(vol, dbupgrade.MySQLJournal, "engine="+d.engineN+"\nfrom="+from+"\nto="+to+"\nmethod=server_upgrade\nstep="+step+"\n", 999)
}

func (d *myOpFixture) jobCmds() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]string(nil), d.cmds...)
}

func (d *myOpFixture) start() (OpRecord, error) {
	d.t.Helper()
	pv, err := d.h.DBUpgradePreview("gq")
	if err != nil {
		d.t.Fatal(err)
	}
	if len(pv.Refusals) > 0 {
		d.t.Fatalf("refusals %v", pv.Refusals)
	}
	a, err := d.h.StartDBUpgrade("gq", DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed}, dbAdmin)
	if err != nil {
		return OpRecord{}, err
	}
	return waitOp(d.t, d.h, "gq", a.OpID), nil
}

func (d *myOpFixture) record() state.DataVersion {
	d.h.mu.RLock()
	defer d.h.mu.RUnlock()
	return d.h.st.DataVersions["gq"]["gq-db"]
}

func TestDBUpgradeMySQLPreview(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	pv, err := d.h.DBUpgradePreview("gq")
	if err != nil {
		t.Fatal(err)
	}
	if len(pv.Refusals) != 0 || pv.Typed != "upgrade gq gq-db mysql 8.4 to 9.7" || !dbupgrade.TypedRe.MatchString(pv.Typed) {
		t.Fatalf("%+v", pv)
	}
	s := pv.Services[0]
	if s.Helper != "" || len(s.Hops) != 1 || s.Hops[0].Image != my97Img || s.Hops[0].From != templates.MustMajor("8.4") || s.FromImage != my84Img {
		t.Fatalf("%+v", s)
	}
	if !slices.ContainsFunc(pv.Steps, func(st Step) bool { return st.Key == "upgrade:gq-db:8.4-9.7" }) {
		t.Fatalf("steps %+v", pv.Steps)
	}
	// Pending: the override pins the old server (no mount change).
	d.h.mu.RLock()
	out, _ := d.h.renderOverrideLocked(d.h.findLocked("gq"), d.h.st.Settings["gq"])
	d.h.mu.RUnlock()
	if !strings.Contains(out, my84Img) || strings.Contains(out, "!override") || strings.Contains(out, "PGDATA") {
		t.Fatalf("pin:\n%s", out)
	}
}

func TestDBUpgradeMySQLSteps(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	rec, err := d.start()
	if err != nil {
		t.Fatal(err)
	}
	if !rec.OK || rec.Result["result"] != "ok" {
		t.Fatalf("record %+v", rec)
	}
	for k, st := range stepStates(rec) {
		if st != StepDone {
			t.Errorf("step %s %s", k, st)
		}
	}
	if v := d.record(); v.Major != templates.MustMajor("9.7") || v.Image != my97Img || v.Source != state.DataOp || v.DataPath != "/var/lib/mysql" {
		t.Fatalf("record %+v", v)
	}
	cmds := d.jobCmds()
	if len(cmds) != 3 || !strings.HasPrefix(cmds[0], "trial "+my84Img+" portcullis-dbtrial-gq-") || cmds[1] != "upgrade "+my97Img+" "+gqVol+" 8.4-9.7" || cmds[2] != "finalize "+my97Img+" "+gqVol+" 8.4-9.7" {
		t.Fatalf("jobs %v", cmds)
	}
	s := d.engine.jobCalls()[1].Spec
	if s.User != "999:999" || s.Volume.Target != "/var/lib/mysql" || len(s.Entrypoint) != 4 || s.Entrypoint[0] != "/bin/sh" || s.Entrypoint[2] != dbupgrade.MySQLScript() || !slices.Contains(s.Env, "PCU_ENGINE=mysql") || !slices.Contains(s.Env, "PCU_CHECK=1") {
		t.Fatalf("job %+v", s)
	}
	if _, ok := d.engine.volumeFile(gqVol, dbupgrade.MySQLJournal); ok {
		t.Fatal("finalize didn't remove the journal")
	}
	if _, err := os.Stat(d.h.dbMarkerPath("gq")); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("marker left")
	}
	if dbs := d.h.InstanceDatabases("gq"); len(dbs) != 1 || dbs[0].Status != dbupgrade.StatusCurrent {
		t.Fatalf("%+v", dbs)
	}
}

// The job fails after the server touched the data (exit 5): the volume is
// refilled from the backup, the app runs on 8.4 again.
func TestDBUpgradeMySQLRefusedRestores(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toSeries(s.Volume.Name, "8.4", "9.7", "started")
		return &runtime.JobResult{ExitCode: 5, Output: []byte("PCU error=the new server didn't start (and upgrade) on the data\nPCU result=committed\n")}, nil
	}
	rec, err := d.start()
	if err != nil {
		t.Fatal(err)
	}
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "restoring the backup") {
		t.Fatalf("record %+v", rec)
	}
	st := stepStates(rec)
	if st["upgrade:gq-db:8.4-9.7"] != StepFailed || st[UndoRestoreDB] != StepDone || st[UndoStartOld] != StepDone {
		t.Fatalf("steps %v", st)
	}
	if body, _ := d.engine.volumeFile(gqVol, "ibdata1"); body != "rows" {
		t.Fatalf("data not restored: %q", body)
	}
	if _, ok := d.engine.volumeFile(gqVol, dbupgrade.MySQLJournal); ok || d.dataSeries(gqVol) != "8.4" {
		t.Fatal("the journal or the version wasn't restored")
	}
	if v := d.record(); v.Major != templates.MustMajor("8.4") || v.Image != my84Img {
		t.Fatalf("record %+v", v)
	}
}

// Refused before the data was touched (no journal): nothing to restore.
func TestDBUpgradeMySQLRefusedUntouched(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		return &runtime.JobResult{ExitCode: 2, Output: []byte("PCU refused=this image runs 9.6, not 9.7\n")}, nil
	}
	rec, _ := d.start()
	st := stepStates(rec)
	if rec.OK || !rec.RolledBack || st[UndoRestoreDB] != "" || st[UndoStartOld] != StepDone || !strings.Contains(rec.Error, "not 9.7") {
		t.Fatalf("record %+v steps %v", rec, st)
	}
}

// The upgraded tables aren't the backup's (a table lost): rolled back from
// the backup.
func TestDBUpgradeMySQLVerifyFails(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toSeries(s.Volume.Name, "8.4", "9.7", "done")
		return &runtime.JobResult{Output: []byte("PCU check=ok tables=2\nPCU inventory=" + strings.Repeat("0", 64) + " databases=1\nPCU result=ok method=server_upgrade\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "differ from the backup's") || stepStates(rec)[UndoRestoreDB] != StepDone {
		t.Fatalf("record %+v", rec)
	}
	if body, _ := d.engine.volumeFile(gqVol, "ibdata1"); body != "rows" {
		t.Fatalf("data not restored: %q", body)
	}
}

// The data must say the target series once the job is done (the probe
// before the start reads it); else rolled back from the backup.
func TestDBUpgradeMySQLRunningCheck(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toSeries(s.Volume.Name, "8.4", "9.6", "done")
		return &runtime.JobResult{Output: []byte("PCU inventory=" + gqInv + " databases=1\nPCU result=ok method=server_upgrade\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "MySQL 9.6") || stepStates(rec)[UndoRestoreDB] != StepDone {
		t.Fatalf("record %+v", rec)
	}
}

// MariaDB 11.4 → 12.3 declared stepwise: 11.8 from the catalogue, 12.3
// the template's; two hops, two jobs, in order.
func TestDBUpgradeMariaDBStepwise(t *testing.T) {
	const mdb114 = "mariadb:11.4.14@sha256:1414141414141414141414141414141414141414141414141414141414141414"
	const mdb123 = "mariadb:12.3.4@sha256:1231231231231231231231231231231231231231231231231231231231231231"
	files := gqFiles("mariadb", "12.3", mdb123, `["11.4", "12.3"]`, `["11.4", "11.8"]`)
	d := newMyOpFixture(t, files, "11.4.14", mdb114)
	audit := &fakeAudit{}
	d.h.SetAudit(audit)
	cat118, ok := dbupgrade.EngineImage("mariadb", templates.MustMajor("11.8"))
	if !ok {
		t.Fatal("no catalogue image for MariaDB 11.8")
	}
	pv, _ := d.h.DBUpgradePreview("gq")
	if len(pv.Services) != 1 || len(pv.Services[0].Hops) != 2 || pv.Services[0].Hops[0].Image != cat118 || pv.Services[0].Hops[1].Image != mdb123 {
		t.Fatalf("%+v", pv.Services)
	}
	rec, err := d.start()
	if err != nil {
		t.Fatal(err)
	}
	if !rec.OK {
		t.Fatalf("record %+v", rec)
	}
	cmds := d.jobCmds()
	if len(cmds) != 4 || cmds[1] != "upgrade "+cat118+" "+gqVol+" 11.4-11.8" || cmds[2] != "upgrade "+mdb123+" "+gqVol+" 11.8-12.3" {
		t.Fatalf("jobs %v", cmds)
	}
	st := stepStates(rec)
	if st["upgrade:gq-db:11.4-11.8"] != StepDone || st["upgrade:gq-db:11.8-12.3"] != StepDone {
		t.Fatalf("steps %v", st)
	}
	if e := audit.last(); e.Action != "instance.db_upgrade" || !strings.Contains(e.Detail, "path=11.4>11.8>12.3") || !strings.Contains(e.Detail, "method=server_upgrade") {
		t.Fatalf("audit %+v", e)
	}
}

// Without the old server's image (pinned by digest) the trial start
// can't run: refused before anything.
func TestDBUpgradeMySQLNeedsOldImage(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "mysql:8.4")
	pv, _ := d.h.DBUpgradePreview("gq")
	if len(pv.Refusals) == 0 || !strings.Contains(strings.Join(pv.Refusals, ";"), "old server image isn't known by digest") {
		t.Fatalf("refusals %v", pv.Refusals)
	}
}

// The probe reads the engine's own record and corrects the state.
func TestDBProbeMySQL(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.engine.setVolumeFile(gqVol, "mysql_upgrade_history", mysqlHistory("8.0.40", "8.4.13"), 999)
	d.h.mu.Lock()
	d.h.st.DataVersions["gq"]["gq-db"] = state.DataVersion{Engine: "mysql", Major: templates.MustMajor("8.0"), Image: my84Img, DataPath: "/var/lib/mysql", Source: state.DataStart}
	d.h.mu.Unlock()
	if err := d.h.probeDatabases(t.Context(), d.h.Template("gq")); err != nil {
		t.Fatal(err)
	}
	if v := d.record(); v.Major != templates.MustMajor("8.4") || v.Source != state.DataProbe {
		t.Fatalf("record %+v", v)
	}
	d.engine.setVolumeFile(gqVol, "mysql_upgrade_history", "\x00", 999)
	if err := d.h.probeDatabases(t.Context(), d.h.Template("gq")); err == nil || !strings.Contains(err.Error(), "version can't be known") {
		t.Fatalf("no history: %v", err)
	}
}

// Data whose version moved without a journal (whatever left it so) isn't
// "untouched": the rollback restores it.
func TestDBUpgradeMySQLChangedWithoutJournalRestores(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toSeries(s.Volume.Name, "8.4", "9.7", "started")
		d.engine.setVolumeFile(s.Volume.Name, dbupgrade.MySQLJournal, "\x00", 999)
		return &runtime.JobResult{ExitCode: 2, Output: []byte("PCU refused=something\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || stepStates(rec)[UndoRestoreDB] != StepDone || d.dataSeries(gqVol) != "8.4" {
		t.Fatalf("record %+v, data %s", rec, d.dataSeries(gqVol))
	}
}

// The data isn't the previewed series any more (the preflight reads it):
// refused before the backup.
func TestDBUpgradeMySQLPreflightReadsData(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	pv, _ := d.h.DBUpgradePreview("gq")
	d.engine.setVolumeFile(gqVol, "mysql_upgrade_history", mysqlHistory("8.0.40"), 999)
	a, err := d.h.StartDBUpgrade("gq", DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed}, dbAdmin)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, d.h, "gq", a.OpID)
	if rec.OK || !strings.Contains(rec.Error, "is MySQL 8.0, not 8.4") || len(d.jobCmds()) != 0 {
		t.Fatalf("record %+v jobs %v", rec, d.jobCmds())
	}
}

// A job that answered ok but left its journal unfinished fails the verify
// (rolled back).
func TestDBUpgradeMySQLVerifyNeedsDoneJournal(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.upgrade = func(s runtime.JobSpec) (*runtime.JobResult, error) {
		d.toSeries(s.Volume.Name, "8.4", "9.7", "upgraded")
		return &runtime.JobResult{Output: []byte("PCU inventory=" + gqInv + " databases=1\nPCU result=ok method=server_upgrade\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, `says "upgraded", not done`) {
		t.Fatalf("record %+v", rec)
	}
}
