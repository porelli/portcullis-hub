package hub

import (
	"context"
	"errors"
	"fmt"
	"log"
	"reflect"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/policy"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Enrolled domains (contract §12.3): the Hub enrolls, re-keys and removes
// domains through core's domains service, and keeps the last known list
// (names, provider, status — never credentials) in state.yaml. That list
// is the production DomainSource: it feeds host validation (assignable =
// records OK + a certificate valid now + the service reachable),
// extra_domains in the policy file and domains in portal-apps.json, also
// while the service is down. Credentials pass through EnrollDomain /
// ReplaceDomainToken once and are never stored, logged, audited or put in
// errors here.

// DomainUnreachable is the Domain state while the domains service can't be
// reached (or isn't configured): hosts on enrolled domains can't be newly
// assigned (503), existing ones stay.
const DomainUnreachable = "unreachable"

// DomainMissing is the state of a known domain the domains service no
// longer lists while instances still have hostnames on it: kept (never
// silently dropped — its hosts would stop resolving to a view and their
// instances would be stranded), not assignable, still an extra domain
// (extra_domains, sign-in routers and callbacks stay), logged loudly.
// Re-enrolling the name (EnrollDomain) or moving the hostnames ends it.
const DomainMissing = "missing"

// DomainsAPI is core's domains service (internal/domains.Client).
type DomainsAPI interface {
	Available() error
	List(ctx context.Context) ([]domains.Domain, error)
	Enroll(ctx context.Context, name, provider string, creds map[string]string) (domains.Domain, error)
	SetToken(ctx context.Context, name, provider string, creds map[string]string) (domains.Domain, error)
	Delete(ctx context.Context, name string) (warning string, err error)
	// DNS hardening (§12.2): the plan of an added domain and of the main
	// domain, applying record sets, turning DNSSEC signing on.
	Plan(ctx context.Context, name string, refresh bool) (domains.Plan, error)
	MainPlan(ctx context.Context, refresh bool) (domains.Plan, error)
	ApplySets(ctx context.Context, name string, sets []string) (domains.Domain, error)
	EnableDNSSEC(ctx context.Context, name, confirmZone string) (domains.Domain, error)
	// Mail (§12.2 sets/mail): an added domain's wanted mail records.
	SetMailSet(ctx context.Context, name string, set domains.MailSet) (domains.Domain, error)
	DeleteMailSet(ctx context.Context, name string) (domains.Domain, error)
}

// SetDomainsAPI connects the domains service; the known list in state.yaml
// becomes the domain source (it already is by default).
func (h *Hub) SetDomainsAPI(api DomainsAPI) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.domainsAPI = api
	h.domains = knownDomains{h}
	h.rebuildLocked()
}

// knownDomains is the DomainSource over state.yaml's last known list. Its
// Domains is called under h.mu and does no I/O.
type knownDomains struct{ h *Hub }

func (k knownDomains) Domains() []Domain {
	h := k.h
	out := []Domain{{Name: h.cfg.Domain, State: DomainReady}}
	now := time.Now()
	for _, d := range h.st.Domains {
		st := d.State
		switch {
		case h.domainsDeleting[d.Name]:
			st = "deleting"
		case d.State == DomainMissing:
			st = DomainMissing
		case !h.domainsReachable:
			st = DomainUnreachable
		case knownAssignable(d, now):
			st = DomainReady
		case st == DomainReady:
			st = "certificate expired"
		}
		out = append(out, Domain{Name: d.Name, State: st})
	}
	return out
}

func knownAssignable(d state.KnownDomain, now time.Time) bool {
	return d.RecordsOK && d.CertNotAfter != nil && d.CertNotAfter.After(now)
}

func toKnown(list []domains.Domain) []state.KnownDomain {
	out := make([]state.KnownDomain, 0, len(list))
	for _, d := range list {
		out = append(out, state.KnownDomain{Name: NormalizeHost(d.Name), Provider: d.Provider, RecordsOK: d.RecordsOK,
			CertNotAfter: d.CertNotAfter, LastError: d.LastError, State: d.State, CAAOK: d.CAAOK, DNSSEC: d.DNSSEC})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// validKnown drops (and logs) entries of the service's list that break the
// enrollment rules (§12.2, §12.3): not a valid hostname, the main domain or
// a parent of it, at or under a core host, or nested with another entry.
// The Hub never trusts the list to be what it enrolled.
func validKnown(main string, list []state.KnownDomain) []state.KnownDomain {
	out := make([]state.KnownDomain, 0, len(list))
	for _, d := range list {
		if why := domainNameProblem(d.Name, main); why != "" {
			log.Printf("domains: ignoring %q from the domains service: %s", d.Name, why)
			continue
		}
		nested := ""
		for _, o := range list {
			if o.Name != d.Name && (strings.HasSuffix(d.Name, "."+o.Name) || strings.HasSuffix(o.Name, "."+d.Name)) {
				nested = o.Name
			}
		}
		if nested != "" {
			log.Printf("domains: ignoring %q from the domains service: nested with %s", d.Name, nested)
			continue
		}
		out = append(out, d)
	}
	return out
}

// domainNameProblem: why name can't be an enrolled domain ("" = fine).
func domainNameProblem(name, main string) string {
	main = strings.ToLower(main)
	switch {
	case !templates.ValidHostname(name):
		return "not a valid hostname"
	case name == main || strings.HasSuffix(main, "."+name):
		return "the main domain or a parent of it"
	}
	for sub := range policy.CoreSubdomains() {
		if c := sub + "." + main; name == c || strings.HasSuffix(name, "."+c) {
			return "at or under the core host " + c
		}
	}
	return ""
}

// DNSCredentialField is one credential a DNS provider takes (its key in
// the credentials map and the form's label). It describes the field,
// never a value.
type DNSCredentialField struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	Required bool   `json:"required"`
}

// DNSProvider is a DNS provider the domains service supports (§12.2,
// §12.4) with its credential fields, as GET /api/domains/providers
// answers it.
type DNSProvider struct {
	ID     string               `json:"id"`
	Label  string               `json:"label"`
	Fields []DNSCredentialField `json:"fields"`
}

// DNSProviders are the providers the domains service supports, in the
// form's order, with the service's exact credential keys (the old UI's
// DOMAIN_PROVIDERS, verbatim: TestDNSProvidersMatchOldTable). Anything
// else is a 400 before it is forwarded, logged or audited.
var DNSProviders = []DNSProvider{
	{ID: "cloudflare", Label: "Cloudflare", Fields: []DNSCredentialField{
		{Key: "api_token", Label: "API token (Zone › DNS › Edit)", Required: true}}},
	{ID: "porkbun", Label: "Porkbun", Fields: []DNSCredentialField{
		{Key: "api_key", Label: "API key", Required: true},
		{Key: "secret_api_key", Label: "Secret API key", Required: true}}},
	{ID: "route53", Label: "Amazon Route 53", Fields: []DNSCredentialField{
		{Key: "access_key_id", Label: "Access key ID", Required: true},
		{Key: "secret_access_key", Label: "Secret access key", Required: true},
		{Key: "hosted_zone_id", Label: "Hosted zone ID (optional)", Required: false}}},
	{ID: "digitalocean", Label: "DigitalOcean", Fields: []DNSCredentialField{
		{Key: "auth_token", Label: "API token", Required: true}}},
	{ID: "hetzner", Label: "Hetzner DNS (legacy)", Fields: []DNSCredentialField{
		{Key: "api_token", Label: "DNS API token (legacy dns.hetzner.com)", Required: true}}},
	{ID: "hetzner-cloud", Label: "Hetzner Cloud", Fields: []DNSCredentialField{
		{Key: "api_token", Label: "Hetzner Cloud API token (Read & Write)", Required: true}}},
}

// dnsProvider is id's entry in DNSProviders (nil: unknown).
func dnsProvider(id string) *DNSProvider {
	for i := range DNSProviders {
		if DNSProviders[i].ID == id {
			return &DNSProviders[i]
		}
	}
	return nil
}

// errUnknownProvider is the 400 for a provider outside DNSProviders.
func errUnknownProvider() error {
	return statusErr(400, "unknown provider (one of cloudflare, porkbun, route53, digitalocean, hetzner, hetzner-cloud)")
}

// checkProviderCreds: provider is known, every credential key is one it
// takes (400 "unknown credential <key> for <provider>", the key clipped
// and quoted only when it isn't a plain name) and every required one is
// there and not empty (400 "<label> is required"). Never quotes a value.
// It only ever refuses more than the domains service would.
func checkProviderCreds(provider string, creds map[string]string) error {
	p := dnsProvider(provider)
	if p == nil {
		return errUnknownProvider()
	}
	known := map[string]bool{}
	for _, f := range p.Fields {
		known[f.Key] = true
	}
	keys := make([]string, 0, len(creds))
	for k := range creds {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		if !known[k] {
			name := "(not a key name)"
			if credKeyRe.MatchString(k) {
				name = k
			}
			return statusErr(400, "unknown credential %s for %s", name, p.ID)
		}
	}
	for _, f := range p.Fields {
		if f.Required && strings.TrimSpace(creds[f.Key]) == "" {
			return statusErr(400, "%s is required", f.Label)
		}
	}
	return nil
}

// credKeyRe is a credential key the refusal may name (a key could be
// anything a client sent, even a pasted secret: anything else is named
// "(not a key name)").
var credKeyRe = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)

func providerDetail(p string) string {
	if dnsProvider(p) != nil {
		return "provider " + p
	}
	return "provider (invalid)"
}

func fromKnown(list []state.KnownDomain) []domains.Domain {
	out := make([]domains.Domain, 0, len(list))
	for _, d := range list {
		out = append(out, domains.Domain{Name: d.Name, Provider: d.Provider, RecordsOK: d.RecordsOK,
			CertNotAfter: d.CertNotAfter, LastError: d.LastError, State: d.State, CAAOK: d.CAAOK, DNSSEC: d.DNSSEC})
	}
	return out
}

func knownNames(list []state.KnownDomain) []string {
	out := make([]string, 0, len(list))
	for _, d := range list {
		out = append(out, d.Name)
	}
	return out
}

// domainsErr maps a domains client error to a StatusError (the service's
// 400/404/409 pass through; unreachable / not configured is 503). The
// client already keeps credentials out of its errors.
func domainsErr(err error) error {
	var ae *domains.APIError
	switch {
	case errors.As(err, &ae) && ae.Status == 409 && ae.Kind == domains.KindZoneSigningNeedsConfirm && ae.Zone != "":
		return &StatusError{Status: 409, Err: &zoneSigningErr{msg: err.Error(), zone: ae.Zone}}
	case errors.As(err, &ae):
		status := ae.Status
		if status >= 500 || status == 401 {
			status = 502
		}
		return &StatusError{Status: status, Err: err}
	case errors.Is(err, domains.ErrUnreachable), errors.Is(err, domains.ErrNotConfigured):
		return &StatusError{Status: 503, Err: err}
	}
	return &StatusError{Status: 502, Err: err}
}

func (h *Hub) api() DomainsAPI {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.domainsAPI
}

func (h *Hub) setReachable(ok bool) {
	h.mu.Lock()
	h.domainsReachable = ok
	h.mu.Unlock()
}

// DomainsAvailable reports why the Domains section is disabled (nil = it
// works).
func (h *Hub) DomainsAvailable() error {
	api := h.api()
	if api == nil {
		return domains.ErrNotConfigured
	}
	return api.Available()
}

// KnownDomains is the last known list (state.yaml), for when the service
// can't be reached.
func (h *Hub) KnownDomains() []domains.Domain {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return fromKnown(h.st.Domains)
}

// RefreshDomains reads the service's list and makes it the known list
// (the service is authoritative while reachable). Unreachable: 503 and
// the known list stays (and keeps being published).
func (h *Hub) RefreshDomains(ctx context.Context) ([]domains.Domain, error) {
	api := h.api()
	if api == nil {
		return nil, &StatusError{Status: 503, Err: domains.ErrNotConfigured}
	}
	if err := api.Available(); err != nil {
		h.setReachable(false)
		return nil, &StatusError{Status: 503, Err: err}
	}
	h.mu.RLock()
	gen := h.domainsGen
	h.mu.RUnlock()
	list, err := api.List(ctx)
	if err != nil {
		h.setReachable(false)
		return nil, domainsErr(err)
	}
	known := validKnown(h.cfg.Domain, toKnown(list))
	h.mu.Lock()
	h.domainsReachable = true
	if h.domainsGen != gen {
		// A domain operation (or a deleting mark) happened while List was
		// in flight: its result is newer than this list.
		h.mu.Unlock()
		return fromKnown(known), nil
	}
	known = h.keepMissingLocked(known)
	list = fromKnown(known)
	// A deleting mark whose name the service no longer lists is done (only
	// from a list fetched after the mark: the generation check above).
	for n := range h.domainsDeleting {
		gone := true
		for _, d := range known {
			gone = gone && d.Name != n
		}
		if gone {
			delete(h.domainsDeleting, n)
		}
	}
	namesChanged := !reflect.DeepEqual(knownNames(known), knownNames(h.st.Domains))
	changed := !reflect.DeepEqual(known, h.st.Domains)
	if changed {
		if len(known) == 0 {
			h.st.Domains = nil
		} else {
			h.st.Domains = known
		}
		h.saveLocked()
	}
	h.mu.Unlock()
	if namesChanged {
		if err := h.WritePolicy(); err != nil {
			log.Printf("domains: policy write after a domain list change failed: %v", err)
		}
	}
	return list, nil
}

// keepMissingLocked adds to the service's (validated) list every known
// domain it no longer lists that instances still have hostnames on, in
// state DomainMissing (logged loudly when it goes missing). A listed
// entry nesting with such a name is dropped (logged): the in-use name
// wins. Names without users are dropped as before. Caller holds mu.
func (h *Hub) keepMissingLocked(known []state.KnownDomain) []state.KnownDomain {
	listed := map[string]bool{}
	for _, d := range known {
		listed[d.Name] = true
	}
	var missing []state.KnownDomain
	for _, d := range h.st.Domains {
		if listed[d.Name] {
			continue
		}
		users := h.domainUsersLocked(d.Name)
		if len(users) == 0 {
			continue
		}
		if d.State != DomainMissing {
			log.Printf("domains: WARNING: %s is no longer listed by the domains service, but instance(s) %s still have hostnames on it: kept as %q — not assignable, its hostnames stay routed (records and certificate are no longer maintained); add it again or move those hostnames", d.Name, strings.Join(users, ", "), DomainMissing)
		}
		d.State, d.RecordsOK = DomainMissing, false
		d.LastError = "no longer listed by the domains service; still used by instance(s) " + strings.Join(users, ", ") + ": add it again or move their hostnames"
		missing = append(missing, d)
	}
	if len(missing) == 0 {
		return known
	}
	out := make([]state.KnownDomain, 0, len(known)+len(missing))
	for _, d := range known {
		nested := ""
		for _, m := range missing {
			if strings.HasSuffix(d.Name, "."+m.Name) || strings.HasSuffix(m.Name, "."+d.Name) {
				nested = m.Name
			}
		}
		if nested != "" {
			log.Printf("domains: ignoring %q from the domains service: nested with %s, which instances still use", d.Name, nested)
			continue
		}
		out = append(out, d)
	}
	out = append(out, missing...)
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// RunDomainSync refreshes the known list every interval (status and
// reachability for host validation).
func (h *Hub) RunDomainSync(ctx context.Context, interval time.Duration) {
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		if h.api() != nil {
			c, cancel := context.WithTimeout(ctx, 30*time.Second)
			if _, err := h.RefreshDomains(c); err != nil {
				log.Printf("domains: %v", err)
			}
			cancel()
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// knownHostsLocked is every hostname the Hub knows to be in use or
// reserved: instance views, state instances, published snapshots, the
// hosts running app projects route (runtime), and every template's default
// hostnames on the main domain. Caller holds mu.
func (h *Hub) knownHostsLocked(runtime map[string][]string) map[string]hostUse {
	main := strings.ToLower(h.cfg.Domain)
	out := map[string]hostUse{}
	add := func(host, who string) {
		if host = NormalizeHost(host); host != "" {
			if _, ok := out[host]; !ok {
				out[host] = hostUse{who: who}
			}
		}
	}
	for i := range h.instances {
		v := &h.instances[i]
		for _, host := range v.Hosts {
			add(host, "instance "+v.ID)
		}
		for _, s := range v.Subdomains {
			add(s+"."+main, "instance "+v.ID)
		}
	}
	for id, e := range h.st.Instances {
		for _, host := range e.Hosts {
			add(host, "instance "+id)
		}
	}
	for id, snap := range h.st.Published {
		for _, host := range append(append([]string{}, snap.Hosts...), snap.PublicHosts...) {
			add(host, "instance "+id+" (published)")
		}
	}
	for id, hosts := range runtime {
		for _, host := range hosts {
			add(host, "running project of "+id)
		}
	}
	for _, t := range h.allTemplates {
		for _, s := range t.Subdomains {
			host := s + "." + main
			if u, ok := out[host]; ok {
				u.template = true
				out[host] = u
			} else {
				out[host] = hostUse{who: "template " + t.ID + " (default hostname)", template: true}
			}
		}
	}
	return out
}

// hostUse is who knows a hostname (knownHostsLocked); template: it is a
// template's default hostname on the main domain.
type hostUse struct {
	who      string
	template bool
}

// checkEnrollLocked applies §12.3 "Enroll" and the reclassification rule:
// a domain must not turn hosts the Hub already knows into extra-domain
// hosts (e.g. team-a.<main> while a template defaults to subdomain team-a,
// or x.team-a.<main> routed by an instance). Caller holds mu.
func (h *Hub) checkEnrollLocked(name string, runtime map[string][]string, self bool) error {
	main := strings.ToLower(h.cfg.Domain)
	if name == main || strings.HasSuffix(main, "."+name) {
		return statusErr(400, "%s is the main domain or a parent of it: it can't be added", name)
	}
	for sub := range policy.CoreSubdomains() {
		c := sub + "." + main
		if name == c || strings.HasSuffix(name, "."+c) {
			return statusErr(409, "%s is at or under the core host %s: extra domains never carry core pages", name, c)
		}
	}
	missing := false
	for _, d := range h.st.Domains {
		if d.Name == name && d.State == DomainMissing {
			// Re-enrolling a domain the service lost: the hostnames
			// already on it are its own, not a takeover.
			missing = true
			continue
		}
		if self && d.Name == name {
			continue // the re-check after Enroll: a refresh may already list it
		}
		switch {
		case d.Name == name:
			return statusErr(409, "%s is already added", name)
		case strings.HasSuffix(name, "."+d.Name):
			return statusErr(409, "%s is under the added domain %s (added domains never nest)", name, d.Name)
		case strings.HasSuffix(d.Name, "."+name):
			return statusErr(409, "%s is above the added domain %s (added domains never nest)", name, d.Name)
		}
	}
	known := h.knownHostsLocked(runtime)
	hosts := make([]string, 0, len(known))
	for host := range known {
		hosts = append(hosts, host)
	}
	sort.Strings(hosts)
	for _, host := range hosts {
		if host == name || strings.HasSuffix(host, "."+name) {
			if missing && !known[host].template {
				continue
			}
			return statusErr(409, "%s would take over the hostname %s (%s): change that hostname first", name, host, known[host].who)
		}
	}
	return nil
}

func (h *Hub) runtimeCopy() map[string][]string {
	h.driftMu.Lock()
	defer h.driftMu.Unlock()
	out := make(map[string][]string, len(h.runtimeHosts))
	for id, hosts := range h.runtimeHosts {
		out[id] = append([]string(nil), hosts...)
	}
	return out
}

// upsertKnownLocked records d in the known list. Caller holds mu.
func (h *Hub) upsertKnownLocked(d domains.Domain) {
	k := toKnown([]domains.Domain{d})[0]
	for i := range h.st.Domains {
		if h.st.Domains[i].Name == k.Name {
			h.st.Domains[i] = k
			return
		}
	}
	h.st.Domains = append(h.st.Domains, k)
	sort.Slice(h.st.Domains, func(i, j int) bool { return h.st.Domains[i].Name < h.st.Domains[j].Name })
}

func (h *Hub) knownLocked(name string) bool {
	for _, d := range h.st.Domains {
		if d.Name == name {
			return true
		}
	}
	return false
}

// EnrollDomain enrolls name (contract §12.3): validated against the known
// domains and hosts, forwarded once with the credentials, recorded without
// them. Audited as domain.add (provider only).
func (h *Hub) EnrollDomain(ctx context.Context, actor directory.Actor, name, provider string, creds map[string]string) (d domains.Domain, err error) {
	name = NormalizeHost(name)
	defer func() { h.auditOp(actor, "domain.add", name, providerDetail(provider), err) }()
	if strings.TrimSpace(actor.User) == "" {
		return d, statusErr(400, "no signed-in user to audit the change as")
	}
	if !templates.ValidHostname(name) {
		return d, statusErr(400, "%q is not a valid hostname (lowercase labels, no scheme, port or wildcard)", name)
	}
	// Before anything is forwarded: a known provider, its own keys only,
	// every required one given (Plan 7b).
	if err := checkProviderCreds(provider, creds); err != nil {
		return d, err
	}
	h.domainOpMu.Lock()
	defer h.domainOpMu.Unlock()
	if _, err := h.RefreshDomains(ctx); err != nil {
		return d, err
	}
	runtime := h.runtimeCopy()
	h.mu.RLock()
	err = h.checkEnrollLocked(name, runtime, false)
	api := h.domainsAPI
	h.mu.RUnlock()
	if err != nil {
		return d, err
	}
	// Not cancelled with the request: once forwarded, the outcome must be
	// recorded (or undone) whatever the client does.
	ctx = context.WithoutCancel(ctx)
	d, err = api.Enroll(ctx, name, provider, creds)
	if err != nil {
		return d, domainsErr(err)
	}
	// Re-check: a host may have been taken meanwhile (create, hostname
	// change). Undo the enrollment then.
	runtime = h.runtimeCopy()
	h.mu.Lock()
	if cerr := h.checkEnrollLocked(name, runtime, true); cerr != nil {
		h.domainsGen++
		h.mu.Unlock()
		if _, derr := api.Delete(ctx, name); derr != nil {
			log.Printf("domains: undoing the enrollment of %s after a lost race failed: %v", name, derr)
		}
		return domains.Domain{}, cerr
	}
	h.upsertKnownLocked(d)
	h.domainsGen++
	h.saveLocked()
	h.mu.Unlock()
	if perr := h.WritePolicy(); perr != nil {
		log.Printf("domains: policy write after enrolling %s failed: %v", name, perr)
	}
	log.Printf("domains: %s added (provider %s)", name, provider)
	return d, nil
}

// ReplaceDomainToken replaces an enrolled domain's credentials. Audited as
// domain.token (provider only).
func (h *Hub) ReplaceDomainToken(ctx context.Context, actor directory.Actor, name, provider string, creds map[string]string) (d domains.Domain, err error) {
	name = NormalizeHost(name)
	defer func() { h.auditOp(actor, "domain.token", name, providerDetail(provider), err) }()
	if strings.TrimSpace(actor.User) == "" {
		return d, statusErr(400, "no signed-in user to audit the change as")
	}
	// Before anything is forwarded: a known provider, its own keys only,
	// every required one given (Plan 7b).
	if err := checkProviderCreds(provider, creds); err != nil {
		return d, err
	}
	h.domainOpMu.Lock()
	defer h.domainOpMu.Unlock()
	if _, err := h.RefreshDomains(ctx); err != nil {
		return d, err
	}
	h.mu.RLock()
	known, api := h.knownLocked(name), h.domainsAPI
	h.mu.RUnlock()
	if !known {
		return d, statusErr(404, "%s is not an added domain", name)
	}
	d, err = api.SetToken(context.WithoutCancel(ctx), name, provider, creds)
	if err != nil {
		return d, domainsErr(err)
	}
	h.mu.Lock()
	h.domainsGen++
	h.upsertKnownLocked(d)
	h.saveLocked()
	h.mu.Unlock()
	return d, nil
}

// domainUsersLocked lists the instances with a hostname on name (enabled
// or not, resolvable or not, published snapshots included). Caller holds mu.
func (h *Hub) domainUsersLocked(name string) []string {
	set := map[string]bool{}
	on := func(host string) bool {
		host = NormalizeHost(host)
		return host == name || strings.HasSuffix(host, "."+name)
	}
	for i := range h.instances {
		for _, host := range h.instances[i].Hosts {
			if on(host) {
				set[h.instances[i].ID] = true
			}
		}
	}
	for id, e := range h.st.Instances {
		for _, host := range e.Hosts {
			if on(host) {
				set[id] = true
			}
		}
	}
	for id, snap := range h.st.Published {
		for _, host := range append(append([]string{}, snap.Hosts...), snap.PublicHosts...) {
			if on(host) {
				set[id] = true
			}
		}
	}
	out := make([]string, 0, len(set))
	for id := range set {
		out = append(out, id)
	}
	sort.Strings(out)
	return out
}

// DeleteDomain removes an enrolled domain; 409 while any instance has a
// hostname on it (the Hub is the authority on assignments, §12.3).
// Audited as domain.delete. warning: DNS records the service couldn't
// remove.
func (h *Hub) DeleteDomain(ctx context.Context, actor directory.Actor, name string) (warning string, err error) {
	name = NormalizeHost(name)
	defer func() { h.auditOp(actor, "domain.delete", name, warning, err) }()
	if strings.TrimSpace(actor.User) == "" {
		return "", statusErr(400, "no signed-in user to audit the change as")
	}
	h.domainOpMu.Lock()
	defer h.domainOpMu.Unlock()
	if _, err := h.RefreshDomains(ctx); err != nil {
		return "", err
	}
	// Under one lock: check the users and mark the domain deleting (no
	// longer assignable), so no instance can take a host on it between the
	// check and the service call.
	h.mu.Lock()
	known, users, api := h.knownLocked(name), h.domainUsersLocked(name), h.domainsAPI
	// Mail on or draining for it: refused (no orphaned mail records or
	// mailboxes; controller ruling 2026-11-15).
	mailState := h.mailDomainStateLocked(name, false)
	if e, ok := h.st.Mail.Domains[name]; ok && !e.Retired && mailState == "off" {
		// Off, but its mail set isn't removed yet (§19.9).
		mailState = "draining"
	}
	if known && len(users) == 0 && mailState == "off" {
		if h.domainsDeleting == nil {
			h.domainsDeleting = map[string]bool{}
		}
		h.domainsDeleting[name] = true
		h.domainsGen++
	}
	h.mu.Unlock()
	if !known {
		return "", statusErr(404, "%s is not an added domain", name)
	}
	if len(users) > 0 {
		return "", InUse(409, instanceRefs(users), "%s is used by instance(s) %s: move their hostnames or delete them first", name, strings.Join(users, ", "))
	}
	if mailState != "off" {
		return "", statusErr(409, "turn mail off for %s and wait for it to finish draining first", name)
	}
	warning, err = api.Delete(context.WithoutCancel(ctx), name)
	var ae *domains.APIError
	if err != nil && !(errors.As(err, &ae) && ae.Status == 404) {
		if !errors.As(err, &ae) {
			// No answer (timeout, connection lost): the service may have
			// deleted it. Stay "deleting" (never assignable) and let the
			// list decide: a refresh without the name clears the mark.
			if _, rerr := h.RefreshDomains(context.WithoutCancel(ctx)); rerr != nil {
				log.Printf("domains: refresh after an unanswered delete of %s: %v", name, rerr)
			}
			return "", &StatusError{Status: 502, Err: fmt.Errorf("deleting %s: no answer from the domains service (%v); it stays marked deleting until the service's list shows the outcome — retry the delete", name, err)}
		}
		h.mu.Lock()
		delete(h.domainsDeleting, name)
		h.domainsGen++
		h.mu.Unlock()
		return "", domainsErr(err)
	}
	h.mu.Lock()
	delete(h.domainsDeleting, name)
	h.domainsGen++
	kept := h.st.Domains[:0]
	for _, d := range h.st.Domains {
		if d.Name != name {
			kept = append(kept, d)
		}
	}
	h.st.Domains = kept
	if len(h.st.Domains) == 0 {
		h.st.Domains = nil
	}
	// Its mail entry and lists go with it (mail was off).
	delete(h.st.Mail.Domains, name)
	for g, l := range h.st.Mail.Lists {
		if strings.EqualFold(l.Domain, name) {
			delete(h.st.Mail.Lists, g)
		}
	}
	h.saveLocked()
	h.mu.Unlock()
	h.dropDomainOp(name)
	if perr := h.WritePolicy(); perr != nil {
		log.Printf("domains: policy write after removing %s failed: %v", name, perr)
	}
	log.Printf("domains: %s removed%s", name, map[bool]string{true: " (warning: " + warning + ")", false: ""}[warning != ""])
	return warning, nil
}

// errDomainsUnreachable is the 503 placeHost returns for a new host on an
// enrolled domain while the service is down.
func errDomainsUnreachable(host, router, domain string) error {
	return &StatusError{Status: 503, Err: fmt.Errorf("hostname %s (host router %s): the domains service is unreachable, so domain %s can't receive new hostnames right now", host, router, domain)}
}
