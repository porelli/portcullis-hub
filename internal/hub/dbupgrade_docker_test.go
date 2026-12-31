//go:build docker

package hub

// A real database major upgrade against the runner's Docker (build tag
// docker, CI step with PORTCULLIS_DOCKER_TEST=require; design 2026-12-08
// §6.1): an instance-shaped compose project on PostgreSQL 17 with seeded
// data, its template moved to 18, the Hub's db_upgrade op with the pinned
// helper of internal/dbupgrade/catalog.json — then the data digest on 18;
// and a forced failure after the commit point (a db_upgraded check that
// fails) rolled back from the backup, the data on 17 again.

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/compose"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
)

const (
	dkPG17 = "docker.io/library/postgres:17.12-alpine3.24@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73"
	dkPG18 = "docker.io/library/postgres:18.7-alpine3.24@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71"
)

func dkManifest(major int, hook bool) string {
	m := "name: Dbt\ncategory: productivity\nai: {unsupported: \"test fixture\"}\nauth:\n  method: forward-auth\n  group_access: true\n  access_group: users_dbt\n"
	if hook {
		m += "hooks:\n  - name: db-check\n    service: dbt-db\n    command: [\"/bin/false\"]\n    when: [db_upgraded]\n"
	}
	m += "databases:\n  - service: dbt-db\n    engine: postgres\n    major: " + map[int]string{17: "17", 18: "18"}[major] + "\n    volume: dbt-data\n"
	if major >= 18 {
		m += "    data_path: /var/lib/postgresql\n    runs_with: [17, 18]\n    upgrade_from: [17]\n"
	} else {
		m += "    data_path: /var/lib/postgresql/data\n"
	}
	if hook {
		m += "    verify: [{hook: db-check}]\n"
	}
	return m
}

func dkCompose(major int) string {
	img, mount := dkPG17, "/var/lib/postgresql/data"
	if major >= 18 {
		img, mount = dkPG18, "/var/lib/postgresql"
	}
	return "services:\n  web:\n    image: " + HelperImage + "\n    command: [\"sleep\", \"3600\"]\n    labels:\n      traefik.http.routers.dbt.rule: Host(`dbt.${PORTCULLIS_DOMAIN}`)\n      traefik.http.routers.dbt.entrypoints: websecure\n      traefik.http.routers.dbt.middlewares: portcullis-auth@docker,portcullis-groups@docker\n" +
		"  dbt-db:\n    image: " + img + "\n    environment:\n      POSTGRES_USER: app\n      POSTGRES_DB: app\n      POSTGRES_PASSWORD: test-only-password\n    volumes:\n      - dbt-data:" + mount + "\n" +
		"volumes:\n  dbt-data: {}\n"
}

type dkEnv struct {
	t        *testing.T
	h        *Hub
	src, prj string
	id       string
}

func newDKEnv(t *testing.T) *dkEnv {
	t.Helper()
	cl, guard := dockerGuardOrSkip(t)
	root := t.TempDir()
	d := &dkEnv{t: t, src: filepath.Join(root, "src"), prj: filepath.Join(root, "project")}
	d.id = "dbt"
	writeFile(t, filepath.Join(d.prj, ".env"), "PORTCULLIS_DOMAIN=example.org\n")
	d.write(17, false)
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
		dockerCLIQuiet("volume", "rm", "-f", projectName(d.id)+"_dbt-data")
	})
	return d
}

func dockerCLIQuiet(args ...string) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	_ = exec.CommandContext(ctx, "docker", args...).Run()
}

func (d *dkEnv) write(major int, hook bool) {
	writeFile(d.t, filepath.Join(d.src, "dbt", "manifest.yaml"), dkManifest(major, hook))
	writeFile(d.t, filepath.Join(d.src, "dbt", "compose.yml"), dkCompose(major))
}

func (d *dkEnv) dbContainer() string {
	d.t.Helper()
	return dockerCLI(d.t, "ps", "-q", "--filter", "label=com.docker.compose.project="+projectName(d.id), "--filter", "label=com.docker.compose.service=dbt-db")
}

// psql runs a query in the running server (waits until it answers).
func (d *dkEnv) psql(q string) string {
	d.t.Helper()
	var last string
	for i := 0; i < 90; i++ {
		c := d.dbContainer()
		if c != "" {
			out, err := exec.Command("docker", "exec", c, "psql", "-X", "-q", "-A", "-t", "-U", "app", "-d", "app", "-v", "ON_ERROR_STOP=1", "-c", q).CombinedOutput()
			if err == nil {
				return strings.TrimSpace(string(out))
			}
			last = string(out)
		}
		time.Sleep(2 * time.Second)
	}
	d.t.Fatalf("psql %q: %s", q, last)
	return ""
}

const dkDigest = "select md5(string_agg(t::text, ',' order by id)) || ':' || count(*) from items t"

func (d *dkEnv) seed() string {
	d.psql("create table items (id int primary key, name text not null); insert into items select g, 'item ' || g from generate_series(1, 5000) g; create index items_name on items (name)")
	return d.psql(dkDigest)
}

func (d *dkEnv) upgrade() OpRecord {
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
	deadline := time.Now().Add(15 * time.Minute)
	for time.Now().Before(deadline) {
		if r := d.h.LastOp(d.id); r != nil && r.OpID == a.OpID && !r.Running {
			return *r
		}
		time.Sleep(time.Second)
	}
	d.t.Fatalf("the upgrade didn't end: %+v", d.h.LastOp(d.id))
	return OpRecord{}
}

func (d *dkEnv) moveTo18(hook bool) {
	d.write(18, hook)
	d.h.Discover()
	if t := d.h.Template(d.id); t == nil || t.Manifest.Databases[0].Major.N != 18 {
		d.t.Fatal("the template didn't move to 18")
	}
}

func TestDockerDBUpgrade(t *testing.T) {
	d := newDKEnv(t)
	if err := d.h.Enable(d.id); err != nil {
		t.Fatal(err)
	}
	want := d.seed()
	if v := d.psql("show server_version_num"); !strings.HasPrefix(v, "17") {
		t.Fatalf("not 17: %s", v)
	}
	d.moveTo18(false)
	// Pending: a restart keeps it on 17, pinned.
	if err := d.h.Disable(d.id); err != nil {
		t.Fatal(err)
	}
	if err := d.h.Enable(d.id); err != nil {
		t.Fatal(err)
	}
	if v := d.psql("show server_version_num"); !strings.HasPrefix(v, "17") {
		t.Fatalf("the pin didn't hold 17: %s", v)
	}
	rec := d.upgrade()
	if !rec.OK {
		t.Fatalf("upgrade failed: %+v", rec)
	}
	if v := d.psql("show server_version_num"); !strings.HasPrefix(v, "18") {
		t.Fatalf("not 18 after the upgrade: %s", v)
	}
	if got := d.psql(dkDigest); got != want {
		t.Fatalf("data %s, want %s", got, want)
	}
	if got := d.psql("set enable_seqscan = off; select count(*) from items where name = 'item 4242'"); got != "1" {
		t.Fatalf("index: %s", got)
	}
	// The 18 layout, the old cluster gone.
	c := d.dbContainer()
	if out := dockerCLI(t, "exec", c, "sh", "-c", "cat /var/lib/postgresql/18/docker/PG_VERSION; ls /var/lib/postgresql"); !strings.HasPrefix(out, "18") || strings.Contains(out, "17") {
		t.Fatalf("layout: %s", out)
	}
}

// A forced failure after the commit point: the app's check fails, the
// database volume is refilled from the backup, the app runs on 17 with
// its data.
func TestDockerDBUpgradeRollback(t *testing.T) {
	d := newDKEnv(t)
	if err := d.h.Enable(d.id); err != nil {
		t.Fatal(err)
	}
	want := d.seed()
	d.moveTo18(true)
	rec := d.upgrade()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "hook db-check") {
		t.Fatalf("record %+v", rec)
	}
	if v := d.psql("show server_version_num"); !strings.HasPrefix(v, "17") {
		t.Fatalf("not back on 17: %s", v)
	}
	if got := d.psql(dkDigest); got != want {
		t.Fatalf("data %s, want %s", got, want)
	}
	steps := stepStates(rec)
	if steps[UndoRestoreDB] != StepDone || steps[UndoStartOld] != StepDone {
		t.Fatalf("undo steps %v", steps)
	}
}
