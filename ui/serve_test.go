package ui

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

// testDist is a fake ui/dist: both apps, a nested route and a chunk.
func testDist() fstest.MapFS {
	f := func(s string) *fstest.MapFile { return &fstest.MapFile{Data: []byte(s)} }
	return fstest.MapFS{
		"dist/README.md":                         f("readme"),
		"dist/hub/index.html":                    f("<html>hub index</html>"),
		"dist/hub/index.txt":                     f("rsc payload"),
		"dist/hub/404.html":                      f("<html>hub not found</html>"),
		"dist/hub/apps/instance/index.html":      f("<html>instance</html>"),
		"dist/hub/_next/static/chunks/a-123.js":  f("console.log(1)"),
		"dist/hub/_next/static/css/b-456.css":    f("body{}"),
		"dist/people/index.html":                 f("<html>people index</html>"),
		"dist/people/404.html":                   f("<html>people not found</html>"),
		"dist/people/_next/static/chunks/p-1.js": f("console.log(2)"),
	}
}

// withDist swaps distFS for the test.
func withDist(t *testing.T, fsys fs.FS) {
	t.Helper()
	old := distFS
	distFS = fsys
	t.Cleanup(func() { distFS = old })
}

func serve(t *testing.T, app App, method, target string) *httptest.ResponseRecorder {
	t.Helper()
	h, err := Handler(app)
	if err != nil {
		t.Fatal(err)
	}
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(method, target, nil))
	return rr
}

const wantPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"

func checkCommon(t *testing.T, target string, rr *httptest.ResponseRecorder) {
	t.Helper()
	if v := rr.Header().Get("X-Content-Type-Options"); v != "nosniff" {
		t.Errorf("%s: X-Content-Type-Options = %q", target, v)
	}
	if v := rr.Header().Get("Referrer-Policy"); v != "no-referrer" {
		t.Errorf("%s: Referrer-Policy = %q", target, v)
	}
}

func TestServeIndexAndRoutes(t *testing.T) {
	withDist(t, testDist())
	for _, c := range []struct{ target, body string }{
		{"/", "<html>hub index</html>"},
		{"/apps/instance/", "<html>instance</html>"},
		{"/apps/instance/?id=nextcloud&tab=backups", "<html>instance</html>"},
	} {
		rr := serve(t, Hub, "GET", c.target)
		checkCommon(t, c.target, rr)
		if rr.Code != 200 || rr.Body.String() != c.body {
			t.Errorf("GET %s = %d %q, want 200 %q", c.target, rr.Code, rr.Body.String(), c.body)
		}
		if v := rr.Header().Get("Cache-Control"); v != "no-cache" {
			t.Errorf("GET %s: Cache-Control = %q", c.target, v)
		}
		if v := rr.Header().Get("Content-Type"); v != "text/html; charset=utf-8" {
			t.Errorf("GET %s: Content-Type = %q", c.target, v)
		}
		if v := rr.Header().Get("Content-Security-Policy"); v != wantPolicy {
			t.Errorf("GET %s: CSP = %q", c.target, v)
		}
	}
	rr := serve(t, People, "GET", "/")
	if rr.Code != 200 || rr.Body.String() != "<html>people index</html>" {
		t.Errorf("people GET / = %d %q", rr.Code, rr.Body.String())
	}
}

func TestServeRedirectsToTrailingSlash(t *testing.T) {
	withDist(t, testDist())
	rr := serve(t, Hub, "GET", "/apps/instance?id=nextcloud&tab=backups")
	checkCommon(t, "/apps/instance", rr)
	if rr.Code != http.StatusPermanentRedirect || rr.Header().Get("Location") != "/apps/instance/?id=nextcloud&tab=backups" {
		t.Errorf("GET /apps/instance = %d Location %q", rr.Code, rr.Header().Get("Location"))
	}
	rr = serve(t, Hub, "GET", "/apps/instance")
	if rr.Code != http.StatusPermanentRedirect || rr.Header().Get("Location") != "/apps/instance/" {
		t.Errorf("GET /apps/instance (no query) = %d Location %q", rr.Code, rr.Header().Get("Location"))
	}
}

func TestServeStaticAssets(t *testing.T) {
	withDist(t, testDist())
	for _, c := range []struct{ target, ctype, cache string }{
		{"/_next/static/chunks/a-123.js", "text/javascript; charset=utf-8", "public, max-age=31536000, immutable"},
		{"/_next/static/css/b-456.css", "text/css; charset=utf-8", "public, max-age=31536000, immutable"},
		{"/index.txt", "text/plain; charset=utf-8", "no-cache"},
	} {
		rr := serve(t, Hub, "GET", c.target)
		checkCommon(t, c.target, rr)
		if rr.Code != 200 {
			t.Errorf("GET %s = %d", c.target, rr.Code)
		}
		if v := rr.Header().Get("Content-Type"); v != c.ctype {
			t.Errorf("GET %s: Content-Type = %q, want %q", c.target, v, c.ctype)
		}
		if v := rr.Header().Get("Cache-Control"); v != c.cache {
			t.Errorf("GET %s: Cache-Control = %q, want %q", c.target, v, c.cache)
		}
		if v := rr.Header().Get("Content-Security-Policy"); v != "" {
			t.Errorf("GET %s: CSP on a non-HTML file: %q", c.target, v)
		}
	}
	rr := serve(t, Hub, "HEAD", "/_next/static/chunks/a-123.js")
	if rr.Code != 200 || rr.Body.Len() != 0 || rr.Header().Get("Content-Length") != "14" {
		t.Errorf("HEAD = %d body %q length %q", rr.Code, rr.Body.String(), rr.Header().Get("Content-Length"))
	}
	if rr := serve(t, Hub, "POST", "/"); rr.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST / = %d, want 405", rr.Code)
	}
}

func TestServeNotFound(t *testing.T) {
	withDist(t, testDist())
	for _, target := range []string{
		"/nope/", "/nope", "/apps/", "/_next/", "/_next/static/", "/_next/static/chunks/",
		"/../people/index.html", "/%2e%2e/x", "/_next/../index.html", "/%2e%2e/people/index.html",
		"/apps%2finstance/", "/apps%2Finstance/index.html", "/apps\\instance/", "/apps%5cinstance/",
		"/index.html%00", "/./index.html", "//index.html", "/apps//instance/",
		"/people/index.html", "/README.md", "/../README.md",
	} {
		rr := serve(t, Hub, "GET", target)
		checkCommon(t, target, rr)
		if rr.Code != 404 || rr.Body.String() != "<html>hub not found</html>" {
			t.Errorf("GET %s = %d %q, want 404 with 404.html", target, rr.Code, rr.Body.String())
		}
		if v := rr.Header().Get("Content-Security-Policy"); v != wantPolicy {
			t.Errorf("GET %s: CSP = %q", target, v)
		}
	}
	// The people listener's 404 is the people app's own.
	rr := serve(t, People, "GET", "/_next/static/chunks/a-123.js")
	if rr.Code != 404 || rr.Body.String() != "<html>people not found</html>" {
		t.Errorf("people GET hub chunk = %d %q", rr.Code, rr.Body.String())
	}
}

func TestHandlerMissingIndex(t *testing.T) {
	withDist(t, fstest.MapFS{"dist/README.md": &fstest.MapFile{Data: []byte("readme")}})
	for _, app := range []App{Hub, People} {
		_, err := Handler(app)
		want := `ui: dist/` + string(app) + `/index.html missing — run "make ui"`
		if err == nil || err.Error() != want {
			t.Errorf("Handler(%s) err = %v, want %q", app, err, want)
		}
	}
	if _, err := Handler(App("shared")); err == nil {
		t.Error("Handler(shared) = nil error, want an unknown-app error")
	}
}

func TestFiles(t *testing.T) {
	withDist(t, testDist())
	got, err := Files(People)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"404.html", "_next/static/chunks/p-1.js", "index.html"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("Files(people) = %v, want %v", got, want)
	}
}

func TestCSP(t *testing.T) {
	for _, app := range []App{Hub, People} {
		got := CSP(app, "index.html")
		if got != wantPolicy {
			t.Errorf("CSP(%s) = %q", app, got)
		}
		if strings.Contains(got, "unsafe-eval") || strings.Contains(strings.SplitN(strings.SplitN(got, "script-src", 2)[1], ";", 2)[0], "unsafe-inline") {
			t.Errorf("CSP(%s) script-src is unsafe: %q", app, got)
		}
	}
}

// The real embed compiles with only README.md present (a fresh checkout).
func TestEmbedCompiles(t *testing.T) {
	if _, err := fs.Stat(dist, "dist/README.md"); err != nil {
		t.Errorf("embedded dist lacks README.md: %v", err)
	}
}
