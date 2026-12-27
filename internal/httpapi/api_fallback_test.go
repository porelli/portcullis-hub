package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
)

// apiFallbackListeners runs f on the Hub and people listeners in both UI
// modes, with the recording fake that sees every Hub call.
func apiFallbackListeners(t *testing.T, f func(t *testing.T, srv *httptest.Server, patterns []string, rec *callRec)) {
	t.Helper()
	for _, nextUI := range []bool{false, true} {
		for _, listener := range []string{"hub", "people"} {
			name := map[bool]string{false: "old UI", true: "NextUI"}[nextUI] + "/" + listener
			t.Run(name, func(t *testing.T) {
				s, _, _ := newDirFixture(t, nil)
				if nextUI {
					s.NextUI = true
					s.uiFS = nextUIDist()
				}
				rec := &callRec{}
				s.callHook = rec.hook
				build, mux := s.Handler, s.hubMux
				if listener == "people" {
					build, mux = s.PeopleHandler, s.peopleMux
				}
				h, err := build()
				if err != nil {
					t.Fatal(err)
				}
				srv := httptest.NewServer(h)
				t.Cleanup(srv.Close)
				f(t, srv, mux().patterns, rec)
			})
		}
	}
}

// checkMethodNotAllowed: r is the JSON 405 whose Allow lists registered
// (a path's methods as its patterns give them; HEAD comes with GET).
func checkMethodNotAllowed(t *testing.T, r *http.Response, b, method, path string, registered []string) {
	t.Helper()
	allow := slices.Clone(registered)
	if slices.Contains(allow, http.MethodGet) {
		allow = append(allow, http.MethodHead)
	}
	slices.Sort(allow)
	want := strings.Join(slices.Compact(allow), ", ")
	var body map[string]string
	if r.StatusCode != http.StatusMethodNotAllowed || r.Header.Get("Allow") != want ||
		r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Cache-Control") != "no-store" ||
		json.Unmarshal([]byte(b), &body) != nil || body["error"] != "method not allowed" {
		t.Errorf("%s %s = %d Allow %q %q %q %q, want the JSON 405 with Allow %q", method, path, r.StatusCode,
			r.Header.Get("Allow"), r.Header.Get("Content-Type"), r.Header.Get("Cache-Control"), b, want)
	}
}

var wildcardRe = regexp.MustCompile(`\{[^}]*\}`)

// patternMatches reports whether pattern alone (no catch-all) takes a GET
// (or, for a method pattern, its own method's) request for path.
func patternMatches(pattern, path string) bool {
	route := splitPattern(pattern)
	if strings.HasSuffix(route.Pattern, "/") && !strings.HasPrefix(path, route.Pattern) {
		return false // only ServeMux's trailing-slash redirect
	}
	method := route.Method
	if method == "" {
		method = http.MethodGet
	}
	one := http.NewServeMux()
	one.HandleFunc(pattern, func(http.ResponseWriter, *http.Request) {})
	_, got := one.Handler(httptest.NewRequest(method, path, nil))
	return got == pattern
}

// TestAPIMethodMismatchIs405: every path of a method pattern under /api/
// (and /vpn/api/), called with a method none of its patterns registers, is
// a JSON 405 whose Allow lists the registered ones, with no Hub call.
func TestAPIMethodMismatchIs405(t *testing.T) {
	apiFallbackListeners(t, func(t *testing.T, srv *httptest.Server, patterns []string, rec *callRec) {
		checked := 0
		for _, p := range patterns {
			route := splitPattern(p)
			if route.Method == "" || !strings.HasPrefix(route.Pattern, "/api/") && !strings.HasPrefix(route.Pattern, "/vpn/api/") {
				continue
			}
			path := wildcardRe.ReplaceAllStringFunc(route.Pattern, func(w string) string {
				if w == "{$}" {
					return ""
				}
				return "x1"
			})
			var allow []string
			ownHandler := false // a method-less pattern takes the other methods
			for _, q := range patterns {
				if q == "/" || !patternMatches(q, path) {
					continue
				}
				switch m := splitPattern(q).Method; m {
				case "":
					ownHandler = true
				default:
					allow = append(allow, m)
				}
			}
			if ownHandler {
				continue
			}
			for _, m := range []string{"GET", "POST", "PUT", "DELETE", "PATCH"} {
				if slices.Contains(allow, m) {
					continue
				}
				checked++
				r, b := doAs(t, srv, "root", m, path, `{}`)
				checkMethodNotAllowed(t, r, b, m, path, allow)
			}
		}
		if checked == 0 {
			t.Error("no method mismatch was checked")
		}
		if calls := rec.take(); len(calls) != 0 {
			t.Errorf("Hub calls on refused methods: %v", calls)
		}
	})
}

// TestAPIUnknownPathIsJSON404: a path no route has is the JSON 404 in both
// UI modes, whatever the method, and never carries Allow.
func TestAPIUnknownPathIsJSON404(t *testing.T) {
	apiFallbackListeners(t, func(t *testing.T, srv *httptest.Server, patterns []string, rec *callRec) {
		paths := []string{"/api/nope", "/api/session/x", "/api/"}
		if slices.Contains(patterns, "GET /vpn/api/session") {
			paths = append(paths, "/vpn/api/nope", "/vpn/api/", "/vpn/api/devices/x/nope")
		}
		for _, p := range paths {
			for _, m := range []string{"GET", "POST", "DELETE"} {
				r, b := doAs(t, srv, "root", m, p, `{}`)
				var body map[string]string
				if r.StatusCode != http.StatusNotFound || r.Header.Get("Content-Type") != "application/json" ||
					r.Header.Get("Cache-Control") != "no-store" || r.Header.Get("Allow") != "" ||
					json.Unmarshal([]byte(b), &body) != nil || body["error"] != "not found" {
					t.Errorf("%s %s = %d %q %q, want the JSON 404", m, p, r.StatusCode, r.Header.Get("Content-Type"), b)
				}
			}
		}
		if calls := rec.take(); len(calls) != 0 {
			t.Errorf("Hub calls on unknown paths: %v", calls)
		}
	})
}

// TestAPIFallbackMethodMismatchRunsNoHandler: apiFallback answers from the
// registered patterns alone; it never runs a route's handler.
func TestAPIFallbackMethodMismatchRunsNoHandler(t *testing.T) {
	mux := &recordingMux{ServeMux: http.NewServeMux()}
	mux.HandleFunc("GET /api/thing/{id}", func(http.ResponseWriter, *http.Request) {
		t.Fatal("the route's handler ran")
	})
	w := httptest.NewRecorder()
	mux.apiFallback(w, httptest.NewRequest(http.MethodPost, "/api/thing/x1", nil))
	checkMethodNotAllowed(t, w.Result(), w.Body.String(), http.MethodPost, "/api/thing/x1", []string{http.MethodGet})

	w = httptest.NewRecorder()
	mux.apiFallback(w, httptest.NewRequest(http.MethodPost, "/api/nope", nil))
	if w.Code != http.StatusNotFound || w.Header().Get("Allow") != "" || strings.TrimSpace(w.Body.String()) != `{"error":"not found"}` {
		t.Errorf("unknown path = %d Allow %q %q, want the JSON 404", w.Code, w.Header().Get("Allow"), w.Body.String())
	}
}

// TestAPIMethodMismatchStaysBehindTheChain: the 405 is answered by the
// mux, so the proxy secret, the impersonation rule and CSRF refuse first,
// without Allow.
func TestAPIMethodMismatchStaysBehindTheChain(t *testing.T) {
	apiFallbackListeners(t, func(t *testing.T, srv *httptest.Server, _ []string, _ *callRec) {
		for _, c := range []struct {
			name, header, value string
			want                int
		}{
			{"no proxy secret", ProxySecretHeader, "", http.StatusUnauthorized},
			{"wrong proxy secret", ProxySecretHeader, "nope", http.StatusForbidden},
			{"impersonating", ImpersonationHeader, "1", http.StatusForbidden},
			{"cross-site", "Sec-Fetch-Site", "cross-site", http.StatusForbidden},
			{"not JSON", "Content-Type", "text/plain", http.StatusUnsupportedMediaType},
		} {
			req, _ := http.NewRequest(http.MethodPut, srv.URL+"/api/session", strings.NewReader(`{}`))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set(ProxySecretHeader, testSecret)
			req.Header.Set("X-Forwarded-User", "root")
			if c.value == "" {
				req.Header.Del(c.header)
			} else {
				req.Header.Set(c.header, c.value)
			}
			r, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			r.Body.Close()
			if r.StatusCode != c.want || r.Header.Get("Allow") != "" {
				t.Errorf("%s: PUT /api/session = %d Allow %q, want %d without Allow", c.name, r.StatusCode, r.Header.Get("Allow"), c.want)
			}
		}
	})
}
