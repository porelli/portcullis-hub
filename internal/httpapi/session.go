package httpapi

import (
	"net/http"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/directory"
)

// GET /api/session (contract §5.1, UI rewrite): the runtime values the
// static Next.js pages get from the Hub instead of Go template data, on
// both listeners. It holds no token or secret of any kind.

// pageValues are the runtime values every page gets: GET /api/session's
// base (the static exports read them from there).
type pageValues struct {
	// Domain is the configured main domain ("" without a Hub).
	Domain string
	// HubURL / PeopleURL are the harness's overrides ("" = derived from
	// Domain: sessionURL).
	HubURL, PeopleURL string
	// PortalName: Server.PortalName, "Portcullis" when unset.
	PortalName string
	// User is X-Forwarded-User as core's group-gate sent it.
	User string
	// BootstrapAdmin: the signed-in user is LLDAP's bootstrap admin
	// (checkTarget refuses it in every group: it can't use the apps it
	// installs).
	BootstrapAdmin bool
}

// pageValues reads r's page values. Core's group-gate passes the LLDAP
// username in X-Forwarded-User (and the email in X-Forwarded-Email); the
// proxy secret guarantees the request came through Traefik.
func (s *Server) pageValues(r *http.Request) pageValues {
	v := pageValues{HubURL: s.HubURL, PeopleURL: s.PeopleURL, PortalName: s.PortalName, User: r.Header.Get("X-Forwarded-User")}
	if s.Hub != nil {
		v.Domain = s.Hub.Domain()
	}
	if v.PortalName == "" {
		v.PortalName = "Portcullis"
	}
	v.BootstrapAdmin = strings.EqualFold(v.User, directory.CoreAdmin)
	return v
}

// sessionURL is override, else https://<sub>.<domain>/: the hub_url and
// people_url the UI's links between the sites are built from.
func sessionURL(override, sub, domain string) string {
	if override != "" {
		return override
	}
	return "https://" + sub + "." + domain + "/"
}

// sessionView is GET /api/session's body.
type sessionView struct {
	Listener       string                `json:"listener"` // "hub" | "people"
	Domain         string                `json:"domain"`
	HubURL         string                `json:"hub_url"`
	PeopleURL      string                `json:"people_url"`
	PortalName     string                `json:"portal_name"`
	User           string                `json:"user"`
	Email          string                `json:"email"`
	IsAdmin        bool                  `json:"is_admin"`
	BootstrapAdmin bool                  `json:"bootstrap_admin"`
	Roles          *sessionRoles         `json:"roles"`
	Impersonation  *sessionImpersonation `json:"impersonation"`
	// FreshAuth is nil while Impersonation is set: no fresh sign-in
	// starts while signed in as someone else (the Hub refuses its proof).
	FreshAuth *sessionFreshAuth `json:"fresh_auth"`
	TimeZone  string            `json:"time_zone"` // TZ value when valid, else "UTC"
	// MetricsURL: Grafana's usage dashboard on metrics.<domain> (the Hub
	// listener only; "" on people or without a domain).
	MetricsURL string `json:"metrics_url"`
}

// sessionRoles: what the people nav draws (a hint; every route still
// checks). On people, the caller's own GET /api/directory/me admin and
// perms (the same Caller); on the Hub, an administrator's (core's
// group-gate admits admins only); no Directory: none.
type sessionRoles struct {
	Admin bool     `json:"admin"`
	Perms []string `json:"perms"` // perms(c): sorted; an admin holds all five
}

// sessionImpersonationOf is the impersonation of user's request (nil:
// none). A request that carries the header or an impersonation token with
// no running record (ended, expired, switched off) is still impersonating
// (RefuseWhileImpersonated refuses its writes): an ended one, with no
// administrator or reason, so the page keeps its writes off (fail closed).
func (s *Server) sessionImpersonationOf(r *http.Request, user string) *sessionImpersonation {
	if s.Hub != nil {
		if iv := s.Hub.ImpersonationOf(strings.ToLower(user), r.Header.Get(ImpersonationHeader)); iv != nil {
			return &sessionImpersonation{Admin: iv.Admin, Target: iv.Person, StartedAt: iv.Started.UTC().Format(time.RFC3339),
				ExpiresAt: iv.Until.UTC().Format(time.RFC3339), Reason: iv.Reason}
		}
	}
	// An ended one has no start either (started_at ""): the banner shows no "since".
	if impersonatedRequest(r) {
		return &sessionImpersonation{Target: user, ExpiresAt: time.Now().UTC().Format(time.RFC3339)}
	}
	return nil
}

// sessionImpersonation is the impersonation of this browser
// (Hub.ImpersonationOf, as GET /api/me/impersonation): never its id.
type sessionImpersonation struct {
	Admin  string `json:"admin"`
	Target string `json:"target"`
	// StartedAt is the running record's start, RFC 3339 UTC; "" for an
	// ended impersonation (no record left).
	StartedAt string `json:"started_at"`
	ExpiresAt string `json:"expires_at"` // RFC 3339, UTC
	// Reason is the administrator's reason, as text (as GET
	// /api/me/impersonation's).
	Reason string `json:"reason"`
}

// sessionFreshAuth is the listener's fresh-auth client: only the static
// values the UI's fresh sign-in (ui/packages/ui/src/freshauth) starts the
// popup with (its state, nonce and PKCE verifier are made in the browser
// per flow).
type sessionFreshAuth struct {
	AuthorizeURL string `json:"authorize_url"`
	ClientID     string `json:"client_id"`
	RedirectURI  string `json:"redirect_uri"`
}

// handleSession: GET /api/session → 200 sessionView, no-store; no caller
// 401. is_admin is true on the Hub listener (admins only: core's
// group-gate; index.html's navigation says admin: true) and GET
// /api/directory/me's admin on people (an unavailable directory: 503,
// generically).
func (s *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	pv := s.pageValues(r)
	if pv.User == "" {
		http.Error(w, "no signed-in user (X-Forwarded-User)", http.StatusUnauthorized)
		return
	}
	v := sessionView{Listener: "hub", Domain: pv.Domain,
		HubURL: sessionURL(pv.HubURL, "hub", pv.Domain), PeopleURL: sessionURL(pv.PeopleURL, "people", pv.Domain),
		PortalName: pv.PortalName, User: pv.User, Email: r.Header.Get("X-Forwarded-Email"),
		IsAdmin: true, BootstrapAdmin: pv.BootstrapAdmin, TimeZone: s.timeZone(),
		Roles: &sessionRoles{Admin: true, Perms: perms(&directory.Caller{Admin: true})}}
	if pv.Domain != "" {
		v.MetricsURL = "https://metrics." + pv.Domain + "/d/portcullis-usage"
	}
	if isPeople(r) {
		v.Listener, v.IsAdmin, v.MetricsURL = "people", false, ""
		v.Roles = &sessionRoles{Admin: false, Perms: []string{}}
		if s.Directory != nil {
			c, ok := s.caller(w, r)
			if !ok {
				return
			}
			v.IsAdmin = c.Admin
			v.Roles = &sessionRoles{Admin: c.Admin, Perms: perms(c)}
		}
	}
	v.Impersonation = s.sessionImpersonationOf(r, pv.User)
	if s.Hub != nil {
		if fa := s.Hub.FreshAuthInfoFor(listenerOf(r)); fa != nil && v.Impersonation == nil {
			v.FreshAuth = &sessionFreshAuth{AuthorizeURL: fa.AuthorizeURL, ClientID: fa.ClientID, RedirectURI: fa.RedirectURI}
		}
	}
	noStore(w)
	writeJSON(w, v)
}

// timeZone returns the Hub's time zone: TZ (a leading ':' stripped, the
// POSIX form Go's own initLocal accepts) when time.LoadLocation accepts it,
// otherwise "UTC". "Local" is "UTC" too: it names no zone a browser can use.
func (s *Server) timeZone() string {
	if s.Hub == nil {
		return "UTC"
	}
	tz := strings.TrimPrefix(s.Hub.TimeZone(), ":")
	if tz == "" || tz == "Local" {
		return "UTC"
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return "UTC"
	}
	return tz
}
