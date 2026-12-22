package httpapi

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/state"
)

// TestAppsListEmptyAnswers: with no template source (an empty catalog, no
// instances, no drift) every top-level list of the Apps list and the
// Marketplace is [] on the wire, never null (api/openapi.yaml declares
// them plain arrays).
func TestAppsListEmptyAnswers(t *testing.T) {
	e := newInstEnvOpts(t, t.TempDir(), instEnvOpts{seed: func(st *state.AppState) { st.Sources = nil }})
	if n := len(e.s.Hub.Templates()); n != 0 {
		t.Fatalf("catalog has %d templates, want none", n)
	}
	for _, p := range []string{"/api/templates", "/api/instances", "/api/sources"} {
		code, body := e.do(t, "root", "GET", p, "")
		if code != 200 || strings.TrimSpace(body) != "[]" {
			t.Errorf("GET %s = %d %q, want 200 []", p, code, body)
		}
	}
	for _, c := range []struct{ method, path, key string }{
		{"POST", "/api/drift", "items"}, // a fresh reconcile
		{"GET", "/api/drift", "items"},  // the stored report
		{"GET", "/api/instances/missing-groups", "instances"},
	} {
		code, body := e.do(t, "root", c.method, c.path, "")
		var v map[string]json.RawMessage
		if err := json.Unmarshal([]byte(body), &v); code != 200 || err != nil || string(v[c.key]) != "[]" {
			t.Errorf("%s %s = %d %q, want %s: []", c.method, c.path, code, body, c.key)
		}
	}
}
