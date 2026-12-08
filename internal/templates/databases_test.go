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
	Pairs map[string]map[string][]int `json:"pairs"`
	Cases []struct {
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
