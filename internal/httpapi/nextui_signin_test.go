package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"testing"

	"github.com/portcullis/hub/ui"
)

// firstHeadScript is the first <script …> tag inside <head>.
var firstHeadScript = regexp.MustCompile(`(?s)<head[^>]*>.*?(<script[^>]*>)`)

// TestNextUISignInCallbackFirst (Plan 9e, TestMySignInLoadsCallbackFirst's
// successor): over the built export, the fresh sign-in's
// callback URL /signin?code=…&state=… on the people listener is a
// same-origin no-store redirect to /signin/ with the query kept, whose
// page runs /freshauth-callback.js first in <head>, never sends a
// Referer, and the Hub listener has no Sign-in page.
func TestNextUISignInCallbackFirst(t *testing.T) {
	if files, err := ui.Files(ui.People); err != nil || !slices.Contains(files, "signin/index.html") {
		if testing.Short() || os.Getenv("PORTCULLIS_UI_REQUIRE") != "1" {
			t.Skip("run make ui")
		}
		t.Fatalf("dist/people/signin/index.html missing (PORTCULLIS_UI_REQUIRE=1): %v", err)
	}
	s, _, _ := newDirFixture(t, nil)
	s.uiFS = nil // the built export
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

	// The redirect itself (doAs follows redirects).
	req, _ := http.NewRequest("GET", people.URL+"/signin?code=c&state=s", nil)
	req.Header.Set(ProxySecretHeader, testSecret)
	req.Header.Set("X-Forwarded-User", "bob")
	noFollow := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	r, err := noFollow.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	if r.StatusCode != 308 || r.Header.Get("Location") != "/signin/?code=c&state=s" ||
		r.Header.Get("Cache-Control") != "no-store" || r.Header.Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("GET /signin?code = %d %v", r.StatusCode, r.Header)
	}
	r, b := doAs(t, people, "bob", "GET", "/signin/?code=c&state=s", "")
	if r.StatusCode != 200 || r.Header.Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("GET /signin/ = %d %v", r.StatusCode, r.Header)
	}
	m := firstHeadScript.FindStringSubmatch(b)
	if m == nil || !regexp.MustCompile(`\ssrc="/freshauth-callback\.js"`).MatchString(m[1]) {
		t.Errorf("the first script in <head> isn't /freshauth-callback.js: %q", m)
	}
	for _, path := range []string{"/signin/", "/signin"} {
		if r, _ := doAs(t, hub, "root", "GET", path, ""); r.StatusCode != 404 {
			t.Errorf("hub listener GET %s = %d, want 404", path, r.StatusCode)
		}
	}
}
