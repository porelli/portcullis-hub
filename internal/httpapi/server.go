package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"html/template"
	"io/fs"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/portcullis/hub/internal/runtime/kube"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/templates"
	"github.com/portcullis/hub/ui"
)

const maxBodyBytes = 1 << 20

// Server holds the HTTP handlers' dependencies.
type Server struct {
	Hub       *hub.Hub
	Directory *directory.Service // users & groups (nil: page disabled)
	// Audit is the Hub's audit log (audit.jsonl), shared with Directory:
	// app sign-in mode changes and custom override saves go here too.
	Audit      *directory.AuditLog
	PortalName string
	// PeopleURL overrides the people page's base URL the Hub page links
	// to (Users & Groups, group names, the old #users deep links): ""
	// = https://people.<main domain>/ (the configured Domain, never the
	// browser's host). Only the harness sets it (its people listener's
	// http://127.0.0.1:<port>/).
	PeopleURL string
	// HubURL overrides the Hub's URL in the shared navigation of both
	// pages: "" = https://hub.<main domain>/. Only the harness sets it
	// (its Hub listener's http://127.0.0.1:<port>/).
	HubURL string
	Secret string // HUB_PROXY_SECRET
	// Leader is the write fence (contract §20.5): while it stands by
	// every request but GET and HEAD answers 503 (nil: always leading,
	// Docker and Podman).
	Leader Leader
	// MCPSecret is HUB_MCP_GATE_SECRET (the MCP listener, MCPHandler;
	// "" = no MCP listener).
	MCPSecret string
	// CLI configures the CLI listener (cli_listener.go, contract §18.3).
	CLI CLIOptions
	Web fs.FS // contains index.html
	// NextUI serves the Next.js exports (ui/dist, HUB_UI=next with
	// HUB_DEV=1) at "/" of each listener instead of the old UI's pages
	// (nextUIPages); every other route is unchanged.
	NextUI bool
	// uiFS replaces the embedded ui/dist with NextUI (tests; nil = the
	// embed).
	uiFS fs.FS
	// uiHub / uiPeople: each listener's Next export handler (NextUI).
	uiHub, uiPeople http.Handler
	// uiVPN is the VPN page's own export (dist/vpn, NextUI), served by
	// the people listener only, under /vpn/ (reachable off the VPN:
	// everything it needs is under that prefix, contract §5.1).
	uiVPN http.Handler
	// Docs holds *.md, the docs pages the Portcullis MCP serves as
	// resources (mcpdocs.Docs; nil = none).
	Docs fs.FS
	// RedactFiles are the Hub's other file secrets (the invite and
	// domains API secrets, the LLDAP service password): every Portcullis
	// MCP result is redacted with their content (G40). A missing file is
	// skipped; an unreadable one hides the result.
	RedactFiles []string
	// RedactLiterals are secrets the Hub holds as values (the Keycloak
	// admin password from KEYCLOAK_ADMIN_PASSWORD): redacted from every
	// Portcullis MCP result too.
	RedactLiterals []string
	// mcp: the Portcullis MCP's registry, servers and redactor cache.
	mcp mcpState
	// callHook, when set (tests), records every Hub call the shared work
	// of a route and its Portcullis MCP tool makes (rec): the twin and the
	// tool must make the same call with the same arguments.
	callHook func(method string, args ...any)

	index *template.Template
	// people: people.html, parsed by PeopleHandler (the main domain
	// injected: its links into the Hub).
	people *template.Template
	// mySignIn: mysignin.html (the Sign-in page, GET /signin on the
	// people listener), parsed by PeopleHandler like people.html.
	mySignIn *template.Template
	// impStop: impersonation-stop.html (the Stop page, GET
	// /impersonation/stop on the people listener), parsed by
	// PeopleHandler.
	impStop *template.Template
	// confirmPage: confirm.html, parsed on first use (confirm.go).
	confirmOnce sync.Once
	confirmPage *template.Template
	confirmErr  error
}

// Handler returns the full handler chain: proxy secret → 503 for writes
// while standing by → read-only while impersonated → CSRF → routes.
func (s *Server) Handler() (http.Handler, error) {
	if s.NextUI {
		h, err := s.uiHandler(ui.Hub)
		if err != nil {
			return nil, err
		}
		s.uiHub = h
	} else {
		idx, err := template.ParseFS(s.Web, "index.html")
		if err != nil {
			return nil, err
		}
		s.index = idx
	}
	// No-referrer on every answer (G11): the confirmation page's popup
	// lands on https://hub.<d>/?code=…&state=… too.
	return noReferrer(ProxySecret(s.Secret, s.leaderGate(RefuseWhileImpersonated(CSRF(s.hubMux().ServeMux))))), nil
}

// hubMux is the Hub listener's routes, recorded
// (TestHubListenerRegistersFolderRoutes checks the shared-folder, doctor
// and local-network routes are registered exactly once).
func (s *Server) hubMux() *recordingMux {
	mux := s.newMux(s.uiHub)
	mux.HandleFunc("/healthz", s.handleHealthz)
	mux.HandleFunc("/", s.handleIndex)
	mux.HandleFunc("/static/", s.handleStatic)
	// The static UI's runtime values (contract §5.1; both listeners).
	mux.HandleFunc("GET /api/session", s.handleSession)

	mux.HandleFunc("/api/templates", s.handleTemplates)
	mux.HandleFunc("/api/templates/enable", s.handleEnable)
	mux.HandleFunc("/api/templates/disable", s.handleDisable)
	mux.HandleFunc("/api/templates/status/", s.handleTemplateStatus)
	mux.HandleFunc("/api/templates/logs/", s.handleTemplateLogs)
	mux.HandleFunc("/api/templates/compose/", s.handleTemplateCompose)
	mux.HandleFunc("/api/templates/exec/", s.handleTemplateExec)
	mux.HandleFunc("/api/templates/restart/", s.handleTemplateRestart)
	mux.HandleFunc("/api/templates/lastop/", s.handleTemplateLastOp)
	// Catalog assets (contract §11.7; Hub listener only).
	s.registerCatalog(mux)
	mux.HandleFunc("/api/sources", s.handleSources)
	mux.HandleFunc("/api/sources/add", s.handleAddSource)
	mux.HandleFunc("/api/sources/remove", s.handleRemoveSource)
	mux.HandleFunc("/api/sources/sync", s.handleSyncSources)
	mux.HandleFunc("/api/status", s.handleStatus)
	mux.HandleFunc("/api/drift", s.handleDrift)
	mux.HandleFunc("/api/drift/resolve", s.handleDriftResolve)
	mux.HandleFunc("GET /api/portal/apps", s.handlePortalApps)
	// The container engine (contract §11; Hub listener only).
	mux.HandleFunc("GET /api/runtime", s.handleRuntime)
	s.registerDirectory(mux)
	// The Audit page's read (contract §15.11; Hub listener only).
	mux.HandleFunc("GET /api/audit", s.handleAuditPage)
	// Hub listener only (never people, contract §11.7).
	s.registerDomains(mux)
	s.registerInstances(mux)
	s.registerSettings(mux)
	s.registerFolders(mux)
	s.registerDoctor(mux)
	// Usage (contract §11.11; Hub listener only).
	s.registerUsage(mux)
	// Live (contract §11.13; Hub listener only).
	s.registerLive(mux)
	s.registerAI(mux)
	s.registerSignIn(mux)
	// Signing in as someone else: the list and the switch (§8.1).
	s.registerImpersonationAdmin(mux)
	// Confirmations of admin tools (contract §15.6, G12): the same two
	// routes as the people listener's, for this listener's confirmations.
	s.registerConfirm(mux)
	// VPN admin (contract §11; Hub listener only).
	s.registerVPN(mux)
	s.registerServers(mux)
	// Instance availability (§20.6; Kubernetes only).
	s.registerAvailability(mux)
	// The HA page (§20.1; Kubernetes only, read-only).
	s.registerHA(mux)
	s.registerDBUpgrade(mux)
	s.registerUpdates(mux)
	// Settings → Mail and the admin mail routes (§19.9; Hub listener only).
	s.registerMailAdmin(mux)
	s.registerMailProvider(mux)
	// SSH access (contract §18; Hub listener only).
	s.registerSSHAdmin(mux)
	return mux
}

// PeopleHandler is the people listener (contract §5.1, people.<domain>,
// any signed-in user): the same chain as Handler (proxy secret → CSRF),
// but only /healthz, the people page and the directory API. No app,
// policy, drift, compose, settings, sources or template routes.
func (s *Server) PeopleHandler() (http.Handler, error) {
	if s.NextUI {
		h, err := s.uiHandler(ui.People)
		if err != nil {
			return nil, err
		}
		s.uiPeople = h
		vh, err := s.uiHandler(ui.VPN)
		if err != nil {
			return nil, err
		}
		s.uiVPN = vh
		mux := s.peopleMux()
		return noReferrer(ProxySecret(s.Secret, s.leaderGate(RefuseWhileImpersonated(CSRF(markPeople(mux.ServeMux)))))), nil
	}
	pp, err := template.ParseFS(s.Web, "people.html")
	if err != nil {
		return nil, err
	}
	s.people = pp
	ms, err := template.ParseFS(s.Web, "mysignin.html")
	if err != nil {
		return nil, err
	}
	s.mySignIn = ms
	is, err := template.ParseFS(s.Web, "impersonation-stop.html")
	if err != nil {
		return nil, err
	}
	s.impStop = is
	mux := s.peopleMux()
	return noReferrer(ProxySecret(s.Secret, s.leaderGate(RefuseWhileImpersonated(CSRF(markPeople(mux.ServeMux)))))), nil
}

// noReferrer sets Referrer-Policy: no-referrer on every answer of the
// people and Hub listeners (C-M6, G11): the fresh-auth popup's callback
// (?code=…&state=…) never reaches a Referer header or another host's
// access log.
func noReferrer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

// peopleMux is the people listener's routes, recorded
// (TestPeopleListenerHasNoAppRoutes compares them with the allowlist).
func (s *Server) peopleMux() *recordingMux {
	mux := s.newMux(s.uiPeople)
	mux.HandleFunc("/healthz", s.handleHealthz)
	mux.HandleFunc("/", s.handlePeoplePage)
	mux.HandleFunc("/static/", s.handlePeopleStatic)
	mux.HandleFunc("GET /api/session", s.handleSession)
	s.registerDirectory(mux)
	s.registerPeopleApps(mux)
	// A group page's Mail list (contract §19.9, Next.js UI Plan 9c):
	// administrators only; the GET answers the lists' view only.
	s.registerGroupMailList(mux)
	// The VPN page and People → person's VPN devices (contract §5.1,
	// §9.7): people listener only.
	s.registerVPNPeople(mux)
	if s.NextUI {
		// The VPN export under /vpn/ (it replaces GET /vpn/{$} and
		// /vpn/assets/{file}); an unregistered /vpn/api/ path is the
		// API's JSON 404, never the page.
		vpnApp := s.uiVPN
		if vpnApp == nil { // a route listing only (tests): never served
			vpnApp = http.NotFoundHandler()
		}
		mux.patterns = append(mux.patterns, "/vpn/")
		mux.ServeMux.Handle("/vpn/", http.StripPrefix("/vpn", vpnApp))
		// Not ServeMux's own slash redirect (a cacheable 301): the query
		// may be a fresh sign-in's code (as ui.HandlerFS's redirects).
		mux.HandleFunc("GET /vpn", func(w http.ResponseWriter, r *http.Request) {
			to := "/vpn/"
			if r.URL.RawQuery != "" {
				to += "?" + r.URL.RawQuery
			}
			w.Header().Set("Cache-Control", "no-store")
			http.Redirect(w, r, to, http.StatusPermanentRedirect)
		})
	}
	// Recorded in both modes (TestVPNOffVPNSurface: what is mounted under
	// /vpn/), but not through HandleFunc: the fallback is not a route it
	// should find. /api/ (newMux) stays unrecorded: it is the catch-all of
	// the whole API, like no other entry of the route lists, which are the
	// routes (api/openapi.yaml covers each).
	mux.patterns = append(mux.patterns, "/vpn/api/")
	mux.ServeMux.HandleFunc("/vpn/api/", mux.apiFallback)
	// SSH access on people.<d> (contract §18, spec §9.11).
	s.registerSSHPeople(mux)
	return mux
}

// nextUIPages are the old UI's page routes (html/template pages and
// their assets) that NextUI drops: the Next export at "/" replaces them.
// GET /confirm/{id} is not one: with NextUI it is the redirect to the
// export's /confirm/?id=<id> (registerConfirm).
var nextUIPages = map[string]bool{
	"/": true, "/static/": true, "GET /signin": true,
	"GET /impersonation/stop": true, "GET /vpn/{$}": true, "GET /vpn/assets/{file}": true,
}

// newMux is a listener's recordingMux: with NextUI, app (the listener's
// Next export) answers "/" and the old pages (nextUIPages) are never
// registered.
func (s *Server) newMux(app http.Handler) *recordingMux {
	mux := &recordingMux{ServeMux: http.NewServeMux()}
	if s.NextUI {
		mux.skip = nextUIPages
		mux.patterns = append(mux.patterns, "/")
		if app == nil { // a route listing only (tests): never served
			app = http.NotFoundHandler()
		}
		mux.ServeMux.Handle("/", app)
	}
	// What no route takes under /api/ gets the API's JSON answer, never
	// the page or the export's 404 (the client takes HTML as a lost
	// session).
	mux.ServeMux.HandleFunc("/api/", mux.apiFallback)
	return mux
}

// apiFallback answers an /api/ (or /vpn/api/) request no route takes:
// {"error"} with 405 and Allow when the path has routes for other methods,
// else 404. It calls no route's handler; like every route, it is behind
// the listener's middleware chain.
func (m *recordingMux) apiFallback(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	// An empty pattern is ServeMux's own answer (404, or 405 with its
	// sorted Allow, HEAD listed with GET), so it is safe to run.
	if h, pattern := m.routed.Handler(r); pattern == "" {
		probe := statusProbe{header: http.Header{}}
		h.ServeHTTP(&probe, r)
		if probe.code == http.StatusMethodNotAllowed {
			w.Header().Set("Allow", probe.header.Get("Allow"))
			writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
	}
	writeJSONError(w, http.StatusNotFound, "not found")
}

// statusProbe keeps an answer's status and headers and drops its body.
type statusProbe struct {
	header http.Header
	code   int
}

func (p *statusProbe) Header() http.Header         { return p.header }
func (p *statusProbe) WriteHeader(code int)        { p.code = code }
func (p *statusProbe) Write(b []byte) (int, error) { return len(b), nil }

// uiHandler is app's Next export handler (s.uiFS, else the embed): the
// people pages' Stop sign-out form and the Hub pages' Sign out (not the
// Hub's confirm/) may go to https://auth.<d> and https://<d>
// (impStopOrigins).
func (s *Server) uiHandler(app ui.App) (http.Handler, error) {
	opts := ui.Options{SignOutOrigins: s.impStopOrigins}
	if s.uiFS != nil {
		return ui.HandlerFS(s.uiFS, app, opts)
	}
	return ui.Handler(app, opts)
}

// routeMux is what route registration needs (a *http.ServeMux, or a
// recordingMux around one).
type routeMux interface {
	HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request))
}

// recordingMux is a ServeMux that records every pattern registered.
type recordingMux struct {
	*http.ServeMux
	patterns []string
	// skip: patterns never registered (NextUI's old pages).
	skip map[string]bool
	// routed holds the patterns registered through HandleFunc except the
	// "/" catch-all, so apiFallback can ask which methods a path has.
	routed http.ServeMux
}

func (m *recordingMux) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	if m.skip[pattern] {
		return
	}
	m.patterns = append(m.patterns, pattern)
	m.ServeMux.HandleFunc(pattern, handler)
	if pattern != "/" {
		m.routed.HandleFunc(pattern, handler)
	}
}

// ── helpers ──────────────────────────────────────────────

// rec reports a Hub call to callHook (tests; nil = nothing).
func (s *Server) rec(method string, args ...any) {
	if s.callHook != nil {
		s.callHook(method, args...)
	}
}

func writeJSON(w http.ResponseWriter, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

// writeErr maps hub errors to HTTP statuses; def is used for plain errors.
// A failed lifecycle operation (*hub.OpError) is answered as JSON
// {error, op, output, hint, hint_action (only when set), rolled_back}:
// compose's output is the cause.
// A refusal that names its field (*hub.FieldError) is JSON {error, field,
// code}; every other refusal is plain text.
func writeErr(w http.ResponseWriter, err error, def int) {
	code := errStatus(err, def)
	// The refusal headers on every answer below, JSON or text.
	setErrorHeaders(w, err)
	if rec := opRecordOf(err); rec != nil {
		writeRecordErr(w, code, rec)
		return
	}
	var oe *hub.OpError
	if errors.As(err, &oe) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(code)
		body := map[string]interface{}{
			"error":       oe.Record.Error,
			"op":          oe.Record.Op,
			"output":      oe.Record.Output,
			"hint":        oe.Record.Hint,
			"rolled_back": oe.Record.RolledBack,
		}
		if oe.Record.HintAction != "" {
			body["hint_action"] = oe.Record.HintAction
		}
		json.NewEncoder(w).Encode(body)
		return
	}
	// The engine guard's refusal: its own message, without the client's
	// request decoration ("error during connect: Get …").
	var refused *docker.RefusedError
	if errors.As(err, &refused) {
		http.Error(w, clipMessage(refused.Message(), 2000), code)
		return
	}
	// A refusal naming what it concerns (contract §11.9, §13.12): JSON
	// {error, field, code}, its error the text plain refusals answer.
	var fe *hub.FieldError
	if errors.As(err, &fe) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		writeJSONStatus(w, code, map[string]string{
			"error": clipMessage(err.Error(), 2000),
			"field": fe.Field,
			"code":  fe.Code,
		})
		return
	}
	// Errors that went through an op record were redacted, then clipped
	// (finishOp); anything else is clipped here for display (nothing in it
	// is redacted, so clipping can't let a redaction slip).
	http.Error(w, clipMessage(err.Error(), 2000), code)
}

// recordError is a refusal that answers an op record as its body: a
// Stop refused (409 with the current record, contract §11.7 "Stop").
type recordError struct {
	err error
	rec *hub.OpRecord
}

func (e *recordError) Error() string { return e.err.Error() }
func (e *recordError) Unwrap() error { return e.err }

// opRecordOf is the op record a refusal answers as its JSON body (nil:
// none): a busy instance's running record (*hub.BusyError, contract §11.7
// "One operation per instance"; a lock held by work with no record stays
// the plain-text busy refusal) or a refused Stop's (recordError).
func opRecordOf(err error) *hub.OpRecord {
	var re *recordError
	if errors.As(err, &re) && re.rec != nil {
		return re.rec
	}
	var be *hub.BusyError
	if errors.As(err, &be) && be.Record != nil {
		return be.Record
	}
	return nil
}

// writeRecordErr answers code with rec (redacted when it was written) as
// JSON.
func writeRecordErr(w http.ResponseWriter, code int, rec *hub.OpRecord) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	writeJSONStatus(w, code, rec)
}

// errStatus is the HTTP status writeErr answers for err: a StatusError's,
// 409 for ErrBusy, 503 for the engine guard's refusal (contract §6), else
// def.
func errStatus(err error, def int) int {
	var se *hub.StatusError
	var busy hub.ErrBusy
	switch {
	case errors.Is(err, docker.ErrEngineRefused), errors.Is(err, kube.ErrClusterUnverified):
		return http.StatusServiceUnavailable
	case errors.As(err, &se):
		return se.Status
	case errors.As(err, &busy):
		return http.StatusConflict
	}
	var hs interface{ HTTPStatus() int }
	if errors.As(err, &hs) {
		return hs.HTTPStatus() // a worker's agent or the path to it
	}
	return def
}

// clipMessage shortens s to at most n bytes on a rune boundary.
func clipMessage(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n] + "…"
}

// decodeJSON decodes a size-limited JSON body, writing a 400 on error.
func decodeJSON(w http.ResponseWriter, r *http.Request, v interface{}) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		http.Error(w, "invalid JSON body: "+err.Error(), http.StatusBadRequest)
		return false
	}
	return true
}

func methodIs(w http.ResponseWriter, r *http.Request, m string) bool {
	if r.Method != m {
		http.Error(w, m+" only", http.StatusMethodNotAllowed)
		return false
	}
	return true
}

// appID extracts and validates the {id} suffix of prefix-routed paths.
func appID(w http.ResponseWriter, r *http.Request, prefix string) (string, bool) {
	id := strings.TrimPrefix(r.URL.Path, prefix)
	if !templates.ValidID(id) {
		http.NotFound(w, r)
		return "", false
	}
	return id, true
}

// ── pages ────────────────────────────────────────────────

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "GET only", http.StatusMethodNotAllowed)
		return
	}
	// {"leading": bool} (contract §20.5): 200 while leading, 503 while
	// standing by (core Task 33b review M2): it is the Hub's readiness, and
	// a Hub whose Lease renewals lapsed keeps listening but answers every
	// write 503: it leaves svc/hub's endpoints until it leads again (no
	// liveness probe reads it: a standby isn't restarted).
	w.Header().Set("Cache-Control", "no-store")
	lead := s.leading()
	code := http.StatusOK
	if !lead {
		code = http.StatusServiceUnavailable
	}
	writeJSONStatus(w, code, map[string]bool{"leading": lead})
}

func (s *Server) handleIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	// The page values (pageValues: html/template escapes them).
	v := s.pageValues(r)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if err := s.index.Execute(w, map[string]interface{}{
		"Domain":         v.Domain,
		"PeopleURL":      v.PeopleURL,
		"HubURL":         v.HubURL,
		"PortalName":     v.PortalName,
		"User":           v.User,
		"BootstrapAdmin": v.BootstrapAdmin,
	}); err != nil {
		log.Printf("render index: %v", err)
	}
}

// handlePeoplePage serves people.html with the main domain injected (its
// links into the Hub: https://hub.<domain>/, and the shared navigation)
// and the harness's HubURL / PeopleURL overrides; the page asks the API
// who the caller is.
func (s *Server) handlePeoplePage(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	if s.people == nil {
		http.NotFound(w, r)
		return
	}
	v := s.pageValues(r)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	if err := s.people.Execute(w, map[string]any{"Domain": v.Domain, "HubURL": v.HubURL, "PeopleURL": v.PeopleURL}); err != nil {
		log.Printf("render people page: %v", err)
	}
}

// peopleStatic are the assets people.html and the confirmation page
// load, plus the logo and favicon set: the people listener serves these
// only (never the Hub's index.html or settings.js).
var peopleStatic = map[string]bool{"directory.js": true, "impersonation.js": true, "directory.css": true, "myapps.js": true, "myai.js": true, "mysignin.js": true, "myssh.js": true, "confirm.js": true, "freshauth.js": true, "freshauth-callback.js": true,
	"favicon.svg": true, "favicon.ico": true, "apple-touch-icon.png": true, "icon-192.png": true, "icon-512.png": true, "maskable-512.png": true, "site.webmanifest": true, "mark.svg": true}

// handlePeopleStatic serves only peopleStatic on the people listener.
func (s *Server) handlePeopleStatic(w http.ResponseWriter, r *http.Request) {
	if !peopleStatic[strings.TrimPrefix(r.URL.Path, "/static/")] {
		http.NotFound(w, r)
		return
	}
	s.handleStatic(w, r)
}

func (s *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/static/")
	data, err := fs.ReadFile(s.Web, path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	switch {
	case strings.HasSuffix(path, ".css"):
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
	case strings.HasSuffix(path, ".js"):
		w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	case strings.HasSuffix(path, ".svg"):
		w.Header().Set("Content-Type", "image/svg+xml")
	case strings.HasSuffix(path, ".png"):
		w.Header().Set("Content-Type", "image/png")
	case strings.HasSuffix(path, ".ico"):
		w.Header().Set("Content-Type", "image/x-icon")
	case strings.HasSuffix(path, ".webmanifest"):
		w.Header().Set("Content-Type", "application/manifest+json")
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-cache")
	w.Write(data)
}

// ── catalog & lifecycle ──────────────────────────────────

func (s *Server) handleTemplates(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodGet) {
		return
	}
	writeJSON(w, s.Hub.Templates())
}

// templateIDBody is POST /api/templates/enable's and /disable's body.
type templateIDBody struct {
	ID string `json:"id"`
}

func (s *Server) handleEnable(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodPost) {
		return
	}
	var req templateIDBody
	if !decodeJSON(w, r, &req) {
		return
	}
	op, err := s.enableInstance(requestActor(r), req.ID)
	if err != nil {
		writeErr(w, err, http.StatusBadRequest)
		return
	}
	writeAccepted(w, op)
}

// enableInstance is the enable's work (the route and the Portcullis
// MCP's enable_instance), in the background (202, contract §11.7):
// missing users_<id> / admin_<id> groups are created first, as the admin
// (audited in Users & Groups); audited instance.enable by the Hub (an
// invalid id here).
func (s *Server) enableInstance(a directory.Actor, id string) (*hub.AsyncOp, error) {
	if !templates.ValidID(id) {
		err := &hub.StatusError{Status: http.StatusBadRequest, Err: errors.New("invalid id")}
		s.auditOpAs(a, id, directory.AuditEntry{Action: "instance.enable", Target: id}, err, http.StatusBadRequest)
		return nil, err
	}
	s.rec("StartEnable", id)
	op, err := s.Hub.StartEnable(id, a)
	return op, defaultStatus(err, http.StatusBadRequest)
}

func (s *Server) handleDisable(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodPost) {
		return
	}
	var req templateIDBody
	if !decodeJSON(w, r, &req) {
		return
	}
	op, err := s.disableInstance(requestActor(r), req.ID)
	if err != nil {
		writeErr(w, err, http.StatusBadRequest)
		return
	}
	writeAccepted(w, op)
}

// disableInstance is the disable's work (route and disable_instance), in
// the background (202); audited instance.disable by the Hub (an invalid
// id here).
func (s *Server) disableInstance(a directory.Actor, id string) (*hub.AsyncOp, error) {
	if !templates.ValidID(id) {
		err := &hub.StatusError{Status: http.StatusBadRequest, Err: errors.New("invalid id")}
		s.auditOpAs(a, id, directory.AuditEntry{Action: "instance.disable", Target: id}, err, http.StatusBadRequest)
		return nil, err
	}
	s.rec("StartDisable", id)
	op, err := s.Hub.StartDisable(id, a)
	return op, defaultStatus(err, http.StatusBadRequest)
}

func (s *Server) handleTemplateRestart(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodPost) {
		return
	}
	id, ok := appID(w, r, "/api/templates/restart/")
	if !ok {
		return
	}
	op, err := s.restartInstance(requestActor(r), id)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeAccepted(w, op)
}

// restartInstance is the restart's work (route and restart_instance), in
// the background (202); audited instance.restart by the Hub.
func (s *Server) restartInstance(a directory.Actor, id string) (*hub.AsyncOp, error) {
	s.rec("StartRestart", id)
	op, err := s.Hub.StartRestart(id, a)
	return op, defaultStatus(err, http.StatusInternalServerError)
}

// handleTemplateLastOp returns the app's last lifecycle operation (JSON
// null if none) — also for apps that are not enabled (a failed enable).
func (s *Server) handleTemplateLastOp(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodGet) {
		return
	}
	id, ok := appID(w, r, "/api/templates/lastop/")
	if !ok {
		return
	}
	if s.Hub.Template(id) == nil {
		http.NotFound(w, r)
		return
	}
	writeJSON(w, s.Hub.LastOp(id))
}

// statusView is GET /api/status: the domain and the template, enabled
// and source counts (keys in the order the old map wrote them).
type statusView struct {
	Domain    string `json:"domain"`
	Enabled   int    `json:"enabled"`
	Sources   int    `json:"sources"`
	Templates int    `json:"templates"`
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodGet) {
		return
	}
	nt, ne, ns := s.Hub.Counts()
	writeJSON(w, statusView{Domain: s.Hub.Domain(), Enabled: ne, Sources: ns, Templates: nt})
}

// ── drift ────────────────────────────────────────────────

func (s *Server) handleDrift(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, s.Hub.Drift())
	case http.MethodPost: // re-check now
		writeJSON(w, s.Hub.Reconcile(r.Context()))
	default:
		http.Error(w, "GET or POST only", http.StatusMethodNotAllowed)
	}
}

func (s *Server) handleDriftResolve(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodPost) {
		return
	}
	var req driftResolveBody
	if !decodeJSON(w, r, &req) {
		return
	}
	res, err := s.resolveDrift(requestActor(r), req.ID, req.Action)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, res)
}

// driftResolveBody is POST /api/drift/resolve's body.
type driftResolveBody struct {
	ID     string `json:"id"`
	Action string `json:"action"`
}

// driftResolved is POST /api/drift/resolve's answer (status "ok"; keys
// in the order the old map wrote them).
type driftResolved struct {
	Action string `json:"action"`
	ID     string `json:"id"`
	Status string `json:"status"`
}

// resolveDrift is the drift action's work (route and resolve_drift);
// audited drift.resolve.
func (s *Server) resolveDrift(a directory.Actor, id, action string) (*driftResolved, error) {
	s.rec("ResolveDrift", id, action)
	err := s.Hub.ResolveDrift(id, action)
	if templates.ValidID(id) {
		s.auditOpAs(a, id, directory.AuditEntry{Action: "drift.resolve", Target: id, Detail: clipMessage(action, 64)}, err, http.StatusInternalServerError)
	}
	if err != nil {
		return nil, err
	}
	return &driftResolved{Action: action, ID: id, Status: "ok"}, nil
}

// ── sources ──────────────────────────────────────────────

// handleSources: hub.SourceViews — per source its name, the URL as
// hub.CleanSourceURL (no user info, query or fragment, whatever
// state.yaml holds), a credentials flag, default and its enabled apps;
// never the checkout path.
func (s *Server) handleSources(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodGet) {
		return
	}
	writeJSON(w, s.Hub.SourceViews())
}

// sourceAddBody is POST /api/sources/add's body.
type sourceAddBody struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

// sourceRemoveBody is POST /api/sources/remove's body.
type sourceRemoveBody struct {
	Name string `json:"name"`
}

// sourceChanged is an add's or a removal's answer (route and tool):
// status "added" or "removed".
type sourceChanged struct {
	Name   string `json:"name"`
	Status string `json:"status"`
}

func (s *Server) handleAddSource(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodPost) {
		return
	}
	var req sourceAddBody
	if !decodeJSON(w, r, &req) {
		return
	}
	res, err := s.addSource(requestActor(r), req.Name, req.URL)
	if err != nil {
		writeErr(w, err, http.StatusBadRequest)
		return
	}
	writeJSON(w, res)
}

// addSource is the add's work (route and add_source); audited source.add.
func (s *Server) addSource(a directory.Actor, name, url string) (*sourceChanged, error) {
	if name == "" || url == "" {
		return nil, badArg("name and url required")
	}
	s.rec("AddSource", name, url)
	err := s.Hub.AddSource(name, url)
	s.auditOpAs(a, "", directory.AuditEntry{Action: "source.add", Target: clipMessage(name, 64), Detail: sourceURLDetail(url)}, err, http.StatusBadRequest)
	if err != nil {
		return nil, defaultStatus(err, http.StatusBadRequest)
	}
	return &sourceChanged{Name: name, Status: "added"}, nil
}

func (s *Server) handleRemoveSource(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodPost) {
		return
	}
	var req sourceRemoveBody
	if !decodeJSON(w, r, &req) {
		return
	}
	res, err := s.removeSource(requestActor(r), req.Name)
	if err != nil {
		writeErr(w, err, http.StatusBadRequest)
		return
	}
	writeJSON(w, res)
}

// removeSource is the removal's work (route and remove_source); audited
// source.remove.
func (s *Server) removeSource(a directory.Actor, name string) (*sourceChanged, error) {
	s.rec("RemoveSource", name)
	err := s.Hub.RemoveSource(name)
	s.auditOpAs(a, "", directory.AuditEntry{Action: "source.remove", Target: clipMessage(name, 64)}, err, http.StatusBadRequest)
	if err != nil {
		return nil, defaultStatus(err, http.StatusBadRequest)
	}
	return &sourceChanged{Name: name, Status: "removed"}, nil
}

// sourceSyncView is GET /api/sources/sync: the last sync's status (null
// before any).
type sourceSyncView struct {
	Last *hub.SourceSyncStatus `json:"last"`
}

// sourceSyncResult is POST /api/sources/sync's (and sync_sources'):
// status is always "synced", and last the sync just run (never null).
type sourceSyncResult struct {
	Last   hub.SourceSyncStatus `json:"last"`
	Status string               `json:"status"`
}

// handleSyncSources: GET = the last sync's status (start-up, SIGHUP or
// this endpoint; null before any), POST = sync now.
func (s *Server) handleSyncSources(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		writeJSON(w, sourceSyncView{Last: s.Hub.SourceSync()})
		return
	}
	if !methodIs(w, r, http.MethodPost) {
		return
	}
	res, err := s.syncSources(requestActor(r))
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, res)
}

// syncSources is the sync's work (route and sync_sources); audited
// source.sync.
func (s *Server) syncSources(a directory.Actor) (*sourceSyncResult, error) {
	s.rec("SyncSources")
	err := s.Hub.SyncSources()
	s.auditOpAs(a, "", directory.AuditEntry{Action: "source.sync", Target: "sources"}, err, http.StatusInternalServerError)
	if err != nil {
		return nil, defaultStatus(err, http.StatusInternalServerError)
	}
	last := s.Hub.SourceSync()
	if last == nil { // SyncSources always publishes one
		return nil, &hub.StatusError{Status: http.StatusInternalServerError, Err: errors.New("the sync's status is missing")}
	}
	return &sourceSyncResult{Last: *last, Status: "synced"}, nil
}

// ── settings ─────────────────────────────────────────────

// auditSignIn records a change (or refused change) of an app's sign-in
// mode in the Hub's audit log: switching to the app's own login removes
// Portcullis from in front of it.
func (s *Server) auditSignIn(r *http.Request, id, before, want string, err error) {
	s.auditSignInAs(requestActor(r), id, before, want, err)
}

// auditSignInAs is auditSignIn attributed to a.
func (s *Server) auditSignInAs(a directory.Actor, id, before, want string, err error) {
	e := directory.AuditEntry{
		Action: "app.sign_in",
		Target: id,
		Detail: before + " -> " + want,
		Result: "ok",
	}
	if want == hub.SignInNative {
		e.Detail += " (app's own login only: no Portcullis sign-in)"
	}
	s.auditAs(a, e, err)
}

// auditAs appends e to the Hub's audit log, attributed to a (Actor, Via,
// Client), with Result from err ("refused" for a 4xx StatusError or
// ErrBusy).
func (s *Server) auditAs(a directory.Actor, e directory.AuditEntry, err error) {
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	s.appendAudit(a, e, errStatus(err, http.StatusInternalServerError), err, msg)
}

// auditOp audits a mutation a handler answered (ruling G57, contract
// §9.5): attributed to requestActor(r) — the MCP identity's via / client
// when r carries one —, Result from the status the answer stands for
// (def for a plain error: 4xx refused, 5xx error), the error redacted like
// instance's op records (Hub.RedactErr; "" = not an instance) and clipped.
// Handlers call it after the Hub call returned: never under Hub.mu.
// Details never hold a secret: callers pass names, never values.
func (s *Server) auditOp(r *http.Request, instance string, e directory.AuditEntry, err error, def int) {
	s.auditOpAs(requestActor(r), instance, e, err, def)
}

// auditOpAs is auditOp attributed to a (the shared work of a route and
// its Portcullis MCP tool).
func (s *Server) auditOpAs(a directory.Actor, instance string, e directory.AuditEntry, err error, def int) {
	msg := ""
	if err != nil {
		msg = clipMessage(s.Hub.RedactErr(instance, err), 600)
	}
	s.appendAudit(a, e, errStatus(err, def), err, msg)
}

func (s *Server) appendAudit(a directory.Actor, e directory.AuditEntry, status int, err error, msg string) {
	e.Actor, e.Via, e.Client = a.User, a.Via, a.Client
	e.Detail = a.AuditDetail(e.Detail)
	l := s.Audit
	if l == nil && s.Directory != nil {
		l = s.Directory.Audit
	}
	if l == nil {
		return
	}
	e.Result = "ok"
	if err != nil {
		e.Result, e.Error = "error", msg
		if status < 500 {
			e.Result = "refused"
		}
	}
	if aerr := l.Append(e); aerr != nil {
		log.Printf("audit: %v", aerr)
	}
}

// ── runtime (Engine API) ─────────────────────────────────

func (s *Server) handleTemplateStatus(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodGet) {
		return
	}
	id, ok := appID(w, r, "/api/templates/status/")
	if !ok {
		return
	}
	st, err := s.Hub.Status(r.Context(), id)
	if err != nil {
		writeErr(w, err, http.StatusBadGateway)
		return
	}
	writeJSON(w, st)
}

func (s *Server) handleTemplateLogs(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodGet) {
		return
	}
	id, ok := appID(w, r, "/api/templates/logs/")
	if !ok {
		return
	}
	lines := 200
	if v := r.URL.Query().Get("lines"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil {
			http.Error(w, "lines must be 1-10000", http.StatusBadRequest)
			return
		}
		lines = n
	}
	v, err := s.Hub.LogLines(r.Context(), id, r.URL.Query().Get("service"), lines)
	if err != nil {
		writeErr(w, err, http.StatusBadGateway)
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	writeJSON(w, v)
}

func (s *Server) handleTemplateExec(w http.ResponseWriter, r *http.Request) {
	if !methodIs(w, r, http.MethodPost) {
		return
	}
	id, ok := appID(w, r, "/api/templates/exec/")
	if !ok {
		return
	}
	var req execBody
	if !decodeJSON(w, r, &req) {
		return
	}
	res, err := s.execInstance(r.Context(), requestActor(r), id, req.Service, req.Command)
	if err != nil {
		writeErr(w, err, http.StatusBadGateway)
		return
	}
	writeJSON(w, res)
}

// execBody is POST /api/templates/exec/{id}'s body.
type execBody struct {
	Service string `json:"service"`
	Command string `json:"command"`
}

// execInstance is the exec's work (route and exec); audited
// instance.exec with the service and the exit code only: the command and
// its output may hold anything.
func (s *Server) execInstance(ctx context.Context, a directory.Actor, id, service, command string) (*hub.ExecResult, error) {
	s.rec("Exec", id, service, command)
	res, err := s.Hub.ExecAs(ctx, a, id, service, command)
	detail := "service=" + clipMessage(service, 64)
	if res != nil {
		detail += " exit=" + strconv.Itoa(res.ExitCode)
	}
	s.auditOpAs(a, id, directory.AuditEntry{Action: "instance.exec", Target: id, Detail: detail}, err, http.StatusBadGateway)
	if err != nil {
		return nil, defaultStatus(err, http.StatusBadGateway)
	}
	return res, nil
}

// ── expert mode ──────────────────────────────────────────

// handleTemplateCompose: GET returns the three compose layers (template
// compose.yml and Hub override read-only, the custom override editable);
// PUT {user_override} validates and stores the custom override ("" removes
// it) — it applies on the next restart. Saves are audited
// (app.compose_override), never with the content (it may hold env values).
func (s *Server) handleTemplateCompose(w http.ResponseWriter, r *http.Request) {
	id, ok := appID(w, r, "/api/templates/compose/")
	if !ok {
		return
	}
	switch r.Method {
	case http.MethodGet:
		v, err := s.Hub.ComposeFiles(id)
		if err != nil {
			writeErr(w, err, http.StatusInternalServerError)
			return
		}
		writeJSON(w, v)
	case http.MethodPut:
		var req userOverrideBody
		if !decodeJSON(w, r, &req) {
			return
		}
		if req.UserOverride == nil {
			http.Error(w, "expected {user_override: \"…\"} (the template's compose.yml and the Hub override are read-only)", http.StatusBadRequest)
			return
		}
		res, err := s.saveUserOverride(requestActor(r), id, *req.UserOverride)
		if err != nil {
			writeErr(w, err, http.StatusInternalServerError)
			return
		}
		writeJSON(w, res)
	default:
		http.Error(w, "GET or PUT only", http.StatusMethodNotAllowed)
	}
}

// userOverrideBody is PUT /api/templates/compose/{id}'s body (a missing
// or null user_override is refused, 400).
type userOverrideBody struct {
	UserOverride *string `json:"user_override"`
}

// overrideSaved is the custom override save's answer: status "saved" or
// "removed", and whether the app needs a restart for it.
type overrideSaved struct {
	RestartRequired bool   `json:"restart_required"`
	Status          string `json:"status"`
}

// saveUserOverride is the custom override save's work (route and
// save_custom_override); audited app.compose_override, never with the
// content (it may hold env values).
func (s *Server) saveUserOverride(a directory.Actor, id, content string) (*overrideSaved, error) {
	s.rec("SaveUserOverride", id, content)
	restart, detail, err := s.Hub.SaveUserOverride(id, content)
	if !errors.Is(err, hub.ErrNotFound) {
		s.auditAs(a, directory.AuditEntry{Action: "app.compose_override", Target: id, Detail: detail}, err)
	}
	if err != nil {
		return nil, err
	}
	status := "saved"
	if detail == "removed" {
		status = "removed"
	}
	return &overrideSaved{RestartRequired: restart, Status: status}, nil
}

// defaultStatus gives a plain error (no StatusError, no ErrBusy, no
// OpError) the status its route answers it with, so the Portcullis MCP's
// tool error carries the same status as the HTTP twin.
func defaultStatus(err error, def int) error {
	var se *hub.StatusError
	var busy hub.ErrBusy
	var oe *hub.OpError
	if err == nil || errors.As(err, &se) || errors.As(err, &busy) || errors.As(err, &oe) {
		return err
	}
	return &hub.StatusError{Status: def, Err: err}
}

// sourceURLDetail is a source URL as an audit detail. A URL with a
// scheme and host: scheme://host[:port]/path only — user info, query
// string and fragment dropped (any may carry a token); the path stays (it
// names the repository; a token placed in a path segment would show — the
// residual). Anything else gets a fixed placeholder, never text derived
// from it: "(scp-style source)" for user@host:path, else "(invalid URL)".
// A scheme URL is hub.CleanSourceURL's (GET /api/sources shows the same).
func sourceURLDetail(raw string) string {
	if !strings.Contains(raw, "://") {
		if strings.Contains(raw, "@") && strings.Contains(raw, ":") {
			return "(scp-style source)"
		}
		return "(invalid URL)"
	}
	return clipMessage(hub.CleanSourceURL(raw), 300)
}
