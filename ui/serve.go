package ui

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/url"
	"path"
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
)

// distFS is what Handler and Files read: the embedded ui/dist (tests
// swap in an fstest.MapFS). Paths start with "dist/".
var distFS fs.FS = dist

// policy is every HTML file's Content-Security-Policy; %s is the file's
// script hashes. script-src never carries 'unsafe-inline' or 'unsafe-eval'.
const policy = "default-src 'self'; script-src 'self'%s; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"

// cspManifests maps app to its loaded CSP manifest (file -> hashes).
var cspManifests = make(map[App]map[string][]string)

// loadCSPManifest loads the CSP manifest for an app if not already loaded.
func loadCSPManifest(app App) error {
	if cspManifests[app] != nil {
		return nil // already loaded
	}
	sub, err := appFS(distFS, app)
	if err != nil {
		return err
	}
	manifestData, err := fs.ReadFile(sub, "csp.json")
	if err != nil {
		return err
	}
	var manifest map[string][]string
	if err := json.Unmarshal(manifestData, &manifest); err != nil {
		return err
	}
	cspManifests[app] = manifest
	return nil
}

// CSP is the Content-Security-Policy of the app's HTML file (a path
// relative to the app's root, as Files returns it).
func CSP(app App, file string) string {
	// Load manifest on-demand
	if err := loadCSPManifest(app); err != nil {
		// If manifest can't be loaded, return policy with no hashes
		return fmt.Sprintf(policy, "")
	}
	manifest := cspManifests[app]
	hashes := manifest[file]
	if len(hashes) == 0 {
		return fmt.Sprintf(policy, "")
	}
	var hashStr strings.Builder
	for _, h := range hashes {
		hashStr.WriteString(" '")
		hashStr.WriteString(h)
		hashStr.WriteString("'")
	}
	return fmt.Sprintf(policy, hashStr.String())
}

// appFS is the app's subtree of fsys (dist/<app>).
func appFS(fsys fs.FS, app App) (fs.FS, error) {
	if app != Hub && app != People {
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

// Handler serves the app's export (see HandlerFS).
func Handler(app App) (http.Handler, error) {
	return HandlerFS(distFS, app)
}

// HandlerFS serves app's export from fsys (laid out like ui/dist): only
// the files present when it is built, GET and HEAD only. "/x/" is
// x/index.html, "/x" redirects (308, query kept) to "/x/" when that
// exists; anything else, and every path with "..", ".", an empty
// segment, a backslash, a NUL or an encoded "/" or "\", is the app's
// 404.html with status 404 (never a directory listing). It errors when
// the app has no index.html or when csp.json is missing/invalid.
func HandlerFS(fsys fs.FS, app App) (http.Handler, error) {
	sub, err := appFS(fsys, app)
	if err != nil {
		return nil, err
	}
	list, err := files(sub)
	if err != nil {
		return nil, fmt.Errorf("ui: dist/%s: %w", app, err)
	}
	h := &handler{app: app, fsys: sub, files: map[string]bool{}}
	for _, f := range list {
		h.files[f] = true
	}
	if !h.files["index.html"] {
		return nil, fmt.Errorf(`ui: dist/%s/index.html missing — run "make ui"`, app)
	}

	// Load CSP manifest (fail if missing or invalid)
	if err := loadCSPManifest(app); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, fmt.Errorf(`ui: dist/%s/csp.json missing — run "make ui"`, app)
		}
		return nil, fmt.Errorf("ui: dist/%s/csp.json: %w", app, err)
	}

	return h, nil
}

type handler struct {
	app   App
	fsys  fs.FS
	files map[string]bool // the only names ever read
}

func (h *handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	hd := w.Header()
	hd.Set("X-Content-Type-Options", "nosniff")
	hd.Set("Referrer-Policy", "no-referrer")
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		hd.Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	p, ok := cleanPath(r.URL)
	if !ok {
		h.notFound(w, r)
		return
	}
	name := strings.TrimPrefix(p, "/")
	switch {
	case name == "" || strings.HasSuffix(name, "/"):
		name += "index.html"
	case !h.files[name] && h.files[name+"/index.html"]:
		hd.Set("Cache-Control", "no-cache")
		loc := (&url.URL{Path: p + "/", RawQuery: r.URL.RawQuery}).String()
		http.Redirect(w, r, loc, http.StatusPermanentRedirect)
		return
	}
	if !h.files[name] {
		h.notFound(w, r)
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
	} else {
		hd.Set("Cache-Control", "no-cache")
	}
	if path.Ext(name) == ".html" {
		hd.Set("Content-Security-Policy", CSP(h.app, name))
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
