package ui

import (
	"crypto/sha256"
	"encoding/base64"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/fstest"

	"golang.org/x/net/html"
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
		"dist/hub/csp.json":                      f(`{"index.html":[],"404.html":[],"apps/instance/index.html":[]}`),
		"dist/people/index.html":                 f("<html>people index</html>"),
		"dist/people/404.html":                   f("<html>people not found</html>"),
		"dist/people/_next/static/chunks/p-1.js": f("console.log(2)"),
		"dist/people/csp.json":                   f(`{"index.html":[],"404.html":[]}`),
	}
}

// withDist swaps distFS for the test.
func withDist(t *testing.T, fsys fs.FS) {
	t.Helper()
	old := distFS
	oldManifests := cspManifests
	distFS = fsys
	cspManifests = make(map[App]map[string][]string) // clear cache
	t.Cleanup(func() {
		distFS = old
		cspManifests = oldManifests
	})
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
	want := []string{"404.html", "_next/static/chunks/p-1.js", "csp.json", "index.html"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("Files(people) = %v, want %v", got, want)
	}
}

func TestDotFilesRejected(t *testing.T) {
	f := func(s string) *fstest.MapFile { return &fstest.MapFile{Data: []byte(s)} }
	dist := fstest.MapFS{
		"dist/hub/index.html":        f("<html>hub</html>"),
		"dist/hub/csp.json":          f(`{"index.html":[]}`),
		"dist/hub/.hidden":           f("secret"),
		"dist/hub/subdir/.dotfile":   f("secret"),
		"dist/hub/_next/static/x.js": f("ok"), // _next is fine
	}
	withDist(t, dist)

	files, err := Files(Hub)
	if err != nil {
		t.Fatal(err)
	}

	// Verify dot-files are excluded
	for _, f := range files {
		for _, seg := range strings.Split(f, "/") {
			if strings.HasPrefix(seg, ".") {
				t.Errorf("Files(hub) includes dot-file %q", f)
			}
		}
	}

	// Verify _next files are included
	hasNextFile := false
	for _, f := range files {
		if strings.HasPrefix(f, "_next/") {
			hasNextFile = true
		}
	}
	if !hasNextFile {
		t.Error("Files(hub) missing _next files")
	}
}

func TestCSP(t *testing.T) {
	withDist(t, testDist())
	for _, app := range []App{Hub, People} {
		got := CSP(app, "index.html")
		// testDist has no inline scripts, so should match wantPolicy
		if got != wantPolicy {
			t.Errorf("CSP(%s) = %q, want %q", app, got, wantPolicy)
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

// TestServedHTMLHasMatchingCSP verifies that every HTML file served from the
// real ui/dist has a CSP with hashes matching its inline scripts.
func TestServedHTMLHasMatchingCSP(t *testing.T) {
	// Skip if dist not built, unless CI requires it.
	if _, err := fs.Stat(dist, "dist/hub/index.html"); err != nil {
		if testing.Short() || os.Getenv("PORTCULLIS_UI_REQUIRE") != "1" {
			t.Skip("run make ui")
		}
		t.Fatalf("dist/hub/index.html missing (PORTCULLIS_UI_REQUIRE=1): %v", err)
	}

	for _, app := range []App{Hub, People} {
		t.Run(string(app), func(t *testing.T) {
			files, err := Files(app)
			if err != nil {
				t.Fatal(err)
			}

			for _, file := range files {
				if !strings.HasSuffix(file, ".html") {
					continue
				}

				t.Run(file, func(t *testing.T) {
					// Read the HTML file
					data, err := fs.ReadFile(distFS, "dist/"+string(app)+"/"+file)
					if err != nil {
						t.Fatalf("read %s: %v", file, err)
					}

					// Parse HTML and extract inline script hashes
					hashes, err := extractInlineScriptHashes(string(data))
					if err != nil {
						t.Fatalf("parse %s: %v", file, err)
					}

					// Get the served CSP
					csp := CSP(app, file)

					// Check no unsafe-inline in script-src
					if strings.Contains(csp, "'unsafe-inline'") {
						parts := strings.SplitN(csp, "script-src", 2)
						if len(parts) == 2 {
							scriptSrc := strings.SplitN(parts[1], ";", 2)[0]
							if strings.Contains(scriptSrc, "'unsafe-inline'") {
								t.Errorf("script-src contains 'unsafe-inline': %s", csp)
							}
						}
					}

					// Check all hashes are in CSP
					for _, hash := range hashes {
						if !strings.Contains(csp, hash) {
							t.Errorf("CSP missing hash %s for inline script in %s\nCSP: %s", hash, file, csp)
						}
					}
				})
			}
		})
	}
}

// extractInlineScriptHashes parses HTML and returns sha256 hashes of inline
// scripts (the ones that execute: not type="application/json" etc.).
func extractInlineScriptHashes(htmlContent string) ([]string, error) {
	var hashes []string
	doc, err := html.Parse(strings.NewReader(htmlContent))
	if err != nil {
		return nil, err
	}

	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode && n.Data == "script" {
			// Check if it has src (external script)
			hasSrc := false
			scriptType := ""
			for _, attr := range n.Attr {
				if attr.Key == "src" {
					hasSrc = true
				}
				if attr.Key == "type" {
					scriptType = attr.Val
				}
			}

			// Skip external scripts and non-executing types
			if hasSrc {
				goto next
			}
			if scriptType != "" && !isExecutingScriptType(scriptType) {
				goto next
			}

			// Extract text content
			if n.FirstChild != nil && n.FirstChild.Type == html.TextNode {
				text := n.FirstChild.Data
				hash := sha256.Sum256([]byte(text))
				hashStr := "sha256-" + base64.StdEncoding.EncodeToString(hash[:])
				hashes = append(hashes, hashStr)
			}
		}
	next:
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)
	return hashes, nil
}

// isExecutingScriptType returns true if the script type executes JavaScript.
func isExecutingScriptType(t string) bool {
	t = strings.ToLower(strings.TrimSpace(t))
	// Empty, module, or standard JS MIME types execute
	if t == "" || t == "module" || t == "text/javascript" ||
		t == "application/javascript" || t == "text/ecmascript" ||
		t == "application/ecmascript" {
		return true
	}
	// application/json, application/ld+json, etc. don't execute
	return false
}
