package httpapi

import (
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
	"testing/fstest"
)

// nextUIDist is a fake ui/dist with a file only the hub export has and
// one only the people export has.
func nextUIDist() fstest.MapFS {
	f := func(s string) *fstest.MapFile { return &fstest.MapFile{Data: []byte(s)} }
	return fstest.MapFS{
		"dist/hub/index.html":                         f("<html>next hub</html>"),
		"dist/hub/404.html":                           f("<html>hub 404</html>"),
		"dist/hub/_next/static/chunks/hubonly.js":     f("hub()"),
		"dist/people/index.html":                      f("<html>next people</html>"),
		"dist/people/404.html":                        f("<html>people 404</html>"),
		"dist/people/_next/static/chunks/peeponly.js": f("people()"),
	}
}

// nextUIPagePatterns are the old UI's page routes HUB_UI=next replaces
// with the Next export at "/" (every other route stays).
var nextUIPagePatterns = map[string]bool{
	"/": true, "/static/": true, "GET /confirm/{id}": true, "GET /signin": true,
	"GET /impersonation/stop": true, "GET /vpn/{$}": true, "GET /vpn/assets/{file}": true,
}

// TestNextUIListenersServeOnlyTheirApp: with NextUI each listener serves
// only its own export at "/", and every non-page route (the /api/ ones
// included: TestPeopleListenerHasNoAppRoutes' list) is unchanged.
func TestNextUIListenersServeOnlyTheirApp(t *testing.T) {
	s, _, _ := newDirFixture(t, nil)
	oldHub, oldPeople := s.hubMux().patterns, s.peopleMux().patterns
	s.NextUI = true
	s.uiFS = nextUIDist()
	h, err := s.Handler()
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.PeopleHandler()
	if err != nil {
		t.Fatal(err)
	}
	hub, people := httptest.NewServer(h), httptest.NewServer(p)
	t.Cleanup(hub.Close)
	t.Cleanup(people.Close)

	for _, c := range []struct {
		name string
		srv  *httptest.Server
		path string
		code int
		body string
	}{
		{"hub /", hub, "/", 200, "<html>next hub</html>"},
		{"hub chunk", hub, "/_next/static/chunks/hubonly.js", 200, "hub()"},
		{"hub people chunk", hub, "/_next/static/chunks/peeponly.js", 404, "<html>hub 404</html>"},
		{"hub old static", hub, "/static/app.js", 404, "<html>hub 404</html>"},
		{"people /", people, "/", 200, "<html>next people</html>"},
		{"people chunk", people, "/_next/static/chunks/peeponly.js", 200, "people()"},
		{"people hub chunk", people, "/_next/static/chunks/hubonly.js", 404, "<html>people 404</html>"},
		{"people old static", people, "/static/directory.js", 404, "<html>people 404</html>"},
		{"people old signin page", people, "/signin", 404, "<html>people 404</html>"},
	} {
		r, b := doAs(t, c.srv, "bob", "GET", c.path, "")
		if r.StatusCode != c.code || b != c.body {
			t.Errorf("%s: GET %s = %d %q, want %d %q", c.name, c.path, r.StatusCode, b, c.code, c.body)
		}
		if r.Header.Get("Referrer-Policy") != "no-referrer" || r.Header.Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%s: headers %v", c.name, r.Header)
		}
	}
	// The old page handlers never parsed a template: NextUI doesn't use web/.
	if s.index != nil || s.people != nil || s.mySignIn != nil || s.impStop != nil {
		t.Error("NextUI parsed an old template")
	}

	// Routes: the old set minus the page routes, plus "/".
	for _, c := range []struct {
		name     string
		old, now []string
	}{
		{"hub", oldHub, s.hubMux().patterns},
		{"people", oldPeople, s.peopleMux().patterns},
	} {
		want := []string{"/"}
		for _, p := range c.old {
			if !nextUIPagePatterns[p] {
				want = append(want, p)
			}
		}
		got := append([]string{}, c.now...)
		sort.Strings(want)
		sort.Strings(got)
		if strings.Join(got, "\n") != strings.Join(want, "\n") {
			t.Errorf("%s NextUI routes:\n%s\nwant:\n%s", c.name, strings.Join(got, "\n"), strings.Join(want, "\n"))
		}
	}
	// TestPeopleListenerHasNoAppRoutes' API routes are all still there.
	now := map[string]bool{}
	for _, p := range s.peopleMux().patterns {
		now[p] = true
	}
	for _, p := range append(append(append([]string{}, peopleAppRoutes...), peopleVPNRoutes...), peopleSSHRoutes...) {
		if !now[p] && !nextUIPagePatterns[p] {
			t.Errorf("people NextUI lacks %q", p)
		}
	}
	// The API answers as before on both listeners.
	if r, _ := doAs(t, people, "bob", "GET", "/api/directory/me", ""); r.StatusCode != 200 {
		t.Errorf("people /api/directory/me = %d", r.StatusCode)
	}
	if r, _ := doAs(t, hub, "root", "GET", "/api/templates", ""); r.StatusCode != 200 {
		t.Errorf("hub /api/templates = %d", r.StatusCode)
	}
	if r, _ := doAs(t, people, "root", "GET", "/api/templates", ""); r.StatusCode != 404 {
		t.Errorf("people /api/templates = %d, want 404", r.StatusCode)
	}
}

// TestNextUIMissingIndexRefuses: NextUI with no exported index.html is
// an error from Handler / PeopleHandler (the Hub refuses to start, R4).
func TestNextUIMissingIndexRefuses(t *testing.T) {
	s, _, _ := newDirFixture(t, nil)
	s.NextUI = true
	s.uiFS = fstest.MapFS{"dist/README.md": &fstest.MapFile{Data: []byte("x")}}
	if _, err := s.Handler(); err == nil || err.Error() != `ui: dist/hub/index.html missing — run "make ui"` {
		t.Errorf("Handler err = %v", err)
	}
	if _, err := s.PeopleHandler(); err == nil || err.Error() != `ui: dist/people/index.html missing — run "make ui"` {
		t.Errorf("PeopleHandler err = %v", err)
	}
}
