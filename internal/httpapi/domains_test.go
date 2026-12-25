package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/domains"
)

const dnsToken = "dns-SECRET-0123456789abcdefghij"

// fakeDomainsService is core's domains API over HTTP (§12.2). A token
// "reject-…" makes it answer 400 quoting the token (a careless service):
// the Hub must still never echo it.
type fakeDomainsService struct {
	mu     sync.Mutex
	list   map[string]map[string]any
	bodies []string
	// DNS hardening: every plan / apply / dnssec request ("<method> <uri>
	// <body>"); cantSign makes POST …/dnssec answer 409.
	dnsCalls []string
	cantSign bool
	// needZone: POST …/dnssec answers 409 zone_signing_needs_confirm
	// naming it unless confirm_zone_signing is exactly it ("" = never).
	needZone string
	// plans: a plan to answer per name ("" the main domain), instead of
	// the default one (the harness).
	plans map[string]map[string]any
}

func newFakeDomainsService(t *testing.T, secret string) (*fakeDomainsService, *httptest.Server) {
	f := &fakeDomainsService{list: map[string]map[string]any{}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /domains", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		out := []map[string]any{}
		for _, d := range f.list {
			out = append(out, d)
		}
		json.NewEncoder(w).Encode(out)
	})
	creds := func(w http.ResponseWriter, r *http.Request) (string, bool) {
		var b struct {
			Provider    string            `json:"provider"`
			Credentials map[string]string `json:"credentials"`
		}
		json.NewDecoder(r.Body).Decode(&b)
		raw, _ := json.Marshal(b)
		f.mu.Lock()
		f.bodies = append(f.bodies, string(raw))
		f.mu.Unlock()
		if tok := b.Credentials["api_token"]; strings.HasPrefix(tok, "reject-") {
			w.WriteHeader(400)
			json.NewEncoder(w).Encode(map[string]string{"error": "token " + tok + " rejected"})
			return "", false
		}
		return b.Provider, true
	}
	mux.HandleFunc("PUT /domains/{name}", func(w http.ResponseWriter, r *http.Request) {
		p, ok := creds(w, r)
		if !ok {
			return
		}
		d := map[string]any{"name": r.PathValue("name"), "provider": p, "records_ok": false, "cert_not_after": nil, "last_error": "", "state": "pending"}
		f.mu.Lock()
		f.list[r.PathValue("name")] = d
		f.mu.Unlock()
		w.WriteHeader(202)
		json.NewEncoder(w).Encode(d)
	})
	mux.HandleFunc("POST /domains/{name}/token", func(w http.ResponseWriter, r *http.Request) {
		p, ok := creds(w, r)
		if !ok {
			return
		}
		f.mu.Lock()
		d := f.list[r.PathValue("name")]
		d["provider"] = p
		f.mu.Unlock()
		w.WriteHeader(202)
		json.NewEncoder(w).Encode(d)
	})
	mux.HandleFunc("DELETE /domains/{name}", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		delete(f.list, r.PathValue("name"))
		f.mu.Unlock()
		w.WriteHeader(204)
	})
	dnsCall := func(r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		f.mu.Lock()
		f.dnsCalls = append(f.dnsCalls, strings.TrimSpace(r.Method+" "+r.URL.RequestURI()+" "+string(b)))
		f.mu.Unlock()
	}
	plan := func(name string, write bool) map[string]any {
		f.mu.Lock()
		key := name
		if !write {
			key = ""
		}
		p, ok := f.plans[key]
		f.mu.Unlock()
		if ok {
			return p
		}
		return map[string]any{"name": name, "checked_at": "2026-11-13T09:12:44Z", "can_write": write,
			"items": []map[string]any{{"set": "caa", "name": name, "type": "CAA", "want": []string{`0 issue "letsencrypt.org; validationmethods=dns-01"`},
				"live": []string{}, "status": "missing", "severity": "warning", "fix": map[bool]string{true: "auto", false: "manual"}[write], "steps": []string{}}},
			"caa":    map[string]any{"issuer": "letsencrypt.org", "account_uri": "", "would_issue": false},
			"dnssec": map[string]any{"state": "unsigned", "zone": "example.net", "provider_can_sign": write, "ds": []any{}, "steps": []string{}}}
	}
	known := func(w http.ResponseWriter, name string) (map[string]any, bool) {
		f.mu.Lock()
		d, ok := f.list[name]
		f.mu.Unlock()
		if !ok {
			w.WriteHeader(404)
			json.NewEncoder(w).Encode(map[string]string{"error": name + " is not enrolled"})
		}
		return d, ok
	}
	mux.HandleFunc("GET /domains/{name}/dns", func(w http.ResponseWriter, r *http.Request) {
		dnsCall(r)
		if _, ok := known(w, r.PathValue("name")); ok {
			json.NewEncoder(w).Encode(plan(r.PathValue("name"), true))
		}
	})
	mux.HandleFunc("GET /main/dns", func(w http.ResponseWriter, r *http.Request) {
		dnsCall(r)
		json.NewEncoder(w).Encode(plan("example.org", false))
	})
	mux.HandleFunc("POST /domains/{name}/dns/apply", func(w http.ResponseWriter, r *http.Request) {
		dnsCall(r)
		if d, ok := known(w, r.PathValue("name")); ok {
			w.WriteHeader(202)
			json.NewEncoder(w).Encode(d)
		}
	})
	mux.HandleFunc("POST /domains/{name}/dnssec", func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		r.Body = io.NopCloser(strings.NewReader(string(b)))
		dnsCall(r)
		d, ok := known(w, r.PathValue("name"))
		if !ok {
			return
		}
		f.mu.Lock()
		cant, need := f.cantSign, f.needZone
		f.mu.Unlock()
		var body struct {
			Confirm string `json:"confirm_zone_signing"`
		}
		json.Unmarshal(b, &body)
		if need != "" && body.Confirm != need {
			w.WriteHeader(409)
			json.NewEncoder(w).Encode(map[string]string{"error": "turning on DNSSEC signing for " + r.PathValue("name") + " signs the whole zone " + need,
				"error_kind": "zone_signing_needs_confirm", "zone": need})
			return
		}
		if cant {
			w.WriteHeader(409)
			json.NewEncoder(w).Encode(map[string]string{"error": "porkbun can't sign the zone through its API"})
			return
		}
		w.WriteHeader(202)
		json.NewEncoder(w).Encode(d)
	})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+secret {
			w.WriteHeader(401)
			return
		}
		mux.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	return f, srv
}

type domainsEnv struct {
	s        *Server
	hub, ppl *httptest.Server
	fake     *fakeDomainsService
	audit    string
	bodies   []string // every Hub answer
}

func newDomainsEnv(t *testing.T) *domainsEnv {
	t.Helper()
	s, ll, _ := newDirFixture(t, func(d *directory.Service) {
		d.Store = &directory.Store{Path: filepath.Join(t.TempDir(), "directory.yaml")}
	})
	secret := strings.Repeat("d", 40)
	fake, fsrv := newFakeDomainsService(t, secret)
	sf := filepath.Join(t.TempDir(), "api-secret")
	os.WriteFile(sf, []byte(secret+"\n"), 0600)
	s.Hub.SetDomainsAPI(domains.New(fsrv.URL, sf))
	s.Hub.SetAudit(s.Directory.Audit)
	ll.AddUser("bob", "bob@example.org", "Bob", "")
	ll.AddUser("dana", "dana@example.org", "Dana", "")
	ll.AddGroup("helpers", "dana")
	h, err := s.Handler()
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.PeopleHandler()
	if err != nil {
		t.Fatal(err)
	}
	e := &domainsEnv{s: s, hub: httptest.NewServer(h), ppl: httptest.NewServer(p), fake: fake, audit: s.Directory.Audit.Path}
	t.Cleanup(e.hub.Close)
	t.Cleanup(e.ppl.Close)
	// dana is a delegate (may invite), not an admin.
	mustDo(t, e.hub, "root", "PUT", "/api/directory/permissions/invite", `{"group":"helpers"}`, 200)
	return e
}

func (e *domainsEnv) do(t *testing.T, srv *httptest.Server, user, method, path, body string) (int, string) {
	t.Helper()
	r, b := doAs(t, srv, user, method, path, body)
	e.bodies = append(e.bodies, b)
	return r.StatusCode, b
}

func enrollBody(name, tok string) string {
	return `{"name":"` + name + `","provider":"cloudflare","credentials":{"api_token":"` + tok + `"}}`
}

func TestDomainRoutesAdminOnly(t *testing.T) {
	e := newDomainsEnv(t)
	routes := []struct{ method, path, body string }{
		{"GET", "/api/domains", ""},
		{"POST", "/api/domains", enrollBody("team-b.example.net", dnsToken)},
		{"POST", "/api/domains/team-b.example.net/token", `{"provider":"cloudflare","credentials":{"api_token":"` + dnsToken + `"}}`},
		{"DELETE", "/api/domains/team-b.example.net", ""},
	}
	for _, user := range []string{"bob", "dana", ""} {
		for _, r := range routes {
			if code, b := e.do(t, e.hub, user, r.method, r.path, r.body); code != 403 {
				t.Errorf("%q %s %s = %d %s, want 403", user, r.method, r.path, code, b)
			}
		}
	}
	// Never on the people listener.
	for _, r := range routes {
		if code, _ := e.do(t, e.ppl, "root", r.method, r.path, r.body); code != 404 && code != 405 {
			t.Errorf("people %s %s = %d, want 404", r.method, r.path, code)
		}
	}
	if len(e.fake.bodies) != 0 {
		t.Fatalf("refused requests reached the service: %v", e.fake.bodies)
	}
	// The admin can; each step is audited.
	if code, b := e.do(t, e.hub, "root", "POST", "/api/domains", enrollBody("team-b.example.net", dnsToken)); code != 202 || !strings.Contains(b, `"state":"pending"`) {
		t.Fatalf("enroll = %d %s", code, b)
	}
	code, b := e.do(t, e.hub, "root", "GET", "/api/domains", "")
	var list []domains.Domain
	json.Unmarshal([]byte(b), &list)
	if code != 200 || len(list) != 1 || list[0].Name != "team-b.example.net" {
		t.Fatalf("list = %d %s", code, b)
	}
	if code, b := e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/token", `{"provider":"cloudflare","credentials":{"api_token":"`+dnsToken+`x"}}`); code != 202 {
		t.Fatalf("token = %d %s", code, b)
	}
	if code, b := e.do(t, e.hub, "root", "DELETE", "/api/domains/team-b.example.net", ""); code != 204 {
		t.Fatalf("delete = %d %s", code, b)
	}
	entries := readAudit(t, e.audit)
	var actions []string
	for _, a := range entries {
		if strings.HasPrefix(a.Action, "domain.") {
			actions = append(actions, a.Action+":"+a.Result+":"+a.Actor)
		}
	}
	if strings.Join(actions, ",") != "domain.add:ok:root,domain.token:ok:root,domain.delete:ok:root" {
		t.Fatalf("audit %v", actions)
	}
}

func TestTokenNotEchoed(t *testing.T) {
	// Task 17b: over every admin tool's result, too.
	t.Run("admin tools", testToolsNotEchoed)
	e := newDomainsEnv(t)
	// Accepted: the answer carries no credentials.
	code, b := e.do(t, e.hub, "root", "POST", "/api/domains", enrollBody("team-b.example.net", dnsToken))
	if code != 202 {
		t.Fatalf("enroll = %d %s", code, b)
	}
	// Rejected by the service with the token in its message.
	code, b = e.do(t, e.hub, "root", "POST", "/api/domains", enrollBody("team-c.example.net", "reject-"+dnsToken))
	if code != 400 || !strings.Contains(b, "[redacted]") {
		t.Fatalf("rejected enroll = %d %s", code, b)
	}
	// Malformed bodies: fixed messages, never the decoder's (which could quote values).
	for _, body := range []string{`{"name":"x.example.net","provider":"cloudflare","credentials":{"api_token":1}}`,
		`{"name":"x.example.net","provider":"cloudflare","credentials":{"api_token":"` + dnsToken + `"},"extra":"` + dnsToken + `"}`,
		`{"name":"x.example.net","credentials":"` + dnsToken + `"}`} {
		if code, _ := e.do(t, e.hub, "root", "POST", "/api/domains", body); code != 400 {
			t.Fatalf("malformed = %d", code)
		}
	}
	e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/token", `{"provider":"cloudflare","credentials":{"api_token":"reject-`+dnsToken+`"}}`)
	e.do(t, e.hub, "root", "GET", "/api/domains", "")
	for _, b := range e.bodies {
		if strings.Contains(b, dnsToken) {
			t.Errorf("an answer echoes the token: %s", b)
		}
	}
	raw, _ := os.ReadFile(e.audit)
	if strings.Contains(string(raw), dnsToken) {
		t.Error("the token is in the audit log")
	}
	filepath.Walk(filepath.Dir(e.audit), func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() {
			if b, _ := os.ReadFile(p); strings.Contains(string(b), dnsToken) {
				t.Errorf("the token is in %s", p)
			}
		}
		return nil
	})
	// It did reach the service, once per request.
	if len(e.fake.bodies) < 3 || !strings.Contains(e.fake.bodies[0], dnsToken) {
		t.Fatalf("service bodies %v", e.fake.bodies)
	}
}

func TestDomainsDisabledSaysWhy(t *testing.T) {
	s, _, _ := newDirFixture(t, nil)
	s.Hub.SetDomainsAPI(domains.New("http://127.0.0.1:1", filepath.Join(t.TempDir(), "missing")))
	h, _ := s.Handler()
	srv := httptest.NewServer(h)
	defer srv.Close()
	r, b := doAs(t, srv, "root", "GET", "/api/domains", "")
	if r.StatusCode != 503 || !strings.Contains(b, "domains disabled") || !strings.Contains(b, `"disabled":true`) {
		t.Fatalf("disabled = %d %s", r.StatusCode, b)
	}
	// Unreachable (secret present, nothing listening): 503 with the known list.
	sf := filepath.Join(t.TempDir(), "s")
	os.WriteFile(sf, []byte(strings.Repeat("x", 40)), 0600)
	s.Hub.SetDomainsAPI(&domains.Client{APIURL: "http://127.0.0.1:1", SecretFile: sf, HTTP: &http.Client{Timeout: time.Second}})
	r, b = doAs(t, srv, "root", "GET", "/api/domains", "")
	if r.StatusCode != 503 || !strings.Contains(b, "unreachable") || !strings.Contains(b, `"domains":[]`) {
		t.Fatalf("unreachable = %d %s", r.StatusCode, b)
	}
}

func readAudit(t *testing.T, path string) []directory.AuditEntry {
	t.Helper()
	raw, _ := os.ReadFile(path)
	var out []directory.AuditEntry
	for _, line := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		var e directory.AuditEntry
		if json.Unmarshal([]byte(line), &e) == nil {
			out = append(out, e)
		}
	}
	return out
}

// enrolled adds team-b.example.net through the API (the service lists it).
func (e *domainsEnv) enrolled(t *testing.T) {
	t.Helper()
	if code, b := e.do(t, e.hub, "root", "POST", "/api/domains", enrollBody("team-b.example.net", dnsToken)); code != 202 {
		t.Fatalf("enroll = %d %s", code, b)
	}
}

func (e *domainsEnv) takeDNSCalls() []string {
	e.fake.mu.Lock()
	defer e.fake.mu.Unlock()
	out := e.fake.dnsCalls
	e.fake.dnsCalls = nil
	return out
}

// TestDomainDNSRoutesAdminOnly (§12.3): the DNS routes are admins only
// (delegates and people 403, never on the people listener), no-store.
func TestDomainDNSRoutesAdminOnly(t *testing.T) {
	e := newDomainsEnv(t)
	e.enrolled(t)
	routes := []struct{ method, path, body string }{
		{"GET", "/api/domains/team-b.example.net/dns", ""},
		{"POST", "/api/domains/team-b.example.net/dns/apply", `{"sets":["caa"]}`},
		{"POST", "/api/domains/team-b.example.net/dnssec", `{"enable":true}`},
		{"GET", "/api/dns/main", ""},
		{"GET", "/api/domains/team-b.example.net/op", ""},
	}
	for _, user := range []string{"bob", "dana", ""} {
		for _, r := range routes {
			if code, b := e.do(t, e.hub, user, r.method, r.path, r.body); code != 403 {
				t.Errorf("%q %s %s = %d %s, want 403", user, r.method, r.path, code, b)
			}
		}
	}
	for _, r := range routes {
		if code, _ := e.do(t, e.ppl, "root", r.method, r.path, r.body); code != 404 && code != 405 {
			t.Errorf("people %s %s = %d, want 404", r.method, r.path, code)
		}
	}
	if c := e.takeDNSCalls(); len(c) != 0 {
		t.Fatalf("refused requests reached the service: %v", c)
	}
	resp, b := doAs(t, e.hub, "root", "GET", "/api/domains/team-b.example.net/dns?refresh=1", "")
	if resp.StatusCode != 200 || !strings.Contains(b, `"set":"caa"`) || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("plan = %d %s %v", resp.StatusCode, b, resp.Header)
	}
	if code, b := e.do(t, e.hub, "root", "GET", "/api/domains/nope.example.net/dns", ""); code != 404 {
		t.Fatalf("unknown = %d %s", code, b)
	}
	if code, b := e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/dns/apply", `{"sets":["caa","nomail"]}`); code != 202 || !strings.Contains(b, `"name":"team-b.example.net"`) {
		t.Fatalf("apply = %d %s", code, b)
	}
	if code, b := e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/dnssec", `{"enable":true}`); code != 202 {
		t.Fatalf("dnssec = %d %s", code, b)
	}
	want := []string{"GET /domains/team-b.example.net/dns?refresh=1", `POST /domains/team-b.example.net/dns/apply {"sets":["caa","nomail"]}`, `POST /domains/team-b.example.net/dnssec {"enable":true}`}
	if c := e.takeDNSCalls(); strings.Join(c, "|") != strings.Join(want, "|") {
		t.Fatalf("service calls %q", c)
	}
	var actions []string
	for _, a := range readAudit(t, e.audit) {
		if a.Action == "domain.dns_apply" || a.Action == "domain.dnssec_enable" {
			actions = append(actions, a.Action+":"+a.Result+":"+a.Target+":"+a.Detail)
		}
	}
	if strings.Join(actions, ",") != "domain.dns_apply:ok:team-b.example.net:sets=caa,nomail,domain.dnssec_enable:ok:team-b.example.net:" {
		t.Fatalf("audit %v", actions)
	}
}

// TestDomainDNSApplyStrictBody: {"sets": [...]} only (unknown fields,
// trailing data, other types: a fixed 400 that never quotes the body);
// signing takes exactly {"enable": true}.
func TestDomainDNSApplyStrictBody(t *testing.T) {
	e := newDomainsEnv(t)
	e.enrolled(t)
	for _, body := range []string{``, `{}`, `{"sets":[]}`, `{"sets":"caa"}`, `{"sets":["caa"],"x":1}`, `{"sets":["caa"]} {}`, `{"sets":["mx"]}`, `[]`, `{"sets":["caa"],"x":"secret-x"}`} {
		code, b := e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/dns/apply", body)
		if code != 400 || strings.Contains(b, "secret-x") {
			t.Errorf("apply %s = %d %s, want 400", body, code, b)
		}
	}
	for _, body := range []string{``, `{}`, `{"enable":false}`, `{"enable":"true"}`, `{"enable":true,"zone":"x"}`, `{"disable":true}`} {
		if code, b := e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/dnssec", body); code != 400 {
			t.Errorf("dnssec %s = %d %s, want 400", body, code, b)
		}
	}
	if c := e.takeDNSCalls(); len(c) != 0 {
		t.Fatalf("bad bodies reached the service: %v", c)
	}
}

// TestMainDNSRoute: GET /api/dns/main is the service's GET /main/dns
// (refresh passed through), can_write false.
func TestMainDNSRoute(t *testing.T) {
	e := newDomainsEnv(t)
	code, b := e.do(t, e.hub, "root", "GET", "/api/dns/main?refresh=1", "")
	if code != 200 || !strings.Contains(b, `"can_write":false`) || !strings.Contains(b, `"name":"example.org"`) {
		t.Fatalf("main = %d %s", code, b)
	}
	if code, _ := e.do(t, e.hub, "root", "GET", "/api/dns/main", ""); code != 200 {
		t.Fatal(code)
	}
	if c := e.takeDNSCalls(); strings.Join(c, "|") != "GET /main/dns?refresh=1|GET /main/dns" {
		t.Fatalf("service calls %q", c)
	}
}

// TestDNSSECConflictPassesThrough: the service's 409 "can't sign" is the
// route's 409 with that message (audited refused).
func TestDNSSECConflictPassesThrough(t *testing.T) {
	e := newDomainsEnv(t)
	e.enrolled(t)
	e.fake.mu.Lock()
	e.fake.cantSign = true
	e.fake.mu.Unlock()
	code, b := e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/dnssec", `{"enable":true}`)
	if code != 409 || !strings.Contains(b, "porkbun can't sign the zone through its API") {
		t.Fatalf("dnssec = %d %s", code, b)
	}
	a := readAudit(t, e.audit)
	if l := a[len(a)-1]; l.Action != "domain.dnssec_enable" || l.Result != "refused" {
		t.Fatalf("audit %+v", l)
	}
}

// TestDNSSECZoneConfirmRoute: the service's 409 zone_signing_needs_confirm
// is the route's 409 with X-Portcullis-Error-Kind and the zone in the
// body; confirm_zone_signing is forwarded and audited (zone=<z>).
func TestDNSSECZoneConfirmRoute(t *testing.T) {
	e := newDomainsEnv(t)
	e.enrolled(t)
	e.fake.mu.Lock()
	e.fake.needZone = "example.net"
	e.fake.mu.Unlock()
	for _, body := range []string{`{"enable":true}`, `{"enable":true,"confirm_zone_signing":"other.example"}`} {
		r, b := doAs(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/dnssec", body)
		var got map[string]string
		json.Unmarshal([]byte(b), &got)
		if r.StatusCode != 409 || r.Header.Get(ErrorKindHeader) != "zone_signing_needs_confirm" || got["zone"] != "example.net" || !strings.Contains(got["error"], "whole zone example.net") {
			t.Fatalf("%s = %d %v %s", body, r.StatusCode, r.Header, b)
		}
	}
	if code, b := e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/dnssec", `{"enable":true,"confirm_zone_signing":"Example.net"}`); code != 202 {
		t.Fatalf("confirmed = %d %s", code, b)
	}
	c := e.takeDNSCalls()
	if last := c[len(c)-1]; last != `POST /domains/team-b.example.net/dnssec {"enable":true,"confirm_zone_signing":"example.net"}` {
		t.Fatalf("forwarded %q", last)
	}
	a := readAudit(t, e.audit)
	if l := a[len(a)-1]; l.Action != "domain.dnssec_enable" || l.Result != "ok" || l.Detail != "zone=example.net" {
		t.Fatalf("audit %+v", l)
	}
	// Not a zone name: 400 before the service.
	if code, _ := e.do(t, e.hub, "root", "POST", "/api/domains/team-b.example.net/dnssec", `{"enable":true,"confirm_zone_signing":"a b"}`); code != 400 {
		t.Fatalf("bad zone = %d", code)
	}
	if c := e.takeDNSCalls(); len(c) != 0 {
		t.Fatalf("bad zone reached the service: %v", c)
	}
}

// TestDomainProvidersRoute (Plan 7b Task 2): GET /api/domains/providers
// describes the six providers' credential fields (never values): admins
// only, Hub listener only, no-store; it reaches no service. A credential
// key the provider doesn't take is refused before it is forwarded.
func TestDomainProvidersRoute(t *testing.T) {
	e := newDomainsEnv(t)
	for _, user := range []string{"bob", "dana", ""} {
		if code, b := e.do(t, e.hub, user, "GET", "/api/domains/providers", ""); code != 403 {
			t.Errorf("%q = %d %s, want 403", user, code, b)
		}
	}
	if code, _ := e.do(t, e.ppl, "root", "GET", "/api/domains/providers", ""); code != 404 {
		t.Errorf("people listener = %d, want 404", code)
	}
	resp, b := doAs(t, e.hub, "root", "GET", "/api/domains/providers", "")
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("providers = %d %v %s", resp.StatusCode, resp.Header, b)
	}
	var v struct {
		Providers []struct {
			ID     string `json:"id"`
			Label  string `json:"label"`
			Fields []struct {
				Key      string `json:"key"`
				Label    string `json:"label"`
				Required bool   `json:"required"`
			} `json:"fields"`
		} `json:"providers"`
	}
	if err := json.Unmarshal([]byte(b), &v); err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, p := range v.Providers {
		ids = append(ids, p.ID)
		if p.Label == "" || len(p.Fields) == 0 {
			t.Errorf("provider %+v", p)
		}
	}
	if strings.Join(ids, ",") != "cloudflare,porkbun,route53,digitalocean,hetzner,hetzner-cloud" {
		t.Fatalf("ids %v", ids)
	}
	if len(e.fake.bodies) != 0 || len(e.takeDNSCalls()) != 0 {
		t.Fatal("the providers route reached the service")
	}
	// Enroll with a key cloudflare doesn't take: 400 naming the key, not
	// the value, nothing forwarded.
	code, body := e.do(t, e.hub, "root", "POST", "/api/domains", `{"name":"team-b.example.net","provider":"cloudflare","credentials":{"api_token":"`+dnsToken+`","api_key":"`+dnsToken+`"}}`)
	if code != 400 || !strings.Contains(body, "unknown credential api_key for cloudflare") || strings.Contains(body, dnsToken) {
		t.Fatalf("unknown key = %d %s", code, body)
	}
	if len(e.fake.bodies) != 0 {
		t.Fatalf("forwarded: %v", e.fake.bodies)
	}
}

// TestDNSPlanRoutesKeepShape (Plan 7b Task 1): both DNS plan routes keep
// every field the old UI and the MCP tools read (account_uri,
// would_issue, provider_can_sign, …) and add caa.account, caa.relaxed,
// items[].can_fix and dnssec.can_sign; get_domain_dns / get_main_dns
// answer exactly the routes' objects.
func TestDNSPlanRoutesKeepShape(t *testing.T) {
	e := newDomainsEnv(t)
	e.enrolled(t)
	e.fake.mu.Lock()
	e.fake.plans = map[string]map[string]any{"": {"name": "example.org", "checked_at": "2026-11-13T09:12:44Z", "can_write": false,
		"items": []map[string]any{{"set": "caa", "name": "example.org", "type": "CAA", "want": []string{"x"}, "live": []string{}, "status": "missing", "severity": "warning", "fix": "manual", "steps": []string{"run ./portcullis dns setup"}}},
		"caa": map[string]any{"issuer": "letsencrypt.org", "account_uri": "https://acme-v02.api.letsencrypt.org/acme/acct/2184", "would_issue": true,
			"relaxed": true, "relaxed_until": "2026-12-22T11:40:00Z", "relaxed_cause": "account_switch"},
		"dnssec": map[string]any{"state": "unsigned", "zone": "example.org", "provider_can_sign": false, "ds": []any{}, "steps": []string{}}}}
	e.fake.mu.Unlock()
	type shape struct {
		Items []map[string]any `json:"items"`
		CAA   map[string]any   `json:"caa"`
		DNSSE map[string]any   `json:"dnssec"`
	}
	check := func(what, body string) shape {
		t.Helper()
		var s shape
		if err := json.Unmarshal([]byte(body), &s); err != nil {
			t.Fatalf("%s: %v %s", what, err, body)
		}
		for _, k := range []string{"issuer", "account_uri", "would_issue", "account", "relaxed"} {
			if _, ok := s.CAA[k]; !ok {
				t.Errorf("%s: caa.%s missing: %s", what, k, body)
			}
		}
		for _, k := range []string{"state", "zone", "provider_can_sign", "ds", "steps", "can_sign"} {
			if _, ok := s.DNSSE[k]; !ok {
				t.Errorf("%s: dnssec.%s missing: %s", what, k, body)
			}
		}
		for _, it := range s.Items {
			for _, k := range []string{"set", "name", "type", "want", "live", "status", "severity", "fix", "steps", "can_fix"} {
				if _, ok := it[k]; !ok {
					t.Errorf("%s: items[].%s missing: %s", what, k, body)
				}
			}
		}
		if strings.Contains(body, "relaxed_until") || strings.Contains(body, "relaxed_cause") {
			t.Errorf("%s: the service's own relaxed fields forwarded: %s", what, body)
		}
		return s
	}
	code, added := e.do(t, e.hub, "root", "GET", "/api/domains/team-b.example.net/dns", "")
	if code != 200 {
		t.Fatalf("plan = %d %s", code, added)
	}
	s := check("added", added)
	if s.Items[0]["can_fix"] != true || s.DNSSE["can_sign"] != true || s.CAA["relaxed"] != nil || s.CAA["account"] != "" {
		t.Fatalf("added derived fields: %s", added)
	}
	code, main := e.do(t, e.hub, "root", "GET", "/api/dns/main", "")
	if code != 200 {
		t.Fatalf("main = %d %s", code, main)
	}
	s = check("main", main)
	if s.Items[0]["can_fix"] != false || s.DNSSE["can_sign"] != false || s.CAA["account"] != "acme-v02…/acct/2184" {
		t.Fatalf("main derived fields: %s", main)
	}
	if r, _ := s.CAA["relaxed"].(map[string]any); r["cause"] != "account_switch" || r["until"] != "2026-12-22T11:40:00Z" {
		t.Fatalf("main relaxed: %s", main)
	}
	// The tools answer the same objects.
	tools := map[string]Tool{}
	e.s.registerMCPTools()
	for _, tl := range e.s.tools(ScopeAdmin) {
		tools[tl.Name] = tl
	}
	root := &directory.Caller{User: "root", Admin: true}
	for name, c := range map[string]struct{ args, want string }{
		"get_domain_dns": {`{"name":"team-b.example.net"}`, added},
		"get_main_dns":   {`{}`, main},
	} {
		out, err := tools[name].Run(context.Background(), root, json.RawMessage(c.args))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		b, _ := json.Marshal(out)
		var a, w any
		json.Unmarshal(b, &a)
		json.Unmarshal([]byte(c.want), &w)
		if !reflect.DeepEqual(a, w) {
			t.Errorf("%s answers\n%s\nthe route\n%s", name, b, c.want)
		}
	}
}
