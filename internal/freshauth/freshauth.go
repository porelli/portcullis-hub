// Package freshauth verifies a proof that a person signed in just now
// (contract §8 "Fresh-auth client", §5.1, §8.1 "Session methods"): the
// browser runs an OIDC authorization-code flow with PKCE on the Hub-owned
// public Keycloak client ClientID in a popup and posts the code, its PKCE
// verifier and the nonce; the Hub exchanges the code itself (Keycloak's
// codes are single-use, so a replay fails) and checks the ID token.
//
// Shared by the file-sharing and certificates projects. Libraries:
// golang.org/x/oauth2 (the code exchange with oauth2.VerifierOption) and
// github.com/coreos/go-oidc/v3 (signature over the realm's JWKS, issuer,
// audience, expiry, algorithms); the remaining claim checks are here.
//
// Nothing a proof carries — code, verifier, nonce, tokens — ever reaches a
// log line, an error text or an Error's Reason: every refusal is an *Error
// whose Error() is the fixed Message and whose Reason is one of this
// package's fixed strings.
package freshauth

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/portcullis/hub/internal/signin"
)

// ClientID is the Hub-owned Keycloak client (also its owner tag).
const ClientID = "portcullis-fresh-auth"

// MaxAge is how old the sign-in (auth_time) may be.
const MaxAge = 5 * time.Minute

// clockSkew is how far in the future iat / auth_time may be.
const clockSkew = 60 * time.Second

// Message is the one text every refusal answers (403).
const Message = "a fresh sign-in is required"

// ErrRequired is the one refusal sentinel (Plan 6 Task 1). Every fresh-sign-in
// refusal wraps it, so the UI can branch on the kind without matching text.
var ErrRequired = errors.New(Message)

// FreshMethods are the values pc_fresh may carry: the seven sign-in method
// ids (contract §8.1 "Methods"), each only while Config.Accepted lists it
// (switched on). Anything else (a setup link's inv, an amr value, a
// family) is refused whatever Accepted returns. Which of them approves an
// action is not decided here: the Hub checks the method against the
// action's governing template (contract §8 "Governing template").
//
// The claim pc_fresh is set by the Keycloak extension's portcullis-fresh
// mapper on the fresh-auth client, from this authentication's notes only:
// the authenticator that actually ran in this sign-in (a passkey kind,
// yubikey_cert, totp or password; never an SSO session reused or a setup link).
// amr never decides the method — Keycloak accumulates it over the SSO
// session (10 h), so a fresh password sign-in could still carry an older
// hwk. It is read only to refuse a pc_fresh totp without any primary
// method in it (a code is never the only proof).
var FreshMethods = []string{"password", "totp", "passkey_synced", "browser_cert", "passkey_device", "security_key", "yubikey_cert"}

// ClaimFresh is the ID token claim naming this authentication's method.
const ClaimFresh = "pc_fresh"

// supportedAlgs are the only ID token signature algorithms accepted.
var supportedAlgs = []string{oidc.RS256, oidc.ES256}

// Bounds on what a browser may post (contract §5.1 caps the body at 8 KiB).
const (
	maxCode  = 4096
	maxNonce = 512
)

// codeVerifierRe is RFC 7636 §4.1: 43–128 unreserved characters.
var codeVerifierRe = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)

// Config wires a Verifier.
type Config struct {
	Issuer       string // <public>/realms/portcullis
	TokenURL     string // http://keycloak:8080/realms/portcullis/protocol/openid-connect/token
	JWKSURL      string // http://keycloak:8080/realms/portcullis/protocol/openid-connect/certs
	AuthorizeURL string // <public>/realms/portcullis/protocol/openid-connect/auth
	RedirectURI  string // https://people.<domain>/
	// ClientID is the Keycloak client the proofs come from; "" is ClientID
	// (portcullis-fresh-auth), so existing callers don't change. The CLI's
	// verifier sets "portcullis-cli" (contract §18.2).
	ClientID string
	// RedirectURIs, when set, replaces RedirectURI: the proof's own
	// Proof.RedirectURI must be exactly one of them, and the code is
	// exchanged with it (the CLI's three loopback URLs).
	RedirectURIs []string
	HTTP         *http.Client
	Now          func() time.Time
	// Accepted returns the fresh methods (FreshMethods) switched on right
	// now; read on every proof. nil, or a method missing from its answer,
	// refuses (fail closed).
	Accepted func() []string
}

// Proof is what the browser posts. RedirectURI is read only by a
// Verifier with Config.RedirectURIs.
type Proof struct{ Code, CodeVerifier, Nonce, RedirectURI string }

// Result is an accepted proof.
type Result struct {
	User     string // lowercase
	AuthTime time.Time
	// Method is pc_fresh: one of FreshMethods, switched on at Verify (the
	// governing template is the Hub's check).
	Method string
	// SID is the ID token's sid, the Keycloak session the sign-in ran in
	// ("" when the token has none, or it isn't a string).
	SID string
	// Impersonated is set when the ID token carries an act or pc_imp key,
	// whatever its value (a session as someone else). Verify doesn't
	// refuse it; callers that must (SSH certificates) do.
	Impersonated bool
}

// ReasonUnreachable: the token endpoint or the realm's keys (JWKS)
// couldn't be reached (a Hub-side outage, not the caller's refusal: the
// Hub answers 503).
const ReasonUnreachable = "code exchange failed: Keycloak unreachable"

// Error is a refused proof: always answered 403 with Message; Reason
// (a fixed string, never a proof value) goes only to the audit.
type Error struct{ Reason string }

func (e *Error) Error() string { return Message }

// Status is the HTTP status of every refusal.
func (e *Error) Status() int { return http.StatusForbidden }

func refuse(reason string) error { return &Error{Reason: reason} }

// Verifier checks proofs. Safe for concurrent use.
type Verifier struct {
	cfg      Config
	oauth    *oauth2.Config
	verifier *oidc.IDTokenVerifier
}

// New returns a Verifier. The keys are fetched from cfg.JWKSURL on first
// use and cached (re-fetched for an unknown key id). A Config without an
// issuer, token URL or JWKS URL gives a Verifier that refuses every proof.
func New(cfg Config) *Verifier {
	if cfg.HTTP == nil {
		cfg.HTTP = &http.Client{Timeout: 10 * time.Second}
	}
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.ClientID == "" {
		cfg.ClientID = ClientID
	}
	v := &Verifier{cfg: cfg}
	if cfg.Issuer == "" || cfg.TokenURL == "" || cfg.JWKSURL == "" || (cfg.RedirectURI == "" && len(cfg.RedirectURIs) == 0) {
		return v
	}
	v.oauth = &oauth2.Config{
		ClientID:    cfg.ClientID,
		Endpoint:    oauth2.Endpoint{AuthURL: cfg.AuthorizeURL, TokenURL: cfg.TokenURL, AuthStyle: oauth2.AuthStyleInParams},
		RedirectURL: cfg.RedirectURI,
	}
	keys := oidc.NewRemoteKeySet(oidc.ClientContext(context.Background(), cfg.HTTP), cfg.JWKSURL)
	v.verifier = oidc.NewVerifier(cfg.Issuer, keys, &oidc.Config{
		ClientID:             cfg.ClientID,
		SupportedSigningAlgs: supportedAlgs,
		Now:                  cfg.Now,
	})
	return v
}

// AuthorizeInfo is what the page needs to start the popup flow.
type AuthorizeInfo struct {
	AuthorizeURL string `json:"authorize_url"`
	ClientID     string `json:"client_id"`
	RedirectURI  string `json:"redirect_uri"`
	// PcMethod is "totp" when the view's governing template accepts only
	// a code as a fresh method (T9): the page then adds pc_method=totp to
	// the authorize URL. Any other value is never set.
	PcMethod string `json:"pc_method,omitempty"`
	// Refusal (final review M1): set when none of the person's set-up
	// methods can pass the view's governing rule; the page shows it
	// instead of opening the popup.
	Refusal string `json:"refusal,omitempty"`
}

// Info returns the authorize endpoint, client id and redirect URI.
func (v *Verifier) Info() AuthorizeInfo {
	return AuthorizeInfo{AuthorizeURL: v.cfg.AuthorizeURL, ClientID: v.cfg.ClientID, RedirectURI: v.cfg.RedirectURI}
}

// claims are the ID token claims checked here (go-oidc checks iss, aud,
// exp and the signature).
type claims struct {
	Subject  string          `json:"sub"`
	AZP      *string         `json:"azp"`
	AuthTime *int64          `json:"auth_time"`
	IssuedAt *int64          `json:"iat"`
	Fresh    json.RawMessage `json:"pc_fresh"`
	Username *string         `json:"preferred_username"`
	// SID is read loosely: a sid that isn't a string is no sid.
	SID json.RawMessage `json:"sid"`
	// AMR is read loosely (anything but an array of strings is none); it
	// is read only for pc_fresh totp (primaryInAMR).
	AMR json.RawMessage `json:"amr"`
}

// Verify exchanges p.Code (with the PKCE verifier) and checks the ID token
// for user (compared lowercased). Any failure is an *Error.
func (v *Verifier) Verify(ctx context.Context, p Proof, user string) (*Result, error) {
	user = strings.ToLower(user)
	if user == "" {
		return nil, refuse("no caller")
	}
	return v.verify(ctx, p, user)
}

// VerifyAnyUser is Verify without a caller to compare: every other check
// runs, and Result.User is the ID token's preferred_username, lowercased
// (the CLI, which has no session: contract §18.2).
func (v *Verifier) VerifyAnyUser(ctx context.Context, p Proof) (*Result, error) {
	return v.verify(ctx, p, "")
}

// verify checks a proof; user "" takes the username from the token.
func (v *Verifier) verify(ctx context.Context, p Proof, user string) (*Result, error) {
	if v.oauth == nil || v.verifier == nil {
		return nil, refuse("fresh auth is not configured")
	}
	oc := v.oauth
	if len(v.cfg.RedirectURIs) > 0 {
		if !slices.Contains(v.cfg.RedirectURIs, p.RedirectURI) {
			return nil, refuse("redirect uri is not one of the client's")
		}
		cp := *v.oauth
		cp.RedirectURL = p.RedirectURI
		oc = &cp
	}
	switch {
	case p.Code == "" || len(p.Code) > maxCode:
		return nil, refuse("missing or oversized code")
	case !codeVerifierRe.MatchString(p.CodeVerifier):
		return nil, refuse("malformed code verifier")
	case p.Nonce == "" || len(p.Nonce) > maxNonce:
		return nil, refuse("missing or oversized nonce")
	}
	now := v.cfg.Now()

	tok, err := oc.Exchange(oidc.ClientContext(ctx, v.cfg.HTTP), p.Code, oauth2.VerifierOption(p.CodeVerifier))
	if err != nil {
		var re *oauth2.RetrieveError
		if errors.As(err, &re) {
			if re.ErrorCode == "invalid_grant" {
				return nil, refuse("code exchange refused: invalid_grant (expired, replayed or wrong verifier)")
			}
			return nil, refuse("code exchange refused by Keycloak")
		}
		return nil, refuse(ReasonUnreachable)
	}
	raw, _ := tok.Extra("id_token").(string)
	if raw == "" {
		return nil, refuse("no id token in the token response")
	}
	idt, err := v.verifier.Verify(ctx, raw)
	if err != nil {
		return nil, refuse(oidcReason(err))
	}
	var c claims
	if err := idt.Claims(&c); err != nil {
		return nil, refuse("malformed id token claims")
	}

	// aud contains the client (go-oidc); azp, when present, is the client;
	// several audiences need azp.
	if c.AZP != nil && *c.AZP != v.cfg.ClientID {
		return nil, refuse("azp is another client")
	}
	if c.AZP == nil && len(idt.Audience) != 1 {
		return nil, refuse("several audiences without azp")
	}
	if c.IssuedAt == nil {
		return nil, refuse("missing iat")
	}
	if time.Unix(*c.IssuedAt, 0).After(now.Add(clockSkew)) {
		return nil, refuse("iat in the future")
	}
	if idt.Nonce == "" {
		return nil, refuse("missing nonce in the id token")
	}
	if subtle.ConstantTimeCompare([]byte(idt.Nonce), []byte(p.Nonce)) != 1 {
		return nil, refuse("nonce mismatch")
	}
	if c.AuthTime == nil {
		return nil, refuse("missing auth_time")
	}
	authTime := time.Unix(*c.AuthTime, 0)
	if authTime.Before(now.Add(-MaxAge)) {
		return nil, refuse("sign-in older than 5 minutes")
	}
	if authTime.After(now.Add(clockSkew)) {
		return nil, refuse("auth_time in the future")
	}
	method, reason := v.freshMethod(c.Fresh)
	if reason != "" {
		return nil, refuse(reason)
	}
	// A code is never the only proof (controller ruling, defence in depth
	// beside the extension's flow): pc_fresh totp needs a primary method
	// (any other known method) in amr as well. This check is session-level
	// (Keycloak builds amr over the SSO session, so an earlier password in
	// the session satisfies it); the binding rule is the extension's: it
	// sets pc_fresh totp only with a primary method of the same
	// authentication (review L4).
	if method == string(signin.TOTP) && !primaryInAMR(c.AMR) {
		return nil, refuse("pc_fresh names totp without a primary method in amr")
	}
	if idt.Subject == "" {
		return nil, refuse("missing sub")
	}
	if c.Username == nil || *c.Username == "" {
		return nil, refuse("missing preferred_username")
	}
	got := strings.ToLower(*c.Username)
	if user == "" {
		user = got
	} else if got != user {
		return nil, refuse("signed in as another person")
	}
	var all map[string]json.RawMessage
	if err := idt.Claims(&all); err != nil {
		return nil, refuse("malformed id token claims")
	}
	_, act := all["act"]
	_, imp := all["pc_imp"]
	return &Result{User: user, AuthTime: authTime, Method: method, SID: sidOf(c.SID), Impersonated: act || imp}, nil
}

// primaryInAMR reports whether raw (the amr claim) is an array of strings
// holding a known method other than totp (pwd, spk, dpk, hwk, mtls, file;
// inv and unknown values never count).
func primaryInAMR(raw json.RawMessage) bool {
	var amr []string
	if len(raw) == 0 || json.Unmarshal(raw, &amr) != nil {
		return false
	}
	for _, a := range amr {
		if m, ok := signin.MethodForAMR(a); ok && m != signin.TOTP {
			return true
		}
	}
	return false
}

// sidOf is the sid claim when it is a string, else "".
func sidOf(raw json.RawMessage) string {
	var s string
	if len(raw) == 0 || json.Unmarshal(raw, &s) != nil {
		return ""
	}
	return s
}

// freshMethod checks pc_fresh (raw): a JSON string, one of FreshMethods
// (exact), and among Accepted's answer. Anything else is a refusal reason.
func (v *Verifier) freshMethod(raw json.RawMessage) (string, string) {
	var m string
	if len(raw) == 0 || json.Unmarshal(raw, &m) != nil || m == "" {
		return "", "missing " + ClaimFresh
	}
	if !slices.Contains(FreshMethods, m) {
		return "", ClaimFresh + " is not a sign-in method"
	}
	if v.cfg.Accepted == nil || !slices.Contains(v.cfg.Accepted(), m) {
		return "", ClaimFresh + " names a method that is switched off"
	}
	return m, ""
}

// oidcReason maps a go-oidc error to a fixed reason (its texts may quote
// claim values).
func oidcReason(err error) string {
	var te *oidc.TokenExpiredError
	if errors.As(err, &te) {
		return "id token expired"
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "different provider"):
		return "id token from another issuer"
	case strings.Contains(msg, "expected audience"):
		return "id token audience is not the fresh-auth client"
	case strings.Contains(msg, "signing algorithm") || strings.Contains(msg, "unsupported") || strings.Contains(msg, "malformed jwt"):
		return "id token malformed or signed with an unsupported algorithm"
	case strings.Contains(msg, "fetching keys"):
		// N3: the realm's JWKS can't be fetched — a Hub-side outage
		// (503, not the caller's refusal); a bad signature or an unknown
		// kid never says this.
		return ReasonUnreachable
	case strings.Contains(msg, "signature") || strings.Contains(msg, "keys"):
		return "id token signature not verified by the realm's keys"
	case strings.Contains(msg, "nbf"):
		return "id token not yet valid"
	}
	return "id token not verified"
}
