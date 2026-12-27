package httpapi

import (
	"encoding/json"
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
		"dist/hub/csp.json":                           f(`{"index.html":[],"404.html":[]}`),
		"dist/people/index.html":                      f("<html>next people</html>"),
		"dist/people/404.html":                        f("<html>people 404</html>"),
		"dist/people/impersonation/stop/index.html":   f("<html>next stop</html>"),
		"dist/people/_next/static/chunks/peeponly.js": f("people()"),
		"dist/people/csp.json":                        f(`{"index.html":[],"404.html":[],"impersonation/stop/index.html":[]}`),
		"dist/vpn/index.html":                         f("<html>next vpn</html>"),
		"dist/vpn/404.html":                           f("<html>vpn 404</html>"),
		"dist/vpn/_next/static/chunks/vpnonly.js":     f("vpn()"),
		"dist/vpn/csp.json":                           f(`{"index.html":["sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="],"404.html":[]}`),
	}
}

// nextUIExtraPatterns are the patterns NextUI adds per listener: the
// export at "/", and on people the VPN export's subtree and its 308 from
// /vpn ("/vpn/api/", the API fallback, is recorded in both modes).
var nextUIExtraPatterns = map[string][]string{"hub": {"/"}, "people": {"/", "GET /vpn", "/vpn/"}}

// nextUIPagePatterns are the old UI's page routes HUB_UI=next replaces
// with the Next export at "/" (every other route stays; GET /confirm/{id}
// stays as the redirect, TestNextUIConfirmRedirect).
var nextUIPagePatterns = map[string]bool{
	"/": true, "/static/": true, "GET /signin": true,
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

	// Routes: the old set minus the page routes, plus "/" (and on people
	// the VPN export's /vpn/).
	for _, c := range []struct {
		name     string
		old, now []string
	}{
		{"hub", oldHub, s.hubMux().patterns},
		{"people", oldPeople, s.peopleMux().patterns},
	} {
		want := append([]string{}, nextUIExtraPatterns[c.name]...)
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

// TestNextUIMissingManifestRefuses: NextUI with an export but no (or a
// null) csp.json is an error from Handler / PeopleHandler (R4), never
// pages without their hashes.
func TestNextUIMissingManifestRefuses(t *testing.T) {
	for _, manifest := range []string{"", "null"} {
		s, _, _ := newDirFixture(t, nil)
		s.NextUI = true
		fsys := nextUIDist()
		for _, app := range []string{"hub", "people"} {
			if manifest == "" {
				delete(fsys, "dist/"+app+"/csp.json")
			} else {
				fsys["dist/"+app+"/csp.json"] = &fstest.MapFile{Data: []byte(manifest)}
			}
		}
		s.uiFS = fsys
		want := map[bool]string{true: `ui: dist/%s/csp.json missing — run "make ui"`, false: `ui: dist/%s/csp.json: not an object`}[manifest == ""]
		if _, err := s.Handler(); err == nil || err.Error() != strings.Replace(want, "%s", "hub", 1) {
			t.Errorf("%q: Handler err = %v", manifest, err)
		}
		if _, err := s.PeopleHandler(); err == nil || err.Error() != strings.Replace(want, "%s", "people", 1) {
			t.Errorf("%q: PeopleHandler err = %v", manifest, err)
		}
	}
}

// nextUIServers are the NextUI Hub and people listeners over nextUIDist.
func nextUIServers(t *testing.T) (hub, people *httptest.Server) {
	t.Helper()
	s, _, _ := newDirFixture(t, nil)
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
	hub, people = httptest.NewServer(h), httptest.NewServer(p)
	t.Cleanup(hub.Close)
	t.Cleanup(people.Close)
	return hub, people
}

// TestNextUIStopSignOutCSP: the people listener's pages (every one renders
// the banner whose Stop POSTs sign_out to https://auth.<d>; the Stop page
// too) allow that form, and its redirect to https://<d>, in form-action,
// exactly as the old Stop page (impStopCSPFor); the Hub listener's pages
// too (Plan 11 Task 4: the header's Sign out POSTs to https://auth.<d>).
func TestNextUIStopSignOutCSP(t *testing.T) {
	hub, people := nextUIServers(t)
	const base = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
	if !strings.Contains(impStopCSPFor("example.org"), "form-action 'self' https://auth.example.org https://example.org;") {
		t.Fatalf("impStopCSPFor changed: %q", impStopCSPFor("example.org"))
	}
	for _, c := range []struct {
		srv  *httptest.Server
		path string
		want string
	}{
		{people, "/impersonation/stop/", base + " https://auth.example.org https://example.org"},
		{people, "/", base + " https://auth.example.org https://example.org"},
		{people, "/nope/", base + " https://auth.example.org https://example.org"},
		{hub, "/", base + " https://auth.example.org https://example.org"},
		{hub, "/nope/", base + " https://auth.example.org https://example.org"},
	} {
		r, _ := doAs(t, c.srv, "bob", "GET", c.path, "")
		if got := r.Header.Get("Content-Security-Policy"); got != c.want {
			t.Errorf("GET %s: CSP = %q, want %q", c.path, got, c.want)
		}
	}
}

// TestNextUIUnknownAPIIsJSON404: with NextUI an /api/ path no route has
// answers the API's JSON 404 on both listeners, never the export's 404
// page (HTML from /api/ is a lost session to the client).
func TestNextUIUnknownAPIIsJSON404(t *testing.T) {
	hub, people := nextUIServers(t)
	for _, c := range []struct {
		name string
		srv  *httptest.Server
		path string
	}{
		{"hub unknown", hub, "/api/nope"},
		{"hub nested", hub, "/api/nope/deeper/"},
		{"hub bare", hub, "/api/"},
		{"people unknown", people, "/api/nope"},
		{"people hub-only route", people, "/api/templates"},
		{"people bare", people, "/api/"},
	} {
		r, b := doAs(t, c.srv, "root", "GET", c.path, "")
		var body map[string]string
		if r.StatusCode != 404 || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") ||
			json.Unmarshal([]byte(b), &body) != nil || body["error"] != "not found" {
			t.Errorf("%s: GET %s = %d %q %q, want a JSON 404", c.name, c.path, r.StatusCode, r.Header.Get("Content-Type"), b)
		}
	}
	// A real route still answers.
	if r, _ := doAs(t, hub, "root", "GET", "/api/templates", ""); r.StatusCode != 200 {
		t.Errorf("hub /api/templates = %d", r.StatusCode)
	}
}
