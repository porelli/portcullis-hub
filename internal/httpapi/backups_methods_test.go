package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

// backupsRoutes are the Backups page's paths (Plan 4) and the methods
// each registers (a GET pattern also answers HEAD).
var backupsRoutes = []struct {
	path    string
	methods []string
}{
	{"/api/backups", []string{"GET"}},
	{"/api/backups/core", []string{"GET"}},
	{"/api/backups/schedules", []string{"GET"}},
	{"/api/nav-counts", []string{"GET"}},
	{"/api/backups/demo/20260101T000000Z.tar", []string{"DELETE"}},
}

var backupsOtherMethods = []string{"GET", "POST", "PUT", "DELETE", "PATCH"}

// TestBackupsOperationsRefuseOtherMethods: each Backups path called with
// a method it doesn't register is refused without a Hub call (the
// recording fake sees none). Every one of these patterns carries its
// method, so no handler checks methods itself. Neither mux answers 405
// for them, because a catch-all matches every method first:
//   - the old UI's "/" (handleIndex) answers Go's text/plain 404;
//   - under NextUI the /api/ catch-all (apiNotFound) answers the JSON 404
//     (parked item N1: a method mismatch is a JSON 404, not 405; access
//     control unaffected).
func TestBackupsOperationsRefuseOtherMethods(t *testing.T) {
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

			for _, rt := range backupsRoutes {
				for _, m := range backupsOtherMethods {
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
			if calls := rec.take(); len(calls) != 0 {
				t.Errorf("Hub calls on refused methods: %v", calls)
			}
		})
	}
}
