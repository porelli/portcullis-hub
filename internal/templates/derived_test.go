package templates

import (
	"reflect"
	"strings"
	"testing"
)

// derivedCompose: the web app with a data volume and a rebuildable index
// volume.
var derivedCompose = hdrCompose +
	"volumes:\n  data: {}\n  index: {}\n"

func TestDerivedVolumes(t *testing.T) {
	head := hdrHead
	runSettingsCases(t, []settingsCase{
		{"derived index", head + "derived_volumes: [index]\n", derivedCompose, "", ""},
		{"none", head, derivedCompose, "", ""},
		{"unknown volume", head + "derived_volumes: [nope]\n", derivedCompose, "", "derived_volumes: nope is not a volume of compose.yml"},
		{"twice", head + "derived_volumes: [index, index]\n", derivedCompose, "", "derived_volumes: index is listed twice"},
		{"no volumes at all", head + "derived_volumes: [index]\n", hdrCompose, "", "derived_volumes: index is not a volume of compose.yml"},
	})
	tpl, err := build("app", "src", "", []byte(head+"derived_volumes: [index]\n"), []byte(derivedCompose), "example.org", nil)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(tpl.Manifest.DerivedVolumes, []string{"index"}) {
		t.Errorf("DerivedVolumes = %v", tpl.Manifest.DerivedVolumes)
	}
	if !tpl.Derived("index") || tpl.Derived("data") || tpl.Derived("") {
		t.Errorf("Derived: index %v, data %v", tpl.Derived("index"), tpl.Derived("data"))
	}
	var nilT *Template
	if nilT.Derived("index") {
		t.Error("a nil template has no derived volumes")
	}
}

// memCompose: a search choice whose "on" value starts a search server and
// an indexer (1 GiB each), a one-off init job (not counted) and a helper
// without a limit; the database choice starts a 512 MiB server.
var memCompose = setupCompose +
	"  search:\n    image: x\n    profiles: [fts]\n    mem_limit: 1g\n" +
	"  search-init:\n    image: x\n    profiles: [fts]\n    mem_limit: 256m\n    restart: \"no\"\n" +
	"  indexer:\n    image: x\n    profiles: [fts]\n    mem_limit: 1024M\n    depends_on:\n      search-init: {condition: service_completed_successfully}\n" +
	"  helper:\n    image: x\n    profiles: [fts]\n" +
	"  db-postgres:\n    image: x\n    profiles: [db-postgres]\n    mem_limit: 536870912\n"

const memChoices = "settings:\n  options:\n" +
	"    - {key: database, label: Database, type: enum, options: [{value: sqlite, label: SQLite}, {value: postgres, label: PostgreSQL}], default: sqlite, setup: true, profiles: {sqlite: [], postgres: [db-postgres]}}\n" +
	"    - {key: cache, label: Search, type: enum, options: [{value: none, label: Off}, {value: fts, label: On}], default: none, setup: true, profiles: {none: [], fts: [fts]}}\n"

func TestProfileMemory(t *testing.T) {
	tpl, err := build("app", "src", "", []byte(hdrHead+memChoices), []byte(memCompose), "example.org", nil)
	if err != nil {
		t.Fatal(err)
	}
	byKey := map[string]Option{}
	for _, o := range tpl.Manifest.Settings.Options {
		byKey[o.Key] = o
	}
	want := map[string]ProfileMemory{
		"fts": {Bytes: 2 << 30, Services: []string{"indexer", "search"}, Unlimited: []string{"helper"}},
	}
	if got := byKey["cache"].ProfileMemory; !reflect.DeepEqual(got, want) {
		t.Errorf("cache ProfileMemory = %+v, want %+v", got, want)
	}
	want = map[string]ProfileMemory{"postgres": {Bytes: 512 << 20, Services: []string{"db-postgres"}}}
	if got := byKey["database"].ProfileMemory; !reflect.DeepEqual(got, want) {
		t.Errorf("database ProfileMemory = %+v, want %+v", got, want)
	}
	// Never read from the manifest: a template can't write it.
	_, err = build("app", "src", "", []byte(hdrHead+strings.Replace(memChoices, "profiles: {none: [], fts: [fts]}", "profiles: {none: [], fts: [fts]}, profile_memory: {fts: {bytes: 1}}", 1)), []byte(memCompose), "example.org", nil)
	if err == nil {
		t.Error("profile_memory in the manifest accepted")
	}
}

func TestProfileMemoryInterpolatedLimit(t *testing.T) {
	compose := strings.Replace(memCompose, "mem_limit: 1g", "mem_limit: ${SEARCH_MEM:-1g}", 1)
	tpl, err := build("app", "src", "", []byte(hdrHead+memChoices), []byte(compose), "example.org", nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, o := range tpl.Manifest.Settings.Options {
		if o.Key != "cache" {
			continue
		}
		pm := o.ProfileMemory["fts"]
		if pm.Bytes != 1<<30 || !reflect.DeepEqual(pm.Unlimited, []string{"helper", "search"}) {
			t.Errorf("an interpolated limit is not a fixed figure: %+v", pm)
		}
	}
}
