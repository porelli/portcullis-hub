package dbupgrade

import (
	"os"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/templates"
)

var pinRe = regexp.MustCompile(`^ghcr\.io/porelli/portcullis-pg-upgrade:([0-9]+)-to-([0-9]+)@sha256:[0-9a-f]{64}$`)

// Every helper is our image, pinned by digest, its tag the pair; the
// pairs are exactly templates.DatabasePairs (the shared vectors').
func TestPGUpgradePins(t *testing.T) {
	got := map[int][]int{}
	for k, ref := range catalog[templates.EnginePostgres] {
		m := pinRe.FindStringSubmatch(ref)
		if m == nil {
			t.Fatalf("%s: %q is not ghcr.io/porelli/portcullis-pg-upgrade:<a>-to-<b>@sha256:…", k, ref)
		}
		if m[1]+"-to-"+m[2] != k {
			t.Fatalf("%s: tag %s-to-%s", k, m[1], m[2])
		}
		if strings.Contains(ref, "@sha256:0000000000000000") {
			t.Fatalf("%s: a placeholder digest", k)
		}
		var a, b int
		for i, s := range []string{m[1], m[2]} {
			n := 0
			for _, c := range s {
				n = n*10 + int(c-'0')
			}
			if i == 0 {
				a = n
			} else {
				b = n
			}
		}
		got[a] = append(got[a], b)
	}
	for k := range got {
		sort.Ints(got[k])
	}
	if !reflect.DeepEqual(got, templates.DatabasePairs[templates.EnginePostgres]) {
		t.Fatalf("catalogue pairs %v != DatabasePairs %v", got, templates.DatabasePairs[templates.EnginePostgres])
	}
	if len(catalog) != 1 {
		t.Fatalf("engines %v: plan 1 has postgres only", catalog)
	}
}

// The helper's Dockerfile carries the same pairs (one target per pin).
func TestPGUpgradeDockerfileTargets(t *testing.T) {
	b, err := os.ReadFile("../../images/pg-upgrade/Dockerfile")
	if err != nil {
		t.Fatal(err)
	}
	for k := range catalog[templates.EnginePostgres] {
		from, to, _ := strings.Cut(k, "-to-")
		if !strings.Contains(string(b), "AS from"+from+"-to"+to+"\n") {
			t.Errorf("no target from%s-to%s for %s", from, to, k)
		}
	}
}

func db18() *templates.Database {
	return &templates.Database{Service: "db", Engine: "postgres", Major: templates.PG(18), Volume: "v", DataPath: "/var/lib/postgresql", RunsWith: []Major{templates.PG(16), templates.PG(18)}, UpgradeFrom: []Major{templates.PG(16), templates.PG(17)}}
}

func TestJudge(t *testing.T) {
	d := db18()
	for _, c := range []struct {
		data *Version
		want string
	}{
		{nil, StatusFresh},
		{&Version{Major: templates.PG(18)}, StatusCurrent},
		{&Version{Major: templates.PG(16)}, StatusPending},
		{&Version{Major: templates.PG(17)}, StatusKeep},
		{&Version{Major: templates.PG(15)}, StatusNoPath},
		{&Version{Major: templates.PG(19)}, StatusNewer},
	} {
		if got := Judge(d, c.data); got.Status != c.want {
			t.Errorf("%v: %s, want %s (%s)", c.data, got.Status, c.want, got.Reason)
		}
	}
	// Declared but without a helper: no path.
	d2 := *d
	d2.Major, d2.UpgradeFrom, d2.RunsWith = templates.PG(20), []Major{templates.PG(19)}, []Major{templates.PG(19), templates.PG(20)}
	if got := Judge(&d2, &Version{Major: templates.PG(19)}); got.Status != StatusNoPath {
		t.Fatalf("no helper: %s", got.Status)
	}
	if r := Judge(d, &Version{Major: templates.PG(19)}).Reason; !strings.Contains(r, "never lowered") {
		t.Fatal(r)
	}
}

func plan() Plan {
	return Plan{Instance: "gitea", Template: "gitea", Commit: "abc", Services: []ServicePlan{
		{Service: "z-db", Engine: "postgres", From: templates.PG(17), To: templates.PG(18)},
		{Service: "gitea-db", Engine: "postgres", From: templates.PG(16), To: templates.PG(18), DatabaseOnlyBackup: true},
	}}
}

func TestPlanHashStable(t *testing.T) {
	a, b := plan(), plan()
	b.Services[0], b.Services[1] = b.Services[1], b.Services[0]
	if a.Hash() != b.Hash() || len(a.Hash()) != 64 {
		t.Fatal("the hash depends on the order")
	}
	c := plan()
	c.Services[1].ToImage = "other"
	if c.Hash() == a.Hash() {
		t.Fatal("the hash ignores the target image")
	}
	c = plan()
	c.Commit = "def"
	if c.Hash() == a.Hash() {
		t.Fatal("the hash ignores the commit")
	}
}

func TestTyped(t *testing.T) {
	if got := plan().Typed(); got != "upgrade gitea gitea-db postgres 16 to 18, z-db postgres 17 to 18" {
		t.Fatal(got)
	}
	if !TypedRe.MatchString(plan().Typed()) || TypedRe.MatchString("upgrade gitea") || TypedRe.MatchString("upgrade gitea db postgres 16 to 18\u202e") {
		t.Fatal("TypedRe")
	}
	p := plan()
	if p.DatabaseOnlyAllowed() {
		t.Fatal("z-db doesn't allow it")
	}
	p.Services[0].DatabaseOnlyBackup = true
	if !p.DatabaseOnlyAllowed() || (Plan{}).DatabaseOnlyAllowed() {
		t.Fatal("DatabaseOnlyAllowed")
	}
}

// The job's isolation (contract §6 "Upgrade jobs").
func TestJobSpecIsolation(t *testing.T) {
	s := PGJob("ghcr.io/porelli/portcullis-pg-upgrade:16-to-18@sha256:"+strings.Repeat("a", 64), "portcullis_gitea-db-data", 70, 70, CmdUpgrade, templates.PG(16), templates.PG(18), true, "gitea")
	if s.User != "70:70" || s.Volume.Name != "portcullis_gitea-db-data" || s.Volume.Target != PGJobMount {
		t.Fatalf("%+v", s)
	}
	if !reflect.DeepEqual(s.Cmd, []string{"upgrade"}) || s.Entrypoint != nil {
		t.Fatalf("argv %v %v", s.Entrypoint, s.Cmd)
	}
	if !reflect.DeepEqual(s.Env, []string{"PCU_FROM=16", "PCU_TO=18", "PCU_VOLUME=/var/lib/postgresql", "PCU_AMCHECK=1"}) {
		t.Fatalf("env %v", s.Env)
	}
	if s.Tmpfs["/tmp"] == 0 || s.Tmpfs["/var/run/postgresql"] == 0 || len(s.Tmpfs) != 2 {
		t.Fatalf("tmpfs %v", s.Tmpfs)
	}
	if s.Pids <= 0 || s.Memory <= 0 || s.Timeout <= 0 || s.Label != "dbupgrade:gitea" {
		t.Fatalf("limits %+v", s)
	}
	if s2 := PGJob("x", "v", 70, 70, CmdUpgrade, templates.PG(16), templates.PG(18), false, "g"); s2.Env[3] != "PCU_AMCHECK=0" {
		t.Fatal("amcheck off")
	}
}

func TestParseOutput(t *testing.T) {
	o := ParseOutput([]byte("noise\nPCU phase=check pct=30\nPCU superuser=gitea\nPCU refused=pg_upgrade --check found a blocker (see the job output)\nPCU error=initdb failed\nPCU result=ok method=link from=16 to=18 layout=flat\n"))
	if o.Phase != "check" || o.Pct != 30 || o.Superuser != "gitea" || o.Result != "ok" || o.Method != "link" {
		t.Fatalf("%+v", o)
	}
	if o.Refused != "pg_upgrade --check found a blocker (see the job output)" || o.Error != "initdb failed" {
		t.Fatalf("%+v", o)
	}
	var p Output
	if p.ParseLine("PCUphase=x") || !p.ParseLine("PCU amcheck=ok stage=before") {
		t.Fatal("prefix")
	}
}

func TestParsePGVersion(t *testing.T) {
	for in, want := range map[string]int{"16\n": 16, "18": 18, "9.6\n": 9, "": 0, "x\n": 0, "16\n\n": 0, "123\n": 0} {
		if got := ParsePGVersion([]byte(in)); got != want {
			t.Errorf("%q: %d want %d", in, got, want)
		}
	}
}

func TestReadProbe(t *testing.T) {
	f := func(s string) runtime.VolumeFile { return runtime.VolumeFile{Data: []byte(s), UID: 70, GID: 70} }
	p, err := ReadProbe(map[string]runtime.VolumeFile{"PG_VERSION": f("16\n")})
	if err != nil || p.Major != templates.PG(16) || p.Layout != "flat" || p.UID != 70 {
		t.Fatalf("%+v %v", p, err)
	}
	p, err = ReadProbe(map[string]runtime.VolumeFile{"17/docker/PG_VERSION": f("17\n"), "18/docker/PG_VERSION": f("18\n")})
	if err != nil || p.Major != templates.PG(18) || p.Layout != "versioned" {
		t.Fatalf("%+v %v", p, err)
	}
	if _, err = ReadProbe(map[string]runtime.VolumeFile{"18/docker/PG_VERSION": f("17\n")}); err == nil {
		t.Fatal("a mismatched versioned PG_VERSION")
	}
	p, err = ReadProbe(map[string]runtime.VolumeFile{})
	if err != nil || !p.Major.IsZero() {
		t.Fatal("empty")
	}
	p, _ = ReadProbe(map[string]runtime.VolumeFile{"16/docker/PG_VERSION": f("16\n"), JournalPath: f("from=16\nto=18\nlayout=flat\nstep=linked\n")})
	if JournalStep(p.Journal) != "linked" || JournalCommitted(p.Journal) {
		t.Fatalf("%+v", p)
	}
	if !JournalCommitted("step=started\nmethod=link\n") || JournalCommitted("step=started\nmethod=clone\n") || !JournalCommitted("method=link\nstep=done\n") {
		t.Fatal("JournalCommitted")
	}
	want := 2 + 22
	if len(ProbePaths()) != want {
		t.Fatalf("%d probe paths", len(ProbePaths()))
	}
}

// Every error= is kept (a failure's, then its reverse's); reindexed= and
// the last non-PCU line are read.
func TestParseOutputReasons(t *testing.T) {
	o := ParseOutput([]byte("PCU error=pg_amcheck before the upgrade: 2 failing objects\nserver: FATAL: x\nPCU error=can't move base back\nPCU error=can't move base back\nPCU reindexed=app.public.a,other.public.b\nPCU result=reverse-failed\n"))
	if o.Error != "pg_amcheck before the upgrade: 2 failing objects; can't move base back" {
		t.Fatalf("error %q", o.Error)
	}
	if o.Reindexed != "app.public.a,other.public.b" || o.Last != "server: FATAL: x" {
		t.Fatalf("%+v", o)
	}
}
