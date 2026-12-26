package domains

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestClient(t *testing.T) {
	secret := strings.Repeat("k", 40)
	tok := "tok-SECRET/value+0123456789"
	var got string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+secret {
			w.WriteHeader(401)
			return
		}
		got = r.Method + " " + r.URL.EscapedPath()
		switch r.Method {
		case "PUT":
			w.WriteHeader(400)
			w.Write([]byte(`{"error":"bad token tok-SECRET%2Fvalue%2B0123456789 / ` + tok + `"}`))
		case "GET":
			w.Write([]byte(`[{"name":"a.example.org","provider":"cloudflare","records_ok":true,"cert_not_after":"2099-01-01T00:00:00Z","last_error":"","state":"ready"}]`))
		case "DELETE":
			w.Write([]byte(`{"warning":"left a record"}`))
		}
	}))
	defer srv.Close()
	f := filepath.Join(t.TempDir(), "s")
	os.WriteFile(f, []byte(secret+"\n"), 0600)
	c := New(srv.URL, f)
	list, err := c.List(context.Background())
	if err != nil || len(list) != 1 || !list[0].Assignable(list[0].CertNotAfter.AddDate(-1, 0, 0)) {
		t.Fatalf("List = %+v, %v", list, err)
	}
	_, err = c.Enroll(context.Background(), "a.example.org", "cloudflare", map[string]string{"api_token": tok})
	var ae *APIError
	if !errors.As(err, &ae) || ae.Status != 400 || strings.Contains(err.Error(), "SECRET") {
		t.Fatalf("Enroll error %v", err)
	}
	if got != "PUT /domains/a.example.org" {
		t.Fatalf("request %s", got)
	}
	if w, err := c.Delete(context.Background(), "a.example.org"); err != nil || w != "left a record" {
		t.Fatalf("Delete = %q, %v", w, err)
	}
	srv.Close()
	if _, err := c.List(context.Background()); !errors.Is(err, ErrUnreachable) {
		t.Fatalf("closed server: %v", err)
	}
	os.WriteFile(f, []byte("short"), 0600)
	if err := c.Available(); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("short secret: %v", err)
	}
	if err := New(srv.URL, filepath.Join(t.TempDir(), "x")).Available(); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("missing secret: %v", err)
	}
}

// TestRedactBeforeClip: a credential straddling the 500-byte clip of the
// service's message is redacted before clipping.
func TestRedactBeforeClip(t *testing.T) {
	secret := strings.Repeat("k", 40)
	tok := "tokSECRETvalue0123456789"
	for _, pad := range []int{480, 490, 495, 499} {
		msg := strings.Repeat("é", pad/2) + tok + " end"
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(400)
			w.Write([]byte(`{"error":"` + msg + `"}`))
		}))
		f := filepath.Join(t.TempDir(), "s")
		os.WriteFile(f, []byte(secret), 0600)
		_, err := New(srv.URL, f).Enroll(context.Background(), "a.example.org", "cloudflare", map[string]string{"api_token": tok})
		srv.Close()
		if err == nil || strings.Contains(err.Error(), tok[:4]) {
			t.Errorf("pad %d: %v", pad, err)
		}
		if !utf8.ValidString(err.Error()) {
			t.Errorf("pad %d: clipped inside a rune", pad)
		}
	}
}

// planFixture is a DNS plan as the domains service answers it (contract
// §12.2), every field set.
const planFixture = `{"name":"team-b.example.org","checked_at":"2026-11-13T09:12:44Z","can_write":true,
 "items":[{"set":"caa","name":"team-b.example.org","type":"CAA",
  "want":["0 issue \"letsencrypt.org; accounturi=https://acme-v02.api.letsencrypt.org/acme/acct/123; validationmethods=dns-01\""],
  "live":["0 issue \"digicert.com\""],"status":"missing","severity":"warning","fix":"auto","steps":["add CAA team-b.example.org"]}],
 "caa":{"issuer":"letsencrypt.org","account_uri":"https://acme-v02.api.letsencrypt.org/acme/acct/123","would_issue":true},
 "dnssec":{"state":"ds_missing","zone":"example.org","provider_can_sign":true,
  "ds":[{"key_tag":2371,"algorithm":13,"digest_type":2,"digest":"1F98AB"}],
  "steps":["Add this DS at your registrar: key tag 2371, algorithm 13, digest type 2, digest 1F98AB"]}}`

func planServer(t *testing.T, h http.HandlerFunc) *Client {
	t.Helper()
	secret := strings.Repeat("k", 40)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+secret {
			w.WriteHeader(401)
			return
		}
		h(w, r)
	}))
	t.Cleanup(srv.Close)
	f := filepath.Join(t.TempDir(), "s")
	os.WriteFile(f, []byte(secret), 0600)
	return New(srv.URL, f)
}

// TestPlanDecodes: the plan JSON round-trips every field; refresh=1 is
// passed through; the main domain's plan is GET /main/dns.
func TestPlanDecodes(t *testing.T) {
	var got []string
	c := planServer(t, func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.Method+" "+r.URL.RequestURI())
		w.Write([]byte(planFixture))
	})
	p, err := c.Plan(context.Background(), "team-b.example.org", true)
	if err != nil {
		t.Fatal(err)
	}
	want := Plan{Name: "team-b.example.org", CheckedAt: time.Date(2026, 11, 13, 9, 12, 44, 0, time.UTC), CanWrite: true,
		Items: []PlanItem{{Set: "caa", Name: "team-b.example.org", Type: "CAA",
			Want:   []string{`0 issue "letsencrypt.org; accounturi=https://acme-v02.api.letsencrypt.org/acme/acct/123; validationmethods=dns-01"`},
			Live:   []string{`0 issue "digicert.com"`},
			Status: "missing", Severity: "warning", Fix: "auto", Steps: []string{"add CAA team-b.example.org"}}},
		CAA: PlanCAA{Issuer: "letsencrypt.org", AccountURI: "https://acme-v02.api.letsencrypt.org/acme/acct/123", WouldIssue: true},
		DNSSEC: PlanDNSSEC{State: "ds_missing", Zone: "example.org", ProviderCanSign: true,
			DS:    []DS{{KeyTag: 2371, Algorithm: 13, DigestType: 2, Digest: "1F98AB"}},
			Steps: []string{"Add this DS at your registrar: key tag 2371, algorithm 13, digest type 2, digest 1F98AB"}}}
	if !reflect.DeepEqual(p, want) {
		t.Fatalf("plan\n got %+v\nwant %+v", p, want)
	}
	// Round trip: the same JSON object back, plus the Hub-derived fields
	// (Plan 7b; zero until FillDerived).
	b, _ := json.Marshal(p)
	var a any
	var e map[string]any
	json.Unmarshal(b, &a)
	json.Unmarshal([]byte(planFixture), &e)
	e["items"].([]any)[0].(map[string]any)["can_fix"] = false
	e["caa"].(map[string]any)["account"] = ""
	e["caa"].(map[string]any)["relaxed"] = nil
	e["dnssec"].(map[string]any)["can_sign"] = false
	if !reflect.DeepEqual(a, any(e)) {
		t.Fatalf("round trip\n got %s", b)
	}
	if _, err := c.Plan(context.Background(), "team-b.example.org", false); err != nil {
		t.Fatal(err)
	}
	if _, err := c.MainPlan(context.Background(), true); err != nil {
		t.Fatal(err)
	}
	if _, err := c.MainPlan(context.Background(), false); err != nil {
		t.Fatal(err)
	}
	if w := []string{"GET /domains/team-b.example.org/dns?refresh=1", "GET /domains/team-b.example.org/dns", "GET /main/dns?refresh=1", "GET /main/dns"}; !reflect.DeepEqual(got, w) {
		t.Fatalf("requests %q", got)
	}
}

// TestApplySetsBody: POST /domains/{name}/dns/apply {"sets": [...]}, the
// domain object back (with caa_ok and dnssec).
func TestApplySetsBody(t *testing.T) {
	var method, path, body string
	c := planServer(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		method, path, body = r.Method, r.URL.Path, string(b)
		w.WriteHeader(202)
		w.Write([]byte(`{"name":"team-b.example.org","provider":"cloudflare","records_ok":true,"cert_not_after":null,"last_error":"","state":"records","caa_ok":true,"dnssec":"unsigned"}`))
	})
	d, err := c.ApplySets(context.Background(), "team-b.example.org", []string{"caa", "nomail"})
	if err != nil || d.State != "records" || !d.CAAOK || d.DNSSEC != "unsigned" {
		t.Fatalf("ApplySets = %+v, %v", d, err)
	}
	if method != "POST" || path != "/domains/team-b.example.org/dns/apply" || body != `{"sets":["caa","nomail"]}` {
		t.Fatalf("request %s %s %s", method, path, body)
	}
}

// TestEnableDNSSEC409IsAPIError: the service's 409 "can't sign" is an
// APIError with its message; the body is exactly {"enable": true}.
func TestEnableDNSSEC409IsAPIError(t *testing.T) {
	var path, body string
	c := planServer(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		path, body = r.URL.Path, string(b)
		w.WriteHeader(409)
		w.Write([]byte(`{"error":"porkbun can't sign the zone through its API"}`))
	})
	_, err := c.EnableDNSSEC(context.Background(), "team-b.example.org", "")
	var ae *APIError
	if !errors.As(err, &ae) || ae.Status != 409 || ae.Message != "porkbun can't sign the zone through its API" || ae.Kind != "" || ae.Zone != "" {
		t.Fatalf("EnableDNSSEC = %v", err)
	}
	if path != "/domains/team-b.example.org/dnssec" || body != `{"enable":true}` {
		t.Fatalf("request %s %s", path, body)
	}
}

// TestEnableDNSSECZoneConfirm: confirm_zone_signing goes in the body; the
// service's 409 zone_signing_needs_confirm keeps its kind and zone, and a
// kind or zone of the wrong shape is dropped.
func TestEnableDNSSECZoneConfirm(t *testing.T) {
	var body, answer string
	c := planServer(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		body = string(b)
		w.WriteHeader(409)
		w.Write([]byte(answer))
	})
	answer = `{"error":"turning on DNSSEC signing for team-b.example.org signs the whole zone example.org","error_kind":"zone_signing_needs_confirm","zone":"Example.ORG."}`
	_, err := c.EnableDNSSEC(context.Background(), "team-b.example.org", "example.org")
	var ae *APIError
	if !errors.As(err, &ae) || ae.Kind != KindZoneSigningNeedsConfirm || ae.Zone != "example.org" {
		t.Fatalf("EnableDNSSEC = %#v", err)
	}
	if body != `{"enable":true,"confirm_zone_signing":"example.org"}` {
		t.Fatalf("body %s", body)
	}
	answer = `{"error":"x","error_kind":"Zone Signing!","zone":"<b>evil</b>"}`
	_, err = c.EnableDNSSEC(context.Background(), "team-b.example.org", "")
	if !errors.As(err, &ae) || ae.Kind != "" || ae.Zone != "" {
		t.Fatalf("junk kept: %#v", ae)
	}
}

func TestMailSet(t *testing.T) {
	secret := strings.Repeat("k", 40)
	var got []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = append(got, r.Method+" "+r.URL.Path+" "+string(b))
		w.WriteHeader(202)
		w.Write([]byte(`{"name":"team-b.test","provider":"cloudflare","records_ok":true,"cert_not_after":null,"last_error":"","state":"records"}`))
	}))
	defer srv.Close()
	f := filepath.Join(t.TempDir(), "s")
	os.WriteFile(f, []byte(secret), 0600)
	c := New(srv.URL, f)
	if _, err := c.SetMailSet(context.Background(), "team-b.test", MailSet{Records: []MailRecord{{Name: "team-b.test", Type: "MX", TTL: 3600, Value: "10 mail.example.org."}},
		MailHostname: "mail.example.org", RelayInclude: "", DMARCFloor: "reject", Wildcard: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.SetMailSet(context.Background(), "team-b.test", MailSet{MailHostname: "mail.example.org", DMARCFloor: "none", Draining: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.DeleteMailSet(context.Background(), "team-b.test"); err != nil {
		t.Fatal(err)
	}
	if _, err := c.SetMailSet(context.Background(), "team-b.test", MailSet{Records: make([]MailRecord, MaxMailRecords+1)}); err == nil {
		t.Fatal("201 records sent")
	}
	want := []string{
		`PUT /domains/team-b.test/sets/mail {"records":[{"name":"team-b.test","type":"MX","ttl":3600,"value":"10 mail.example.org."}],"mail_hostname":"mail.example.org","relay_include":"","dmarc_floor":"reject","wildcard":true,"draining":false}`,
		`PUT /domains/team-b.test/sets/mail {"records":[],"mail_hostname":"mail.example.org","relay_include":"","dmarc_floor":"none","wildcard":false,"draining":true}`,
		`DELETE /domains/team-b.test/sets/mail `,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("requests\n%q\nwant\n%q", got, want)
	}
}

// TestShortAccount: the Hub's short form of an ACME account URI is the
// host's first label, an ellipsis and the last two path segments, at
// most 40 characters; "" stays "".
func TestShortAccount(t *testing.T) {
	for in, want := range map[string]string{
		"https://acme-v02.api.letsencrypt.org/acme/acct/2184": "acme-v02…/acct/2184",
		"":    "",
		"   ": "",
		"https://acme.zerossl.com/v2/DV90/account/abc": "acme…/account/abc",
		"https://ca.example/acct":                      "ca…/acct",
		"https://ca.example":                           "ca…",
	} {
		if got := ShortAccount(in); got != want {
			t.Errorf("ShortAccount(%q) = %q, want %q", in, got, want)
		}
	}
	long := "https://" + strings.Repeat("h", 120) + ".example/" + strings.Repeat("p", 80) + "/" + strings.Repeat("q", 80)
	if len(long) < 290 {
		t.Fatalf("fixture %d chars", len(long))
	}
	long += strings.Repeat("z", 300-len(long))
	if got := ShortAccount(long); utf8.RuneCountInString(got) > 40 || got == "" {
		t.Fatalf("300-char URI: %q (%d chars)", got, utf8.RuneCountInString(got))
	}
	if got := ShortAccount(strings.Repeat("x", 300)); utf8.RuneCountInString(got) > 40 {
		t.Fatalf("not a URL: %q", got)
	}
}
