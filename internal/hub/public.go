package hub

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"

	"github.com/portcullis/hub/internal/policy"
	"github.com/portcullis/hub/internal/templates"
)

// Public path exceptions (auth.public_access): the Hub, not the template,
// generates the public router, because only the Hub knows whether the
// exception is on, which shares are listed and which TLS tier the host
// gets. A template can't ship a router that skips forward-auth.

// credentialHeaders are always deleted on the public router (the app's
// share endpoints work without them: e.g. Nextcloud's public WebDAV only
// uses Basic auth optionally, browsers use the share session).
var credentialHeaders = []string{"Authorization", "Proxy-Authorization"}

// PublicGuardMiddleware is core's forwardAuth (group-gate /public-guard):
// it allows only the paths published in the policy file's public_paths
// and refuses requests carrying any credential the app accepts. It runs
// first, so it sees Authorization before the strip middleware removes it.
const PublicGuardMiddleware = "portcullis-public-guard@docker"

// publicEntry is what core's public guard enforces for the app (published
// entries keep {token}).
func publicEntry(m *templates.Manifest, published []string) *policy.PublicEntry {
	pa := m.Auth.PublicAccess
	e := &policy.PublicEntry{
		TokenPattern:      pa.TokenPattern,
		StaticExtensions:  pa.Extensions(),
		CredentialHeaders: append(append([]string(nil), credentialHeaders...), pa.CredentialHeaders...),
		CredentialCookies: append([]string{}, pa.CredentialCookies...),
		CredentialQuery:   append([]string{}, pa.CredentialQuery...),
	}
	for _, gp := range templates.GuardPaths(published) {
		e.Paths = append(e.Paths, policy.PublicPath{Path: gp[0], Match: gp[1]})
	}
	if !pa.HasTokenPaths() {
		e.TokenPattern = ""
	}
	return e
}

// coreIdentityHeaders are always deleted from requests on the public
// router: it has no forward-auth, so nothing else removes client-supplied
// copies. They are core's forward-auth authResponseHeaders and Remote-*;
// the template's auth.identity_headers are added (required for
// header-auth), and credentialHeaders. X-Forwarded-Impersonator and
// X-Forwarded-Impersonation (sign-in part 3, contract §5) are group-gate's
// impersonation headers: the Hub's read-only rule and apps trust them.
var coreIdentityHeaders = []string{
	"Remote-Email", "Remote-Groups", "Remote-Name", "Remote-User",
	"X-Auth-Request-Access-Token", "X-Auth-Request-Email", "X-Auth-Request-Groups",
	"X-Auth-Request-Preferred-Username", "X-Auth-Request-User",
	"X-Forwarded-Access-Token", "X-Forwarded-Email", "X-Forwarded-Groups",
	"X-Forwarded-Impersonation", "X-Forwarded-Impersonator",
	"X-Forwarded-Preferred-Username", "X-Forwarded-User",
}

// publicStripHeaders returns the headers deleted on an app's public router,
// each also in its underscore form (X_Forwarded_User): some servers read
// "_" as "-". Core's entrypoints also delete such aliases
// (aliasHeadersStrategy=delete); this does not rely on it.
func publicStripHeaders(m *templates.Manifest) []string {
	set := map[string]bool{}
	hs := append(append([]string(nil), coreIdentityHeaders...), m.Auth.IdentityHeaders...)
	// Credentials the app would log a user in with: a stolen password or
	// API key must not get past the gateway's hardware-key requirement on
	// the public paths.
	hs = append(hs, credentialHeaders...)
	if pa := m.Auth.PublicAccess; pa != nil {
		hs = append(hs, pa.CredentialHeaders...)
	}
	// Every declared header delivery (P14), whatever the instance's
	// settings: group-gate never runs on the public router, so a client's
	// copy would reach the backend as if group-gate had sent it.
	hs = append(hs, headerNames(m)...)
	for _, h := range hs {
		set[http.CanonicalHeaderKey(h)] = true
		set[strings.ReplaceAll(http.CanonicalHeaderKey(h), "-", "_")] = true
	}
	out := make([]string, 0, len(set))
	for h := range set {
		out = append(out, h)
	}
	sort.Strings(out)
	return out
}

// PublicRouterName is the Traefik router the Hub adds for an app's public
// paths; PublicStripMiddleware the header-stripping middleware it uses.
func PublicRouterName(id string) string { return templates.ReservedPrefix + id }

// PublicStripMiddleware names the app's identity-header strip middleware.
func PublicStripMiddleware(id string) string { return templates.ReservedPrefix + "strip-" + id }

// publicState is an app's effective public exception.
type publicState struct {
	Declared bool
	Enabled  bool // the toggle (admin choice, else template default)
	Explicit bool // the admin chose
	Mode     string
	Tokens   []string // listed tokens valid for the template
	// InvalidTokens are stored tokens the template no longer accepts.
	InvalidTokens []string
	// Blocked explains why a stored choice opens nothing.
	Blocked string
	// Routed are the literal prefixes of the public router, Published the
	// same with {token} kept. Empty: no public router.
	Routed, Published []string
}

// Active reports whether a public router is generated.
func (p publicState) Active() bool { return len(p.Routed) > 0 }

// publicLocked computes an app's public exception from its manifest, the
// plan and state. Caller must hold mu.
func (h *Hub) publicLocked(t *templates.Template, plan *templates.PublicPlan) publicState {
	pa := t.Manifest.Auth.PublicAccess
	if pa == nil {
		return publicState{}
	}
	ps := publicState{Declared: true, Enabled: pa.EnabledByDefault, Mode: pa.Mode()}
	if on, ok := h.st.PublicAccess[t.ID]; ok {
		ps.Enabled, ps.Explicit = on, true
	}
	// Fail closed: a stored choice the template no longer supports opens
	// nothing (never a wider mode) until an admin confirms a mode.
	if m, ok := h.st.PublicMode[t.ID]; ok {
		ps.Mode = m
		switch {
		case m == templates.ModeListed && !pa.HasTokenPaths():
			ps.Blocked = "public exception disabled: the template no longer supports per-share listing; confirm a mode"
		case m != templates.ModeListed && m != templates.ModeAll:
			ps.Blocked = fmt.Sprintf("public exception disabled: stored mode %q is unknown; confirm a mode", m)
		}
	}
	// Listed tokens the template's token_pattern no longer accepts are not
	// routed (narrower is safe) and are shown in the settings.
	for _, tok := range h.st.PublicTokens[t.ID] {
		if got, err := templates.ExtractToken(pa, tok); err == nil && got == tok {
			ps.Tokens = append(ps.Tokens, tok)
		} else {
			ps.InvalidTokens = append(ps.InvalidTokens, tok)
		}
	}
	if ps.Enabled && plan != nil && ps.Blocked == "" {
		tokens := ps.Tokens
		if ps.Mode != templates.ModeListed {
			tokens = nil
		}
		ps.Routed, ps.Published = plan.Effective(ps.Mode, tokens)
	}
	return ps
}

// publicLabels renders the public router and its strip middleware as
// override label lines (4-space indented under the service's labels).
func publicLabels(id string, m *templates.Manifest, plan *templates.PublicPlan, routed []string, tier, entrypoints, allow string) ([]string, error) {
	rule := plan.Rule(routed, m.Auth.PublicAccess)
	// Self-check: the router must stay inside the hosts the Hub knows.
	if _, err := templates.ParseRule(rule); err != nil {
		return nil, fmt.Errorf("public router rule: %w", err)
	}
	q := func(s string) string {
		var b strings.Builder
		enc := json.NewEncoder(&b)
		enc.SetEscapeHTML(false)
		enc.Encode(s) // JSON string == YAML double-quoted scalar
		return strings.TrimSpace(b.String())
	}
	r, mw := "traefik.http.routers."+PublicRouterName(id), PublicStripMiddleware(id)
	// A VPN-only instance's public router: core's VPN public guard.
	guard := PublicGuardMiddleware
	if allow != "" {
		guard = PublicGuardVPNMiddleware
	}
	// The static-file regexps end in "$": write compose's escaped "$$" so
	// it is never read as interpolation (prefixes can't contain "$").
	lines := []string{
		r + ".rule: " + q(strings.ReplaceAll(rule, "$`)", "$$`)")),
		r + ".entrypoints: " + entrypoints,
		r + `.tls: "true"`,
		r + ".tls.options: " + tier,
		r + fmt.Sprintf(`.priority: "%d"`, plan.Priority),
		r + ".middlewares: " + vpnFirst(allow, guard+","+mw+"@docker,rate-limit@file,security-headers@file"),
	}
	if plan.TraefikService != "" {
		lines = append(lines, r+".service: "+q(plan.TraefikService))
	}
	for _, hdr := range publicStripHeaders(m) {
		lines = append(lines, "traefik.http.middlewares."+mw+".headers.customrequestheaders."+hdr+`: ""`)
	}
	return lines, nil
}

// vpnFirst prepends a VPN-only instance's allowlist (allow, "" = none) to
// chain.
func vpnFirst(allow, chain string) string {
	if allow == "" {
		return chain
	}
	return allow + "," + chain
}

// PublicAccessView is the settings payload for auth.public_access.
type PublicAccessView struct {
	Description       string                 `json:"description"`
	Paths             []templates.PublicPath `json:"paths"`
	EnabledByDefault  bool                   `json:"enabled_by_default"`
	DefaultMode       string                 `json:"default_mode"`
	TokenPattern      string                 `json:"token_pattern,omitempty"`
	CredentialCookies []string               `json:"credential_cookies,omitempty"`
	CredentialQuery   []string               `json:"credential_query,omitempty"`
	ListedPossible    bool                   `json:"listed_possible"`
	MaxTokens         int                    `json:"max_tokens"`
	Enabled           bool                   `json:"enabled"`
	Explicit          bool                   `json:"explicit"`
	Mode              string                 `json:"mode"`
	Tokens            []string               `json:"tokens"`
	Active            bool                   `json:"active"`
	Published         []string               `json:"published"`
	Method            string                 `json:"method"`
	Subdomains        []string               `json:"subdomains"`
	// PolicyTier is the instance tier: the TLS tier the sign-in template alone
	// gives; TierWhenActive is the instance tier: what all of the app's routers
	// get while the public router exists.
	PolicyTier     string `json:"policy_tier"`
	TierWhenActive string `json:"tier_when_active"`
	// UngatedRouters have no group-gate: with the tier downgraded, nothing
	// checks a client cert on their requests (native-OIDC: only at login).
	UngatedRouters []string `json:"ungated_routers"`
	InvalidTokens  []string `json:"invalid_tokens,omitempty"`
	Blocked        string   `json:"blocked,omitempty"`
	Error          string   `json:"error,omitempty"`
}

// publicViewLocked builds the settings view. Caller must hold mu.
func (h *Hub) publicViewLocked(t *templates.Template, acc access) *PublicAccessView {
	pa := t.Manifest.Auth.PublicAccess
	if pa == nil {
		return nil
	}
	ps := h.publicLocked(t, t.Public)
	v := &PublicAccessView{
		Description: pa.Description, Paths: pa.Paths, EnabledByDefault: pa.EnabledByDefault,
		DefaultMode: pa.Mode(), TokenPattern: pa.TokenPattern, CredentialCookies: pa.CredentialCookies, CredentialQuery: pa.CredentialQuery, ListedPossible: pa.HasTokenPaths(),
		MaxTokens: templates.MaxPublicTokens, Enabled: ps.Enabled, Explicit: ps.Explicit, Mode: ps.Mode,
		Tokens: ps.Tokens, Active: ps.Active(), Published: ps.Published, Method: t.Manifest.Auth.Method,
		PolicyTier: acc.tier(h.st.SignIn.MethodsOn(), false), TierWhenActive: acc.tier(h.st.SignIn.MethodsOn(), true),
		UngatedRouters: []string{}, InvalidTokens: ps.InvalidTokens, Blocked: ps.Blocked,
	}
	if v.Tokens == nil {
		v.Tokens = []string{}
	}
	if t.Public != nil {
		v.Subdomains = t.Public.Subdomains
	}
	if routes, err := templates.ParseRoutes(t.ReadCompose()); err != nil {
		v.Error = err.Error()
	} else {
		for name, ri := range routes.Info {
			if !ri.Gated() {
				v.UngatedRouters = append(v.UngatedRouters, name)
			}
		}
		sort.Strings(v.UngatedRouters)
	}
	return v
}

// applyPublicUpdateLocked validates and applies the public-access part of
// a settings update to state. Returns whether anything changed. Caller
// must hold mu (write).
func (h *Hub) applyPublicUpdateLocked(t *templates.Template, u SettingsUpdate) (bool, error) {
	if u.PublicAccess == nil && !u.PublicAccessDefault && u.PublicMode == nil && u.PublicTokens == nil {
		return false, nil
	}
	tokens, err := validatePublic(t, u)
	if err != nil {
		return false, err
	}

	before := h.publicLocked(t, t.Public)
	prevOn, hadOn := h.st.PublicAccess[t.ID]
	prevMode, hadMode := h.st.PublicMode[t.ID]
	prevTokens, hadTokens := h.st.PublicTokens[t.ID]
	restore := func() {
		if hadOn {
			h.st.PublicAccess[t.ID] = prevOn
		} else {
			delete(h.st.PublicAccess, t.ID)
		}
		if hadMode {
			h.st.PublicMode[t.ID] = prevMode
		} else {
			delete(h.st.PublicMode, t.ID)
		}
		if hadTokens {
			h.st.PublicTokens[t.ID] = prevTokens
		} else {
			delete(h.st.PublicTokens, t.ID)
		}
	}
	switch {
	case u.PublicAccessDefault:
		delete(h.st.PublicAccess, t.ID)
	case u.PublicAccess != nil:
		h.st.PublicAccess[t.ID] = *u.PublicAccess
	}
	if u.PublicMode != nil {
		if *u.PublicMode == "" {
			delete(h.st.PublicMode, t.ID)
		} else {
			h.st.PublicMode[t.ID] = *u.PublicMode
		}
	}
	if u.PublicTokens != nil {
		if len(tokens) == 0 {
			delete(h.st.PublicTokens, t.ID)
		} else {
			h.st.PublicTokens[t.ID] = tokens
		}
	}
	// Any public-access choice pins the mode it was made under, so a later
	// template default_mode change can't widen it.
	if _, ok := h.st.PublicMode[t.ID]; !ok && (u.PublicAccess != nil || u.PublicTokens != nil) {
		h.st.PublicMode[t.ID] = before.Mode
	}
	after := h.publicLocked(t, t.Public)
	if after.Active() && t.Public == nil {
		restore()
		return false, fieldErr(400, "public_access", CodeNotAllowed, "public exceptions of %s can't be routed", t.ID)
	}
	return !equalStrings(before.Routed, after.Routed) || before.Enabled != after.Enabled || before.Blocked != after.Blocked ||
		before.Explicit != after.Explicit || before.Mode != after.Mode || !equalStrings(before.Tokens, after.Tokens), nil
}

// validatePublic checks the public-access part of u against t's
// auth.public_access and returns the listed shares as tokens (deduplicated).
func validatePublic(t *templates.Template, u SettingsUpdate) ([]string, error) {
	pa := t.Manifest.Auth.PublicAccess
	if u.PublicAccess == nil && !u.PublicAccessDefault && u.PublicMode == nil && u.PublicTokens == nil {
		return nil, nil
	}
	if pa == nil {
		return nil, fieldErr(400, "public_access", CodeNotAllowed, "%s declares no public exceptions", t.ID)
	}
	var tokens []string
	if u.PublicTokens != nil {
		if len(*u.PublicTokens) > 0 && !pa.HasTokenPaths() {
			return nil, fieldErr(400, "public_access", CodeNotAllowed, "%s has no per-share paths; it can only open all shares", t.ID)
		}
		seen := map[string]bool{}
		for i, in := range *u.PublicTokens {
			if strings.TrimSpace(in) == "" {
				continue
			}
			tok, err := templates.ExtractToken(pa, in)
			if err != nil {
				// A share token is a secret: the refusal names
				// public_access and the line (1-based, of public_tokens),
				// and ExtractToken's error never quotes the value.
				return nil, fieldErr(400, "public_access", CodeInvalid, "listed shares, line %d: %v", i+1, err)
			}
			if !seen[tok] {
				seen[tok] = true
				tokens = append(tokens, tok)
			}
		}
		if len(tokens) > templates.MaxPublicTokens {
			return nil, fieldErr(400, "public_access", CodeTooMany, "at most %d listed shares per app (got %d)", templates.MaxPublicTokens, len(tokens))
		}
	}
	if u.PublicMode != nil {
		switch m := *u.PublicMode; m {
		case "", templates.ModeAll:
		case templates.ModeListed:
			if !pa.HasTokenPaths() {
				return nil, fieldErr(400, "public_access", CodeNotAllowed, "%s has no per-share paths; mode listed is not available", t.ID)
			}
		default:
			return nil, fieldErr(400, "public_access", CodeInvalid, "public mode must be all or listed")
		}
	}
	// Routable at all: turning exceptions on for a template whose public
	// routers can't be generated (t.Public nil) opens nothing — refused.
	// applyPublicUpdateLocked re-checks with the stored state.
	if u.PublicAccess != nil && *u.PublicAccess && t.Public == nil {
		mode := pa.Mode()
		if u.PublicMode != nil && *u.PublicMode != "" {
			mode = *u.PublicMode
		}
		if mode != templates.ModeListed || len(tokens) > 0 {
			return nil, fieldErr(400, "public_access", CodeNotAllowed, "public exceptions of %s can't be routed", t.ID)
		}
	}
	return tokens, nil
}

func equalStrings(a, b []string) bool {
	return strings.Join(a, "\x00") == strings.Join(b, "\x00") && len(a) == len(b)
}
