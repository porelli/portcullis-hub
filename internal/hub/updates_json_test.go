package hub

import (
	"encoding/json"
	"testing"
)

// The API's schemas (api/openapi.yaml, checked by httpapi's checkSchema)
// declare every required slice and map as a non-null array or object:
// encoding/json writes a nil one as null, so the producers must hand out
// non-nil ones. These pin that for GET /api/updates and the source sync
// status (GET /api/sources/sync, UpdatesList.last_sync).

// TestSourceSyncSourcesNeverNull: a sync with zero sources (a nil or an
// empty Sources) is sent with "sources": [].
func TestSourceSyncSourcesNeverNull(t *testing.T) {
	f := newFixture(t)
	for _, src := range [][]SourceSyncResult{nil, {}} {
		f.h.publishSourceSync(SourceSyncStatus{Trigger: "api", OK: true, Sources: src})
		b, err := json.Marshal(f.h.SourceSync())
		if err != nil {
			t.Fatal(err)
		}
		var got map[string]any
		if err := json.Unmarshal(b, &got); err != nil {
			t.Fatal(err)
		}
		if l, ok := got["sources"].([]any); !ok || len(l) != 0 {
			t.Errorf("Sources %#v: sources = %#v, want []: %s", src, got["sources"], b)
		}
	}
}

// TestUpdatesListNoNullCollections: GET /api/updates' required arrays and
// objects (and its last_sync's, and each instance's) are never null.
func TestUpdatesListNoNullCollections(t *testing.T) {
	f := newFixture(t)
	if err := f.h.Enable("grafana"); err != nil {
		t.Fatal(err)
	}
	f.h.publishSourceSync(SourceSyncStatus{Trigger: "api", OK: true})
	b, err := json.Marshal(f.h.Updates())
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(b, &got); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"instances", "databases"} {
		if _, ok := got[k].([]any); !ok {
			t.Errorf("%s = %#v, want an array", k, got[k])
		}
	}
	if _, ok := got["counts"].(map[string]any); !ok {
		t.Errorf("counts = %#v, want an object", got["counts"])
	}
	last, _ := got["last_sync"].(map[string]any)
	if _, ok := last["sources"].([]any); !ok {
		t.Errorf("last_sync.sources = %#v, want an array", last["sources"])
	}
	insts, _ := got["instances"].([]any)
	if len(insts) == 0 {
		t.Fatalf("the fixture has no instance: %s", b)
	}
	for _, i := range insts {
		u, _ := i.(map[string]any)
		if _, ok := u["changes"].([]any); !ok {
			t.Errorf("%v: changes = %#v, want an array", u["instance"], u["changes"])
		}
		cur, _ := u["current"].(map[string]any)
		if _, ok := cur["images"].(map[string]any); !ok {
			t.Errorf("%v: current.images = %#v, want an object", u["instance"], cur["images"])
		}
	}
}
