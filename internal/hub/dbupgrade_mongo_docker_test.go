//go:build docker

package hub

// A real MongoDB upgrade by the Hub's db_upgrade op against the runner's
// Docker (build tag docker; contract §13.19 "MongoDB", plan 3): an
// instance-shaped project on MongoDB 5.0 with seeded documents, its
// template moved to 7.0 (declared stepwise through 6.0, the catalogue's
// image), the op with the real mongo.sh jobs — two hops, the FCV raised
// each time — then the documents and the FCV on 7.0; and a forced failure
// after the upgrade (a db_upgraded check that fails) rolled back from the
// backup, the data on 5.0 again.

import (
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

const dkMongo50 = "mongo:5.0.33@sha256:41108d183e972dcbf98d09ed83f6cfc89a471a3f15d06f9d64a95e45d9db8dd2"

type dkMongoEnv struct {
	t        *testing.T
	h        *Hub
	src, prj string
	id       string
}

func (d *dkMongoEnv) write(series string, hook bool) {
	image := dkMongo50
	if series != "5.0" {
		ref, ok := dbupgrade.EngineImage("mongo", templates.MustMajor(series))
		if !ok {
			d.t.Fatalf("no catalogue image mongo %s", series)
		}
		image = ref
	}
	m := "name: Dbg\ncategory: productivity\nai: {unsupported: \"test fixture\"}\nauth:\n  method: forward-auth\n  group_access: true\n  access_group: users_dbg\n"
	if hook {
		m += "hooks:\n  - name: db-check\n    service: dbg-db\n    command: [\"/bin/false\"]\n    when: [db_upgraded]\n"
	}
	m += "databases:\n  - service: dbg-db\n    engine: mongo\n    major: \"" + series + "\"\n    volume: dbg-data\n    data_path: /data/db\n"
	if series == "7.0" {
		m += "    runs_with: [\"5.0\", \"7.0\"]\n    upgrade_from: [\"5.0\", \"6.0\"]\n"
	}
	if hook {
		m += "    verify: [{hook: db-check}]\n"
	}
	c := "services:\n  web:\n    image: " + HelperImage + "\n    command: [\"sleep\", \"3600\"]\n    labels:\n      traefik.http.routers.dbg.rule: Host(`dbg.${PORTCULLIS_DOMAIN}`)\n      traefik.http.routers.dbg.entrypoints: websecure\n      traefik.http.routers.dbg.middlewares: portcullis-auth@docker,portcullis-groups@docker\n" +
		"  dbg-db:\n    image: " + image + "\n    volumes:\n      - dbg-data:/data/db\nvolumes:\n  dbg-data: {}\n"
	writeFile(d.t, filepath.Join(d.src, "dbg", "manifest.yaml"), m)
	writeFile(d.t, filepath.Join(d.src, "dbg", "compose.yml"), c)
}

func newDKMongoEnv(t *testing.T) *dkMongoEnv {
	t.Helper()
	cl, guard := dockerGuardOrSkip(t)
	old := hostKernel
	t.Cleanup(func() { hostKernel = old })
	root := t.TempDir()
	d := &dkMongoEnv{t: t, src: filepath.Join(root, "src"), prj: filepath.Join(root, "project"), id: "dbg"}
	writeFile(t, filepath.Join(d.prj, ".env"), "PORTCULLIS_DOMAIN=example.org\n")
	d.write("5.0", false)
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
		dockerCLIQuiet("volume", "rm", "-f", projectName(d.id)+"_dbg-data")
	})
	return d
}

func (d *dkMongoEnv) js(code string) string {
	d.t.Helper()
	var last string
	for i := 0; i < 120; i++ {
		c := dockerCLI(d.t, "ps", "-q", "--filter", "label=com.docker.compose.project="+projectName(d.id), "--filter", "label=com.docker.compose.service=dbg-db")
		if c != "" {
			out, err := exec.Command("docker", "exec", c, "mongosh", "--quiet", "--norc", "--eval", code).CombinedOutput()
			if err == nil {
				return strings.TrimSpace(string(out))
			}
			last = string(out)
		}
		time.Sleep(2 * time.Second)
	}
	d.t.Fatalf("mongosh %q: %s", code, last)
	return ""
}

const dkMongoDigest = `const s = db.getSiblingDB("app"); print(s.items.countDocuments({}) + ":" + s.items.find().sort({_id: 1}).toArray().map(x => x._id + "=" + x.name).join(",").length + ":" + s.items.getIndexes().length)`

func (d *dkMongoEnv) seed() string {
	d.js(`const s = db.getSiblingDB("app"); s.items.insertMany(Array.from({length: 3000}, (_, i) => ({_id: i, name: "item " + i + " é"}))); s.items.createIndex({name: 1}); print(1)`)
	return d.js(dkMongoDigest)
}

func (d *dkMongoEnv) fcv() string {
	return d.js(`print(db.adminCommand({getParameter: 1, featureCompatibilityVersion: 1}).featureCompatibilityVersion.version)`)
}

func (d *dkMongoEnv) upgrade() OpRecord {
	d.t.Helper()
	pv, err := d.h.DBUpgradePreview(d.id)
	if err != nil {
		d.t.Fatal(err)
	}
	if len(pv.Refusals) != 0 || len(pv.Services) != 1 || len(pv.Services[0].Hops) != 2 {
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

func (d *dkMongoEnv) moveTo70(hook bool) {
	d.write("7.0", hook)
	d.h.Discover()
	if t := d.h.Template(d.id); t == nil || t.Manifest.Databases[0].Major != templates.MustMajor("7.0") {
		d.t.Fatal("the template didn't move to 7.0")
	}
}

func TestDockerDBUpgradeMongo(t *testing.T) {
	d := newDKMongoEnv(t)
	if err := d.h.Enable(d.id); err != nil {
		t.Fatal(err)
	}
	want := d.seed()
	if f := d.fcv(); f != "5.0" {
		t.Fatalf("fcv %s", f)
	}
	d.moveTo70(false)
	rec := d.upgrade()
	if !rec.OK {
		t.Fatalf("upgrade failed: %+v", rec)
	}
	st := stepStates(rec)
	if st["upgrade:dbg-db:5.0-6.0"] != StepDone || st["upgrade:dbg-db:6.0-7.0"] != StepDone {
		t.Fatalf("steps %v", st)
	}
	if f := d.fcv(); f != "7.0" {
		t.Fatalf("fcv after %s", f)
	}
	if got := d.js(dkMongoDigest); got != want {
		t.Fatalf("data %s, want %s", got, want)
	}
	if v := d.h.st.DataVersions[d.id]["dbg-db"]; v.Major != templates.MustMajor("7.0") || v.Source != state.DataOp {
		t.Fatalf("record %+v", v)
	}
}

func TestDockerDBUpgradeMongoRollback(t *testing.T) {
	d := newDKMongoEnv(t)
	if err := d.h.Enable(d.id); err != nil {
		t.Fatal(err)
	}
	want := d.seed()
	d.moveTo70(true)
	rec := d.upgrade()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "hook db-check") || stepStates(rec)[UndoRestoreDB] != StepDone {
		t.Fatalf("record %+v", rec)
	}
	if f := d.fcv(); f != "5.0" {
		t.Fatalf("not back on 5.0: fcv %s", f)
	}
	if v := d.js(`print(db.version())`); !strings.HasPrefix(v, "5.0.") {
		t.Fatalf("server %s", v)
	}
	if got := d.js(dkMongoDigest); got != want {
		t.Fatalf("data %s, want %s", got, want)
	}
}
