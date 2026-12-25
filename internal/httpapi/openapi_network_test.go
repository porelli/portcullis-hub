package httpapi

import (
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/hub"
)

// The Network routes' map-built answers and bodies (Plan 7b), as the
// handlers write and read them (domains.go, folders.go).
type (
	domainProvidersAnswer struct {
		Providers []hub.DNSProvider `json:"providers"`
	}
	domainDeleteWarning struct {
		Warning string `json:"warning"`
	}
	// domainTokenWire is domainCredsBody with name optional (the path
	// names the domain; a body name must match it).
	domainTokenWire struct {
		Name        string            `json:"name,omitempty"`
		Provider    string            `json:"provider"`
		Credentials map[string]string `json:"credentials"`
	}
	dnsApplyWire struct {
		Sets []string `json:"sets"`
	}
	dnssecWire struct {
		Enable             bool   `json:"enable"`
		ConfirmZoneSigning string `json:"confirm_zone_signing,omitempty"`
	}
	localNetworksAnswer struct {
		Networks []string           `json:"networks"`
		Default  bool               `json:"default"`
		Notes    []hub.LocalNetNote `json:"notes"`
	}
	localNetworksPutWire struct {
		Networks *[]string `json:"networks"` // null: back to the defaults
	}
	localNetworksCheckWire struct {
		Networks []string `json:"networks"`
	}
	localNetNotesAnswer struct {
		Notes []hub.LocalNetNote `json:"notes"`
	}
)

// TestOpenAPINetworkSchemas (Plan 7b): Settings → Network's operations
// have their schemas, against the Go types; the DNS provider credentials
// are write-only; the DNSSEC body allows only enable: true; the enums are
// the Go constants (or the contract's words where Go has none).
func TestOpenAPINetworkSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	if got, want := wireKeys(ty(domainTokenWire{})), wireKeys(ty(domainCredsBody{})); !slices.Equal(got, want) {
		t.Errorf("domainTokenWire keys %v, want domainCredsBody's %v", got, want)
	}
	type answer struct {
		status string
		resp   reflect.Type // nil: no body
	}
	for _, c := range []struct {
		method, path string
		answers      []answer // every status the handler succeeds with
		req          reflect.Type
	}{
		{"get", "/api/domains", []answer{{"200", ty([]domains.Domain{})}, {"503", ty(domainsUnavailable{})}}, nil},
		{"post", "/api/domains", []answer{{"202", ty(domains.Domain{})}}, ty(domainCredsBody{})},
		{"post", "/api/domains/{name}/token", []answer{{"202", ty(domains.Domain{})}}, ty(domainTokenWire{})},
		{"delete", "/api/domains/{name}", []answer{{"204", nil}, {"200", ty(domainDeleteWarning{})}}, nil},
		{"get", "/api/domains/providers", []answer{{"200", ty(domainProvidersAnswer{})}}, nil},
		{"get", "/api/domains/{name}/dns", []answer{{"200", ty(domains.Plan{})}}, nil},
		{"get", "/api/dns/main", []answer{{"200", ty(domains.Plan{})}}, nil},
		{"post", "/api/domains/{name}/dns/apply", []answer{{"202", ty(domains.Domain{})}}, ty(dnsApplyWire{})},
		{"post", "/api/domains/{name}/dnssec", []answer{{"202", ty(domains.Domain{})}}, ty(dnssecWire{})},
		{"get", "/api/settings/local-networks", []answer{{"200", ty(localNetworksAnswer{})}}, nil},
		{"put", "/api/settings/local-networks", []answer{{"200", ty(localNetworksAnswer{})}}, ty(localNetworksPutWire{})},
		{"post", "/api/settings/local-networks/check", []answer{{"200", ty(localNetNotesAnswer{})}}, ty(localNetworksCheckWire{})},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		for _, a := range c.answers {
			resp, ok := op.Responses[a.status]
			switch {
			case !ok:
				t.Errorf("%s: no %s answer", k, a.status)
			case a.resp == nil:
				if len(resp.Content) != 0 {
					t.Errorf("%s %s: a body, the handler writes none", k, a.status)
				}
			case resp.Content["application/json"].Schema == nil:
				t.Errorf("%s: no %s application/json answer", k, a.status)
			default:
				checkSchema(t, spec, k+" "+a.status, resp.Content["application/json"].Schema, a.resp)
			}
		}
		for status := range op.Responses {
			if status != "default" && !slices.ContainsFunc(c.answers, func(a answer) bool { return a.status == status }) {
				t.Errorf("%s: a %s answer, the handler never succeeds with it", k, status)
			}
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body (the handler refuses an empty one)", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}

	// The plan routes take ?refresh=1.
	for _, p := range []string{"/api/domains/{name}/dns", "/api/dns/main"} {
		found := false
		for _, q := range spec.Paths[p]["get"].Parameters {
			if q.Name == "refresh" && q.In == "query" && !q.Required {
				found = true
			}
		}
		if !found {
			t.Errorf("GET %s: no optional query parameter refresh", p)
		}
	}

	resolve := func(s map[string]any) map[string]any {
		if ref, ok := s["$ref"].(string); ok {
			return spec.Components.Schemas[strings.TrimPrefix(ref, "#/components/schemas/")]
		}
		return s
	}
	bodyProp := func(path, name string) map[string]any {
		rs := resolve(spec.Paths[path]["post"].RequestBody.Content["application/json"].Schema)
		props, _ := rs["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		return resolve(p)
	}
	// Credentials are write-only: the map and every value.
	for _, p := range []string{"/api/domains", "/api/domains/{name}/token"} {
		cr := bodyProp(p, "credentials")
		if cr["writeOnly"] != true {
			t.Errorf("POST %s: credentials is not writeOnly: %v", p, cr)
		}
		if ap, _ := cr["additionalProperties"].(map[string]any); ap["writeOnly"] != true {
			t.Errorf("POST %s: a credential value is not writeOnly: %v", p, ap)
		}
	}
	// Signing is only ever turned on.
	en := bodyProp("/api/domains/{name}/dnssec", "enable")
	if l := asList(en["enum"]); en["const"] != true && (len(l) != 1 || l[0] != true) {
		t.Errorf("POST /api/domains/{name}/dnssec: enable must allow only true, got %v", en)
	}

	enum := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		if it, ok := p["items"].(map[string]any); ok {
			p = it
		}
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	for _, e := range []struct {
		schema, name string
		want         []string
	}{
		{"DNSPlanItem", "status", []string{"ok", "missing", "wrong", "foreign", "unknown"}},
		{"DNSPlanItem", "severity", []string{"ok", "info", "warning", "problem"}},
		{"DNSPlanItem", "fix", []string{"auto", "manual", "none"}},
		{"DNSPlanDNSSEC", "state", []string{"secure", "unsigned", "ds_missing", "ds_mismatch", "bogus", "unknown"}},
		{"CAARelaxed", "cause", []string{domains.CauseAccountSwitch, domains.CausePinRemoved, domains.CauseUnknown}},
		{"DNSApplyBody", "sets", domains.Sets},
		{"LocalNetNote", "code", []string{"invalid", "zero_prefix", "host_bits", "broad", "loopback", "duplicate", "empty", "too_many"}},
		{"LocalNetNote", "severity", []string{hub.NoteBad, hub.NoteWarn}},
	} {
		if got := enum(e.schema, e.name); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
}
