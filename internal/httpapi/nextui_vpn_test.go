package httpapi

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"

	"golang.org/x/net/html"

	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/ui"
)

// vpnSessionKeys are GET /vpn/api/session's only keys (contract §5.1),
// and its two objects'.
var (
	vpnSessionKeys          = []string{"fresh_auth", "impersonation", "people_url", "time_zone", "user", "vpn"}
	vpnSessionVPNKeys       = []string{"can_add", "max_devices", "why"}
	vpnSessionFreshAuthKeys = []string{"available", "why"}
)

func keysOf(m map[string]any) []string {
	out := []string{}
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

// getVPNSession is GET /vpn/api/session on srv as user, decoded.
func getVPNSession(t *testing.T, srv *httptest.Server, user string, hdr map[string]string) (map[string]any, string) {
	t.Helper()
	r, b := doH(t, srv, user, "GET", "/vpn/api/session", "", hdr)
	if r.StatusCode != 200 || r.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("GET /vpn/api/session as %s = %d %q %s", user, r.StatusCode, r.Header.Get("Cache-Control"), b)
	}
	var v map[string]any
	if err := json.Unmarshal([]byte(b), &v); err != nil {
		t.Fatalf("%s: %v", b, err)
	}
	return v, b
}

// checkVPNSessionShape: exactly the six keys, and exactly vpn's three and
// fresh_auth's two.
func checkVPNSessionShape(t *testing.T, v map[string]any) {
	t.Helper()
	if got := keysOf(v); !reflect.DeepEqual(got, vpnSessionKeys) {
		t.Errorf("keys %v, want %v", got, vpnSessionKeys)
	}
	vpn, _ := v["vpn"].(map[string]any)
	if got := keysOf(vpn); !reflect.DeepEqual(got, vpnSessionVPNKeys) {
		t.Errorf("vpn keys %v, want %v", got, vpnSessionVPNKeys)
	}
	fa, _ := v["fresh_auth"].(map[string]any)
	if got := keysOf(fa); !reflect.DeepEqual(got, vpnSessionFreshAuthKeys) {
		t.Errorf("fresh_auth keys %v, want %v", got, vpnSessionFreshAuthKeys)
	}
}

// forbiddenVPNSessionKeys are /api/session's keys GET /vpn/api/session
// must never carry: every json tag of sessionView but the allowed ones
// (so a field added to /api/session later is forbidden by default),
// plus the fresh-auth client's URLs and id.
func forbiddenVPNSessionKeys() []string {
	allowed := map[string]bool{}
	for _, k := range vpnSessionKeys {
		allowed[k] = true
	}
	out := []string{"authorize_url", "client_id", "redirect_uri"}
	st := reflect.TypeOf(sessionView{})
	for i := 0; i < st.NumField(); i++ {
		tag := strings.Split(st.Field(i).Tag.Get("json"), ",")[0]
		if tag != "" && tag != "-" && !allowed[tag] {
			out = append(out, tag)
		}
	}
	return out
}

// TestVPNSession: GET /vpn/api/session is the reduced body (exactly six
// keys; no other session field, even for an administrator), no-store,
// people listener only, 401 without a user; its rights agree with POST
// /vpn/api/devices (the five cases: hub's TestVPNRights; here the
// built-in VPN is off); while impersonated it carries the impersonation
// and no fresh sign-in.
func TestVPNSession(t *testing.T) {
	e := newImpEnv(t)
	e.s.Hub.SetFreshAuth(hub.ListenerPeopleVPN, &fakeFreshAuth{})

	v, raw := getVPNSession(t, e.people, "root", nil)
	checkVPNSessionShape(t, v)
	forbidden := forbiddenVPNSessionKeys()
	for _, k := range []string{"roles", "email", "is_admin", "bootstrap_admin", "domain", "hub_url", "portal_name", "listener"} {
		found := false
		for _, f := range forbidden {
			found = found || f == k
		}
		if !found {
			t.Errorf("forbidden list lacks %q: %v", k, forbidden)
		}
	}
	for _, k := range forbidden {
		if strings.Contains(raw, `"`+k+`"`) {
			t.Errorf("the body holds %q: %s", k, raw)
		}
	}
	if v["user"] != "root" || v["people_url"] != "https://people.example.org/" || v["time_zone"] == "" || v["impersonation"] != nil {
		t.Errorf("body %s", raw)
	}
	fa := v["fresh_auth"].(map[string]any)
	if fa["available"] != true || fa["why"] != nil {
		t.Errorf("fresh_auth %v", fa)
	}

	// The rights: the built-in VPN is off here, and the add refuses the
	// same way (409).
	vpn := v["vpn"].(map[string]any)
	if vpn["can_add"] != false || vpn["why"] != hub.VPNWhyOff || vpn["max_devices"] != float64(e.s.Hub.VPNRights(t.Context(), "root").MaxDevices) {
		t.Errorf("vpn %v", vpn)
	}
	kb := make([]byte, 32)
	for i := range kb {
		kb[i] = byte(i + 1)
	}
	key := base64.StdEncoding.EncodeToString(kb)
	body := `{"name":"phone","public_key":"` + key + `","code":"c","code_verifier":"v","nonce":"n"}`
	if r, b := doAs(t, e.people, "root", "POST", "/vpn/api/devices", body); r.StatusCode != http.StatusConflict {
		t.Errorf("POST /vpn/api/devices = %d %s, want 409 (the VPN off)", r.StatusCode, b)
	}

	// No OIDC client for the VPN page: unavailable.
	e.s.Hub.SetFreshAuth(hub.ListenerPeopleVPN, nil)
	if v, _ := getVPNSession(t, e.people, "root", nil); v["fresh_auth"].(map[string]any)["why"] != "unavailable" {
		t.Errorf("no client: %v", v["fresh_auth"])
	}
	e.s.Hub.SetFreshAuth(hub.ListenerPeopleVPN, &fakeFreshAuth{})

	// While impersonated: the impersonation (with its reason), the
	// target's user, no fresh sign-in.
	out := e.start(t, e.people, "root", "alice")
	v, raw = getVPNSession(t, e.people, "alice", map[string]string{ImpersonationHeader: out.ID})
	checkVPNSessionShape(t, v)
	imp, _ := v["impersonation"].(map[string]any)
	if v["user"] != "alice" || imp == nil || imp["admin"] != "root" || imp["target"] != "alice" || imp["reason"] != "checking quota" || imp["expires_at"] == "" {
		t.Errorf("impersonated: %s", raw)
	}
	if got := keysOf(imp); !reflect.DeepEqual(got, []string{"admin", "expires_at", "reason", "started_at", "target"}) {
		t.Errorf("impersonation keys %v", got)
	}
	if fa := v["fresh_auth"].(map[string]any); fa["available"] != false || fa["why"] != "impersonating" {
		t.Errorf("impersonated fresh_auth %v", fa)
	}

	// The Hub listener has no such route; no user is 401.
	if r, _ := doAs(t, e.hub, "root", "GET", "/vpn/api/session", ""); r.StatusCode != 404 {
		t.Errorf("hub listener = %d, want 404", r.StatusCode)
	}
	if r, _ := doAs(t, e.people, "", "GET", "/vpn/api/session", ""); r.StatusCode != 401 {
		t.Errorf("no user = %d, want 401", r.StatusCode)
	}
}

// TestVPNOffVPNSurface: the people listener's patterns under /vpn/ are
// exactly the VPN export's subtree, its JSON 404 and the eight /vpn/api/
// routes (core's gate opens /vpn/ off the VPN, §3.3: the Hub serves
// nothing else there).
func TestVPNOffVPNSurface(t *testing.T) {
	s, _, _ := newDirFixture(t, nil)
	s.NextUI = true
	want := []string{"GET /vpn", "/vpn/", "/vpn/api/",
		"GET /vpn/api/session", "GET /vpn/api/devices", "POST /vpn/api/devices", "PUT /vpn/api/devices/{id}",
		"DELETE /vpn/api/devices/{id}", "POST /vpn/api/devices/{id}/renew"}
	var got []string
	for _, p := range s.peopleMux().patterns {
		path := p
		if _, after, ok := strings.Cut(p, " "); ok {
			path = after
		}
		if strings.HasPrefix(path, "/vpn") {
			got = append(got, p)
		}
	}
	sort.Strings(got)
	sort.Strings(want)
	if !reflect.DeepEqual(got, want) {
		t.Errorf("people patterns under /vpn:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	for _, p := range s.hubMux().patterns {
		if _, path, ok := strings.Cut(p, " "); (ok && strings.HasPrefix(path, "/vpn")) || strings.HasPrefix(p, "/vpn") {
			t.Errorf("hub listener registers %q", p)
		}
	}
}

// TestNextUIVPNSlashRedirect (Plan 11 Task 1, M8): /vpn answers 308 (not
// ServeMux's cacheable 301) with the query kept and no-store, as the
// exports' own slash redirect: the query may be a fresh sign-in's code.
func TestNextUIVPNSlashRedirect(t *testing.T) {
	_, people := nextUIServers(t)
	noFollow := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for path, want := range map[string]string{"/vpn?code=x&state=y": "/vpn/?code=x&state=y", "/vpn": "/vpn/"} {
		req, _ := http.NewRequest("GET", people.URL+path, nil)
		req.Header.Set(ProxySecretHeader, testSecret)
		req.Header.Set("X-Forwarded-User", "bob")
		r, err := noFollow.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		r.Body.Close()
		if r.StatusCode != 308 || r.Header.Get("Location") != want || r.Header.Get("Cache-Control") != "no-store" {
			t.Errorf("GET %s = %d %q %q, want 308 %q no-store", path, r.StatusCode, r.Header.Get("Location"), r.Header.Get("Cache-Control"), want)
		}
	}
}

// TestNextUIVPNExport: with NextUI the people listener serves dist/vpn
// under /vpn/ (its CSP, its 404, traversal refused), the JSON 404 under
// /vpn/api/ and the device routes unchanged; the Hub listener has no
// /vpn/.
func TestNextUIVPNExport(t *testing.T) {
	hub, people := nextUIServers(t)
	const csp = "default-src 'self'; script-src 'self' 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' https://auth.example.org https://example.org"
	r, b := doAs(t, people, "bob", "GET", "/vpn/", "")
	if r.StatusCode != 200 || b != "<html>next vpn</html>" || r.Header.Get("Content-Security-Policy") != csp {
		t.Errorf("GET /vpn/ = %d %q CSP %q", r.StatusCode, b, r.Header.Get("Content-Security-Policy"))
	}
	if r, b := doAs(t, people, "bob", "GET", "/vpn/_next/static/chunks/vpnonly.js", ""); r.StatusCode != 200 || b != "vpn()" {
		t.Errorf("vpn chunk = %d %q", r.StatusCode, b)
	}
	for _, p := range []string{"/vpn/_next/static/chunks/peeponly.js", "/vpn/people/", "/vpn/signin/", "/vpn/%2e%2e/x", "/vpn/assets/vpn.js"} {
		if r, b := doAs(t, people, "bob", "GET", p, ""); r.StatusCode != 404 || b != "<html>vpn 404</html>" {
			t.Errorf("GET %s = %d %q, want the VPN 404", p, r.StatusCode, b)
		}
	}
	// A path with ".." never reaches a file: the mux cleans it to a path
	// outside /vpn/ (a redirect, never followed here) or the export 404s.
	noFollow := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for _, p := range []string{"/vpn/../index.html", "/vpn/_next/../index.html"} {
		req, _ := http.NewRequest("GET", people.URL+p, nil)
		req.URL.Opaque = p // sent as written
		req.Header.Set(ProxySecretHeader, testSecret)
		req.Header.Set("X-Forwarded-User", "bob")
		resp, err := noFollow.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		var sb strings.Builder
		buf := make([]byte, 512)
		n, _ := resp.Body.Read(buf)
		sb.Write(buf[:n])
		resp.Body.Close()
		if resp.StatusCode == 200 {
			t.Errorf("GET %s = 200 %q", p, sb.String())
		}
	}
	for _, p := range []string{"/vpn/api/nope", "/vpn/api/", "/vpn/api/devices/x/nope"} {
		r, b := doAs(t, people, "bob", "GET", p, "")
		if r.StatusCode != 404 || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") || !strings.Contains(b, `"not found"`) {
			t.Errorf("GET %s = %d %q %q, want the JSON 404", p, r.StatusCode, r.Header.Get("Content-Type"), b)
		}
	}
	if r, b := doAs(t, people, "bob", "GET", "/vpn/api/devices", ""); r.StatusCode != 200 || !strings.Contains(b, `"devices":`) {
		t.Errorf("GET /vpn/api/devices = %d %s", r.StatusCode, b)
	}
	for _, p := range []string{"/vpn/", "/vpn/_next/static/chunks/vpnonly.js"} {
		if r, b := doAs(t, hub, "root", "GET", p, ""); r.StatusCode != 404 || b != "<html>hub 404</html>" {
			t.Errorf("hub GET %s = %d %q, want the Hub 404", p, r.StatusCode, b)
		}
	}
	// The people export never answers /vpn/ (it has no vpn/ directory).
	if r, b := doAs(t, people, "bob", "GET", "/vpn/index.html", ""); r.StatusCode != 200 || b != "<html>next vpn</html>" {
		t.Errorf("GET /vpn/index.html = %d %q", r.StatusCode, b)
	}
}

// offVPNAttr: every attribute of the built VPN export's HTML that loads
// or links something.
var cssURLRe = regexp.MustCompile(`url\(\s*['"]?([^'")]+)['"]?\s*\)`)

// TestVPNExportOffVPN: against the built ui/dist, every src / href and
// CSS url() of the VPN export is under /vpn/ (or data:, a #fragment, or
// an <a href> to https://), each answers 200 through PeopleHandler, and
// the export has exactly one page besides 404.html.
func TestVPNExportOffVPN(t *testing.T) {
	list, err := ui.Files(ui.VPN)
	if err != nil || !slices.Contains(list, "index.html") {
		if testing.Short() || os.Getenv("PORTCULLIS_UI_REQUIRE") != "1" {
			t.Skip("run make ui")
		}
		t.Fatalf("dist/vpn/index.html missing (PORTCULLIS_UI_REQUIRE=1): %v", err)
	}
	s, _, _ := newDirFixture(t, nil)
	s.NextUI = true
	p, err := s.PeopleHandler()
	if err != nil {
		t.Fatal(err)
	}
	people := httptest.NewServer(p)
	t.Cleanup(people.Close)

	refs := map[string]string{} // url → where
	pages := 0
	for _, f := range list {
		if !strings.HasSuffix(f, ".html") && !strings.HasSuffix(f, ".css") {
			continue
		}
		r, data := doAs(t, people, "bob", "GET", "/vpn/"+f, "")
		if r.StatusCode != 200 {
			t.Fatalf("GET /vpn/%s = %d", f, r.StatusCode)
		}
		switch {
		case strings.HasSuffix(f, ".html"):
			// Next's copies of the not-found page aren't pages.
			if f != "404.html" && f != "404/index.html" && f != "_not-found/index.html" {
				pages++
			}
			doc, err := html.Parse(strings.NewReader(data))
			if err != nil {
				t.Fatalf("%s: %v", f, err)
			}
			var walk func(n *html.Node)
			walk = func(n *html.Node) {
				if n.Type == html.ElementNode {
					for _, a := range n.Attr {
						if a.Key != "src" && a.Key != "href" {
							continue
						}
						if a.Val == "" || strings.HasPrefix(a.Val, "#") || strings.HasPrefix(a.Val, "data:") {
							continue
						}
						if n.Data == "a" && a.Key == "href" && strings.HasPrefix(a.Val, "https://") {
							continue
						}
						refs[a.Val] = f + " <" + n.Data + " " + a.Key + ">"
					}
				}
				for c := n.FirstChild; c != nil; c = c.NextSibling {
					walk(c)
				}
			}
			walk(doc)
		case strings.HasSuffix(f, ".css"):
			for _, m := range cssURLRe.FindAllStringSubmatch(data, -1) {
				if u := strings.TrimSpace(m[1]); !strings.HasPrefix(u, "data:") && !strings.HasPrefix(u, "#") {
					refs[u] = f + " url()"
				}
			}
		}
	}
	if pages != 1 {
		t.Errorf("the VPN export has %d pages besides the not-found page, want 1", pages)
	}
	if len(refs) == 0 {
		t.Fatal("no references found: the parse is wrong")
	}
	for u, where := range refs {
		if !strings.HasPrefix(u, "/vpn/") {
			t.Errorf("%s: %q is outside /vpn/", where, u)
			continue
		}
		path, _, _ := strings.Cut(u, "?")
		if r, _ := doAs(t, people, "bob", "GET", path, ""); r.StatusCode != 200 {
			t.Errorf("%s: GET %s = %d", where, path, r.StatusCode)
		}
	}
}

// TestOpenAPIVPNSession: GET /vpn/api/session has its full schema
// (VPNSession, additionalProperties false), checked against
// vpnSessionView.
func TestOpenAPIVPNSession(t *testing.T) {
	spec := loadOpenAPI(t)
	op := spec.Paths["/vpn/api/session"]["get"]
	if op.Schema == "todo" || op.OperationID != "getVpnSession" {
		t.Fatalf("GET /vpn/api/session: schema %q, operationId %q", op.Schema, op.OperationID)
	}
	s := op.Responses["200"].Content["application/json"].Schema
	checkSchema(t, spec, "GET /vpn/api/session 200", s, reflect.TypeOf(vpnSessionView{}))
}

// vpnRenewWire is the renew body as the page sends it: vpnAddBody without
// the name (the handler refuses a name).
type vpnRenewWire struct {
	PublicKey    string `json:"public_key"`
	Code         string `json:"code"`
	CodeVerifier string `json:"code_verifier"`
	Nonce        string `json:"nonce"`
}

// TestOpenAPIVPNDevices: the VPN page's five device routes are typed
// (Plan 9g), each answer and body against the handler's Go type.
func TestOpenAPIVPNDevices(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := reflect.TypeOf
	var renameBody struct {
		Name string `json:"name"`
	}
	checkTypedRoutes(t, spec, []typedRoute{
		{"get", "/vpn/api/devices", "200", ty(vpnDevicesPage{}), nil},
		{"post", "/vpn/api/devices", "201", ty(hub.VPNDeviceConfig{}), ty(vpnAddBody{})},
		{"put", "/vpn/api/devices/{id}", "204", nil, ty(renameBody)},
		{"delete", "/vpn/api/devices/{id}", "204", nil, nil},
		{"post", "/vpn/api/devices/{id}/renew", "200", ty(hub.VPNDeviceConfig{}), ty(vpnRenewWire{})},
	})
}

// TestOpenAPISSHDelegated: the delegated SSH page's six routes are typed
// (Plan 9g), each against the handler's Go type (the bodies are the
// administrators' grant wires: the same handlers).
func TestOpenAPISSHDelegated(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := reflect.TypeOf
	checkTypedRoutes(t, spec, []typedRoute{
		{"get", "/api/ssh/delegated/grants", "200", ty(sshDelegatedGrantsAnswer{}), nil},
		{"post", "/api/ssh/delegated/grants", "200", ty(state.SSHGrant{}), ty(grantWire{})},
		{"put", "/api/ssh/delegated/grants/{id}", "200", ty(state.SSHGrant{}), ty(grantWire{})},
		{"delete", "/api/ssh/delegated/grants/{id}", "204", nil, nil},
		{"post", "/api/ssh/delegated/grants/preview", "200", ty(sshRowsAnswer{}), ty(grantDraftWire{})},
		{"get", "/api/ssh/delegated/hostgroups/{id}/access", "200", ty(sshRowsAnswer{}), nil},
	})
}

// typedRoute is one operation and its handler's Go types (nil: no body).
type typedRoute struct {
	method, path, status string
	resp, req            reflect.Type
}

// checkTypedRoutes: each operation is typed (no todo), its answer and its
// required request body match the Go types.
func checkTypedRoutes(t *testing.T, spec oaSpec, routes []typedRoute) {
	t.Helper()
	for _, c := range routes {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		if c.req == nil {
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
			continue
		}
		if !op.RequestBody.Required {
			t.Errorf("%s: requestBody.required = false, the handler refuses a missing body", k)
		}
		if rs := op.RequestBody.Content["application/json"].Schema; rs == nil {
			t.Errorf("%s: no application/json request body", k)
		} else {
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
}
