package httpapi

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"regexp"
	"strconv"
	"strings"

	"github.com/portcullis/hub/internal/templates"
)

// The catalog assets (contract §11.7 "Catalog assets"): a template's logo
// and screenshots, the bytes the Hub checked at template load, served
// from memory (never the file) on the Hub listener only. A logo is shown
// only as <img src>; the headers make it inert if opened directly too.

// catalogCSP sandboxes an asset opened in a tab (an SVG then runs
// nothing).
const catalogCSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

// shotIndexRe: decimal digits only (no sign, no hex), bounded.
var shotIndexRe = regexp.MustCompile(`^[0-9]{1,3}$`)

func (s *Server) registerCatalog(mux *recordingMux) {
	mux.HandleFunc("GET /api/catalog/{id}/logo.svg", s.handleCatalogLogo)
	mux.HandleFunc("GET /api/catalog/{id}/screenshots/{n}", s.handleCatalogScreenshot)
}

// catalogTemplate is the template the path names (false: answered 404).
func (s *Server) catalogTemplate(w http.ResponseWriter, r *http.Request) (templates.Template, bool) {
	id := r.PathValue("id")
	if !templates.ValidID(id) {
		http.NotFound(w, r)
		return templates.Template{}, false
	}
	t, ok := s.Hub.CatalogTemplate(id)
	if !ok {
		http.NotFound(w, r)
	}
	return t, ok
}

// catalogETag is an asset's strong validator: the first 32 hex digits of
// the SHA-256 of its bytes, quoted (contract §11.7).
func catalogETag(b []byte) string {
	sum := sha256.Sum256(b)
	return `"` + hex.EncodeToString(sum[:])[:32] + `"`
}

// etagMatches reports whether an If-None-Match header value names etag:
// "*", or a comma-separated list where one entry, weak (W/) or not, is
// etag (RFC 9110 §13.1.2, weak comparison).
func etagMatches(header, etag string) bool {
	for _, v := range strings.Split(header, ",") {
		v = strings.TrimSpace(v)
		if v == "*" || strings.TrimPrefix(v, "W/") == etag {
			return true
		}
	}
	return false
}

// writeCatalogAsset answers with the asset, or 304 with no body when the
// request's If-None-Match names its ETag (Cache-Control stays no-cache:
// the browser revalidates every time and gets the bytes only on a change).
// net/http drops Content-Type and Content-Length from a 304.
func writeCatalogAsset(w http.ResponseWriter, r *http.Request, ctype, filename string, b []byte) {
	etag := catalogETag(b)
	h := w.Header()
	h.Set("Content-Type", ctype)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", catalogCSP)
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("Content-Disposition", `inline; filename="`+filename+`"`)
	h.Set("Cache-Control", "no-cache")
	h.Set("ETag", etag)
	if inm := r.Header.Values("If-None-Match"); len(inm) > 0 && etagMatches(strings.Join(inm, ","), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	h.Set("Content-Length", strconv.Itoa(len(b)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(b)
}

func (s *Server) handleCatalogLogo(w http.ResponseWriter, r *http.Request) {
	t, ok := s.catalogTemplate(w, r)
	if !ok {
		return
	}
	b := t.LogoSVG()
	if b == nil {
		http.NotFound(w, r)
		return
	}
	writeCatalogAsset(w, r, "image/svg+xml", t.ID+"-logo.svg", b)
}

func (s *Server) handleCatalogScreenshot(w http.ResponseWriter, r *http.Request) {
	ns := r.PathValue("n")
	if !shotIndexRe.MatchString(ns) {
		http.NotFound(w, r)
		return
	}
	n, _ := strconv.Atoi(ns)
	t, ok := s.catalogTemplate(w, r)
	if !ok {
		return
	}
	b, ctype, ok := t.Screenshot(n)
	if !ok {
		http.NotFound(w, r)
		return
	}
	ext := strings.TrimPrefix(ctype, "image/")
	if ext == "jpeg" {
		ext = "jpg"
	}
	writeCatalogAsset(w, r, ctype, t.ID+"-"+strconv.Itoa(n)+"."+ext, b)
}
