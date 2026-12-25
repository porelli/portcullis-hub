package hub

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/domains"
)

// planWith is a plan with one item per (status, fix) pair and the given
// DNSSEC state.
func planWith(name string, canWrite bool, dnssec string, providerCanSign bool, items ...[2]string) domains.Plan {
	p := domains.Plan{Name: name, CanWrite: canWrite,
		CAA:    domains.PlanCAA{Issuer: "letsencrypt.org", AccountURI: "https://acme-v02.api.letsencrypt.org/acme/acct/2184", WouldIssue: true},
		DNSSEC: domains.PlanDNSSEC{State: dnssec, Zone: name, ProviderCanSign: providerCanSign}}
	for _, it := range items {
		p.Items = append(p.Items, domains.PlanItem{Set: "caa", Name: name, Type: "CAA", Status: it[0], Fix: it[1]})
	}
	return p
}

// TestDomainPlanDerivedFields: the Hub fills can_fix (can_write, fix
// auto, status not ok), can_sign (can_write, provider_can_sign, state
// unsigned) and the short account; the main plan's are never true, even
// if the service said can_write or sent can_fix / can_sign itself.
func TestDomainPlanDerivedFields(t *testing.T) {
	f, api, _ := newDomainsFixture(t)
	ctx := context.Background()
	readyDomain(t, f, api, "team-b.example.net")
	items := [][2]string{{"wrong", "auto"}, {"missing", "auto"}, {"ok", "auto"}, {"wrong", "manual"}, {"wrong", "none"}}
	api.plans["team-b.example.net"] = planWith("team-b.example.net", true, "unsigned", true, items...)
	p, err := f.h.DomainPlan(ctx, "team-b.example.net", false)
	if err != nil {
		t.Fatal(err)
	}
	var got []bool
	for _, it := range p.Items {
		got = append(got, it.CanFix)
	}
	if want := []bool{true, true, false, false, false}; !equalBools(got, want) {
		t.Fatalf("can_fix = %v, want %v", got, want)
	}
	if !p.DNSSEC.CanSign || p.CAA.Account != "acme-v02…/acct/2184" {
		t.Fatalf("can_sign %v, account %q", p.DNSSEC.CanSign, p.CAA.Account)
	}
	// Signing: only unsigned, only when the provider can sign, only
	// with can_write.
	for _, c := range []struct {
		state    string
		can, cw  bool
		wantSign bool
	}{{"unsigned", false, true, false}, {"ds_missing", true, true, false}, {"secure", true, true, false}, {"unsigned", true, false, false}} {
		api.plans["team-b.example.net"] = planWith("team-b.example.net", c.cw, c.state, c.can, items...)
		p, err := f.h.DomainPlan(ctx, "team-b.example.net", false)
		if err != nil {
			t.Fatal(err)
		}
		if p.DNSSEC.CanSign != c.wantSign {
			t.Errorf("%+v: can_sign %v", c, p.DNSSEC.CanSign)
		}
		if !c.cw {
			for _, it := range p.Items {
				if it.CanFix {
					t.Errorf("can_write false: can_fix on %+v", it)
				}
			}
		}
	}
	// A service that claims can_fix / can_sign itself is not believed.
	lying := planWith("team-b.example.net", true, "secure", false, [2]string{"ok", "auto"})
	lying.Items[0].CanFix, lying.DNSSEC.CanSign = true, true
	api.plans["team-b.example.net"] = lying
	if p, _ := f.h.DomainPlan(ctx, "team-b.example.net", false); p.Items[0].CanFix || p.DNSSEC.CanSign {
		t.Fatalf("service's own flags kept: %+v", p)
	}
	// The main plan, same items, even with can_write true from the
	// service: never fixable or signable here.
	main := planWith("example.org", true, "unsigned", true, items...)
	main.Items[0].CanFix, main.DNSSEC.CanSign = true, true
	api.main = main
	m, err := f.h.MainDNSPlan(ctx, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, it := range m.Items {
		if it.CanFix {
			t.Errorf("main: can_fix on %+v", it)
		}
	}
	if m.DNSSEC.CanSign || m.CAA.Account != "acme-v02…/acct/2184" {
		t.Fatalf("main: can_sign %v, account %q", m.DNSSEC.CanSign, m.CAA.Account)
	}
	// CA-only CAA: no account.
	api.main = domains.Plan{Name: "example.org", CAA: domains.PlanCAA{Issuer: "letsencrypt.org"}}
	if m, _ := f.h.MainDNSPlan(ctx, false); m.CAA.Account != "" {
		t.Fatalf("CA-only account %q", m.CAA.Account)
	}
}

func equalBools(a, b []bool) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// TestMainPlanRelaxed: the service's caa.relaxed / relaxed_until /
// relaxed_cause become caa.relaxed {until, cause}, decoded leniently (an
// unknown cause is "unknown", a bad time is null, relaxed false or absent
// is null); none of the service's own field names, nor an unknown field,
// reaches the Hub's answer.
func TestMainPlanRelaxed(t *testing.T) {
	f, _, _ := newDomainsFixture(t)
	var caa string
	secret := strings.Repeat("s", 40)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+secret || r.URL.Path != "/main/dns" {
			w.WriteHeader(404)
			return
		}
		w.Write([]byte(`{"name":"example.org","checked_at":"2026-12-22T11:00:00Z","can_write":false,"items":[],` +
			`"caa":` + caa + `,"dnssec":{"state":"secure","zone":"example.org","provider_can_sign":false,"ds":[],"steps":[]}}`))
	}))
	t.Cleanup(srv.Close)
	sf := filepath.Join(t.TempDir(), "secret")
	os.WriteFile(sf, []byte(secret), 0600)
	f.h.SetDomainsAPI(domains.New(srv.URL, sf))
	until := time.Date(2026, 12, 22, 11, 40, 0, 0, time.UTC)
	base := `"issuer":"letsencrypt.org","account_uri":"https://acme-v02.api.letsencrypt.org/acme/acct/2184","would_issue":true`
	for _, c := range []struct {
		name, caa string
		want      *domains.CAARelaxed
	}{
		{"account switch", `{` + base + `,"relaxed":true,"relaxed_until":"2026-12-22T11:40:00Z","relaxed_cause":"account_switch"}`, &domains.CAARelaxed{Until: &until, Cause: "account_switch"}},
		{"pin removed, no time", `{` + base + `,"relaxed":true,"relaxed_until":null,"relaxed_cause":"pin_removed"}`, &domains.CAARelaxed{Cause: "pin_removed"}},
		{"weird cause", `{` + base + `,"relaxed":true,"relaxed_until":"2026-12-22T11:40:00Z","relaxed_cause":"weird"}`, &domains.CAARelaxed{Until: &until, Cause: "unknown"}},
		{"no cause, bad time", `{` + base + `,"relaxed":true,"relaxed_until":"tomorrow"}`, &domains.CAARelaxed{Cause: "unknown"}},
		{"wrong types", `{` + base + `,"relaxed":true,"relaxed_until":17,"relaxed_cause":["x"]}`, &domains.CAARelaxed{Cause: "unknown"}},
		{"not relaxed", `{` + base + `,"relaxed":false,"relaxed_until":"2026-12-22T11:40:00Z","relaxed_cause":"account_switch"}`, nil},
		{"older service", `{` + base + `}`, nil},
		{"relaxed not a bool", `{` + base + `,"relaxed":"yes","relaxed_cause":"account_switch"}`, nil},
		{"relaxed null", `{` + base + `,"relaxed":null}`, nil},
	} {
		caa = c.caa
		p, err := f.h.MainDNSPlan(context.Background(), false)
		if err != nil {
			t.Fatalf("%s: %v", c.name, err)
		}
		got := p.CAA.Relaxed
		switch {
		case (got == nil) != (c.want == nil):
			t.Errorf("%s: relaxed %+v, want %+v", c.name, got, c.want)
			continue
		case got == nil:
		case got.Cause != c.want.Cause || (got.Until == nil) != (c.want.Until == nil) || (got.Until != nil && !got.Until.Equal(*c.want.Until)):
			t.Errorf("%s: relaxed {%v %q}, want {%v %q}", c.name, got.Until, got.Cause, c.want.Until, c.want.Cause)
		}
		if p.CAA.Issuer != "letsencrypt.org" || !p.CAA.WouldIssue || p.CAA.Account != "acme-v02…/acct/2184" {
			t.Errorf("%s: caa %+v", c.name, p.CAA)
		}
		b, _ := json.Marshal(p)
		var out struct {
			CAA map[string]json.RawMessage `json:"caa"`
		}
		json.Unmarshal(b, &out)
		keys := []string{}
		for k := range out.CAA {
			keys = append(keys, k)
		}
		if len(out.CAA) != 5 || out.CAA["relaxed"] == nil || out.CAA["account"] == nil {
			t.Errorf("%s: caa keys %v (%s)", c.name, keys, b)
		}
		if c.want == nil && string(out.CAA["relaxed"]) != "null" {
			t.Errorf("%s: relaxed %s, want null", c.name, out.CAA["relaxed"])
		}
	}
	// An unknown field from the service never reaches the answer.
	caa = `{` + base + `,"relaxed":true,"relaxed_cause":"account_switch","secret_hint":"x-leak"}`
	p, _ := f.h.MainDNSPlan(context.Background(), false)
	if b, _ := json.Marshal(p); strings.Contains(string(b), "x-leak") || strings.Contains(string(b), "relaxed_cause") || strings.Contains(string(b), "relaxed_until") {
		t.Fatalf("forwarded: %s", b)
	}
}
