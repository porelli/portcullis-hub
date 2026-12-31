//go:build docker

package hub

// Real MariaDB and MySQL major upgrades by the Hub's db_upgrade op against
// the runner's Docker (build tag docker; contract §13.19, plan 2): an
// instance-shaped project on MySQL 8.4 (MariaDB 11.4) with seeded data,
// its template moved to 9.7 (11.8), the op with the real mysql.sh jobs —
// then the data digest on the new series; and a forced failure after the
// server upgraded the data (a db_upgraded check that fails) rolled back
// from the backup, the data on the old series again.

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/compose"
	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

type dkMyEngine struct {
	engine, client string
	old, new       string // series
}

func (e dkMyEngine) image(t *testing.T, s string) string {
	ref, ok := dbupgrade.EngineImage(e.engine, templates.MustMajor(s))
	if !ok {
		t.Fatalf("no catalogue image %s %s", e.engine, s)
	}
	return ref
}

type dkMyEnv struct {
	t        *testing.T
	h        *Hub
	e        dkMyEngine
	src, prj string
	id       string
}

func (d *dkMyEnv) manifest(series string, hook bool) string {
	m := "name: Dbm\ncategory: productivity\nai: {unsupported: \"test fixture\"}\nauth:\n  method: forward-auth\n  group_access: true\n  access_group: users_dbm\n"
	if hook {
		m += "hooks:\n  - name: db-check\n    service: dbm-db\n    command: [\"/bin/false\"]\n    when: [db_upgraded]\n"
	}
	m += fmt.Sprintf("databases:\n  - service: dbm-db\n    engine: %s\n    major: %q\n    volume: dbm-data\n    data_path: /var/lib/mysql\n", d.e.engine, series)
	if series == d.e.new {
		m += fmt.Sprintf("    runs_with: [%q, %q]\n    upgrade_from: [%q]\n", d.e.old, d.e.new, d.e.old)
	}
	if hook {
		m += "    verify: [{hook: db-check}]\n"
	}
	return m
}

func (d *dkMyEnv) compose(series string) string {
	p := strings.ToUpper(d.e.engine)
	return "services:\n  web:\n    image: " + HelperImage + "\n    command: [\"sleep\", \"3600\"]\n    labels:\n      traefik.http.routers.dbm.rule: Host(`dbm.${PORTCULLIS_DOMAIN}`)\n      traefik.http.routers.dbm.entrypoints: websecure\n      traefik.http.routers.dbm.middlewares: portcullis-auth@docker,portcullis-groups@docker\n" +
		"  dbm-db:\n    image: " + d.e.image(d.t, series) + "\n    environment:\n      " + p + "_RANDOM_ROOT_PASSWORD: \"1\"\n      " + p + "_DATABASE: app\n      " + p + "_USER: app\n      " + p + "_PASSWORD: test-only-password\n    volumes:\n      - dbm-data:/var/lib/mysql\n" +
		"volumes:\n  dbm-data: {}\n"
}

func (d *dkMyEnv) write(series string, hook bool) {
	writeFile(d.t, filepath.Join(d.src, "dbm", "manifest.yaml"), d.manifest(series, hook))
	writeFile(d.t, filepath.Join(d.src, "dbm", "compose.yml"), d.compose(series))
}

func newDKMyEnv(t *testing.T, e dkMyEngine) *dkMyEnv {
	t.Helper()
	cl, guard := dockerGuardOrSkip(t)
	root := t.TempDir()
	d := &dkMyEnv{t: t, e: e, src: filepath.Join(root, "src"), prj: filepath.Join(root, "project"), id: "dbm"}
	writeFile(t, filepath.Join(d.prj, ".env"), "PORTCULLIS_DOMAIN=example.org\n")
	d.write(e.old, false)
	data := filepath.Join(root, "data")
	st := state.New()
	st.Sources = []state.Source{{Name: "local", Path: d.src}}
	os.MkdirAll(data, 0755)
	if err := st.Save(filepath.Join(data, "state.yaml")); err != nil {
		t.Fatal(err)
	}
	cfg := Config{ProjectDir: d.prj, ProjectHostDir: d.prj, DataDir: data, Domain: "example.org", Runtime: runtime.KindDocker, Guard: guard, ClientCertTTL: time.Hour}
	h, err := newTestHub(cfg, compose.NewCLI(os.Getenv("DOCKER_HOST"), guard), cl, &fakeIdP{})
	if err != nil {
		t.Fatal(err)
	}
	dkLiveWindows(t)
	h.Init()
	d.h = h
	t.Cleanup(func() {
		h.Wait()
		dockerCLIQuiet("compose", "-p", projectName(d.id), "down", "-v", "--remove-orphans")
		dockerCLIQuiet("volume", "rm", "-f", projectName(d.id)+"_dbm-data")
	})
	return d
}

func (d *dkMyEnv) dbContainer() string {
	d.t.Helper()
	return dockerCLI(d.t, "ps", "-q", "--filter", "label=com.docker.compose.project="+projectName(d.id), "--filter", "label=com.docker.compose.service=dbm-db")
}

// sql runs statements as the app's user (waits until the server answers).
func (d *dkMyEnv) sql(q string) string {
	d.t.Helper()
	last := "the service's container was never running"
	for i := 0; i < 120; i++ {
		if c := d.dbContainer(); c != "" {
			out, err := exec.Command("docker", "exec", "-e", "MYSQL_PWD=test-only-password", c, d.e.client, "-N", "-B", "-uapp", "app", "-e", q).CombinedOutput()
			if err == nil {
				return strings.TrimSpace(string(out))
			}
			last = fmt.Sprintf("%v: %s", err, out)
		}
		time.Sleep(2 * time.Second)
	}
	d.t.Fatalf("sql %q: %s\n%s", q, last, d.dbState())
	return ""
}

// dbState is what a failed sql says about the service's containers
// (running or not): each one's state, exit code, OOM kill and the end of
// its log. The CI failures (2026-12-21 mariadb, 2026-12-29 mysql) found
// no running container for four minutes right after the upgrade op ended
// OK, and left no trace of why.
func (d *dkMyEnv) dbState() string {
	ids, _ := exec.Command("docker", "ps", "-aq", "--filter", "label=com.docker.compose.project="+projectName(d.id), "--filter", "label=com.docker.compose.service=dbm-db").Output()
	var b strings.Builder
	for _, id := range strings.Fields(string(ids)) {
		st, _ := exec.Command("docker", "inspect", "-f", "{{.Name}} {{.Config.Image}} status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} error={{.State.Error}} started={{.State.StartedAt}} finished={{.State.FinishedAt}}", id).CombinedOutput()
		logs, _ := exec.Command("docker", "logs", "--tail", "40", id).CombinedOutput()
		fmt.Fprintf(&b, "container %s\n", strings.TrimSpace(string(st)))
		for _, l := range strings.Split(string(logs), "\n") {
			// The entrypoint prints its generated root password: never logged.
			if !strings.Contains(strings.ToUpper(l), "PASSWORD") {
				fmt.Fprintf(&b, "  %s\n", l)
			}
		}
	}
	if b.Len() == 0 {
		return "no container of the service exists"
	}
	return b.String()
}

const dkMyDigest = "set session group_concat_max_len = 16777216; select concat(sha2(group_concat(concat(id, '=', name) order by id separator ','), 256), ':', count(*)) from items"

func (d *dkMyEnv) seed() string {
	var vals []string
	for i := 1; i <= 5000; i++ {
		vals = append(vals, fmt.Sprintf("(%d,'item %d é')", i, i))
	}
	// drop first: d.sql retries, and a try the server ran but the client
	// lost (the entrypoint's server swap) would leave the table behind.
	d.sql("drop table if exists items; create table items (id int primary key, name varchar(64) not null, key items_name (name)) default charset utf8mb4; insert into items values " + strings.Join(vals, ","))
	return d.sql(dkMyDigest)
}

func (d *dkMyEnv) version() string { return d.sql("select version()") }

func (d *dkMyEnv) upgrade() OpRecord {
	d.t.Helper()
	pv, err := d.h.DBUpgradePreview(d.id)
	if err != nil {
		d.t.Fatal(err)
	}
	if len(pv.Refusals) != 0 || len(pv.Services) != 1 {
		d.t.Fatalf("preview %+v", pv)
	}
	a, err := d.h.StartDBUpgrade(d.id, DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed}, directory.Human("root"))
	if err != nil {
		d.t.Fatal(err)
	}
	deadline := time.Now().Add(20 * time.Minute)
	for time.Now().Before(deadline) {
		if r := d.h.LastOp(d.id); r != nil && r.OpID == a.OpID && !r.Running {
			return *r
		}
		time.Sleep(time.Second)
	}
	d.t.Fatalf("the upgrade didn't end: %+v", d.h.LastOp(d.id))
	return OpRecord{}
}

func (d *dkMyEnv) moveToNew(hook bool) {
	d.write(d.e.new, hook)
	d.h.Discover()
	if t := d.h.Template(d.id); t == nil || t.Manifest.Databases[0].Major != templates.MustMajor(d.e.new) {
		d.t.Fatalf("the template didn't move to %s", d.e.new)
	}
}

var dkMyEngines = []dkMyEngine{
	{engine: "mysql", client: "mysql", old: "8.4", new: "9.7"},
	{engine: "mariadb", client: "mariadb", old: "11.4", new: "11.8"},
}

func TestDockerDBUpgradeMySQLFamily(t *testing.T) {
	for _, e := range dkMyEngines {
		t.Run(e.engine, func(t *testing.T) {
			d := newDKMyEnv(t, e)
			if err := d.h.Enable(d.id); err != nil {
				t.Fatal(err)
			}
			want := d.seed()
			if v := d.version(); !strings.HasPrefix(v, e.old+".") {
				t.Fatalf("not %s: %s", e.old, v)
			}
			d.moveToNew(false)
			// Pending: a restart keeps the old server, pinned.
			if err := d.h.Disable(d.id); err != nil {
				t.Fatal(err)
			}
			if err := d.h.Enable(d.id); err != nil {
				t.Fatal(err)
			}
			if v := d.version(); !strings.HasPrefix(v, e.old+".") {
				t.Fatalf("the pin didn't hold %s: %s", e.old, v)
			}
			rec := d.upgrade()
			if !rec.OK {
				t.Fatalf("upgrade failed: %+v", rec)
			}
			if v := d.version(); !strings.HasPrefix(v, e.new+".") {
				t.Fatalf("not %s after the upgrade: %s", e.new, v)
			}
			if got := d.sql(dkMyDigest); got != want {
				t.Fatalf("data %s, want %s", got, want)
			}
			if got := d.sql("select count(*) from items force index (items_name) where name = 'item 4242 é'"); got != "1" {
				t.Fatalf("index: %s", got)
			}
			if out := dockerCLI(t, "exec", d.dbContainer(), "sh", "-c", "ls -a /var/lib/mysql"); strings.Contains(out, dbupgrade.MySQLJournal) {
				t.Fatalf("the journal stayed: %s", out)
			}
			if v := d.h.st.DataVersions[d.id]["dbm-db"]; v.Major != templates.MustMajor(e.new) || v.Source != state.DataOp {
				t.Fatalf("record %+v", v)
			}
		})
	}
}

// A forced failure after the server upgraded the data: the app's check
// fails, the volume is refilled from the backup, the old server runs with
// its data.
func TestDockerDBUpgradeMySQLFamilyRollback(t *testing.T) {
	for _, e := range dkMyEngines {
		t.Run(e.engine, func(t *testing.T) {
			d := newDKMyEnv(t, e)
			if err := d.h.Enable(d.id); err != nil {
				t.Fatal(err)
			}
			want := d.seed()
			d.moveToNew(true)
			rec := d.upgrade()
			if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "hook db-check") {
				t.Fatalf("record %+v", rec)
			}
			if v := d.version(); !strings.HasPrefix(v, e.old+".") {
				t.Fatalf("not back on %s: %s", e.old, v)
			}
			if got := d.sql(dkMyDigest); got != want {
				t.Fatalf("data %s, want %s", got, want)
			}
			steps := stepStates(rec)
			if steps[UndoRestoreDB] != StepDone || steps[UndoStartOld] != StepDone {
				t.Fatalf("undo steps %v", steps)
			}
		})
	}
}
