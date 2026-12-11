package dbupgrade

import (
	"encoding/json"
	"os/exec"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/templates"
)

var mj = templates.MustMajor

// The catalogue's images: official, pinned by digest, one per series the
// rules know, named <engine>-<series>.
func TestEngineCatalogue(t *testing.T) {
	digest := regexp.MustCompile(`^[a-z]+:[0-9][0-9.]*@sha256:[0-9a-f]{64}$`)
	// PostgreSQL's (the pending pin's): the official alpine image of each
	// major the helper upgrades from or to.
	pgDigest := regexp.MustCompile(`^postgres:[0-9]+\.[0-9]+-alpine@sha256:[0-9a-f]{64}$`)
	n := 0
	for e, m := range EngineImages() {
		if !templates.KnownEngine(e) || e == templates.EngineElasticsearch {
			t.Fatalf("engine %s in the catalogue", e)
		}
		for s, ref := range m {
			n++
			if e == templates.EnginePostgres {
				if !pgDigest.MatchString(ref) || templates.ImageMajor(e, ref) != s {
					t.Errorf("%s %s: %q", e, s, ref)
				}
				continue
			}
			if !digest.MatchString(ref) || !templates.EngineImage(e, ref) || templates.ImageMajor(e, ref) != s {
				t.Errorf("%s %s: %q", e, s, ref)
			}
			if !slices.ContainsFunc(templates.EngineSeries[e], func(x templates.SeriesInfo) bool { return x.Major == s }) {
				t.Errorf("%s %s isn't a series the rules know", e, s)
			}
		}
	}
	if n < 5 {
		t.Fatalf("%d catalogue images", n)
	}
	if _, ok := EngineImage("mariadb", mj("11.8")); !ok {
		t.Fatal("MariaDB 11.8 (the intermediate LTS to 12.3) isn't in the catalogue")
	}
}

func mdb(major string, from ...string) *templates.Database {
	d := &templates.Database{Service: "db", Engine: "mariadb", Major: mj(major), Volume: "v", DataPath: "/var/lib/mysql"}
	for _, f := range from {
		d.UpgradeFrom = append(d.UpgradeFrom, mj(f))
	}
	return d
}

func TestMariaDBPlanner(t *testing.T) {
	const target = "mariadb:12.3.4@sha256:" + "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
	hops := Hops(mdb("12.3", "11.8"), mj("11.8"), target)
	if len(hops) != 1 || hops[0] != (Hop{From: mj("11.8"), To: mj("12.3"), Image: target}) {
		t.Fatalf("11.8 → 12.3: %+v", hops)
	}
	hops = Hops(mdb("12.3", "11.4", "11.8"), mj("11.4"), target)
	cat, _ := EngineImage("mariadb", mj("11.8"))
	if len(hops) != 2 || hops[0].Image != cat || hops[0].To != mj("11.8") || hops[1].From != mj("11.8") || hops[1].Image != target {
		t.Fatalf("11.4 → 12.3: %+v", hops)
	}
	// Undeclared intermediate, or no catalogue image for it: no path.
	if Hops(mdb("12.3", "11.4"), mj("11.4"), target) != nil {
		t.Fatal("an undeclared intermediate")
	}
	if Hops(mdb("12.3", "11.6", "11.7", "11.8"), mj("11.6"), target) != nil {
		t.Fatal("11.6 → 11.7 → 11.8 → 12.3: the catalogue has no 11.7")
	}
	if Hops(mdb("12.3", "11.8"), mj("11.4"), target) != nil {
		t.Fatal("not declared at all")
	}
	if got := Judge(mdb("12.3", "11.8"), &Version{Major: mj("11.8")}); got.Status != StatusKeep || !strings.Contains(got.Reason, "MariaDB 11.8") {
		t.Fatalf("%+v", got)
	}
	if got := Judge(mdb("12.3", "11.8"), &Version{Major: mj("13.0")}); got.Status != StatusNewer {
		t.Fatalf("%+v", got)
	}
}

func TestMySQLJobIsolation(t *testing.T) {
	img := "mysql:9.7.4@sha256:" + strings.Repeat("a", 64)
	s := ServerJob(img, "mysql", "portcullis-guacamole_guacamole-db-data", 999, 999, CmdUpgrade, mj("8.4"), mj("9.7"), true, "guacamole")
	if s.Image != img || s.User != "999:999" || s.Volume.Target != "/var/lib/mysql" || s.Volume.Name != "portcullis-guacamole_guacamole-db-data" {
		t.Fatalf("%+v", s)
	}
	if !reflect.DeepEqual(s.Entrypoint, []string{"/bin/sh", "-c", mysqlScript, "portcullis-dbupgrade"}) || !reflect.DeepEqual(s.Cmd, []string{"upgrade"}) {
		t.Fatalf("argv %v %v", s.Entrypoint[:2], s.Cmd)
	}
	if !reflect.DeepEqual(s.Env, []string{"PCU_ENGINE=mysql", "PCU_FROM=8.4", "PCU_TO=9.7", "PCU_CHECK=1"}) {
		t.Fatalf("env %v", s.Env)
	}
	if len(s.Tmpfs) != 2 || s.Tmpfs["/tmp"] == 0 || s.Tmpfs["/run/mysqld"] == 0 {
		t.Fatalf("tmpfs %v", s.Tmpfs)
	}
	if s.Pids <= 0 || s.Memory <= 0 || s.Timeout <= 0 || s.Label != "dbupgrade:guacamole" {
		t.Fatalf("limits %+v", s)
	}
	if s2 := ServerJob(img, "mariadb", "v", 999, 999, CmdTrial, mj("11.8"), mj("11.8"), false, "g"); s2.Env[3] != "PCU_CHECK=0" || s2.Env[0] != "PCU_ENGINE=mariadb" {
		t.Fatal("check off")
	}
	// No secret, ever: the script reads none and the env carries none.
	for _, e := range s.Env {
		if strings.Contains(strings.ToUpper(e), "PASSWORD") {
			t.Fatal(e)
		}
	}
	if strings.Contains(mysqlScript, "MYSQL_ROOT_PASSWORD") || strings.Contains(mysqlScript, "MARIADB_ROOT_PASSWORD") || strings.Contains(mysqlScript, "--password") {
		t.Fatal("the script reads a password")
	}
}

// The script is POSIX sh (the images' /bin/sh: dash on MariaDB's Ubuntu,
// bash on MySQL's Oracle Linux).
func TestMySQLScriptSyntax(t *testing.T) {
	for _, sh := range []string{"sh", "dash", "bash"} {
		p, err := exec.LookPath(sh)
		if err != nil {
			continue
		}
		for _, script := range []string{mysqlScript, mongoScript} {
			if out, err := exec.Command(p, "-n", "-c", script).CombinedOutput(); err != nil {
				t.Fatalf("%s -n: %v %s", sh, err, out)
			}
		}
	}
	for _, must := range []string{"--skip-networking", "--skip-grant-tables", "set -eu", "step=started", "exit 5"} {
		if !strings.Contains(mysqlScript, must) {
			t.Errorf("the script lacks %q", must)
		}
	}
}

func TestReadProbeFor(t *testing.T) {
	f := func(s string) runtime.VolumeFile { return runtime.VolumeFile{Data: []byte(s), UID: 999, GID: 999} }
	p, err := ReadProbeFor("mariadb", map[string]runtime.VolumeFile{"mariadb_upgrade_info": f("11.8.10-MariaDB"), "aria_log_control": f("x")})
	if err != nil || p.Major != mj("11.8") || p.UID != 999 {
		t.Fatalf("%+v %v", p, err)
	}
	p, err = ReadProbeFor("mariadb", map[string]runtime.VolumeFile{"mysql_upgrade_info": f("10.6.18-MariaDB\x00")})
	if err != nil || p.Major != mj("10.6") {
		t.Fatalf("old file %+v %v", p, err)
	}
	if _, err = ReadProbeFor("mariadb", map[string]runtime.VolumeFile{"aria_log_control": f("x")}); err == nil {
		t.Fatal("data without its version")
	}
	if p, err = ReadProbeFor("mariadb", map[string]runtime.VolumeFile{}); err != nil || !p.Major.IsZero() {
		t.Fatal("empty")
	}
	h := `{"file_format":"1","upgrade_history":[{"date":"2026-12-08 12:11:31","version":"8.4.13","maturity":"LTS","initialize":true},{"date":"2026-12-08 12:14:57","version":"9.7.4","maturity":"LTS"}]}`
	p, err = ReadProbeFor("mysql", map[string]runtime.VolumeFile{"mysql_upgrade_history": f(h), MySQLJournal: f("step=done\n")})
	if err != nil || p.Major != mj("9.7") || JournalStep(p.Journal) != "done" {
		t.Fatalf("%+v %v", p, err)
	}
	for _, bad := range []string{"", "{}", `{"upgrade_history":[]}`, `{"upgrade_history":[{"version":"lts"}]}`} {
		if _, err := ReadProbeFor("mysql", map[string]runtime.VolumeFile{"mysql_upgrade_history": f(bad)}); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
	if _, err = ReadProbeFor("mysql", map[string]runtime.VolumeFile{"auto.cnf": f("x")}); err == nil {
		t.Fatal("data without its history")
	}
	if Reversible("mysql", "step=started\n") || Reversible("mariadb", "step=started\nmethod=clone\n") || !Reversible("postgres", "step=linking\nmethod=link\n") || Reversible("postgres", "") {
		t.Fatal("Reversible")
	}
}

func TestParseInventory(t *testing.T) {
	o := ParseOutput([]byte("server: noise\nPCU phase=check pct=60\nPCU check=ok tables=3\nPCU inventory=abc databases=2\nPCU result=ok method=server_upgrade\n"))
	if o.Inventory != "abc" || o.Databases != "2" || o.Check != "ok" || o.Result != "ok" || o.Method != "server_upgrade" {
		t.Fatalf("%+v", o)
	}
}

func TestTypedSeries(t *testing.T) {
	p := Plan{Instance: "guacamole", Services: []ServicePlan{{Service: "guacamole-db", Engine: "mysql", From: mj("8.4"), To: mj("9.7")}}}
	if p.Typed() != "upgrade guacamole guacamole-db mysql 8.4 to 9.7" || !TypedRe.MatchString(p.Typed()) {
		t.Fatal(p.Typed())
	}
	if TypedRe.MatchString("upgrade g db mysql 8..4 to 9.7") || TypedRe.MatchString("upgrade g db mysql 8.4.1 to 9.7") {
		t.Fatal("TypedRe too loose")
	}
	// The PostgreSQL plan hash is unchanged by the Major type (numbers
	// stay numbers in its JSON).
	pg := Plan{Instance: "v", Services: []ServicePlan{{Service: "db", Engine: "postgres", From: templates.PG(17), To: templates.PG(18)}}}
	if h := pg.Hash(); h == "" || !strings.Contains(string(mustJSON(t, pg)), `"from":17,"to":18`) {
		t.Fatalf("%s %s", h, mustJSON(t, pg))
	}
}

func mustJSON(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestMongoJobAndProbe(t *testing.T) {
	img := "mongo:8.0.38@sha256:" + strings.Repeat("a", 64)
	s := ServerJob(img, "mongo", "portcullis-ai-chat_mongodb-data", 999, 999, CmdUpgrade, mj("7.0"), mj("8.0"), true, "ai-chat")
	if s.Volume.Target != "/data/db" || len(s.Tmpfs) != 1 || s.Tmpfs["/tmp"] == 0 || s.Entrypoint[2] != mongoScript || !reflect.DeepEqual(s.Env, []string{"PCU_ENGINE=mongo", "PCU_FROM=7.0", "PCU_TO=8.0", "PCU_CHECK=1"}) {
		t.Fatalf("%+v", s)
	}
	for _, must := range []string{"--bind_ip 127.0.0.1", "confirm: true", "step=started", "exit 5", "featureCompatibilityVersion"} {
		if !strings.Contains(mongoScript, must) {
			t.Errorf("mongo.sh lacks %q", must)
		}
	}
	if strings.Contains(mongoScript, "--auth") || strings.Contains(mongoScript, "MONGO_INITDB_ROOT_PASSWORD") {
		t.Fatal("mongo.sh reads a password or turns access control on")
	}
	f := runtime.VolumeFile{Data: []byte("WiredTiger\n"), UID: 999, GID: 999}
	p, err := ReadProbeFor("mongo", map[string]runtime.VolumeFile{"WiredTiger": f, ServerJournal: {Data: []byte("step=started\n")}})
	if err != nil || !p.Major.IsZero() || p.UID != 999 || JournalStep(p.Journal) != "started" {
		t.Fatalf("%+v %v", p, err)
	}
	if VersionRecorded("mongo") || !VersionRecorded("mysql") || !ServerEngine("mongo") || ServerEngine("postgres") {
		t.Fatal("engine kinds")
	}
	d := &templates.Database{Service: "db", Engine: "mongo", Major: mj("8.0"), UpgradeFrom: []Major{mj("6.0"), mj("7.0")}}
	hops := Hops(d, mj("6.0"), img)
	cat, _ := EngineImage("mongo", mj("7.0"))
	if len(hops) != 2 || hops[0].Image != cat || hops[1].Image != img {
		t.Fatalf("6.0 → 8.0: %+v", hops)
	}
	if out := ParseOutput([]byte("PCU fcv=6.0\n")); out.FCV != "6.0" {
		t.Fatal(out)
	}
}

func TestHostRefusal(t *testing.T) {
	for _, c := range []struct {
		engine, to, kernel string
		refused            bool
	}{
		{"mongo", "8.0", "7.0.0-1014-aws", true},
		{"mongo", "8.0", "6.19.2", true},
		{"mongo", "8.0", "7.0.12-generic", true},
		// SERVER-125742: 7.0.14 is the first fixed kernel; 7.0.13 still exits.
		{"mongo", "8.0", "7.0.13", true},
		{"mongo", "8.0", "7.0.14", false},
		{"mongo", "8.0", "7.1.0", false},
		{"mongo", "8.0", "6.18.9", false},
		{"mongo", "8.0", "6.8.0-1017-azure", false},
		{"mongo", "8.0", "", true},
		{"mongo", "7.0", "7.0.0", false},
		// MongoDB 9.0 (all versions) exits on the same kernels (SERVER-125742).
		{"mongo", "9.0", "7.0.0", true},
		{"mongo", "9.0", "7.0.13-generic", true},
		{"mongo", "9.0", "7.0.14", false},
		{"mongo", "9.0", "6.18.9", false},
		{"mysql", "9.7", "", false},
	} {
		if got := HostRefusal(c.engine, mj(c.to), c.kernel); (got != "") != c.refused {
			t.Errorf("%s %s on %q: %q", c.engine, c.to, c.kernel, got)
		}
	}
}

// TestPatchPin (contract §13.19 "The pin"): a pending server follows its
// own major's newest patch release in the catalogue, in the recorded
// image's flavour; never another major, never another flavour; without a
// matching entry it keeps the recorded image and says its updates stopped.
func TestPatchPin(t *testing.T) {
	pg17, _ := EngineImage("postgres", templates.PG(17))
	recorded := "postgres:17.6-alpine@sha256:" + strings.Repeat("a", 64)
	if ref, ok := PatchPin("postgres", templates.PG(17), recorded); !ok || ref != pg17 || templates.ImageMajor("postgres", ref) != templates.PG(17) {
		t.Fatalf("17-alpine: %q %v (want the catalogue's %q)", ref, ok, pg17)
	}
	// A catalogue patch bump moves the pin; the major never.
	restore := SetEngineImageForTest("postgres", templates.PG(17), "postgres:17.13-alpine@sha256:"+strings.Repeat("d", 64))
	if ref, ok := PatchPin("postgres", templates.PG(17), recorded); !ok || ref != "postgres:17.13-alpine@sha256:"+strings.Repeat("d", 64) {
		t.Fatalf("after a patch bump: %q %v", ref, ok)
	}
	restore()
	for name, c := range map[string]struct {
		engine   string
		m        templates.Major
		recorded string
	}{
		"another flavour":                     {"postgres", templates.PG(17), "postgres:17.6-bookworm@sha256:" + strings.Repeat("a", 64)},
		"another alpine":                      {"postgres", templates.PG(17), "postgres:17.6-alpine3.21@sha256:" + strings.Repeat("a", 64)},
		"no tag":                              {"postgres", templates.PG(17), "postgres@sha256:" + strings.Repeat("a", 64)},
		"a major not catalogued":              {"postgres", templates.PG(15), "postgres:15.9-alpine@sha256:" + strings.Repeat("a", 64)},
		"the record's major isn't the data's": {"postgres", templates.PG(16), recorded},
		"not the official image":              {"postgres", templates.PG(17), "ghcr.io/x/postgres:17.6-alpine@sha256:" + strings.Repeat("a", 64)},
	} {
		if ref, ok := PatchPin(c.engine, c.m, c.recorded); ok || ref != c.recorded {
			t.Errorf("%s: %q %v (want the recorded image, not patched)", name, ref, ok)
		}
	}
	my, _ := EngineImage("mysql", mj("8.4"))
	if ref, ok := PatchPin("mysql", mj("8.4"), "mysql:8.4.9@sha256:"+strings.Repeat("e", 64)); !ok || ref != my {
		t.Fatalf("mysql 8.4: %q %v", ref, ok)
	}
}
