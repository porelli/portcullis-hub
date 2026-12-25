// Package domains calls core's domains service (integration contract
// §12.2): enroll extra domains with their DNS provider credentials, list
// their status, replace the credentials, remove them. The Hub forwards
// credentials once and forgets them: this package never keeps, logs or
// returns them, and redacts them from every error it builds.
package domains

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/portcullis/hub/internal/fsutil"
)

// Defaults (contract §12.1).
const (
	DefaultAPIURL     = "http://domains:8080"
	DefaultSecretFile = "/run/portcullis/domains/api-secret"
)

// ErrNotConfigured means the API secret file is missing, unreadable or too
// short: the Hub's Domains section is disabled and says why.
var ErrNotConfigured = errors.New("domains service not configured")

// ErrUnreachable wraps a failed connection (the service is down).
var ErrUnreachable = errors.New("domains service unreachable")

// APIError is a non-2xx answer.
type APIError struct {
	Status  int
	Message string // the service's {"error"}, truncated; never a credential
	// Kind is the service's error_kind when it matches kindRe (e.g.
	// zone_signing_needs_confirm); Zone its zone (a hostname, else "").
	Kind string
	Zone string
}

// KindZoneSigningNeedsConfirm: POST /domains/{name}/dnssec would turn
// signing on for a zone other than the domain itself that isn't signed
// yet, and the request didn't name it (contract §12.2).
const KindZoneSigningNeedsConfirm = "zone_signing_needs_confirm"

var (
	kindRe = regexp.MustCompile(`^[a-z_]{1,40}$`)
	zoneRe = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$`)
)

// NormZone is a zone as compared: lowercase, trimmed, no trailing dot.
func NormZone(z string) string {
	return strings.TrimSuffix(strings.ToLower(strings.TrimSpace(z)), ".")
}

// ValidZone: z (normalised) is a hostname of at most 253 bytes.
func ValidZone(z string) bool { return len(z) <= 253 && zoneRe.MatchString(z) }

func (e *APIError) Error() string {
	if e.Message != "" {
		return fmt.Sprintf("domains service: HTTP %d: %s", e.Status, e.Message)
	}
	return fmt.Sprintf("domains service: HTTP %d", e.Status)
}

// Domain is the service's domain object (§12.2).
type Domain struct {
	Name         string     `json:"name"`
	Provider     string     `json:"provider"`
	RecordsOK    bool       `json:"records_ok"`
	CertNotAfter *time.Time `json:"cert_not_after"`
	LastError    string     `json:"last_error"`
	State        string     `json:"state"`
	// CAAOK: the last plan found caa.would_issue (NEW, DNS hardening);
	// DNSSEC: the last plan's dnssec.state ("" before the first plan).
	CAAOK  bool   `json:"caa_ok"`
	DNSSEC string `json:"dnssec"`
}

// Record sets (contract §12.4).
const (
	SetAddress = "address"
	SetCAA     = "caa"
	SetNoMail  = "nomail"
	// SetMail is the mail set (NEW, mail; §12.4): written with
	// SetMailSet, never through Sets' apply alone.
	SetMail = "mail"
)

// MailRecord is one wanted record of the mail set (§12.2 sets/mail).
type MailRecord struct {
	Name  string `json:"name"`
	Type  string `json:"type"`
	TTL   int    `json:"ttl"`
	Value string `json:"value"`
}

// MaxMailRecords is the most records sets/mail takes (§12.2).
const MaxMailRecords = 200

// Sets is every record set, in apply order.
var Sets = []string{SetAddress, SetCAA, SetNoMail}

// PlanItem is one row of a DNS plan (contract §12.2).
type PlanItem struct {
	Set      string   `json:"set"`
	Name     string   `json:"name"`
	Type     string   `json:"type"`
	Want     []string `json:"want"`
	Live     []string `json:"live"`
	Status   string   `json:"status"`   // ok, missing, wrong, foreign, unknown
	Severity string   `json:"severity"` // ok, info, warning, problem
	Fix      string   `json:"fix"`      // auto, manual, none
	Steps    []string `json:"steps"`
	// CanFix is the Hub's (never the service's): can_write, fix auto and
	// status not ok (FillDerived).
	CanFix bool `json:"can_fix"`
}

// DS is one DS record value for the registrar.
type DS struct {
	KeyTag     int    `json:"key_tag"`
	Algorithm  int    `json:"algorithm"`
	DigestType int    `json:"digest_type"`
	Digest     string `json:"digest"`
}

// PlanCAA is a plan's CAA judgement.
type PlanCAA struct {
	Issuer     string `json:"issuer"`
	AccountURI string `json:"account_uri"`
	WouldIssue bool   `json:"would_issue"`
	// Account is AccountURI shortened by the Hub (ShortAccount; "" when
	// the CAA names the CA only). Never decoded from the service.
	Account string `json:"account"`
	// Relaxed is the fail-safe ACME flip's window (§12.1): nil = none
	// (the service reported none, or an older service without it).
	Relaxed *CAARelaxed `json:"relaxed"`
}

// The relaxed window's causes; anything else the service sends is
// CauseUnknown.
const (
	CauseAccountSwitch = "account_switch"
	CausePinRemoved    = "pin_removed"
	CauseUnknown       = "unknown"
)

// CAARelaxed is a relaxed CAA window: the live CAA lets any account of
// the issuer through until Until (nil = unknown: the UI says "until the
// server's next check").
type CAARelaxed struct {
	Until *time.Time `json:"until"`
	Cause string     `json:"cause"` // account_switch | pin_removed | unknown
}

// UnmarshalJSON decodes the service's CAA object: issuer, account_uri,
// would_issue as they are; relaxed (a bool), relaxed_until (RFC 3339 or
// null) and relaxed_cause become Relaxed, leniently (a wrong type or a
// bad time is "not given", an unknown cause CauseUnknown; relaxed not
// true is nil). The Hub's own form ({until, cause}) decodes too. Nothing
// else (account included: the Hub derives it) is read.
func (c *PlanCAA) UnmarshalJSON(b []byte) error {
	var raw struct {
		Issuer       string          `json:"issuer"`
		AccountURI   string          `json:"account_uri"`
		WouldIssue   bool            `json:"would_issue"`
		Relaxed      json.RawMessage `json:"relaxed"`
		RelaxedUntil json.RawMessage `json:"relaxed_until"`
		RelaxedCause json.RawMessage `json:"relaxed_cause"`
	}
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	*c = PlanCAA{Issuer: raw.Issuer, AccountURI: raw.AccountURI, WouldIssue: raw.WouldIssue}
	var on bool
	var obj struct {
		Until json.RawMessage `json:"until"`
		Cause json.RawMessage `json:"cause"`
	}
	switch {
	case json.Unmarshal(raw.Relaxed, &on) == nil && on:
		c.Relaxed = &CAARelaxed{Until: lenientTime(raw.RelaxedUntil), Cause: lenientCause(raw.RelaxedCause)}
	case len(raw.Relaxed) > 0 && raw.Relaxed[0] == '{' && json.Unmarshal(raw.Relaxed, &obj) == nil:
		c.Relaxed = &CAARelaxed{Until: lenientTime(obj.Until), Cause: lenientCause(obj.Cause)}
	}
	return nil
}

// lenientTime: an RFC 3339 string, else nil.
func lenientTime(m json.RawMessage) *time.Time {
	var s string
	if json.Unmarshal(m, &s) != nil {
		return nil
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return nil
	}
	return &t
}

// lenientCause: a known cause, else CauseUnknown.
func lenientCause(m json.RawMessage) string {
	var s string
	json.Unmarshal(m, &s)
	switch s {
	case CauseAccountSwitch, CausePinRemoved:
		return s
	}
	return CauseUnknown
}

// shortAccountMax is ShortAccount's longest answer, in characters.
const shortAccountMax = 40

// ShortAccount is an ACME account URI as the UI shows it: the host's
// first label, "…/" and the last two path segments
// ("acme-v02…/acct/2184"), at most 40 characters ("" stays "").
func ShortAccount(uri string) string {
	uri = strings.TrimSpace(uri)
	if uri == "" {
		return ""
	}
	u, err := url.Parse(uri)
	if err != nil || u.Hostname() == "" {
		return clipRunes(uri, shortAccountMax)
	}
	label, _, _ := strings.Cut(u.Hostname(), ".")
	label = clipRunes(label, 16)
	var segs []string
	for _, s := range strings.Split(u.Path, "/") {
		if s != "" {
			segs = append(segs, s)
		}
	}
	if len(segs) == 0 {
		return label + "…"
	}
	if len(segs) > 2 {
		segs = segs[len(segs)-2:]
	}
	tail := []rune(strings.Join(segs, "/"))
	if budget := shortAccountMax - utf8.RuneCountInString(label) - 2; len(tail) > budget {
		tail = append([]rune("…"), tail[len(tail)-(budget-1):]...)
	}
	return label + "…/" + string(tail)
}

// clipRunes is s cut to at most n characters, the last one "…" when cut.
func clipRunes(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n-1]) + "…"
}

// PlanDNSSEC is a plan's DNSSEC state of the zone.
type PlanDNSSEC struct {
	State           string   `json:"state"` // secure, unsigned, ds_missing, ds_mismatch, bogus, unknown
	Zone            string   `json:"zone"`
	ProviderCanSign bool     `json:"provider_can_sign"`
	DS              []DS     `json:"ds"`
	Steps           []string `json:"steps"`
	// CanSign is the Hub's (never the service's): can_write,
	// provider_can_sign and state unsigned (FillDerived).
	CanSign bool `json:"can_sign"`
	// WouldSignZone: the service's would_sign_zone (signing turns on a
	// zone other than the name itself: the sign request must name it),
	// kept only while CanSign (FillDerived); "" otherwise.
	WouldSignZone string `json:"would_sign_zone,omitempty"`
}

// FillDerived sets the plan's Hub-derived facts: caa.account, every
// item's can_fix and dnssec.can_sign, judged with canWrite (the main
// plan's caller passes false: nothing is fixed or signed there). Any
// value the service sent for them is overwritten.
func (p *Plan) FillDerived(canWrite bool) {
	p.CAA.Account = ShortAccount(p.CAA.AccountURI)
	for i := range p.Items {
		it := &p.Items[i]
		it.CanFix = canWrite && it.Fix == "auto" && it.Status != "ok"
	}
	p.DNSSEC.CanSign = canWrite && p.DNSSEC.ProviderCanSign && p.DNSSEC.State == "unsigned"
	if z := NormZone(p.DNSSEC.WouldSignZone); p.DNSSEC.CanSign && ValidZone(z) {
		p.DNSSEC.WouldSignZone = z
	} else {
		p.DNSSEC.WouldSignZone = ""
	}
}

// Plan is a name's DNS plan (contract §12.2): the same shape for an added
// domain and the main domain (CanWrite false).
type Plan struct {
	Name      string     `json:"name"`
	CheckedAt time.Time  `json:"checked_at"`
	CanWrite  bool       `json:"can_write"`
	Items     []PlanItem `json:"items"`
	CAA       PlanCAA    `json:"caa"`
	DNSSEC    PlanDNSSEC `json:"dnssec"`
}

// Assignable: records OK and a certificate valid at now (§12.3).
func (d Domain) Assignable(now time.Time) bool {
	return d.RecordsOK && d.CertNotAfter != nil && d.CertNotAfter.After(now)
}

// Client calls the domains API.
type Client struct {
	APIURL     string
	SecretFile string
	HTTP       *http.Client
}

// New returns a client. DELETE may wait for a running records step on the
// service, so the timeout is generous.
func New(apiURL, secretFile string) *Client {
	return &Client{APIURL: strings.TrimSuffix(apiURL, "/"), SecretFile: secretFile, HTTP: &http.Client{Timeout: 4 * time.Minute}}
}

func (c *Client) secret() (string, error) {
	if c.SecretFile == "" {
		return "", ErrNotConfigured
	}
	f, err := os.Open(c.SecretFile)
	if err != nil {
		return "", fmt.Errorf("%w: %s unreadable", ErrNotConfigured, c.SecretFile)
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 4096))
	if err != nil {
		return "", fmt.Errorf("%w: %s unreadable", ErrNotConfigured, c.SecretFile)
	}
	s := strings.TrimSpace(string(b))
	if len(s) < 32 {
		return "", fmt.Errorf("%w: %s must hold at least 32 characters", ErrNotConfigured, c.SecretFile)
	}
	return s, nil
}

// Available reports whether the secret is present (no network call).
func (c *Client) Available() error {
	_, err := c.secret()
	return err
}

// redact removes every credential value from msg.
func redact(msg string, creds map[string]string) string {
	for _, v := range creds {
		if len(v) < 4 {
			continue
		}
		for _, form := range []string{v, fmt.Sprintf("%q", v), url.QueryEscape(v), url.PathEscape(v)} {
			msg = strings.ReplaceAll(msg, form, "[redacted]")
		}
	}
	return msg
}

// do sends one request; creds (if any) are redacted from every error.
func (c *Client) do(ctx context.Context, method, path string, body any, creds map[string]string, out any) (int, error) {
	// The write fence (contract §20.5): a Hub standing by changes nothing.
	if err := fsutil.CheckRequest(method); err != nil {
		return 0, err
	}
	sec, err := c.secret()
	if err != nil {
		return 0, err
	}
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return 0, errors.New("encoding the request failed")
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.APIURL+path, rd)
	if err != nil {
		return 0, errors.New(redact(err.Error(), creds))
	}
	req.Header.Set("Authorization", "Bearer "+sec)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := fsutil.Do(c.HTTP, req)
	if err != nil {
		// The URL holds no secret; still never echo transport details that
		// could quote the request.
		return 0, fmt.Errorf("%w (%s)", ErrUnreachable, redact(strings.ReplaceAll(err.Error(), sec, "[redacted]"), creds))
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode/100 != 2 {
		var e struct {
			Error string `json:"error"`
			Kind  string `json:"error_kind"`
			Zone  string `json:"zone"`
		}
		_ = json.Unmarshal(raw, &e)
		// Redact first, then clip (on a rune boundary): clipping first could
		// cut a credential so that its remaining prefix escapes redaction.
		ae := &APIError{Status: resp.StatusCode, Message: clip(redact(e.Error, creds), 500)}
		if kindRe.MatchString(e.Kind) {
			ae.Kind = e.Kind
		}
		if z := NormZone(e.Zone); ValidZone(z) {
			ae.Zone = z
		}
		return resp.StatusCode, ae
	}
	if out != nil && len(raw) > 0 {
		if err := json.Unmarshal(raw, out); err != nil {
			return resp.StatusCode, fmt.Errorf("domains service: unexpected answer (HTTP %d)", resp.StatusCode)
		}
	}
	return resp.StatusCode, nil
}

// clip shortens s to at most n bytes on a rune boundary.
func clip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n] + "…"
}

func path(name string) string { return "/domains/" + url.PathEscape(name) }

// List returns every enrolled domain, sorted by name.
func (c *Client) List(ctx context.Context) ([]Domain, error) {
	var out []Domain
	if _, err := c.do(ctx, http.MethodGet, "/domains", nil, nil, &out); err != nil {
		return nil, err
	}
	if out == nil {
		out = []Domain{}
	}
	return out, nil
}

type credsBody struct {
	Provider    string            `json:"provider"`
	Credentials map[string]string `json:"credentials"`
}

// Enroll enrolls name with its provider credentials (sent once).
func (c *Client) Enroll(ctx context.Context, name, provider string, creds map[string]string) (Domain, error) {
	var d Domain
	_, err := c.do(ctx, http.MethodPut, path(name), credsBody{provider, creds}, creds, &d)
	return d, err
}

// SetToken replaces name's credentials (the provider may change).
func (c *Client) SetToken(ctx context.Context, name, provider string, creds map[string]string) (Domain, error) {
	var d Domain
	_, err := c.do(ctx, http.MethodPost, path(name)+"/token", credsBody{provider, creds}, creds, &d)
	return d, err
}

// Delete removes name; warning is set if some DNS records couldn't be
// removed.
func (c *Client) Delete(ctx context.Context, name string) (warning string, err error) {
	var w struct {
		Warning string `json:"warning"`
	}
	if _, err := c.do(ctx, http.MethodDelete, path(name), nil, nil, &w); err != nil {
		return "", err
	}
	return w.Warning, nil
}

func refreshQuery(refresh bool) string {
	if refresh {
		return "?refresh=1"
	}
	return ""
}

// Plan is name's DNS plan: the cached one, or (refresh) built again (the
// service builds at most one per 30 s per name).
func (c *Client) Plan(ctx context.Context, name string, refresh bool) (Plan, error) {
	var p Plan
	_, err := c.do(ctx, http.MethodGet, path(name)+"/dns"+refreshQuery(refresh), nil, nil, &p)
	return p, err
}

// MainPlan is the main domain's read-only plan (no credentials, public
// lookups only, can_write false).
func (c *Client) MainPlan(ctx context.Context, refresh bool) (Plan, error) {
	var p Plan
	_, err := c.do(ctx, http.MethodGet, "/main/dns"+refreshQuery(refresh), nil, nil, &p)
	return p, err
}

// ApplySets makes sets due on name: the records step runs in the
// background (state records).
func (c *Client) ApplySets(ctx context.Context, name string, sets []string) (Domain, error) {
	var d Domain
	_, err := c.do(ctx, http.MethodPost, path(name)+"/dns/apply", struct {
		Sets []string `json:"sets"`
	}{sets}, nil, &d)
	return d, err
}

// EnableDNSSEC asks the service to turn signing on for name's zone (a 409
// when the provider can't sign through its API; a 409
// zone_signing_needs_confirm when the zone isn't name itself, isn't
// signed yet and confirmZone doesn't name it). There is no way to turn it
// off. confirmZone "" sends no confirmation.
func (c *Client) EnableDNSSEC(ctx context.Context, name, confirmZone string) (Domain, error) {
	var d Domain
	_, err := c.do(ctx, http.MethodPost, path(name)+"/dnssec", struct {
		Enable             bool   `json:"enable"`
		ConfirmZoneSigning string `json:"confirm_zone_signing,omitempty"`
	}{true, confirmZone}, nil, &d)
	return d, err
}

// SetMailSet stores name's wanted mail records (PUT
// /domains/{name}/sets/mail): mail joins the domain's sets, nomail leaves.
func (c *Client) SetMailSet(ctx context.Context, name string, set MailSet) (Domain, error) {
	if len(set.Records) > MaxMailRecords {
		return Domain{}, fmt.Errorf("domains service: %d mail records (at most %d)", len(set.Records), MaxMailRecords)
	}
	if set.Records == nil {
		set.Records = []MailRecord{}
	}
	var d Domain
	_, err := c.do(ctx, http.MethodPut, path(name)+"/sets/mail", set, nil, &d)
	return d, err
}

// MailSet is PUT /domains/{name}/sets/mail's body (contract §12.2): the
// records and the shared rules' inputs the service judges them with
// (§19.7; relay_include "" = none).
type MailSet struct {
	Records      []MailRecord `json:"records"`
	MailHostname string       `json:"mail_hostname"`
	RelayInclude string       `json:"relay_include"`
	DMARCFloor   string       `json:"dmarc_floor"`
	Wildcard     bool         `json:"wildcard"`
	Draining     bool         `json:"draining"`
}

// DeleteMailSet removes name's mail set (DELETE /domains/{name}/sets/mail):
// its records go, nomail comes back when it was there before.
func (c *Client) DeleteMailSet(ctx context.Context, name string) (Domain, error) {
	var d Domain
	_, err := c.do(ctx, http.MethodDelete, path(name)+"/sets/mail", nil, nil, &d)
	return d, err
}
