package httpapi

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
)

// doctorUsageLiveRoutes are the Doctor, Usage and Live pages' paths (Plan
// 5), a fix's poll (the folder and domain op records) and the session,
// with the methods each registers (a GET pattern also answers HEAD).
var doctorUsageLiveRoutes = []struct {
	path    string
	methods []string
}{
	{"/api/doctor", []string{"GET"}},
	{"/api/doctor/scan", []string{"POST"}},
	{"/api/doctor/op", []string{"GET"}},
	{"/api/doctor/findings/0123456789abcdef/preview", []string{"POST"}},
	{"/api/doctor/findings/0123456789abcdef/apply", []string{"POST"}},
	{"/api/doctor/findings/0123456789abcdef/mute", []string{"POST", "DELETE"}},
	{"/api/folders/media/op", []string{"GET"}},
	{"/api/domains/example.org/op", []string{"GET"}},
	{"/api/usage", []string{"GET"}},
	{"/api/usage/instances/demo", []string{"GET"}},
	{"/api/usage/export.csv", []string{"GET"}},
	{"/api/usage/storage", []string{"GET"}},
	{"/api/usage/storage/measure", []string{"POST"}},
	{"/api/usage/storage/op", []string{"GET"}},
	{"/api/usage/storage/op/stop", []string{"POST"}},
	{"/api/live", []string{"GET"}},
	{"/api/session", []string{"GET"}},
}

// TestDoctorUsageLiveRefuseOtherMethods: each path called with a method
// it doesn't register is refused without a Hub call (the recording fake
// sees none). Every one of these patterns carries its method, so no
// handler checks methods itself: in both UI modes the /api/ fallback
// (apiFallback) answers the JSON 405.
//
// The method-less handlers that check the method themselves (the five
// read-only prefix handlers were done in 3a Task 3) still answer 405:
// POST /api/status and POST /api/templates.
func TestDoctorUsageLiveRefuseOtherMethods(t *testing.T) {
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

			for _, rt := range doctorUsageLiveRoutes {
				for _, m := range backupsOtherMethods {
					if slices.Contains(rt.methods, m) {
						continue
					}
					r, b := doAs(t, srv, "root", m, rt.path, `{}`)
					checkMethodNotAllowed(t, r, b, m, rt.path, rt.methods)
				}
			}
			for _, p := range []string{"/api/status", "/api/templates"} {
				if r, b := doAs(t, srv, "root", "POST", p, `{}`); r.StatusCode != http.StatusMethodNotAllowed {
					t.Errorf("POST %s = %d %q, want 405 (its handler's method check)", p, r.StatusCode, b)
				}
			}
			if calls := rec.take(); len(calls) != 0 {
				t.Errorf("Hub calls on refused methods: %v", calls)
			}
		})
	}
}
