package httpapi

import (
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

// oldPagesDist is a fake ui/dist with the pages that took over the old
// UI's routes: the people listener's Sign-in and Stop pages and both
// listeners' confirm page.
func oldPagesDist() fstest.MapFS {
	fsys := nextUIDist()
	f := func(s string) *fstest.MapFile { return &fstest.MapFile{Data: []byte(s)} }
	fsys["dist/hub/confirm/index.html"] = f("<html>confirm hub</html>")
	fsys["dist/hub/csp.json"] = f(`{"index.html":[],"404.html":[],"confirm/index.html":[]}`)
	fsys["dist/people/signin/index.html"] = f("<html>signin</html>")
	fsys["dist/people/confirm/index.html"] = f("<html>confirm people</html>")
	fsys["dist/people/csp.json"] = f(`{"index.html":[],"404.html":[],"impersonation/stop/index.html":[],"signin/index.html":[],"confirm/index.html":[]}`)
	return fsys
}

// TestOldPagesGone (Plan 11 Task 6): the old UI's pages and assets are
// gone and nothing else answers in their place: an old asset is the
// export's HTML 404 (never a file), the old page URLs are the export's
// no-store 308 to the page with the trailing slash (the query kept: a
// fresh sign-in's callback), and an old confirmation link is the 303 to
// the export's confirm page. The Server needs no flag for it.
func TestOldPagesGone(t *testing.T) {
	s, _, _ := newDirFixture(t, nil)
	s.uiFS = oldPagesDist()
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
		loc  string // the Location of a redirect
		body string // the body of a 404
	}{
		{"hub old script", hub, "/static/index.js", 404, "", "<html>hub 404</html>"},
		{"hub old favicon", hub, "/static/favicon.svg", 404, "", "<html>hub 404</html>"},
		{"people old script", people, "/static/directory.js", 404, "", "<html>people 404</html>"},
		{"people old VPN script", people, "/vpn/assets/vpn.js", 404, "", "<html>vpn 404</html>"},
		{"signin", people, "/signin", 308, "/signin/", ""},
		{"signin callback", people, "/signin?code=a&state=b", 308, "/signin/?code=a&state=b", ""},
		{"stop page", people, "/impersonation/stop", 308, "/impersonation/stop/", ""},
		{"hub confirm", hub, "/confirm/ABC", 303, "/confirm/?id=ABC", ""},
		{"people confirm", people, "/confirm/ABC", 303, "/confirm/?id=ABC", ""},
	} {
		r, b := noRedirect(t, c.srv, "bob", c.path)
		if r.StatusCode != c.code {
			t.Errorf("%s: GET %s = %d %q, want %d", c.name, c.path, r.StatusCode, b, c.code)
			continue
		}
		if c.loc != "" {
			if got := r.Header.Get("Location"); got != c.loc || r.Header.Get("Cache-Control") != "no-store" {
				t.Errorf("%s: GET %s → %q (Cache-Control %q), want %q no-store", c.name, c.path, got, r.Header.Get("Cache-Control"), c.loc)
			}
			continue
		}
		if b != c.body || !strings.HasPrefix(r.Header.Get("Content-Type"), "text/html") {
			t.Errorf("%s: GET %s = %q (%s), want the export's 404 page %q", c.name, c.path, b, r.Header.Get("Content-Type"), c.body)
		}
	}
	// The Hub listener never had the people pages: still the 404.
	for _, path := range []string{"/signin", "/impersonation/stop"} {
		if r, b := noRedirect(t, hub, "root", path); r.StatusCode != 404 || b != "<html>hub 404</html>" {
			t.Errorf("hub GET %s = %d %q, want the export's 404", path, r.StatusCode, b)
		}
	}
}
