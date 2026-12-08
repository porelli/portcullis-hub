// Package keycloak is the Hub's Keycloak admin-API client, built on
// github.com/Nerzal/gocloak (HTTP via resty over a net/http client).
//
// Talking HTTP instead of shelling out to kcadm/curl keeps the admin
// password and bearer tokens out of process arguments, gives every call a
// timeout, and verifies TLS if the URL is ever https.
package keycloak

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Nerzal/gocloak/v14"
	"github.com/go-resty/resty/v2"
	"github.com/google/uuid"

	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/signin"
)

// Realm is the Portcullis realm the Hub manages.
const Realm = "portcullis"

// OwnerAttr marks Keycloak clients created by the Hub with the template that
// owns them, so a template can only ever reconcile its own client.
const OwnerAttr = "portcullis.hub.template"

const maxBody = 16 << 20

// protectedClients are core/built-in clients no template may touch, and
// the Hub's own fresh-auth and CLI clients (EnsureFreshAuthClient /
// EnsureCLIClient alone manage them:
// no template takes it over, no attribute scope is attached to it).
var protectedClients = map[string]bool{
	"portcullis-forward-auth": true, freshauth.ClientID: true, CLIClientID: true, "admin-cli": true, "account": true, "account-console": true,
	"broker": true, "realm-management": true, "security-admin-console": true,
}

// protectedClient: protectedClients, and every id with the Hub's AI
// prefix AIClientPrefix (any case; G8): EnsureAIClient alone manages
// those, so RegisterClient never adopts one and no other sync touches it.
func protectedClient(id string) bool { return protectedClients[id] || hasAIPrefix(id) }

// DefaultScopes are attached to every client the Hub manages: "acr" puts
// acr/amr in tokens (step-up), "groups" (created by `portcullis init`, claim
// "groups", group names without path) lets apps map users_<app>/admin_<app>
// to roles, AttributesScope (created by EnsureAttributeMappers) carries the
// attr_<field> claims of shared custom fields.
var DefaultScopes = []string{"acr", "groups", AttributesScope}

// EmailUnverifiedScope is the realm client scope (maintained by core's
// `portcullis keycloak configure`) that carries the email claim but no
// email_verified. Clients with ClientSpec.OmitEmailVerified get it instead
// of the built-in "email" scope; the two are mutually exclusive.
const EmailUnverifiedScope = "email-unverified"

// emailScopes returns the email scope a client must have and the one it
// must not have.
func (s ClientSpec) emailScopes() (want, drop string) {
	if s.OmitEmailVerified {
		return EmailUnverifiedScope, "email"
	}
	return "email", EmailUnverifiedScope
}

// uuidRe: Keycloak user IDs are UUIDs (they are spliced into UI handlers).
var uuidRe = regexp.MustCompile(`^[0-9a-fA-F-]{1,64}$`)

// ValidUserID reports whether id looks like a Keycloak user ID.
func ValidUserID(id string) bool { return uuidRe.MatchString(id) }

// Client is a Keycloak admin client. The fields are read on first use.
type Client struct {
	BaseURL   string
	AdminUser string
	AdminPass string
	HTTP      *http.Client

	once sync.Once
	gc   *gocloak.GoCloak
	// faMu serialises read-modify-writes of ForwardAuthClient's redirect
	// URIs: every instance's callbacks live in that one client, so two
	// concurrent updates (SetHosts, Enable, Disable, Delete of different
	// instances) must not lose each other's entries.
	faMu sync.Mutex
}

// New returns a client with a 20s per-request timeout.
func New(baseURL, user, pass string) *Client {
	return &Client{
		BaseURL:   strings.TrimRight(baseURL, "/"),
		AdminUser: user,
		AdminPass: pass,
		HTTP:      &http.Client{Timeout: 20 * time.Second},
	}
}

// api returns the gocloak client over c.HTTP (bodies capped at maxBody).
func (c *Client) api() *gocloak.GoCloak {
	c.once.Do(func() {
		hc := c.HTTP
		if hc == nil {
			hc = &http.Client{Timeout: 20 * time.Second}
		}
		// The write fence (contract §20.5): every Keycloak write runs on
		// fsutil's gated transport (refused, or cancelled in flight, once
		// the Hub stands by); the admin sign-in only reads.
		gated := *hc
		gated.Transport = fsutil.GateTransportExcept(hc.Transport, func(r *http.Request) bool {
			return strings.HasSuffix(r.URL.Path, "/protocol/openid-connect/token")
		})
		hc = &gated
		rc := resty.NewWithClient(hc).SetResponseBodyLimit(maxBody).SetDisableWarn(true).SetLogger(quietLogger{})
		// The admin API only speaks JSON; parse it as such even when a
		// proxy (or a test fake) leaves out the Content-Type.
		rc.OnBeforeRequest(func(_ *resty.Client, r *resty.Request) error {
			r.ForceContentType("application/json")
			return nil
		})
		c.gc = gocloak.NewClient(c.BaseURL)
		c.gc.SetRestyClient(rc)
	})
	return c.gc
}

// quietLogger drops resty's own log lines (unparsable error bodies during
// an outage, ...): failures are returned as errors, and nothing about a
// request may reach the log on its own.
type quietLogger struct{}

func (quietLogger) Errorf(string, ...interface{}) {}
func (quietLogger) Warnf(string, ...interface{})  {}
func (quietLogger) Debugf(string, ...interface{}) {}

// HTTPError is an unexpected admin API status.
type HTTPError struct {
	Op     string
	Status int
}

func (e *HTTPError) Error() string { return fmt.Sprintf("%s: HTTP %d", e.Op, e.Status) }

// statusCode is the HTTP status of a gocloak error (0: not an HTTP error).
func statusCode(err error) int {
	var ae *gocloak.APIError
	if errors.As(err, &ae) {
		return ae.Code
	}
	return 0
}

// opErr turns a gocloak error into "op: HTTP n" (*HTTPError, response body
// dropped) or "op: <transport error>".
func opErr(op string, err error) error {
	if code := statusCode(err); code != 0 {
		return &HTTPError{Op: op, Status: code}
	}
	return fmt.Errorf("%s: %w", op, err)
}

func str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// token fetches a short-lived admin access token (password grant, master realm).
func (c *Client) token(ctx context.Context) (string, error) {
	jwt, err := c.api().LoginAdmin(ctx, c.AdminUser, c.AdminPass, "master")
	if err != nil {
		return "", opErr("keycloak auth failed", err)
	}
	if jwt.AccessToken == "" {
		return "", fmt.Errorf("no access token from keycloak")
	}
	return jwt.AccessToken, nil
}

// User is the subset of a Keycloak user representation the UI shows.
type User struct {
	ID              string   `json:"id"`
	Username        string   `json:"username"`
	Email           string   `json:"email"`
	Enabled         bool     `json:"enabled"`
	RequiredActions []string `json:"requiredActions"`
	// FederationLink is the id of the user storage provider (the LDAP
	// federation) the user was imported from; "" for local users.
	FederationLink string `json:"federationLink"`
}

func userOf(u *gocloak.User) User {
	return User{ID: str(u.ID), Username: str(u.Username), Email: str(u.Email), Enabled: u.Enabled != nil && *u.Enabled,
		RequiredActions: u.RequiredActions, FederationLink: str(u.FederationLink)}
}

func (c *Client) findClient(ctx context.Context, token, clientID string) (*gocloak.Client, error) {
	clients, err := c.api().GetClients(ctx, token, Realm, gocloak.GetClientsParams{ClientID: &clientID})
	if err != nil {
		return nil, opErr("client lookup", err)
	}
	for _, cl := range clients {
		if cl != nil && str(cl.ClientID) == clientID && str(cl.ID) != "" {
			return cl, nil
		}
	}
	return nil, fmt.Errorf("client %s: %w", clientID, ErrClientNotFound)
}

// ClientOwner reports whether a client with clientId exists and its owner
// tag (OwnerAttr; "" untagged).
func (c *Client) ClientOwner(ctx context.Context, clientID string) (bool, string, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return false, "", err
	}
	cl, err := c.findClient(ctx, tok, clientID)
	switch {
	case err == nil:
		return true, cl.Attributes[OwnerAttr], nil
	case errors.Is(err, ErrClientNotFound):
		return false, "", nil
	}
	return false, "", err
}

// ClientIDsOwnedBy are the clientIds of every client tagged with owner
// (OwnerAttr): an instance's clients when nothing else records them.
func (c *Client) ClientIDsOwnedBy(ctx context.Context, owner string) ([]string, error) {
	if owner == "" {
		return nil, errors.New("no owner")
	}
	tok, err := c.token(ctx)
	if err != nil {
		return nil, err
	}
	max := 100000
	clients, err := c.api().GetClients(ctx, tok, Realm, gocloak.GetClientsParams{Max: &max})
	if err != nil {
		return nil, opErr("client list", err)
	}
	var out []string
	for _, cl := range clients {
		if cl != nil && cl.Attributes[OwnerAttr] == owner && !protectedClient(str(cl.ClientID)) {
			out = append(out, str(cl.ClientID))
		}
	}
	sort.Strings(out)
	return out, nil
}

// ErrClientNotFound: no client with that clientId exists.
var ErrClientNotFound = errors.New("client not found in keycloak")

// ensureDefaultScopes attaches DefaultScopes and the spec's email scope to
// an existing client and detaches the other email scope (default or
// optional). Keycloak ignores defaultClientScopes in a client PUT, so scopes
// go through the dedicated sub-resources. A missing acr/groups/email scope
// is logged, not fatal (the client still works, just without that claim);
// a missing email-unverified scope is an error and leaves "email" attached,
// since the app asked not to see email_verified.
func (c *Client) ensureDefaultScopes(ctx context.Context, token string, client *gocloak.Client, s ClientSpec) error {
	set := func(names []string) map[string]bool {
		out := map[string]bool{}
		for _, n := range names {
			out[n] = true
		}
		return out
	}
	haveDefault, haveOptional := set(client.DefaultClientScopes), set(client.OptionalClientScopes)
	wantEmail, dropEmail := s.emailScopes()
	var missing []string
	for _, name := range append(append([]string{}, DefaultScopes...), wantEmail) {
		if !haveDefault[name] {
			missing = append(missing, name)
		}
	}
	if len(missing) == 0 && !haveDefault[dropEmail] && !haveOptional[dropEmail] {
		return nil
	}
	g := c.api()
	realmScopes, err := g.GetClientScopes(ctx, token, Realm)
	if err != nil {
		return opErr("list client scopes", err)
	}
	ids := map[string]string{}
	for _, sc := range realmScopes {
		if sc != nil {
			ids[str(sc.Name)] = str(sc.ID)
		}
	}
	clientUUID, clientID := url.PathEscape(str(client.ID)), str(client.ClientID)
	for _, name := range missing {
		id := ids[name]
		if id == "" {
			if name == EmailUnverifiedScope {
				return fmt.Errorf("client %v: the Keycloak realm has no %q client scope (run `portcullis keycloak configure`); keeping its current email scope", clientID, name)
			}
			if name == AttributesScope {
				// Created by the next EnsureAttributeMappers, which also
				// attaches it to every Hub-registered client.
				continue
			}
			log.Printf("Keycloak realm has no %q client scope — client %v will not get that claim (run `portcullis keycloak configure`)", name, clientID)
			continue
		}
		if haveOptional[name] {
			// Keycloak refuses a scope that is both: move it.
			if err := g.RemoveOptionalScopeFromClient(ctx, token, Realm, clientUUID, url.PathEscape(id)); err != nil {
				return opErr("detach optional scope "+name, err)
			}
		}
		if err := g.AddDefaultScopeToClient(ctx, token, Realm, clientUUID, url.PathEscape(id)); err != nil {
			return opErr("attach scope "+name, err)
		}
	}
	// Detach only after the replacement is attached.
	id := url.PathEscape(ids[dropEmail])
	if id == "" {
		return nil
	}
	if haveDefault[dropEmail] {
		if err := g.RemoveDefaultScopeFromClient(ctx, token, Realm, clientUUID, id); err != nil {
			return opErr("detach default scope "+dropEmail, err)
		}
	}
	if haveOptional[dropEmail] {
		if err := g.RemoveOptionalScopeFromClient(ctx, token, Realm, clientUUID, id); err != nil {
			return opErr("detach optional scope "+dropEmail, err)
		}
	}
	return nil
}

func (c *Client) putClient(ctx context.Context, token string, client *gocloak.Client) error {
	if err := c.api().UpdateClient(ctx, token, Realm, *client); err != nil {
		if code := statusCode(err); code != 0 {
			return fmt.Errorf("client %v update: unexpected HTTP %d", str(client.ClientID), code)
		}
		return fmt.Errorf("client update failed: %w", err)
	}
	return nil
}

// MayReconcile decides whether an existing client may be updated for
// template id. Tagged clients must carry this template's tag. Untagged
// clients are adopted only if they demonstrably belong to the template:
// they have at least one redirect URI, and every redirect URI and web
// origin is a plain https/http URL (no wildcards) whose host is one of
// allowedHosts (the template's own <sub>.<domain> hosts). Anything else —
// including an untagged client with no redirect URIs at all, or a
// representation that doesn't parse — fails closed.
func MayReconcile(existing map[string]interface{}, id string, allowedHosts []string) bool {
	b, err := json.Marshal(existing)
	if err != nil {
		return false
	}
	var cl gocloak.Client
	if err := json.Unmarshal(b, &cl); err != nil {
		return false
	}
	return mayReconcile(&cl, id, allowedHosts)
}

func mayReconcile(existing *gocloak.Client, id string, allowedHosts []string) bool {
	if protectedClient(str(existing.ClientID)) {
		return false
	}
	if owner := existing.Attributes[OwnerAttr]; owner != "" {
		return owner == id
	}
	allowed := map[string]bool{}
	for _, h := range allowedHosts {
		if h != "" {
			allowed[strings.ToLower(h)] = true
		}
	}
	if len(allowed) == 0 {
		return false
	}
	ownURL := func(s string) bool {
		if s == "" || strings.Contains(s, "*") {
			return false
		}
		u, err := url.Parse(s)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil {
			return false
		}
		return allowed[strings.ToLower(u.Hostname())]
	}
	if len(existing.RedirectURIs) == 0 {
		return false
	}
	for _, raw := range existing.RedirectURIs {
		if !ownURL(raw) {
			return false
		}
	}
	for _, raw := range existing.WebOrigins {
		if raw == "+" { // "same as the redirect URIs"
			continue
		}
		if !ownURL(raw) {
			return false
		}
	}
	return true
}

// ConflictError means a client with the requested clientId already exists
// and the template may not take it over (see MayReconcile).
type ConflictError struct {
	ClientID   string
	TemplateID string
	Owner      string // owning template tag, "" if untagged
}

func (e *ConflictError) Error() string {
	owner := "it is not tagged as Hub-managed and does not point only at this app's hosts"
	if e.Owner != "" {
		owner = "it belongs to template " + e.Owner
	}
	return fmt.Sprintf("Keycloak client %q already exists and %s — refusing to let template %s take it over; delete or rename that client in Keycloak, or change client_id in the template", e.ClientID, owner, e.TemplateID)
}

// ClientSpec is what the Hub wants a template's OIDC client to look like.
type ClientSpec struct {
	ClientID     string
	Name         string
	Secret       string
	RedirectURIs []string
	TemplateID   string
	// AllowedHosts are the template's own hosts (<sub>.<domain>); an
	// untagged existing client is only adopted if it points solely there.
	AllowedHosts []string
	// OmitEmailVerified attaches EmailUnverifiedScope instead of "email"
	// (manifest keycloak_clients[].email_verified_claim: false).
	OmitEmailVerified bool
	// BackchannelLogoutURL (manifest keycloak_clients[].backchannel_logout_url,
	// hosts expanded) is where Keycloak POSTs a logout token when a session
	// ends (sign-out, the Hub signing a user out after a group removal), so
	// the app ends its own session too. "" = leave the client's setting as
	// it is.
	BackchannelLogoutURL string
	// PostLogoutRedirectURIs (manifest keycloak_clients[].
	// post_logout_redirect_uri(s), hosts expanded) are the client's valid
	// post logout redirect URIs: where the app's logout may send the
	// browser after Keycloak's end-session endpoint. Each must be an https
	// URL on one of AllowedHosts, no wildcard (checkPostLogoutURIs). nil =
	// leave the client's setting as it is.
	PostLogoutRedirectURIs []string
}

// Backchannel logout client attributes.
const (
	attrBackchannelURL     = "backchannel.logout.url"
	attrBackchannelSession = "backchannel.logout.session.required"
)

// attrPostLogout is Keycloak's "Valid post logout redirect URIs" client
// attribute; its entries are separated by postLogoutSep.
const (
	attrPostLogout = "post.logout.redirect.uris"
	postLogoutSep  = "##"
)

// checkPostLogoutURIs refuses any post-logout redirect URI that isn't a
// plain https URL on one of allowed (exact host, any case): no wildcard
// ("*", "+" or "-" mean patterns or "same as the redirect URIs" to
// Keycloak), no userinfo, query or fragment, no separator.
func checkPostLogoutURIs(clientID string, uris, allowed []string) error {
	own := map[string]bool{}
	for _, h := range allowed {
		own[strings.ToLower(h)] = true
	}
	for _, raw := range uris {
		u, err := url.Parse(raw)
		if err != nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" || u.RawQuery != "" || u.ForceQuery ||
			u.Fragment != "" || strings.ContainsAny(raw, "*# \t\r\n") || !own[strings.ToLower(u.Hostname())] {
			return fmt.Errorf("client %s: post-logout redirect URI %q must be an https URL on one of the app's own hosts, without a wildcard", clientID, raw)
		}
	}
	return nil
}

// withPostLogout sets the client's valid post logout redirect URIs to
// s.PostLogoutRedirectURIs if s declares any (checked by the caller).
func withPostLogout(client *gocloak.Client, s ClientSpec) {
	if len(s.PostLogoutRedirectURIs) == 0 {
		return
	}
	if client.Attributes == nil {
		client.Attributes = map[string]string{}
	}
	client.Attributes[attrPostLogout] = strings.Join(s.PostLogoutRedirectURIs, postLogoutSep)
}

// movePostLogout moves the client's post-logout redirect URIs whose host
// is a key of hostMap to the new host, then adds each of want it doesn't
// hold yet. A client with none and a spec with none stay so.
func movePostLogout(client *gocloak.Client, want []string, hostMap map[string]string) {
	cur := ""
	if client.Attributes != nil {
		cur = client.Attributes[attrPostLogout]
	}
	if cur == "" && len(want) == 0 {
		return
	}
	var list []string
	for _, e := range strings.Split(cur, postLogoutSep) {
		if e != "" {
			list = append(list, moveURLHost(e, hostMap))
		}
	}
	list = replaceEntries(list, nil, want)
	if client.Attributes == nil {
		client.Attributes = map[string]string{}
	}
	client.Attributes[attrPostLogout] = strings.Join(list, postLogoutSep)
}

// withBackchannel sets the client's backchannel logout URL (with "session
// required": the logout token carries the sid) if s declares one.
func withBackchannel(client *gocloak.Client, s ClientSpec) {
	if s.BackchannelLogoutURL == "" {
		return
	}
	if client.Attributes == nil {
		client.Attributes = map[string]string{}
	}
	client.Attributes[attrBackchannelURL] = s.BackchannelLogoutURL
	client.Attributes[attrBackchannelSession] = "true"
}

// RegisterClient creates (or, if it already exists and the template owns
// it, reconciles) an OIDC client. created: this call created it (an
// enable's Stop deletes only those, contract §11.7) — also when a later
// step of the call failed; false for an existing client it updated.
func (c *Client) RegisterClient(ctx context.Context, s ClientSpec) (created bool, err error) {
	if protectedClient(s.ClientID) {
		return false, &ConflictError{ClientID: s.ClientID, TemplateID: s.TemplateID, Owner: "core"}
	}
	if err := checkPostLogoutURIs(s.ClientID, s.PostLogoutRedirectURIs, s.AllowedHosts); err != nil {
		return false, err
	}
	tok, err := c.token(ctx)
	if err != nil {
		return false, err
	}
	wantEmail, _ := s.emailScopes()
	rep := gocloak.Client{
		ClientID:                  gocloak.StringP(s.ClientID),
		Name:                      gocloak.StringP(s.Name),
		Enabled:                   gocloak.BoolP(true),
		Protocol:                  gocloak.StringP("openid-connect"),
		PublicClient:              gocloak.BoolP(false),
		Secret:                    gocloak.StringP(s.Secret),
		RedirectURIs:              s.RedirectURIs,
		StandardFlowEnabled:       gocloak.BoolP(true),
		DirectAccessGrantsEnabled: gocloak.BoolP(false),
		Attributes: map[string]string{
			OwnerAttr: s.TemplateID,
		},
		DefaultClientScopes: append([]string{"openid", "profile", wantEmail}, DefaultScopes...),
	}
	withBackchannel(&rep, s)
	withPostLogout(&rep, s)
	_, err = c.api().CreateClient(ctx, tok, Realm, rep)
	switch code := statusCode(err); {
	case err == nil:
		log.Printf("Registered Keycloak client %s", s.ClientID)
		// Keycloak silently drops unknown scope names on create; verify.
		made, err := c.findClient(ctx, tok, s.ClientID)
		if err != nil {
			return true, err
		}
		return true, c.ensureDefaultScopes(ctx, tok, made, s)
	case code == http.StatusConflict:
		// Already exists: reconcile secret and redirect URIs so the app's
		// .env and Keycloak agree. The Hub sets no default.acr.values
		// (contract §8.1).
		existing, err := c.findClient(ctx, tok, s.ClientID)
		if err != nil {
			return false, err
		}
		if !mayReconcile(existing, s.TemplateID, s.AllowedHosts) || existing.Attributes[AIClientAttr] == "true" {
			return false, &ConflictError{ClientID: s.ClientID, TemplateID: s.TemplateID, Owner: existing.Attributes[OwnerAttr]}
		}
		if existing.Attributes == nil {
			existing.Attributes = map[string]string{}
		}
		existing.Attributes[OwnerAttr] = s.TemplateID
		if s.Secret != "" {
			existing.Secret = gocloak.StringP(s.Secret)
		}
		if len(s.RedirectURIs) > 0 {
			existing.RedirectURIs = s.RedirectURIs
		}
		withBackchannel(existing, s)
		withPostLogout(existing, s)
		if err := c.putClient(ctx, tok, existing); err != nil {
			return false, err
		}
		log.Printf("Updated existing Keycloak client %s", s.ClientID)
		return false, c.ensureDefaultScopes(ctx, tok, existing, s)
	case code != 0:
		return false, fmt.Errorf("client %s registration: unexpected HTTP %d", s.ClientID, code)
	default:
		return false, fmt.Errorf("client registration failed: %w", err)
	}
}

// UpdateClientHosts rewrites an instance client after a hostname change
// (contract §8, §11.3): it removes exactly oldURIs from the redirect URIs,
// adds s.RedirectURIs (every other entry is kept), and moves each web
// origin whose host is a key of hostMap (old host → new host) to the new
// host, scheme and port kept ("+" and other origins untouched). Only a
// client the instance may reconcile (MayReconcile with s.TemplateID and
// s.AllowedHosts, which should hold the old and the new hosts) is
// touched; a missing client is ErrClientNotFound.
func (c *Client) UpdateClientHosts(ctx context.Context, s ClientSpec, oldURIs []string, hostMap map[string]string) error {
	if protectedClient(s.ClientID) {
		return &ConflictError{ClientID: s.ClientID, TemplateID: s.TemplateID, Owner: "core"}
	}
	if err := checkPostLogoutURIs(s.ClientID, s.PostLogoutRedirectURIs, s.AllowedHosts); err != nil {
		return err
	}
	tok, err := c.token(ctx)
	if err != nil {
		return err
	}
	existing, err := c.findClient(ctx, tok, s.ClientID)
	if err != nil {
		return err
	}
	if !mayReconcile(existing, s.TemplateID, s.AllowedHosts) {
		return &ConflictError{ClientID: s.ClientID, TemplateID: s.TemplateID, Owner: existing.Attributes[OwnerAttr]}
	}
	existing.RedirectURIs = replaceEntries(existing.RedirectURIs, oldURIs, s.RedirectURIs)
	if existing.WebOrigins != nil {
		origins := make([]string, 0, len(existing.WebOrigins))
		seen := map[string]bool{}
		for _, o := range existing.WebOrigins {
			o = moveOrigin(o, hostMap)
			if !seen[o] {
				seen[o] = true
				origins = append(origins, o)
			}
		}
		existing.WebOrigins = origins
	}
	// The backchannel logout URL follows its host like the web origins.
	if u := existing.Attributes[attrBackchannelURL]; u != "" {
		existing.Attributes[attrBackchannelURL] = moveURLHost(u, hostMap)
	}
	// So do the post-logout redirect URIs; the spec's are (re-)added.
	movePostLogout(existing, s.PostLogoutRedirectURIs, hostMap)
	if err := c.putClient(ctx, tok, existing); err != nil {
		return err
	}
	log.Printf("Updated Keycloak client %s for new hostnames", s.ClientID)
	return nil
}

// replaceEntries returns list without the entries of remove, then each
// entry of add it doesn't hold yet (order kept, exact comparison).
func replaceEntries(list, remove, add []string) []string {
	drop := map[string]bool{}
	for _, r := range remove {
		drop[r] = true
	}
	out := []string{}
	have := map[string]bool{}
	for _, e := range list {
		if !drop[e] && !have[e] {
			out = append(out, e)
			have[e] = true
		}
	}
	for _, e := range add {
		if !have[e] {
			out = append(out, e)
			have[e] = true
		}
	}
	return out
}

// moveOrigin returns origin o with its host replaced by hostMap's entry
// for it (o unchanged if it isn't a plain http(s) origin of a mapped host).
func moveOrigin(o string, hostMap map[string]string) string {
	u, err := url.Parse(o)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil || (u.Path != "" && u.Path != "/") {
		return o
	}
	to, ok := hostMap[strings.ToLower(u.Hostname())]
	if !ok {
		return o
	}
	if p := u.Port(); p != "" {
		to += ":" + p
	}
	u.Host = to
	return u.String()
}

// moveURLHost returns the https URL raw with its host replaced by
// hostMap's entry for it (path, query and port kept); raw unchanged if it
// isn't an https URL of a mapped host.
func moveURLHost(raw string, hostMap map[string]string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil {
		return raw
	}
	to, ok := hostMap[strings.ToLower(u.Hostname())]
	if !ok {
		return raw
	}
	if p := u.Port(); p != "" {
		to += ":" + p
	}
	u.Host = to
	return u.String()
}

// DeleteClient deletes the client clientID if it is tagged as owned by
// owner (OwnerAttr; guarded delete, contract §11.4 step 4). A missing
// client is nil (idempotent); an untagged client or one tagged with
// another owner is a *ConflictError and is left alone; core's clients are
// never deleted.
func (c *Client) DeleteClient(ctx context.Context, clientID, owner string) error {
	if protectedClient(clientID) || owner == "" {
		return &ConflictError{ClientID: clientID, TemplateID: owner, Owner: "core"}
	}
	tok, err := c.token(ctx)
	if err != nil {
		return err
	}
	existing, err := c.findClient(ctx, tok, clientID)
	if errors.Is(err, ErrClientNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if got := existing.Attributes[OwnerAttr]; got != owner {
		return &ConflictError{ClientID: clientID, TemplateID: owner, Owner: got}
	}
	if err := c.api().DeleteClient(ctx, tok, Realm, url.PathEscape(str(existing.ID))); err != nil && statusCode(err) != http.StatusNotFound {
		return opErr("delete client "+clientID, err)
	}
	log.Printf("Deleted Keycloak client %s", clientID)
	return nil
}

// ForwardAuthClient is core's oauth2-proxy client, shared by forward-auth
// and forward-auth-ext (contract §5).
const ForwardAuthClient = "portcullis-forward-auth"

// CallbackURI is an extra-domain host's sign-in callback (contract §5).
func CallbackURI(host string) string { return "https://" + host + "/oauth2/callback" }

var callbackRe = regexp.MustCompile(`^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?/oauth2/callback$`)

// UpdateForwardAuthCallbacks adds and removes extra-domain callback URIs
// (https://<host>/oauth2/callback, exact) on ForwardAuthClient (contract
// §5 "Callback redirect URIs"). Nothing else on that client is touched;
// URIs of any other form are refused. Nothing to do = no call. The whole
// read-modify-write holds c's forward-auth lock: share one Client between
// all callers (the Hub does).
func (c *Client) UpdateForwardAuthCallbacks(ctx context.Context, add, remove []string) error {
	if len(add) == 0 && len(remove) == 0 {
		return nil
	}
	for _, u := range append(append([]string{}, add...), remove...) {
		if !callbackRe.MatchString(u) {
			return fmt.Errorf("%s: %q is not an extra-domain callback URI", ForwardAuthClient, u)
		}
	}
	c.faMu.Lock()
	defer c.faMu.Unlock()
	tok, err := c.token(ctx)
	if err != nil {
		return err
	}
	existing, err := c.findClient(ctx, tok, ForwardAuthClient)
	if err != nil {
		return err
	}
	before := append([]string(nil), existing.RedirectURIs...)
	existing.RedirectURIs = replaceEntries(existing.RedirectURIs, remove, add)
	if slices.Equal(before, existing.RedirectURIs) {
		return nil // already so (the sync loop re-asserts them)
	}
	if err := c.putClient(ctx, tok, existing); err != nil {
		return err
	}
	log.Printf("Updated %s callbacks (+%d -%d)", ForwardAuthClient, len(add), len(remove))
	return nil
}

// ── user management (contract §9) ────────────────────────

// PasskeyAction is the required action that makes a user register a passkey.
const PasskeyAction = "webauthn-register-passwordless"

// passkeyKinds maps every WebAuthn credential type (2FA, passwordless and
// the Portcullis extension's kinds, contract §8.1) to its sign-in method:
// the stock types count as a synced passkey.
var passkeyKinds = map[string]signin.Method{
	"webauthn":                  signin.PasskeySynced,
	"webauthn-passwordless":     signin.PasskeySynced,
	"portcullis-device-passkey": signin.PasskeyDevice,
	"portcullis-security-key":   signin.SecurityKey,
}

// passkeyTypes are the WebAuthn credential types (every passkeyKinds key):
// counted, listed and removed as passkeys.
var passkeyTypes = func() map[string]bool {
	out := map[string]bool{}
	for t := range passkeyKinds {
		out[t] = true
	}
	return out
}()

// PasskeyKind is the sign-in method of Keycloak credential type t (false:
// not a passkey type).
func PasskeyKind(t string) (signin.Method, bool) {
	m, ok := passkeyKinds[t]
	return m, ok
}

// PasskeyCredential is one passkey of a person: its Keycloak credential
// id, its kind (Type: the sign-in method id, PasskeyKind), its label
// (Keycloak's userLabel), when it was registered (zero: unknown) and its
// authenticator's AAGUID from the credentialData (lowercase, hyphenated;
// "": zero, missing or unreadable — an unknown model).
type PasskeyCredential struct {
	ID      string    `json:"id"`
	Type    string    `json:"type"`
	Label   string    `json:"label"`
	Created time.Time `json:"created"`
	AAGUID  string    `json:"aaguid"`
}

// OTPType is Keycloak's credential type of an authenticator app (TOTP).
const OTPType = "otp"

// SignInCredentials lists every Keycloak user's passkeys and authenticator
// apps (contract §8.1 "Inventory"; an otp credential has Type "totp" and
// no AAGUID), keyed by lowercase username; a user disabled in Keycloak
// maps to nil (they can't sign in with any method, not even a password;
// an enabled user without passkeys has an empty, non-nil list); a user whose credentials
// can't be read is left out (their methods stay unknown, which never
// counts), and so is any user Keycloak hasn't imported yet (none set
// up). The error is realm-level only (auth, the user list: Keycloak is
// unreachable). At most StatusConcurrency lookups at once.
func (c *Client) SignInCredentials(ctx context.Context) (map[string][]PasskeyCredential, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return nil, err
	}
	users, err := c.listUsers(ctx, tok)
	if err != nil {
		return nil, err
	}
	out := make(map[string][]PasskeyCredential, len(users))
	var mu sync.Mutex
	var wg sync.WaitGroup
	sem := make(chan struct{}, StatusConcurrency)
	for _, u := range users {
		if !ValidUserID(u.ID) {
			continue
		}
		if !u.Enabled {
			// Disabled: no way to sign in at all (nil, not []).
			mu.Lock()
			out[strings.ToLower(u.Username)] = nil
			mu.Unlock()
			continue
		}
		wg.Add(1)
		go func(u User) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-ctx.Done():
				return
			}
			creds, err := c.credentials(ctx, tok, u.ID)
			<-sem
			if err != nil {
				log.Printf("keycloak: sign-in methods of %s unknown: %v", u.Username, err)
				return
			}
			keys := signInKeys(creds)
			mu.Lock()
			out[strings.ToLower(u.Username)] = keys
			mu.Unlock()
		}(u)
	}
	wg.Wait()
	if err := ctx.Err(); err != nil {
		return nil, fmt.Errorf("list credentials: %w", err)
	}
	return out, nil
}

// signInKeys is creds' passkeys and authenticator apps (never an empty
// nil: an enabled user without any has []).
func signInKeys(creds []credential) []PasskeyCredential {
	keys := []PasskeyCredential{}
	for _, cr := range creds {
		var pk PasskeyCredential
		if kind, ok := passkeyKinds[cr.Type]; ok {
			pk = PasskeyCredential{ID: cr.ID, Type: string(kind), Label: cr.Label, AAGUID: cr.AAGUID}
		} else if cr.Type == OTPType {
			pk = PasskeyCredential{ID: cr.ID, Type: string(signin.TOTP), Label: cr.Label}
		} else {
			continue
		}
		if cr.Created > 0 {
			pk.Created = time.UnixMilli(cr.Created).UTC()
		}
		keys = append(keys, pk)
	}
	return keys
}

// UserSignInCredentials is one user's SignInCredentials entry, read on
// its own (one user lookup, one credential list): found false when
// Keycloak doesn't know them; keys nil when they are disabled. Any read
// failure is the error (their methods stay as they were).
func (c *Client) UserSignInCredentials(ctx context.Context, username string) (keys []PasskeyCredential, found bool, err error) {
	if !lldap.ValidUsername(username) {
		return nil, false, fmt.Errorf("keycloak: %q isn't a valid username", username)
	}
	tok, err := c.token(ctx)
	if err != nil {
		return nil, false, err
	}
	u, err := c.findUser(ctx, tok, username)
	if err != nil || u == nil {
		return nil, false, err
	}
	if u.Enabled == nil || !*u.Enabled {
		return nil, true, nil
	}
	creds, err := c.credentials(ctx, tok, str(u.ID))
	if err != nil {
		return nil, false, err
	}
	return signInKeys(creds), true, nil
}

// UserStatus is a user's Keycloak-side state.
type UserStatus struct {
	ID              string   `json:"id"`
	Username        string   `json:"username"`
	Enabled         bool     `json:"enabled"`
	RequiredActions []string `json:"required_actions"`
	Passkeys        int      `json:"passkeys"`
	// LDAPFederated: imported from the realm's LDAP federation (LLDAP).
	LDAPFederated bool `json:"ldap_federated"`
	// Error is set when this user's credentials couldn't be read (Passkeys
	// is then unknown). Keycloak answers 404 or 500 for a federated user
	// whose LDAP entry is gone; ErrorStatus is that HTTP status (0: not an
	// HTTP error, e.g. a timeout).
	Error       string `json:"error,omitempty"`
	ErrorStatus int    `json:"error_status,omitempty"`
}

type credential struct {
	ID      string
	Type    string
	Label   string
	Created int64  // ms since the epoch; 0 = unknown
	AAGUID  string // from a passkey's credentialData; "" = zero, missing, unreadable or not a passkey
}

// credentialAAGUID is the aaguid of a credentialData string (WebAuthn
// credentials carry one), lowercase and hyphenated; "" when the data
// isn't JSON, has none, or it isn't a UUID or is the zero UUID. Fails
// closed (an unknown model) and never logs the data.
func credentialAAGUID(data string) string {
	var d struct {
		AAGUID string `json:"aaguid"`
	}
	if data == "" || json.Unmarshal([]byte(data), &d) != nil {
		return ""
	}
	id, err := uuid.Parse(strings.ToLower(d.AAGUID))
	if err != nil || id == uuid.Nil {
		return ""
	}
	return id.String()
}

func (c *Client) credentials(ctx context.Context, tok, userID string) ([]credential, error) {
	creds, err := c.api().GetCredentials(ctx, tok, Realm, url.PathEscape(userID))
	if err != nil {
		return nil, opErr("list credentials", err)
	}
	out := make([]credential, 0, len(creds))
	for _, cr := range creds {
		if cr != nil {
			cd := credential{ID: str(cr.ID), Type: str(cr.Type), Label: str(cr.UserLabel)}
			if passkeyTypes[cd.Type] {
				// Only a WebAuthn credential's data is read (its AAGUID);
				// any other type's (an otp's policy) is never looked at.
				cd.AAGUID = credentialAAGUID(str(cr.CredentialData))
			}
			if cr.CreatedDate != nil {
				cd.Created = *cr.CreatedDate
			}
			out = append(out, cd)
		}
	}
	return out, nil
}

// StatusConcurrency bounds the parallel credential lookups of UserStatuses.
const StatusConcurrency = 8

func (c *Client) listUsers(ctx context.Context, tok string) ([]User, error) {
	users, err := c.api().GetUsers(ctx, tok, Realm, gocloak.GetUsersParams{Max: gocloak.IntP(1000), BriefRepresentation: gocloak.BoolP(false)})
	if err != nil {
		return nil, opErr("list users", err)
	}
	out := make([]User, 0, len(users))
	for _, u := range users {
		if u != nil {
			out = append(out, userOf(u))
		}
	}
	return out, nil
}

// ldapProviders returns the ids of the realm's LDAP user storage providers.
func (c *Client) ldapProviders(ctx context.Context, tok string) (map[string]bool, error) {
	comps, err := c.api().GetComponentsWithParams(ctx, tok, Realm, gocloak.GetComponentsParams{ProviderType: gocloak.StringP("org.keycloak.storage.UserStorageProvider")})
	if err != nil {
		return nil, opErr("list user federation", err)
	}
	out := map[string]bool{}
	for _, cp := range comps {
		if cp != nil && str(cp.ProviderID) == "ldap" && str(cp.ID) != "" {
			out[str(cp.ID)] = true
		}
	}
	return out, nil
}

func statusOf(u User, ldap map[string]bool) UserStatus {
	acts := u.RequiredActions
	if acts == nil {
		acts = []string{}
	}
	return UserStatus{ID: u.ID, Username: u.Username, Enabled: u.Enabled, RequiredActions: acts,
		LDAPFederated: u.FederationLink != "" && ldap[u.FederationLink]}
}

// UserStatuses returns every user already in Keycloak (LDAP users are
// imported lazily, on first login or lookup), keyed by lowercase username,
// with their passkey count. One token, at most StatusConcurrency
// credential lookups at once. The error is realm-level only (auth, user
// list, federation list: Keycloak is down); a failed credential lookup
// marks just that user (UserStatus.Error), so one broken record never
// hides everybody's status.
func (c *Client) UserStatuses(ctx context.Context) (map[string]UserStatus, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return nil, err
	}
	users, err := c.listUsers(ctx, tok)
	if err != nil {
		return nil, err
	}
	ldap, err := c.ldapProviders(ctx, tok)
	if err != nil {
		return nil, err
	}
	out := make(map[string]UserStatus, len(users))
	var mu sync.Mutex
	var wg sync.WaitGroup
	sem := make(chan struct{}, StatusConcurrency)
	for _, u := range users {
		if !ValidUserID(u.ID) {
			continue
		}
		wg.Add(1)
		go func(u User) {
			defer wg.Done()
			st := statusOf(u, ldap)
			var creds []credential
			var err error
			select {
			case sem <- struct{}{}:
				creds, err = c.credentials(ctx, tok, u.ID)
				<-sem
			case <-ctx.Done():
				err = fmt.Errorf("list credentials: %w", ctx.Err())
			}
			if err != nil {
				st.Error = err.Error()
				var he *HTTPError
				if errors.As(err, &he) {
					st.ErrorStatus = he.Status
				}
			}
			for _, cr := range creds {
				if passkeyTypes[cr.Type] {
					st.Passkeys++
				}
			}
			mu.Lock()
			out[strings.ToLower(u.Username)] = st
			mu.Unlock()
		}(u)
	}
	wg.Wait()
	return out, nil
}

// ListedUser returns username's record as Keycloak's user list has it
// (no LDAP lookup or import, no credentials), or nil if Keycloak has no
// such user. It works for federated users whose LDAP entry is gone.
func (c *Client) ListedUser(ctx context.Context, username string) (*UserStatus, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return nil, err
	}
	users, err := c.listUsers(ctx, tok)
	if err != nil {
		return nil, err
	}
	ldap, err := c.ldapProviders(ctx, tok)
	if err != nil {
		return nil, err
	}
	for _, u := range users {
		if strings.EqualFold(u.Username, username) && ValidUserID(u.ID) {
			st := statusOf(u, ldap)
			return &st, nil
		}
	}
	return nil, nil
}

// findUser looks a user up by exact username. For an LDAP-federated realm
// this also imports the user from LDAP if Keycloak hasn't seen them yet.
// Returns nil, nil if there is no such user.
func (c *Client) findUser(ctx context.Context, tok, username string) (*gocloak.User, error) {
	users, err := c.api().GetUsers(ctx, tok, Realm, gocloak.GetUsersParams{
		Username: gocloak.StringP(username), Exact: gocloak.BoolP(true), BriefRepresentation: gocloak.BoolP(false)})
	if err != nil {
		return nil, opErr("find user", err)
	}
	for _, u := range users {
		if u != nil && strings.EqualFold(str(u.Username), username) && ValidUserID(str(u.ID)) {
			return u, nil
		}
	}
	return nil, nil
}

// ErrUserNotFound means Keycloak doesn't know (and couldn't import) the user.
var ErrUserNotFound = fmt.Errorf("user not found in Keycloak")

// importUser returns the user's representation, importing it from LDAP.
func (c *Client) importUser(ctx context.Context, tok, username string) (*gocloak.User, error) {
	u, err := c.findUser(ctx, tok, username)
	if err != nil {
		return nil, err
	}
	if u == nil {
		return nil, ErrUserNotFound
	}
	return u, nil
}

// userUpdate is a user PUT body that always carries requiredActions:
// gocloak.User tags it omitempty, so an empty list (clearing every action)
// would be dropped and Keycloak would keep the old ones.
type userUpdate struct {
	gocloak.User
	RequiredActions []string `json:"requiredActions"`
}

// putUser updates a user. Raw request (on gocloak's resty request builder)
// instead of gocloak.UpdateUser because of the omitempty above.
func (c *Client) putUser(ctx context.Context, tok string, user *gocloak.User) error {
	body := userUpdate{User: *user, RequiredActions: user.RequiredActions}
	if body.RequiredActions == nil {
		body.RequiredActions = []string{}
	}
	resp, err := c.api().GetRequestWithBearerAuth(ctx, tok).SetBody(body).
		Put(c.BaseURL + "/admin/realms/" + Realm + "/users/" + url.PathEscape(str(user.ID)))
	if err != nil {
		return fmt.Errorf("update user: %w", err)
	}
	if resp.IsError() {
		return &HTTPError{Op: "update user", Status: resp.StatusCode()}
	}
	return nil
}

// ImportUser makes sure Keycloak has imported username from LDAP and
// returns its Keycloak id.
func (c *Client) ImportUser(ctx context.Context, username string) (string, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return "", err
	}
	u, err := c.importUser(ctx, tok, username)
	if err != nil {
		return "", err
	}
	return str(u.ID), nil
}

// LDAPIDAttribute is the attribute holding an LDAP-imported user's link:
// LLDAP's account uuid (core's federation links by entryUUID).
const LDAPIDAttribute = "LDAP_ID"

// ImportUserLink is ImportUser plus the user's LDAP link (LDAPIDAttribute,
// LLDAP's uuid of the account Keycloak's copy belongs to; "" when it has
// none or more than one value).
func (c *Client) ImportUserLink(ctx context.Context, username string) (id, ldapID string, err error) {
	tok, err := c.token(ctx)
	if err != nil {
		return "", "", err
	}
	u, err := c.importUser(ctx, tok, username)
	if err != nil {
		return "", "", err
	}
	if v := u.Attributes[LDAPIDAttribute]; len(v) == 1 {
		ldapID = v[0]
	}
	return str(u.ID), ldapID, nil
}

// SetUserRequiredActions imports username if needed and replaces its
// required actions.
func (c *Client) SetUserRequiredActions(ctx context.Context, username string, actions []string) error {
	tok, err := c.token(ctx)
	if err != nil {
		return err
	}
	u, err := c.importUser(ctx, tok, username)
	if err != nil {
		return err
	}
	if actions == nil {
		actions = []string{}
	}
	u.RequiredActions = actions
	return c.putUser(ctx, tok, u)
}

// RequirePasskey imports username if needed and adds PasskeyAction to its
// required actions.
func (c *Client) RequirePasskey(ctx context.Context, username string) error {
	tok, err := c.token(ctx)
	if err != nil {
		return err
	}
	u, err := c.importUser(ctx, tok, username)
	if err != nil {
		return err
	}
	return c.addAction(ctx, tok, u, PasskeyAction)
}

func (c *Client) addAction(ctx context.Context, tok string, u *gocloak.User, action string) error {
	for _, a := range u.RequiredActions {
		if a == action {
			return nil
		}
	}
	u.RequiredActions = append(append([]string{}, u.RequiredActions...), action)
	return c.putUser(ctx, tok, u)
}

// CredentialCount returns how many credentials of any type (password,
// OTP, WebAuthn, ...) username has; 0 for a user Keycloak doesn't know (an
// LDAP user may be imported by the lookup). A failed lookup is an error,
// never 0.
func (c *Client) CredentialCount(ctx context.Context, username string) (int, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return 0, err
	}
	u, err := c.findUser(ctx, tok, username)
	if err != nil || u == nil {
		return 0, err
	}
	creds, err := c.credentials(ctx, tok, str(u.ID))
	if err != nil {
		return 0, err
	}
	return len(creds), nil
}

// RemovePasskeys deletes every WebAuthn credential of username, adds
// PasskeyAction if requireNew, and signs the user out. It returns how many
// credentials were deleted.
func (c *Client) RemovePasskeys(ctx context.Context, username string, requireNew bool) (int, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return 0, err
	}
	u, err := c.importUser(ctx, tok, username)
	if err != nil {
		return 0, err
	}
	id := str(u.ID)
	creds, err := c.credentials(ctx, tok, id)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, cr := range creds {
		if !passkeyTypes[cr.Type] {
			continue
		}
		err := c.api().DeleteCredentials(ctx, tok, Realm, url.PathEscape(id), url.PathEscape(cr.ID))
		if err != nil && statusCode(err) != http.StatusNotFound {
			return n, opErr("delete credential", err)
		}
		n++
	}
	if requireNew {
		if err := c.addAction(ctx, tok, u, PasskeyAction); err != nil {
			return n, err
		}
	}
	return n, c.logout(ctx, tok, id)
}

// RemoveAuthenticators deletes every authenticator app (otp credential) of
// username and signs the user out; passkeys and the password stay. It
// returns how many were deleted.
func (c *Client) RemoveAuthenticators(ctx context.Context, username string) (int, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return 0, err
	}
	u, err := c.importUser(ctx, tok, username)
	if err != nil {
		return 0, err
	}
	id := str(u.ID)
	creds, err := c.credentials(ctx, tok, id)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, cr := range creds {
		if cr.Type != OTPType {
			continue
		}
		err := c.api().DeleteCredentials(ctx, tok, Realm, url.PathEscape(id), url.PathEscape(cr.ID))
		if err != nil && statusCode(err) != http.StatusNotFound {
			return n, opErr("delete credential", err)
		}
		n++
	}
	return n, c.logout(ctx, tok, id)
}

// OTPPolicy is the realm's OTP policy and the max_auth_age (seconds) of the
// CONFIGURE_TOTP and delete_credential required actions (T12, the doctor's
// drift check). A missing or unreadable max_auth_age is 0.
type OTPPolicy struct {
	Type, Algorithm                           string
	Digits, Period, LookAhead, InitialCounter int
	CodeReusable                              bool
	ConfigureMaxAge, DeleteMaxAge             int
	// Unset names the realm's otpPolicy* fields that are absent (review
	// T7-L1): their zero values above would read as the wanted ones, so
	// the drift check reports these instead.
	Unset []string
}

// OTPPolicy reads the realm's OTP policy and the two required actions'
// max_auth_age. A required action without a config (404) reads as 0.
func (c *Client) OTPPolicy(ctx context.Context) (*OTPPolicy, error) {
	tok, err := c.token(ctx)
	if err != nil {
		return nil, err
	}
	base := c.BaseURL + "/admin/realms/" + Realm
	resp, err := c.api().GetRequestWithBearerAuth(ctx, tok).Get(base)
	if err != nil {
		return nil, fmt.Errorf("read the realm: %w", err)
	}
	if resp.IsError() {
		return nil, &HTTPError{Op: "read the realm", Status: resp.StatusCode()}
	}
	var r struct {
		Type           *string `json:"otpPolicyType"`
		Algorithm      *string `json:"otpPolicyAlgorithm"`
		Digits         *int    `json:"otpPolicyDigits"`
		Period         *int    `json:"otpPolicyPeriod"`
		LookAhead      *int    `json:"otpPolicyLookAheadWindow"`
		InitialCounter *int    `json:"otpPolicyInitialCounter"`
		CodeReusable   *bool   `json:"otpPolicyCodeReusable"`
	}
	if err := json.Unmarshal(resp.Body(), &r); err != nil {
		return nil, fmt.Errorf("read the realm: %w", err)
	}
	p := &OTPPolicy{}
	str := func(v *string, name string, dst *string) {
		if v == nil {
			p.Unset = append(p.Unset, name)
			return
		}
		*dst = *v
	}
	num := func(v *int, name string, dst *int) {
		if v == nil {
			p.Unset = append(p.Unset, name)
			return
		}
		*dst = *v
	}
	str(r.Type, "otpPolicyType", &p.Type)
	str(r.Algorithm, "otpPolicyAlgorithm", &p.Algorithm)
	num(r.Digits, "otpPolicyDigits", &p.Digits)
	num(r.Period, "otpPolicyPeriod", &p.Period)
	num(r.LookAhead, "otpPolicyLookAheadWindow", &p.LookAhead)
	if r.CodeReusable == nil {
		p.Unset = append(p.Unset, "otpPolicyCodeReusable")
	} else {
		p.CodeReusable = *r.CodeReusable
	}
	num(r.InitialCounter, "otpPolicyInitialCounter", &p.InitialCounter)
	for alias, dst := range map[string]*int{"CONFIGURE_TOTP": &p.ConfigureMaxAge, "delete_credential": &p.DeleteMaxAge} {
		resp, err := c.api().GetRequestWithBearerAuth(ctx, tok).Get(base + "/authentication/required-actions/" + url.PathEscape(alias) + "/config")
		if err != nil {
			return nil, fmt.Errorf("read the %s config: %w", alias, err)
		}
		if resp.StatusCode() == http.StatusNotFound {
			continue
		}
		if resp.IsError() {
			return nil, &HTTPError{Op: "read the " + alias + " config", Status: resp.StatusCode()}
		}
		var cfg struct {
			Config map[string]string `json:"config"`
		}
		if json.Unmarshal(resp.Body(), &cfg) == nil {
			if v, err := strconv.Atoi(cfg.Config["max_auth_age"]); err == nil && v > 0 {
				*dst = v
			}
		}
	}
	return p, nil
}

// ErrPasskeyNotFound: the credential id isn't one of the user's passkeys
// (unknown, another person's, or not a passkey type).
var ErrPasskeyNotFound = errors.New("no such passkey")

// ErrPasskeyLabelTaken: another of the user's credentials already has
// that label (case-insensitively; Keycloak refuses duplicates too).
var ErrPasskeyLabelTaken = errors.New("another sign-in method has that name")

// SetPasskeyLabel renames one of username's passkeys (contract §5.1,
// polish 1): Keycloak's own credential userLabel, through PUT
// /users/{id}/credentials/{credentialID}/userLabel (text/plain). The id
// must be one of the user's credentials and a passkey type, else
// ErrPasskeyNotFound; a label another of their credentials has
// (strings.EqualFold; the passkey's own name recased is not a duplicate)
// or Keycloak's 409 is ErrPasskeyLabelTaken. old is the label before; an
// unchanged label returns at once (before the duplicate check: saving an
// unchanged name never 409s, even if another credential shares it). An unknown user is ErrUserNotFound.
func (c *Client) SetPasskeyLabel(ctx context.Context, username, credentialID, label string) (old string, err error) {
	return c.setCredentialLabel(ctx, username, credentialID, label, passkeyTypes, ErrPasskeyNotFound)
}

// ErrAuthenticatorNotFound: the credential id isn't one of the user's
// authenticator apps (unknown, another person's, or not an otp).
var ErrAuthenticatorNotFound = errors.New("no such authenticator app")

// SetAuthenticatorLabel renames one of username's authenticator apps (T6),
// as SetPasskeyLabel does a passkey: an id that isn't one of their otp
// credentials is ErrAuthenticatorNotFound; a duplicate is
// ErrPasskeyLabelTaken.
func (c *Client) SetAuthenticatorLabel(ctx context.Context, username, credentialID, label string) (old string, err error) {
	return c.setCredentialLabel(ctx, username, credentialID, label, map[string]bool{OTPType: true}, ErrAuthenticatorNotFound)
}

// setCredentialLabel renames one of username's credentials whose type is in
// types (else notFound); see SetPasskeyLabel.
func (c *Client) setCredentialLabel(ctx context.Context, username, credentialID, label string, types map[string]bool, notFound error) (old string, err error) {
	tok, err := c.token(ctx)
	if err != nil {
		return "", err
	}
	u, err := c.importUser(ctx, tok, username)
	if err != nil {
		return "", err
	}
	id := str(u.ID)
	creds, err := c.credentials(ctx, tok, id)
	if err != nil {
		return "", err
	}
	found := false
	for _, cr := range creds {
		if cr.ID == credentialID {
			if !types[cr.Type] {
				return "", notFound
			}
			found, old = true, cr.Label
		}
	}
	if !found {
		return "", notFound
	}
	if old == label {
		return old, nil // unchanged: never a duplicate, nothing to send
	}
	for _, cr := range creds {
		if cr.ID != credentialID && strings.EqualFold(cr.Label, label) {
			return old, ErrPasskeyLabelTaken
		}
	}
	if err := c.api().UpdateCredentialUserLabel(ctx, tok, Realm, url.PathEscape(id), url.PathEscape(credentialID), label); err != nil {
		switch statusCode(err) {
		case http.StatusConflict:
			return old, ErrPasskeyLabelTaken
		case http.StatusNotFound:
			return old, notFound
		}
		return old, opErr("set credential label", err)
	}
	return old, nil
}

func (c *Client) logout(ctx context.Context, tok, id string) error {
	if err := c.api().LogoutAllSessions(ctx, tok, Realm, url.PathEscape(id)); err != nil {
		return opErr("sign out user", err)
	}
	return nil
}

// LogoutUser ends every Keycloak session of username. A user Keycloak has
// never imported has no sessions: that's not an error.
func (c *Client) LogoutUser(ctx context.Context, username string) error {
	tok, err := c.token(ctx)
	if err != nil {
		return err
	}
	u, err := c.findUser(ctx, tok, username)
	if err != nil || u == nil {
		return err
	}
	return c.logout(ctx, tok, str(u.ID))
}

// DeleteUserByID removes a user from Keycloak's database (and its
// sessions). With the READ_ONLY LDAP federation this never touches LLDAP.
// A missing user is not an error.
func (c *Client) DeleteUserByID(ctx context.Context, id string) error {
	if !ValidUserID(id) {
		return fmt.Errorf("invalid user id")
	}
	tok, err := c.token(ctx)
	if err != nil {
		return err
	}
	err = c.api().DeleteUser(ctx, tok, Realm, url.PathEscape(id))
	switch code := statusCode(err); {
	case err == nil || code == http.StatusNotFound:
		return nil
	case code >= 500:
		// Deleting a federated user, Keycloak removes its copy and can then
		// fail on an optimistic lock (HTTP 500): look the id up again; gone
		// = removed.
		if _, gerr := c.api().GetUserByID(ctx, tok, Realm, url.PathEscape(id)); statusCode(gerr) == http.StatusNotFound {
			return nil
		}
	}
	return opErr("delete user", err)
}
