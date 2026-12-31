//go:build docker

package hub

// A real Elasticsearch major upgrade by the Hub's db_upgrade op (build tag
// docker; contract §13.19 "Elasticsearch", method rebuild): an
// instance-shaped project on Elasticsearch 8.19 whose index volume is a
// derived volume (not in backups), an index written, the template moved
// to 9.5 — the op empties the index in the 9 image and Elasticsearch 9
// starts on it (the app would rebuild it), while the instance's other
// data is intact; a forced failure after the start (a db_upgraded check
// that fails) starts 8.19 again on the emptied index, the other data
// still intact.

import (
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
	"github.com/portcullis/hub/internal/templates"
)

const (
	dkES8 = "elasticsearch:8.19.26@sha256:e17c4d0d7220e9097af41c881f49d9fc649af226d8495f0e1083b8dd1bbda2d3"
	dkES9 = "elasticsearch:9.5.7@sha256:5de5288b464c7bc4445637979d505255fc673fa45ad938ba846badc866c4464d"
)

type dkESEnv struct {
	t        *testing.T
	h        *Hub
	src, prj string
	id       string
}

func (d *dkESEnv) write(major int, hook bool) {
	image := dkES8
	if major == 9 {
		image = dkES9
	}
	m := "name: Dbe\ncategory: productivity\nai: {unsupported: \"test fixture\"}\nauth:\n  method: forward-auth\n  group_access: true\n  access_group: users_dbe\nderived_volumes: [dbe-index]\n"
	if hook {
		m += "hooks:\n  - name: db-check\n    service: dbe-search\n    command: [\"/bin/false\"]\n    when: [db_upgraded]\n"
	}
	m += "databases:\n  - service: dbe-search\n    engine: elasticsearch\n    major: " + map[int]string{8: "8", 9: "9"}[major] + "\n    volume: dbe-index\n    data_path: /usr/share/elasticsearch/data\n    method: rebuild\n"
	if major == 9 {
		m += "    runs_with: [8, 9]\n    upgrade_from: [8]\n"
	}
	if hook {
		m += "    verify: [{hook: db-check}]\n"
	}
	c := "services:\n  web:\n    image: " + HelperImage + "\n    command: [\"sleep\", \"3600\"]\n    volumes:\n      - dbe-files:/files\n    labels:\n      traefik.http.routers.dbe.rule: Host(`dbe.${PORTCULLIS_DOMAIN}`)\n      traefik.http.routers.dbe.entrypoints: websecure\n      traefik.http.routers.dbe.middlewares: portcullis-auth@docker,portcullis-groups@docker\n" +
		"  dbe-search:\n    image: " + image + "\n    user: \"1000:1000\"\n    environment:\n      discovery.type: single-node\n      node.store.allow_mmap: \"false\"\n      ES_JAVA_OPTS: -Xms256m -Xmx256m\n      xpack.security.enabled: \"false\"\n      xpack.ml.enabled: \"false\"\n      ingest.geoip.downloader.enabled: \"false\"\n    volumes:\n      - dbe-index:/usr/share/elasticsearch/data\n" +
		"volumes:\n  dbe-index: {}\n  dbe-files: {}\n"
	writeFile(d.t, filepath.Join(d.src, "dbe", "manifest.yaml"), m)
	writeFile(d.t, filepath.Join(d.src, "dbe", "compose.yml"), c)
}

func newDKESEnv(t *testing.T) *dkESEnv {
	t.Helper()
	cl, guard := dockerGuardOrSkip(t)
	root := t.TempDir()
	d := &dkESEnv{t: t, src: filepath.Join(root, "src"), prj: filepath.Join(root, "project"), id: "dbe"}
	writeFile(t, filepath.Join(d.prj, ".env"), "PORTCULLIS_DOMAIN=example.org\n")
	d.write(8, false)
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
		dockerCLIQuiet("volume", "rm", "-f", projectName(d.id)+"_dbe-index", projectName(d.id)+"_dbe-files")
	})
	return d
}

func (d *dkESEnv) container(svc string) string {
	return dockerCLI(d.t, "ps", "-q", "--filter", "label=com.docker.compose.project="+projectName(d.id), "--filter", "label=com.docker.compose.service="+svc)
}

// es runs curl in the search container (waits until it answers).
func (d *dkESEnv) es(method, path, body string) string {
	d.t.Helper()
	var last string
	for i := 0; i < 120; i++ {
		if c := d.container("dbe-search"); c != "" {
			args := []string{"exec", c, "curl", "-sf", "-X", method, "-H", "Content-Type: application/json", "http://127.0.0.1:9200" + path}
			if body != "" {
				args = append(args, "-d", body)
			}
			out, err := exec.Command("docker", args...).CombinedOutput()
			if err == nil {
				return strings.TrimSpace(string(out))
			}
			last = string(out)
		}
		time.Sleep(2 * time.Second)
	}
	d.t.Fatalf("es %s %s: %s", method, path, last)
	return ""
}

func (d *dkESEnv) version() string {
	out := d.es("GET", "/", "")
	i := strings.Index(out, `"number" : "`)
	if i < 0 {
		d.t.Fatalf("version: %s", out)
	}
	return out[i+12 : i+12+strings.Index(out[i+12:], `"`)]
}

func (d *dkESEnv) seed() {
	d.es("PUT", "/docs/_doc/1?refresh=true", `{"body": "hello"}`)
	dockerCLI(d.t, "exec", d.container("web"), "sh", "-c", "echo kept > /files/note")
}

func (d *dkESEnv) note() string {
	return dockerCLI(d.t, "exec", d.container("web"), "cat", "/files/note")
}

func (d *dkESEnv) upgrade() OpRecord {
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

func (d *dkESEnv) moveTo9(hook bool) {
	d.write(9, hook)
	d.h.Discover()
	if t := d.h.Template(d.id); t == nil || t.Manifest.Databases[0].Major != templates.PG(9) {
		d.t.Fatal("the template didn't move to 9")
	}
}

func TestDockerDBUpgradeElasticsearch(t *testing.T) {
	d := newDKESEnv(t)
	if err := d.h.Enable(d.id); err != nil {
		t.Fatal(err)
	}
	d.seed()
	if v := d.version(); !strings.HasPrefix(v, "8.19.") {
		t.Fatalf("not 8.19: %s", v)
	}
	d.moveTo9(false)
	rec := d.upgrade()
	if !rec.OK {
		t.Fatalf("upgrade failed: %+v", rec)
	}
	if v := d.version(); !strings.HasPrefix(v, "9.5.") {
		t.Fatalf("not 9.5 after the upgrade: %s", v)
	}
	// The index was emptied (the app rebuilds it); the other data stays.
	if out := d.es("GET", "/_cat/indices?h=index", ""); strings.Contains(out, "docs") {
		t.Fatalf("the old index is still there: %s", out)
	}
	if got := d.note(); got != "kept" {
		t.Fatalf("the instance's other data: %q", got)
	}
}

func TestDockerDBUpgradeElasticsearchRollback(t *testing.T) {
	d := newDKESEnv(t)
	if err := d.h.Enable(d.id); err != nil {
		t.Fatal(err)
	}
	d.seed()
	d.moveTo9(true)
	rec := d.upgrade()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "hook db-check") {
		t.Fatalf("record %+v", rec)
	}
	if v := d.version(); !strings.HasPrefix(v, "8.19.") {
		t.Fatalf("not back on 8.19: %s", v)
	}
	if got := d.note(); got != "kept" {
		t.Fatalf("the instance's other data: %q", got)
	}
}
