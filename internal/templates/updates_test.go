package templates

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

// updVectors is testdata/updates_vectors.json, the authoritative copy of
// portcullis-templates tests/updates_vectors.json (validate.py runs the
// same cases).
type updVectors struct {
	Classify []struct {
		From string `json:"from"`
		To   string `json:"to"`
		Want string `json:"want"`
	} `json:"classify"`
	Fixed []struct {
		FixedIn string `json:"fixed_in"`
		From    string `json:"from"`
		To      string `json:"to"`
		Want    bool   `json:"want"`
	} `json:"fixed"`
	Cases []struct {
		Name     string          `json:"name"`
		Compose  string          `json:"compose"`
		Manifest json.RawMessage `json:"manifest"`
		Error    string          `json:"error"`
	} `json:"cases"`
}

func loadUpdVectors(t *testing.T) updVectors {
	t.Helper()
	b, err := os.ReadFile("testdata/updates_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var v updVectors
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestClassifyImageVectors(t *testing.T) {
	v := loadUpdVectors(t)
	if len(v.Classify) < 20 {
		t.Fatalf("%d vectors", len(v.Classify))
	}
	for _, c := range v.Classify {
		if got := ClassifyImage(c.From, c.To); string(got) != c.Want {
			t.Errorf("%s → %s: %q, want %q", c.From, c.To, got, c.Want)
		}
	}
}

func TestFixedByVectors(t *testing.T) {
	v := loadUpdVectors(t)
	for _, c := range v.Fixed {
		if got := FixedBy(c.FixedIn, c.From, c.To); got != c.Want {
			t.Errorf("fixed_in %s, %s → %s: %v, want %v", c.FixedIn, c.From, c.To, got, c.Want)
		}
	}
}

func TestUpdatesBlockVectors(t *testing.T) {
	v := loadUpdVectors(t)
	ok := 0
	for _, c := range v.Cases {
		var m Manifest
		if err := yaml.Unmarshal(c.Manifest, &m); err != nil {
			t.Errorf("%s: manifest: %v", c.Name, err)
			continue
		}
		got := ""
		if err := ValidateUpdates(&m, []byte(c.Compose)); err != nil {
			got = err.Error()
		}
		if got != c.Error {
			t.Errorf("%s:\n got %q\nwant %q", c.Name, got, c.Error)
		}
		if c.Error == "" {
			ok++
		}
	}
	if ok < 2 || len(v.Cases) < 9 {
		t.Errorf("%d accepted of %d", ok, len(v.Cases))
	}
}

func TestChangeRank(t *testing.T) {
	order := []Change{ChangeNone, ChangePatch, ChangeMinor, ChangeMajor}
	for i := 1; i < len(order); i++ {
		if !(order[i-1].Rank() < order[i].Rank()) {
			t.Errorf("%s ranks not below %s", order[i-1], order[i])
		}
		if MaxChange(order[i-1], order[i]) != order[i] || MaxChange(order[i], order[i-1]) != order[i] {
			t.Errorf("max of %s and %s", order[i-1], order[i])
		}
	}
}

func TestTemplateMajor(t *testing.T) {
	var m Manifest
	if m.TemplateMajor() != 1 {
		t.Fatal("default major")
	}
	m.Updates = &UpdatesSpec{Major: 3}
	if m.TemplateMajor() != 3 {
		t.Fatal("declared major")
	}
}

func TestHookUpdatedTrigger(t *testing.T) {
	if !HookTriggers[HookUpdated] {
		t.Fatal("updated is not a hook trigger")
	}
	if !strings.Contains(hookTriggerList, HookUpdated) {
		t.Fatalf("the trigger list %q doesn't name updated", hookTriggerList)
	}
}

// The templates repo's copy of the vectors is this file, byte for byte.
func TestUpdatesVectorsCopy(t *testing.T) {
	dir := os.Getenv("PORTCULLIS_TEMPLATES_DIR")
	if dir == "" {
		t.Skip("PORTCULLIS_TEMPLATES_DIR not set")
	}
	theirs, err := os.ReadFile(filepath.Join(dir, "tests", "updates_vectors.json"))
	if os.IsNotExist(err) {
		t.Skip("the templates checkout has no tests/updates_vectors.json yet")
	}
	if err != nil {
		t.Fatal(err)
	}
	ours, _ := os.ReadFile("testdata/updates_vectors.json")
	if !bytes.Equal(ours, theirs) {
		t.Fatal("tests/updates_vectors.json differs from testdata/updates_vectors.json")
	}
}
