package ui

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
)

// noReferrerFirst is the start of every exported page: the referrer meta
// first in <head> (only meta charset before it), so no fetch the page
// starts carries a Referer.
var noReferrerFirst = regexp.MustCompile(`^<!DOCTYPE html><html[^>]*><head>(?:<meta charSet="utf-8"/>)?<meta name="referrer" content="no-referrer"/>`)

// TestPagesMetaNoReferrer (Plan 11 Task 6 fix round 1; the old pages'
// test of that name, for the exports): every HTML file of the three
// embedded exports, as the handler serves it, starts <head> with
// <meta name="referrer" content="no-referrer"> and has no other referrer
// meta. In production Traefik's security-headers@file replaces the Hub's
// Referrer-Policy header (strict-origin-when-cross-origin), so this meta
// is the policy that takes effect: the fresh-auth callback's ?code= and
// the confirmation id never reach a Referer. Skips without a build unless
// PORTCULLIS_UI_REQUIRE=1 (CI).
func TestPagesMetaNoReferrer(t *testing.T) {
	if _, err := fs.Stat(dist, "dist/hub/index.html"); err != nil {
		if testing.Short() || os.Getenv("PORTCULLIS_UI_REQUIRE") != "1" {
			t.Skip("run make ui")
		}
		t.Fatalf("dist/hub/index.html missing (PORTCULLIS_UI_REQUIRE=1): %v", err)
	}
	for _, app := range []App{Hub, People, VPN} {
		files, err := Files(app)
		if err != nil {
			t.Fatal(err)
		}
		h, err := Handler(app, Options{})
		if err != nil {
			t.Fatal(err)
		}
		n := 0
		for _, file := range files {
			if !strings.HasSuffix(file, ".html") {
				continue
			}
			n++
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, httptest.NewRequest("GET", "/"+file, nil))
			body := rr.Body.String()
			if rr.Code != http.StatusOK && !(file == "404.html" && rr.Code == http.StatusNotFound) {
				t.Errorf("%s GET /%s = %d", app, file, rr.Code)
				continue
			}
			if !noReferrerFirst.MatchString(body) {
				head := body
				if len(head) > 200 {
					head = head[:200]
				}
				t.Errorf("%s %s: the no-referrer meta isn't first in <head>: %s", app, file, head)
			}
			if c := strings.Count(strings.ToLower(body), `name="referrer"`); c != 1 {
				t.Errorf("%s %s: %d referrer metas, want 1", app, file, c)
			}
		}
		if n == 0 {
			t.Errorf("%s: no HTML files", app)
		}
	}
}
