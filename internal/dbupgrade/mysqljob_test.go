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
	n := 0
	for e, m := range EngineImages() {
		if !templates.KnownEngine(e) || e == templates.EnginePostgres {
			t.Fatalf("engine %s in the catalogue", e)
		}
		for s, ref := range m {
			n++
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
	s := MySQLJob(img, "mysql", "portcullis-guacamole_guacamole-db-data", 999, 999, CmdUpgrade, mj("8.4"), mj("9.7"), true, "guacamole")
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
	if s2 := MySQLJob(img, "mariadb", "v", 999, 999, CmdTrial, mj("11.8"), mj("11.8"), false, "g"); s2.Env[3] != "PCU_CHECK=0" || s2.Env[0] != "PCU_ENGINE=mariadb" {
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
		if out, err := exec.Command(p, "-n", "-c", mysqlScript).CombinedOutput(); err != nil {
			t.Fatalf("%s -n: %v %s", sh, err, out)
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
