package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

// updatesRoutes are the Updates area's paths (Plan 2) and the methods
// each registers (a GET pattern also answers HEAD).
var updatesRoutes = []struct {
	path    string
	methods []string
}{
	{"/api/updates", []string{"GET"}},
	{"/api/updates/apply", []string{"POST"}},
	{"/api/updates/stop", []string{"POST"}},
	{"/api/updates/db-upgrades", []string{"GET", "POST"}},
	{"/api/instances/demo/update", []string{"GET", "POST"}},
	{"/api/instances/demo/update-mode", []string{"PUT"}},
	{"/api/instances/demo/update/resume", []string{"POST"}},
	{"/api/settings/updates", []string{"GET", "PUT"}},
	{"/api/instances/demo/op", []string{"GET"}},
	{"/api/instances/demo/op/stop", []string{"POST"}},
}

var updatesOtherMethods = []string{"GET", "POST", "PUT", "DELETE", "PATCH"}

// TestUpdatesOperationsRefuseOtherMethods: each Updates path called with
// a method it doesn't register is refused without a Hub call (the
// recording fake sees none). Today neither mux answers 405 for these
// method patterns, because a catch-all matches every method first:
//   - the old UI's "/" (handleIndex) answers Go's text/plain 404;
//   - under NextUI the /api/ catch-all (apiNotFound) answers the JSON 404
//     (parked item N1: a method mismatch is a JSON 404, not 405; access
//     control unaffected).
//
// /api/sources/sync, the only method-less pattern Updates uses, checks
// its methods itself: exactly GET and POST, so PUT and DELETE are 405 in
// both.
func TestUpdatesOperationsRefuseOtherMethods(t *testing.T) {
	for _, nextUI := range []bool{false, true} {
		name := map[bool]string{false: "old UI", true: "NextUI"}[nextUI]
		t.Run(name, func(t *testing.T) {
			s, _, _ := newDirFixture(t, nil)
			if nextUI {
				s.NextUI = true
				s.uiFS = nextUIDist()
			}
			rec := &callRec{}
			s.callHook = rec.hook
			h, err := s.Handler()
			if err != nil {
				t.Fatal(err)
			}
			srv := httptest.NewServer(h)
			t.Cleanup(srv.Close)

			for _, rt := range updatesRoutes {
				for _, m := range updatesOtherMethods {
					if slices.Contains(rt.methods, m) {
						continue
					}
					r, b := doAs(t, srv, "root", m, rt.path, `{}`)
					if nextUI {
						var body map[string]string
						if r.StatusCode != http.StatusNotFound || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") ||
							json.Unmarshal([]byte(b), &body) != nil || body["error"] != "not found" {
							t.Errorf("%s %s = %d %q %q, want the JSON 404 (N1)", m, rt.path, r.StatusCode, r.Header.Get("Content-Type"), b)
						}
					} else if r.StatusCode != http.StatusNotFound || !strings.HasPrefix(r.Header.Get("Content-Type"), "text/plain") ||
						b != "404 page not found\n" {
						t.Errorf("%s %s = %d %q %q, want handleIndex's text/plain 404", m, rt.path, r.StatusCode, r.Header.Get("Content-Type"), b)
					}
				}
			}
			for _, m := range []string{"PUT", "DELETE"} {
				if r, b := doAs(t, srv, "root", m, "/api/sources/sync", `{}`); r.StatusCode != http.StatusMethodNotAllowed {
					t.Errorf("%s /api/sources/sync = %d %q, want 405", m, r.StatusCode, b)
				}
			}
			if calls := rec.take(); len(calls) != 0 {
				t.Errorf("Hub calls on refused methods: %v", calls)
			}
		})
	}
}
