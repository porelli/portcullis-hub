package ui

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// App is one Next app's export under ui/dist.
type App string

const (
	// Hub is the Hub listener's app (dist/hub).
	Hub App = "hub"
	// People is the people listener's app (dist/people).
	People App = "people"
	// VPN is the people listener's VPN page (dist/vpn), served under
	// /vpn/ (basePath /vpn), reachable off the VPN.
	VPN App = "vpn"
)

// distFS is what Handler and Files read: the embedded ui/dist (tests
// swap in an fstest.MapFS). Paths start with "dist/".
var distFS fs.FS = dist

// policy is every HTML file's Content-Security-Policy; the first %s is
// the file's script hashes, the second the form-action origins added to
// the pages with a Sign out (Options.SignOutOrigins, stopsImpersonation). script-src never
// carries 'unsafe-inline' or 'unsafe-eval'. Fresh auth needs no Keycloak
// origin here: its popup is a window.open of Keycloak's auth URL (no
// fetch, no form), and the callback page, on this origin, answers its
// opener with postMessage.
const policy = policyHead + "'self'%s"

// policyHead is policy up to form-action's sources (strictPolicy shares
// it).
const policyHead = "default-src 'self'; script-src 'self'%s; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action "

// strictPages are the confirmation page's files (contract §15.6 "The
// page"): sent with Cache-Control: no-store and X-Frame-Options: DENY,
// and the HTML's form-action is never 'self': 'none' on the Hub app, only
// the impersonation sign-out origins on the people app (its banner's
// Stop). Recheck the payload names on every Next upgrade (Plan 1's note).
var strictPages = map[string]bool{
	"confirm/index.html":                  true,
	"confirm/index.txt":                   true,
	"confirm/__next._tree.txt":            true,
	"confirm/__next.confirm.__PAGE__.txt": true,
}

// IsStrictPage reports whether name (relative to an app's root, e.g.
// "confirm/index.txt") is one of the confirmation page's files.
func IsStrictPage(name string) bool { return strictPages[name] }

// hashRe is one CSP manifest hash (csp-manifest.mjs: sha256, base64).
var hashRe = regexp.MustCompile(`^sha256-[A-Za-z0-9+/]{43}=$`)

// originRe is one form-action origin of Options.SignOutOrigins: https
// and a lowercase DNS name, nothing else (no path, port or quote).
var originRe = regexp.MustCompile(`^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

// loadManifest is sub's csp.json (file -> script hashes): a JSON object
// with an entry for every HTML file in list, each hash a sha256 source.
// Anything else is an error (the Hub refuses to start, R4).
func loadManifest(sub fs.FS, app App, list []string) (map[string][]string, error) {
	data, err := fs.ReadFile(sub, "csp.json")
	if errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf(`ui: dist/%s/csp.json missing — run "make ui"`, app)
	}
	if err != nil {
		return nil, fmt.Errorf("ui: dist/%s/csp.json: %w", app, err)
	}
	var m map[string][]string
	if err := json.Unmarshal(data, &m); err != nil {
		return nil, fmt.Errorf("ui: dist/%s/csp.json: %w", app, err)
	}
	if m == nil {
		return nil, fmt.Errorf("ui: dist/%s/csp.json: not an object", app)
	}
	for _, f := range list {
		if path.Ext(f) != ".html" {
			continue
		}
		hashes, ok := m[f]
		if !ok {
			return nil, fmt.Errorf("ui: dist/%s/csp.json: no entry for %s — run \"make ui\"", app, f)
		}
		for _, h := range hashes {
			if !hashRe.MatchString(h) {
				return nil, fmt.Errorf("ui: dist/%s/csp.json: %s: bad hash %q", app, f, h)
			}
		}
	}
	return m, nil
}

// cspFor is the policy with hashes in script-src and origins added to
// form-action.
func cspFor(hashes, origins []string) string {
	var hs, fa strings.Builder
	for _, h := range hashes {
		hs.WriteString(" '" + h + "'")
	}
	for _, o := range origins {
		fa.WriteString(" " + o)
	}
	return fmt.Sprintf(policy, hs.String(), fa.String())
}

// strictCSPFor is cspFor with form-action exactly origins ('none' when
// there are none): a strict page's policy.
func strictCSPFor(hashes, origins []string) string {
	var hs strings.Builder
	for _, h := range hashes {
		hs.WriteString(" '" + h + "'")
	}
	fa := "'none'"
	if len(origins) > 0 {
		fa = strings.Join(origins, " ")
	}
	return fmt.Sprintf(policyHead+"%s", hs.String(), fa)
}

// stopsImpersonation reports whether file is a page whose Stop submits
// the impersonation sign-out form (POST sign_out, https://auth.<d>/…):
// every HTML file of the people app, since its root layout renders
// <ImpersonationBanner> (people-shell.tsx) on every page and the
// people listener's banner Stop does the POST itself, as does
// impersonation/stop/ (<ImpersonationStop>). The VPN page's HTML carries
// the plain sign-out form (its Stop is a link), so it needs it too, and so
// does every Hub app page but confirm/ (Plan 11 Task 4: the header's Sign
// out POSTs to https://auth.<d>, which redirects to https://<d>/signed-out;
// the confirm page's form-action stays 'none', strictPages).
func stopsImpersonation(app App, file string) bool {
	if path.Ext(file) != ".html" {
		return false
	}
	return app == People || app == VPN || (app == Hub && !strictPages[file])
}

// appFS is the app's subtree of fsys (dist/<app>).
func appFS(fsys fs.FS, app App) (fs.FS, error) {
	if app != Hub && app != People && app != VPN {
		return nil, fmt.Errorf("ui: unknown app %q", app)
	}
	return fs.Sub(fsys, "dist/"+string(app))
}

// files lists every regular file of sub (paths relative to it), excluding
// dot-files (but _next is fine).
func files(sub fs.FS) ([]string, error) {
	var out []string
	err := fs.WalkDir(sub, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		// Skip dot-files and dot-directories
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil // skip dot-file
		}
		if d.Type().IsRegular() {
			out = append(out, p)
		}
		return nil
	})
	if errors.Is(err, fs.ErrNotExist) {
		err = nil
	}
	sort.Strings(out)
	return out, err
}

// Files is every file the app's handler serves, relative to the app's
// root (e.g. "index.html", "_next/static/chunks/a.js"), sorted.
func Files(app App) ([]string, error) {
	sub, err := appFS(distFS, app)
	if err != nil {
		return nil, err
	}
	return files(sub)
}

// Options are a handler's runtime settings.
type Options struct {
	// SignOutOrigins, when set, are the origins added to form-action of
	// the pages whose Stop or Sign out submits the sign-out form
	// (stopsImpersonation): the Hub passes https://auth.<d> and
	// https://<d>, as the old Stop page's impStopCSPFor (browsers check
	// form-action on the form's redirects too). Asked on every answer
	// (the domain may change); an origin that isn't https://<DNS name>
	// is dropped.
	SignOutOrigins func() []string
}

// Handler serves the app's export from the embedded ui/dist (see
// HandlerFS).
func Handler(app App, opts Options) (http.Handler, error) {
	return HandlerFS(distFS, app, opts)
}

// HandlerFS serves app's export from fsys (laid out like ui/dist): only
// the files present when it is built, GET and HEAD only. "/x/" is
// x/index.html, "/x" redirects (308, query kept) to "/x/" when that
// exists; anything else, and every path with "..", ".", an empty
// segment, a backslash, a NUL or an encoded "/" or "\", is the app's
// 404.html with status 404 (never a directory listing). Every HTML file
// is sent with its CSP from fsys's own csp.json, read once here. It
// errors when the app has no index.html or when csp.json is missing or
// invalid (loadManifest).
func HandlerFS(fsys fs.FS, app App, opts Options) (http.Handler, error) {
	sub, err := appFS(fsys, app)
	if err != nil {
		return nil, err
	}
	list, err := files(sub)
	if err != nil {
		return nil, fmt.Errorf("ui: dist/%s: %w", app, err)
	}
	h := &handler{app: app, fsys: sub, files: map[string]bool{}, signOut: opts.SignOutOrigins}
	for _, f := range list {
		h.files[f] = true
	}
	if !h.files["index.html"] {
		return nil, fmt.Errorf(`ui: dist/%s/index.html missing — run "make ui"`, app)
	}
	if h.hashes, err = loadManifest(sub, app, list); err != nil {
		return nil, err
	}
	return h, nil
}

type handler struct {
	app   App
	fsys  fs.FS
	files map[string]bool // the only names ever read
	// hashes: each HTML file's script hashes (fsys's csp.json; read-only
	// after HandlerFS).
	hashes  map[string][]string
	signOut func() []string
}

// csp is the HTML file name's Content-Security-Policy.
func (h *handler) csp(name string) string {
	var origins []string
	if h.signOut != nil && stopsImpersonation(h.app, name) {
		for _, o := range h.signOut() {
			if originRe.MatchString(o) {
				origins = append(origins, o)
			}
		}
	}
	if strictPages[name] {
		return strictCSPFor(h.hashes[name], origins)
	}
	return cspFor(h.hashes[name], origins)
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	hd := w.Header()
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Referrer-Policy", "no-referrer")
	// A path with no file is the 404 whatever the method (never a 405
	// that says something is there); a file's or page's other methods
	// are the 405.
	p, ok := cleanPath(r.URL)
	if !ok {
		h.notFound(w, r)
		return
	}
	name := strings.TrimPrefix(p, "/")
	redirect := false
	switch {
	case name == "" || strings.HasSuffix(name, "/"):
		name += "index.html"
	case !h.files[name] && h.files[name+"/index.html"]:
		redirect = true
	}
	if !redirect && !h.files[name] {
		h.notFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		hd.Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if redirect {
		// no-store (Plan 9e): the query may be a fresh sign-in's callback
		// (/signin?code=…&state=…), which no cache may keep.
		hd.Set("Cache-Control", "no-store")
		loc := (&url.URL{Path: p + "/", RawQuery: r.URL.RawQuery}).String()
		http.Redirect(w, r, loc, http.StatusPermanentRedirect)
		return
	}
	h.serveFile(w, r, name, http.StatusOK)
}

// cleanPath is u's path when it is already clean: rooted, no "." or ".."
// segment, no empty segment (a trailing "/" is fine), and no backslash,
// NUL or encoded "/" or "\" (raw or decoded).
func cleanPath(u *url.URL) (string, bool) {
	p := u.Path
	raw := strings.ToLower(u.EscapedPath())
	if !strings.HasPrefix(p, "/") || strings.ContainsAny(p, "\\\x00") ||
		strings.Contains(raw, "%2f") || strings.Contains(raw, "%5c") || strings.Contains(raw, "%00") {
		return "", false
	}
	for _, seg := range strings.Split(p, "/") {
		if seg == ".." || seg == "." {
			return "", false
		}
	}
	c := path.Clean(p)
	if strings.HasSuffix(p, "/") && c != "/" {
		c += "/"
	}
	if c != p {
		return "", false
	}
	if name := strings.TrimSuffix(strings.TrimPrefix(p, "/"), "/"); name != "" && !fs.ValidPath(name) {
		return "", false
	}
	return p, true
}

func (h *handler) notFound(w http.ResponseWriter, r *http.Request) {
	if h.files["404.html"] {
		h.serveFile(w, r, "404.html", http.StatusNotFound)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.Error(w, "404 page not found", http.StatusNotFound)
}

// serveFile writes name (one of h.files) with its headers.
func (h *handler) serveFile(w http.ResponseWriter, r *http.Request, name string, code int) {
	data, err := fs.ReadFile(h.fsys, name)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	hd := w.Header()
	hd.Set("Content-Type", contentType(name))
	if strings.HasPrefix(name, "_next/static/") {
		hd.Set("Cache-Control", "public, max-age=31536000, immutable")
	} else if strictPages[name] {
		hd.Set("Cache-Control", "no-store")
		hd.Set("X-Frame-Options", "DENY")
	} else {
		hd.Set("Cache-Control", "no-cache")
	}
	if path.Ext(name) == ".html" {
		hd.Set("Content-Security-Policy", h.csp(name))
		// Every page, not only the strict ones: frame-ancestors 'none'
		// says the same, this is for browsers that ignore it (the old
		// Stop page had it).
		hd.Set("X-Frame-Options", "DENY")
	}
	hd.Set("Content-Length", strconv.Itoa(len(data)))
	w.WriteHeader(code)
	if r.Method != http.MethodHead {
		w.Write(data)
	}
}

// contentTypes maps the export's extensions (fixed: never the OS's
// mime.types); anything else is application/octet-stream.
var contentTypes = map[string]string{
	".html":        "text/html; charset=utf-8",
	".js":          "text/javascript; charset=utf-8",
	".mjs":         "text/javascript; charset=utf-8",
	".css":         "text/css; charset=utf-8",
	".txt":         "text/plain; charset=utf-8",
	".json":        "application/json",
	".map":         "application/json",
	".xml":         "application/xml",
	".svg":         "image/svg+xml",
	".png":         "image/png",
	".ico":         "image/x-icon",
	".webp":        "image/webp",
	".woff2":       "font/woff2",
	".webmanifest": "application/manifest+json",
}

func contentType(name string) string {
	if t, ok := contentTypes[path.Ext(name)]; ok {
		return t
	}
	return "application/octet-stream"
}
