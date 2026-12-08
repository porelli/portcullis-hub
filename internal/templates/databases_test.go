package templates

import (
	"encoding/json"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

// dbVectors is testdata/dbupgrade_vectors.json, the authoritative copy of
// portcullis-templates tests/dbupgrade_vectors.json (validate.py runs the
// same cases; its lint compares the two byte for byte).
type dbVectors struct {
	Pairs  map[string]map[string][]int `json:"pairs"`
	Series json.RawMessage             `json:"series"`
	Hops   json.RawMessage             `json:"hops"`
	Cases  []struct {
		Name     string          `json:"name"`
		Compose  string          `json:"compose"`
		Manifest json.RawMessage `json:"manifest"`
		Error    string          `json:"error"`
	} `json:"cases"`
}

func loadDBVectors(t *testing.T) dbVectors {
	t.Helper()
	b, err := os.ReadFile("testdata/dbupgrade_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v dbVectors
	dec := json.NewDecoder(strings.NewReader(string(b)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestDatabasesVectors(t *testing.T) {
	v := loadDBVectors(t)
	if len(v.Cases) < 35 {
		t.Fatalf("%d vectors", len(v.Cases))
	}
	ok := 0
	for _, c := range v.Cases {
		var m Manifest
		if err := yaml.Unmarshal(c.Manifest, &m); err != nil {
			t.Errorf("%s: manifest: %v", c.Name, err)
			continue
		}
		err := LintDatabases(&m, []byte(c.Compose))
		got := ""
		if err != nil {
			got = err.Error()
		}
		if got != c.Error {
			t.Errorf("%s:\n got %q\nwant %q", c.Name, got, c.Error)
		}
		if c.Error == "" {
			ok++
		}
	}
	if ok < 8 {
		t.Errorf("only %d accepted vectors", ok)
	}
}

// The vectors' pairs are DatabasePairs (the helper catalogue pins the
// same: internal/dbupgrade TestPGUpgradePins).
func TestDatabasesVectorPairs(t *testing.T) {
	v := loadDBVectors(t)
	got := map[string]map[int][]int{}
	for e, m := range v.Pairs {
		got[e] = map[int][]int{}
		for f, to := range m {
			n, err := strconv.Atoi(f)
			if err != nil {
				t.Fatal(err)
			}
			got[e][n] = to
		}
	}
	if !reflect.DeepEqual(got, DatabasePairs) {
		t.Fatalf("vector pairs %v != DatabasePairs %v", got, DatabasePairs)
	}
}

// Unknown keys in an entry are refused (strict), like every block.
func TestDatabasesStrict(t *testing.T) {
	var m Manifest
	err := yaml.Unmarshal([]byte("databases:\n  - service: db\n    engine: postgres\n    major: 18\n    skip_backup: true\n"), &m)
	if err == nil || !strings.Contains(err.Error(), "skip_backup") {
		t.Fatalf("err = %v", err)
	}
}

func TestPostgresMajor(t *testing.T) {
	for ref, want := range map[string]int{
		"postgres:18.7-alpine@sha256:" + strings.Repeat("a", 64): 18,
		"docker.io/library/postgres:16.16-alpine3.24":            16,
		"postgres:17":     17,
		"postgres:latest": 0,
		"postgres@sha256:" + strings.Repeat("a", 64):                     0,
		"registry.example:5000/postgres:18":                              0 + 18,
		"ghcr.io/immich-app/postgres:16-vectorchord0.4.3-pgvectors0.2.0": 16,
	} {
		if got := PostgresMajor(ref); got != want {
			t.Errorf("%s: %d, want %d", ref, got, want)
		}
	}
	if PostgresImage("ghcr.io/immich-app/postgres:16") || PostgresImage("registry.example:5000/postgres:18") || !PostgresImage("docker.io/library/postgres:18@sha256:"+strings.Repeat("a", 64)) {
		t.Fatal("PostgresImage")
	}
}

func TestDBUpgradedTrigger(t *testing.T) {
	if !HookTriggers[HookDBUpgraded] {
		t.Fatal("db_upgraded is not a hook trigger")
	}
}

// The Hub's load never refuses a template for an undeclared server (the
// templates' lint does): LintDatabases' completeness errors are not
// ValidateDatabases'.
func TestDatabasesLoadSkipsCompleteness(t *testing.T) {
	v := loadDBVectors(t)
	n := 0
	for _, c := range v.Cases {
		var m Manifest
		if err := yaml.Unmarshal(c.Manifest, &m); err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(c.Error, "service ") {
			n++
			if err := ValidateDatabases(&m, []byte(c.Compose)); err != nil {
				t.Errorf("%s: the load refuses: %v", c.Name, err)
			}
		}
	}
	if n < 3 {
		t.Fatalf("%d completeness vectors", n)
	}
}

// The vectors' series are EngineSeries, and their hops HopAllowed's
// answers (validate.py runs the same).
func TestDatabasesVectorHops(t *testing.T) {
	b, err := os.ReadFile("testdata/dbupgrade_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		Series map[string][][2]any `json:"series"`
		Hops   []struct {
			Engine, From, To string
			Allowed          bool
		} `json:"hops"`
	}
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	if len(v.Series) != len(EngineSeries) {
		t.Fatalf("series for %d engines, EngineSeries %d", len(v.Series), len(EngineSeries))
	}
	for e, ss := range v.Series {
		if len(ss) != len(EngineSeries[e]) {
			t.Fatalf("%s: %d series, EngineSeries %d", e, len(ss), len(EngineSeries[e]))
		}
		for i, s := range ss {
			want := EngineSeries[e][i]
			if s[0].(string) != want.Major.String() || s[1].(bool) != want.LTS || !want.Major.Series {
				t.Errorf("%s[%d] = %v, EngineSeries %v", e, i, s, want)
			}
		}
	}
	if len(v.Hops) < 20 {
		t.Fatalf("%d hop vectors", len(v.Hops))
	}
	for _, h := range v.Hops {
		if got := HopAllowed(h.Engine, MustMajor(h.From), MustMajor(h.To)); got != h.Allowed {
			t.Errorf("%s %s → %s: %v, want %v", h.Engine, h.From, h.To, got, h.Allowed)
		}
	}
}

func TestEnginePathStepwise(t *testing.T) {
	d := Database{Engine: EngineMariaDB, Major: MustMajor("12.3"), UpgradeFrom: []Major{MustMajor("11.4"), MustMajor("11.8")}}
	if got := d.Path(MustMajor("11.4")); len(got) != 2 || got[0] != MustMajor("11.8") || got[1] != MustMajor("12.3") {
		t.Fatalf("11.4 → 12.3 = %v", got)
	}
	d.UpgradeFrom = []Major{MustMajor("11.4")}
	if got := d.Path(MustMajor("11.4")); got != nil {
		t.Fatalf("an undeclared intermediate: %v", got)
	}
	if got := (&Database{Engine: EnginePostgres, Major: PG(18), UpgradeFrom: []Major{PG(16)}}).Path(PG(16)); len(got) != 1 || got[0] != PG(18) {
		t.Fatalf("pg 16 → 18 = %v", got)
	}
}

func TestMajorText(t *testing.T) {
	for _, c := range []struct {
		yaml string
		want Major
		err  string
	}{
		{"major: 18", PG(18), ""},
		{`major: "11.8"`, SeriesOf(11, 8), ""},
		{`major: "11.10"`, SeriesOf(11, 10), ""},
		{"major: 11.10", Major{}, "quoted"},
		{"major: 8.4", Major{}, "quoted"},
		{`major: "8.x"`, Major{}, "release series"},
		{"major: [1]", Major{}, "scalar"},
	} {
		var v struct{ Major Major }
		err := yaml.Unmarshal([]byte(c.yaml), &v)
		switch {
		case c.err == "" && err != nil:
			t.Errorf("%s: %v", c.yaml, err)
		case c.err != "" && (err == nil || !strings.Contains(err.Error(), c.err)):
			t.Errorf("%s: err %v, want %q", c.yaml, err, c.err)
		case c.err == "" && v.Major != c.want:
			t.Errorf("%s: %v", c.yaml, v.Major)
		}
	}
	if !SeriesOf(11, 10).Less(SeriesOf(12, 0)) || !SeriesOf(11, 8).Less(SeriesOf(11, 10)) || PG(18).Less(PG(17)) {
		t.Fatal("order")
	}
	for in, want := range map[Major]string{PG(18): "18", SeriesOf(8, 4): `"8.4"`} {
		b, _ := json.Marshal(in)
		if string(b) != want {
			t.Errorf("json %v = %s", in, b)
		}
		var back Major
		if err := json.Unmarshal(b, &back); err != nil || back != in {
			t.Errorf("json back %s = %v %v", b, back, err)
		}
	}
}

func TestImageMajorSeries(t *testing.T) {
	for ref, want := range map[string]string{
		"mysql:8.4.13.1@sha256:" + strings.Repeat("a", 64): "8.4",
		"mysql:9.7.4":                            "9.7",
		"mariadb:11.8.10":                        "11.8",
		"docker.io/library/mariadb:12.3.4-noble": "12.3",
		"mariadb:11":                             "",
		"mysql:lts":                              "",
	} {
		e := ImageEngine(ref)
		got := ImageMajor(e, ref)
		if (want == "" && !got.IsZero()) || (want != "" && got != MustMajor(want)) {
			t.Errorf("%s (%s): %v, want %s", ref, e, got, want)
		}
	}
	if ImageEngine("bitnami/mariadb:11.8") != "" || ImageEngine("mysql:9") != EngineMySQL {
		t.Fatal("ImageEngine")
	}
}
