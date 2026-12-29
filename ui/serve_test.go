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
		"dist/hub/csp.json":                      f(`{"index.html":["` + hubHash + `"],"404.html":[],"apps/instance/index.html":[]}`),
		"dist/people/index.html":                 f("<html>people index</html>"),
		"dist/people/404.html":                   f("<html>people not found</html>"),
		"dist/people/_next/static/chunks/p-1.js": f("console.log(2)"),
		"dist/people/csp.json":                   f(`{"index.html":[],"404.html":[]}`),
	}
}

// hubHash is testDist's hub index.html script hash.
const hubHash = "sha256-CNM1A+4n1MEwVdDO/sXnML5O8uQc1s/OQ0k27B58nUs="

// withDist swaps distFS for the test.
func withDist(t *testing.T, fsys fs.FS) {
	t.Helper()
	old := distFS
	distFS = fsys
	t.Cleanup(func() { distFS = old })
}

func serve(t *testing.T, app App, method, target string) *httptest.ResponseRecorder {
	t.Helper()
	return serveOpts(t, app, Options{}, method, target)
}

func serveOpts(t *testing.T, app App, opts Options, method, target string) *httptest.ResponseRecorder {
	t.Helper()
	h, err := HandlerFS(testDist(), app, opts)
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

// wantHubIndexPolicy is wantPolicy with testDist's hub index.html hash.
var wantHubIndexPolicy = strings.Replace(wantPolicy, "script-src 'self'", "script-src 'self' '"+hubHash+"'", 1)

func TestServeIndexAndRoutes(t *testing.T) {
	for _, c := range []struct{ target, body, csp string }{
		{"/", "<html>hub index</html>", wantHubIndexPolicy},
		{"/apps/instance/", "<html>instance</html>", wantPolicy},
		{"/apps/instance/?id=nextcloud&tab=backups", "<html>instance</html>", wantPolicy},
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
		if v := rr.Header().Get("Content-Security-Policy"); v != c.csp {
			t.Errorf("GET %s: CSP = %q, want %q", c.target, v, c.csp)
		}
	}
	rr := serve(t, People, "GET", "/")
	if rr.Code != 200 || rr.Body.String() != "<html>people index</html>" {
		t.Errorf("people GET / = %d %q", rr.Code, rr.Body.String())
	}
}

func TestServeRedirectsToTrailingSlash(t *testing.T) {
	rr := serve(t, Hub, "GET", "/apps/instance?id=nextcloud&tab=backups")
	checkCommon(t, "/apps/instance", rr)
	if rr.Code != http.StatusPermanentRedirect || rr.Header().Get("Location") != "/apps/instance/?id=nextcloud&tab=backups" {
		t.Errorf("GET /apps/instance = %d Location %q", rr.Code, rr.Header().Get("Location"))
	}
	if cc := rr.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("redirect Cache-Control = %q, want no-store", cc)
	}
	rr = serve(t, Hub, "GET", "/apps/instance")
	if rr.Code != http.StatusPermanentRedirect || rr.Header().Get("Location") != "/apps/instance/" {
		t.Errorf("GET /apps/instance (no query) = %d Location %q", rr.Code, rr.Header().Get("Location"))
	}
}

func TestServeStaticAssets(t *testing.T) {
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
	for _, target := range []string{"/", "/_next/static/chunks/a-123.js", "/apps/instance"} {
		if rr := serve(t, Hub, "POST", target); rr.Code != http.StatusMethodNotAllowed || rr.Header().Get("Allow") != "GET, HEAD" {
			t.Errorf("POST %s = %d Allow %q, want 405", target, rr.Code, rr.Header().Get("Allow"))
		}
	}
	// A path the export has no file for is its 404 whatever the method
	// (the Hub's /host/ and /internal/ routes are 404 on the browser
	// listeners, never a 405 that reads as "this exists").
	for _, target := range []string{"/nope", "/host/mail/drain", "/internal/credentials", "/../index.html"} {
		for _, m := range []string{"POST", "PUT", "DELETE"} {
			rr := serve(t, Hub, m, target)
			checkCommon(t, target, rr)
			if rr.Code != 404 || rr.Header().Get("Allow") != "" || rr.Body.String() != "<html>hub not found</html>" {
				t.Errorf("%s %s = %d Allow %q %q, want the 404 page", m, target, rr.Code, rr.Header().Get("Allow"), rr.Body.String())
			}
		}
	}
}

func TestServeNotFound(t *testing.T) {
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
	fsys := fstest.MapFS{"dist/README.md": &fstest.MapFile{Data: []byte("readme")}}
	for _, app := range []App{Hub, People} {
		_, err := HandlerFS(fsys, app, Options{})
		want := `ui: dist/` + string(app) + `/index.html missing — run "make ui"`
		if err == nil || err.Error() != want {
			t.Errorf("Handler(%s) err = %v, want %q", app, err, want)
		}
	}
	if _, err := HandlerFS(testDist(), App("shared"), Options{}); err == nil {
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

// TestCSPPerHandler: each handler sends its own fsys's csp.json hashes
// (never another handler's, never the embed's), read when it is built.
func TestCSPPerHandler(t *testing.T) {
	const other = "sha256-2SmKENGwc1g33EvYXaxkGw887yekfl1TpU8vP1svz/o="
	a := testDist()
	b := testDist()
	b["dist/hub/csp.json"] = &fstest.MapFile{Data: []byte(`{"index.html":["` + other + `"],"404.html":[],"apps/instance/index.html":[]}`)}
	ha, err := HandlerFS(a, Hub, Options{})
	if err != nil {
		t.Fatal(err)
	}
	hb, err := HandlerFS(b, Hub, Options{})
	if err != nil {
		t.Fatal(err)
	}
	// A later change to fsys never reaches a built handler.
	a["dist/hub/csp.json"] = &fstest.MapFile{Data: []byte(`null`)}
	for _, c := range []struct {
		h    http.Handler
		want string
	}{
		{ha, wantHubIndexPolicy},
		{hb, strings.Replace(wantPolicy, "script-src 'self'", "script-src 'self' '"+other+"'", 1)},
		{ha, wantHubIndexPolicy},
	} {
		rr := httptest.NewRecorder()
		c.h.ServeHTTP(rr, httptest.NewRequest("GET", "/", nil))
		if v := rr.Header().Get("Content-Security-Policy"); v != c.want {
			t.Errorf("CSP = %q, want %q", v, c.want)
		}
		got := rr.Header().Get("Content-Security-Policy")
		if strings.Contains(got, "unsafe-eval") || strings.Contains(strings.SplitN(strings.SplitN(got, "script-src", 2)[1], ";", 2)[0], "unsafe-inline") {
			t.Errorf("script-src is unsafe: %q", got)
		}
	}
}

// TestHandlerBadManifestRefuses: a missing, null, non-object or invalid
// csp.json, one without an HTML file's entry or with a bad hash, is an
// error (the Hub refuses to start, R4), never a policy without hashes.
func TestHandlerBadManifestRefuses(t *testing.T) {
	for _, c := range []struct{ name, manifest, want string }{
		{"missing", "", `ui: dist/hub/csp.json missing — run "make ui"`},
		{"null", `null`, `ui: dist/hub/csp.json: not an object`},
		{"array", `[]`, `ui: dist/hub/csp.json: json: cannot unmarshal array into Go value of type map[string][]string`},
		{"invalid", `{`, `ui: dist/hub/csp.json: unexpected end of JSON input`},
		{"no entry", `{"index.html":[],"404.html":[]}`, `ui: dist/hub/csp.json: no entry for apps/instance/index.html — run "make ui"`},
		{"bad hash", `{"index.html":["sha256-x' 'unsafe-inline"],"404.html":[],"apps/instance/index.html":[]}`, `ui: dist/hub/csp.json: index.html: bad hash "sha256-x' 'unsafe-inline"`},
	} {
		fsys := testDist()
		if c.manifest == "" {
			delete(fsys, "dist/hub/csp.json")
		} else {
			fsys["dist/hub/csp.json"] = &fstest.MapFile{Data: []byte(c.manifest)}
		}
		h, err := HandlerFS(fsys, Hub, Options{})
		if err == nil || err.Error() != c.want {
			t.Errorf("%s: HandlerFS = %v, %v; want error %q", c.name, h, err, c.want)
		}
	}
}

// TestSignOutOrigins: the people app's HTML files (every page renders the
// banner whose Stop POSTs sign_out; impersonation/stop/ too) get the
// sign-out origins in form-action, asked on each answer, and so do the Hub
// app's pages but confirm/ (the header's Sign out); nothing else does: not
// a non-HTML file, not an origin that isn't https://<DNS name>.
func TestSignOutOrigins(t *testing.T) {
	domain := "example.org"
	opts := Options{SignOutOrigins: func() []string {
		return []string{"https://auth." + domain, "https://" + domain, "http://evil.example", "https://x; script-src *", "https://a.b/path"}
	}}
	withFA := func(origins string) string {
		return strings.Replace(wantPolicy, "form-action 'self'", "form-action 'self'"+origins, 1)
	}
	fsys := testDist()
	fsys["dist/people/impersonation/stop/index.html"] = &fstest.MapFile{Data: []byte("<html>stop</html>")}
	fsys["dist/people/csp.json"] = &fstest.MapFile{Data: []byte(`{"index.html":[],"404.html":[],"impersonation/stop/index.html":[]}`)}
	people, err := HandlerFS(fsys, People, opts)
	if err != nil {
		t.Fatal(err)
	}
	hub, err := HandlerFS(fsys, Hub, opts)
	if err != nil {
		t.Fatal(err)
	}
	get := func(h http.Handler, target string) string {
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, httptest.NewRequest("GET", target, nil))
		return rr.Header().Get("Content-Security-Policy")
	}
	want := withFA(" https://auth.example.org https://example.org")
	for _, target := range []string{"/", "/impersonation/stop/", "/nope/"} {
		if v := get(people, target); v != want {
			t.Errorf("people %s: CSP = %q, want %q", target, v, want)
		}
	}
	if v := get(people, "/_next/static/chunks/p-1.js"); v != "" {
		t.Errorf("people chunk: CSP = %q", v)
	}
	// The Hub app's pages (Plan 11 Task 4): the header's Sign out POSTs to
	// https://auth.<d>, which redirects to https://<d>/signed-out. Exactly
	// those two sources after 'self'; its confirm/ stays 'none'
	// (TestStrictConfirmPage).
	hubFA := func(p string) string {
		return strings.Replace(p, "form-action 'self'", "form-action 'self' https://auth.example.org https://example.org", 1)
	}
	for target, w := range map[string]string{"/": hubFA(wantHubIndexPolicy), "/apps/instance/": hubFA(wantPolicy), "/nope/": hubFA(wantPolicy)} {
		if v := get(hub, target); v != w {
			t.Errorf("hub %s: CSP = %q, want %q", target, v, w)
		}
		if !strings.HasSuffix(get(hub, target), "form-action 'self' https://auth.example.org https://example.org") {
			t.Errorf("hub %s: form-action isn't exactly the three sources", target)
		}
	}
	if v := get(hub, "/_next/static/chunks/a-123.js"); v != "" {
		t.Errorf("hub chunk: CSP = %q", v)
	}
	domain = "example.net" // asked on every answer
	if v := get(people, "/impersonation/stop/"); v != withFA(" https://auth.example.net https://example.net") {
		t.Errorf("people stop after a domain change: CSP = %q", v)
	}
}

// TestStrictConfirmPage (Plan 8 Task 1): the confirm page and its
// payloads are no-store and X-Frame-Options: DENY; its HTML's form-action
// is 'none' on the Hub app and exactly the sign-out origins on the people
// app (never 'self'), with the hash-only script-src; every other page
// keeps no-cache and form-action 'self'.
func TestStrictConfirmPage(t *testing.T) {
	const h1 = "sha256-2SmKENGwc1g33EvYXaxkGw887yekfl1TpU8vP1svz/o="
	opts := Options{SignOutOrigins: func() []string {
		return []string{"https://auth.example.org", "https://example.org", "http://evil.example"}
	}}
	fsys := testDist()
	f := func(s string) *fstest.MapFile { return &fstest.MapFile{Data: []byte(s)} }
	for _, app := range []string{"hub", "people"} {
		fsys["dist/"+app+"/confirm/index.html"] = f("<html>confirm</html>")
		fsys["dist/"+app+"/confirm/index.txt"] = f("payload")
		fsys["dist/"+app+"/confirm/__next._tree.txt"] = f("tree")
		fsys["dist/"+app+"/confirm/__next.confirm.__PAGE__.txt"] = f("page")
	}
	fsys["dist/hub/csp.json"] = f(`{"index.html":["` + hubHash + `"],"404.html":[],"apps/instance/index.html":[],"confirm/index.html":["` + h1 + `"]}`)
	fsys["dist/people/csp.json"] = f(`{"index.html":[],"404.html":[],"confirm/index.html":["` + h1 + `"]}`)
	strictPolicy := func(fa string) string {
		return strings.Replace(strings.Replace(wantPolicy, "script-src 'self'", "script-src 'self' '"+h1+"'", 1), "form-action 'self'", "form-action "+fa, 1)
	}
	for app, wantCSP := range map[App]string{Hub: strictPolicy("'none'"), People: strictPolicy("https://auth.example.org https://example.org")} {
		h, err := HandlerFS(fsys, app, opts)
		if err != nil {
			t.Fatal(err)
		}
		get := func(target string) *httptest.ResponseRecorder {
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, httptest.NewRequest("GET", target, nil))
			return rr
		}
		for _, target := range []string{"/confirm/", "/confirm/?id=7Q2M-KDWX", "/confirm/index.txt", "/confirm/__next._tree.txt", "/confirm/__next.confirm.__PAGE__.txt"} {
			rr := get(target)
			checkCommon(t, target, rr)
			if rr.Code != 200 || rr.Header().Get("Cache-Control") != "no-store" || rr.Header().Get("X-Frame-Options") != "DENY" {
				t.Errorf("%s %s = %d %v", app, target, rr.Code, rr.Header())
			}
			want := ""
			if strings.HasPrefix(target, "/confirm/?") || target == "/confirm/" {
				want = wantCSP
			}
			if v := rr.Header().Get("Content-Security-Policy"); v != want {
				t.Errorf("%s %s: CSP = %q, want %q", app, target, v, want)
			}
		}
		// Other pages: no-cache and form-action 'self' (X-Frame-Options:
		// DENY like every HTML answer).
		rr := get("/")
		if rr.Header().Get("Cache-Control") != "no-cache" || rr.Header().Get("X-Frame-Options") != "DENY" ||
			!strings.Contains(rr.Header().Get("Content-Security-Policy"), "form-action 'self'") {
			t.Errorf("%s /: %v", app, rr.Header())
		}
	}
	// No valid sign-out origin: the people page's form-action is 'none',
	// never an empty source list.
	h, err := HandlerFS(fsys, People, Options{SignOutOrigins: func() []string { return []string{"http://evil.example"} }})
	if err != nil {
		t.Fatal(err)
	}
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/confirm/", nil))
	if v := rr.Header().Get("Content-Security-Policy"); v != strictPolicy("'none'") {
		t.Errorf("people without origins: CSP = %q", v)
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

	for _, app := range []App{Hub, People, VPN} {
		t.Run(string(app), func(t *testing.T) {
			files, err := Files(app)
			if err != nil {
				t.Fatal(err)
			}
			h, err := Handler(app, Options{})
			if err != nil {
				t.Fatal(err)
			}

			for _, file := range files {
				if !strings.HasSuffix(file, ".html") {
					continue
				}

				t.Run(file, func(t *testing.T) {
					// The file as the handler serves it: its body and its header.
					rr := httptest.NewRecorder()
					h.ServeHTTP(rr, httptest.NewRequest("GET", "/"+file, nil))
					if rr.Code != http.StatusOK {
						t.Fatalf("GET /%s = %d", file, rr.Code)
					}
					hashes, err := extractInlineScriptHashes(rr.Body.String())
					if err != nil {
						t.Fatalf("parse %s: %v", file, err)
					}
					csp := rr.Header().Get("Content-Security-Policy")
					if csp == "" {
						t.Fatalf("GET /%s: no CSP", file)
					}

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

			// The script's text: every text child (the parser may split it).
			if n.FirstChild != nil {
				var text strings.Builder
				for c := n.FirstChild; c != nil; c = c.NextSibling {
					if c.Type == html.TextNode {
						text.WriteString(c.Data)
					}
				}
				hash := sha256.Sum256([]byte(text.String()))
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

// TestVPNAppServes: the VPN app (dist/vpn, served under /vpn/ by the
// people listener) is served like the others; a missing index.html or
// csp.json refuses; its HTML gets the sign-out origins (its page carries
// the sign-out form).
func TestVPNAppServes(t *testing.T) {
	f := func(s string) *fstest.MapFile { return &fstest.MapFile{Data: []byte(s)} }
	fsys := fstest.MapFS{
		"dist/vpn/index.html":               f("<html>vpn</html>"),
		"dist/vpn/404.html":                 f("<html>vpn 404</html>"),
		"dist/vpn/_next/static/chunks/v.js": f("v()"),
		"dist/vpn/csp.json":                 f(`{"index.html":[],"404.html":[]}`),
	}
	opts := Options{SignOutOrigins: func() []string { return []string{"https://auth.example.org"} }}
	h, err := HandlerFS(fsys, VPN, opts)
	if err != nil {
		t.Fatal(err)
	}
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/", nil))
	if rr.Code != 200 || rr.Body.String() != "<html>vpn</html>" || rr.Header().Get("Content-Security-Policy") != wantPolicy+" https://auth.example.org" {
		t.Errorf("GET / = %d %q CSP %q", rr.Code, rr.Body.String(), rr.Header().Get("Content-Security-Policy"))
	}
	if !stopsImpersonation(VPN, "index.html") || stopsImpersonation(VPN, "_next/static/chunks/v.js") {
		t.Error("stopsImpersonation(VPN, …) wrong")
	}
	for _, missing := range []string{"index.html", "csp.json"} {
		broken := fstest.MapFS{}
		for k, v := range fsys {
			if k != "dist/vpn/"+missing {
				broken[k] = v
			}
		}
		if _, err := HandlerFS(broken, VPN, opts); err == nil || !strings.Contains(err.Error(), "dist/vpn/"+missing+" missing") {
			t.Errorf("without %s: err = %v", missing, err)
		}
	}
}
