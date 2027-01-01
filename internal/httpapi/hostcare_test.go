package httpapi

import (
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/hub"
)

// hostCareEnv is an instEnv with host care's files in a temporary
// directory (neither made) and a fresh-auth verifier on the Hub listener.
type hostCareEnv struct {
	*instEnv
	fa     *fakeFreshAuth
	dir    string // HostCareDir
	status string // HostCareStatusFile
}

func newHostCareEnv(t *testing.T) *hostCareEnv {
	t.Helper()
	root := t.TempDir()
	c := &hostCareEnv{fa: &fakeFreshAuth{}, dir: filepath.Join(root, "hostcare-data", "hub"),
		status: filepath.Join(root, "hostcare-data", "host", "status.json")}
	c.instEnv = newInstEnvOpts(t, root, instEnvOpts{cfg: func(cfg *hub.Config) {
		cfg.HostCareDir, cfg.HostCareStatusFile = c.dir, c.status
	}})
	c.s.Hub.SetFreshAuth(hub.ListenerHub, c.fa)
	c.s.Hub.SetFreshAuthReadyForTest(true)
	return c
}

// on makes host care on: <in> mounted and a status written age ago.
func (e *hostCareEnv) on(t *testing.T, age time.Duration) {
	t.Helper()
	at := time.Now().UTC().Truncate(time.Second).Add(-age)
	var checks []hostcare.Check
	for _, id := range []string{"run", "disk_root", "disk_data", "boot_space", "time_sync", "failed_units", "os_eol", "reboot_pending", "updates_tool"} {
		checks = append(checks, hostcare.Check{ID: id, Severity: "ok", Text: "fine"})
	}
	b, err := hostcare.EncodeStatus(hostcare.Status{
		V: 1, Server: "primary", Carrier: "primary", WrittenAt: at, Version: "0.1.0", TZ: "Europe/Rome",
		BootID:   strings.Repeat("a", 32),
		OS:       hostcare.StatusOS{ID: "debian", VersionID: "13", PrettyName: "Debian", Family: "debian", EOLState: "supported"},
		Settings: hostcare.StatusSettings{Source: "none"},
		Updates:  hostcare.StatusUpdates{Tool: "unattended-upgrades", AutoLastResult: "unknown"},
		Checks:   checks,
		Kernel:   hostcare.Kernel{Since: at},
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range []string{e.dir, filepath.Dir(e.status)} {
		if err := os.MkdirAll(d, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(e.status, b, 0o640); err != nil {
		t.Fatal(err)
	}
}

// written lists <in>'s writer documents other than the running operations.
func (e *hostCareEnv) written(t *testing.T) []string {
	t.Helper()
	var out []string
	for _, n := range []string{"settings.json", "request.json"} {
		if _, err := os.Stat(filepath.Join(e.dir, n)); err == nil {
			out = append(out, n)
		}
	}
	return out
}

const (
	hostCareGet      = "/api/servers/primary/hostcare"
	hostCarePut      = "/api/servers/primary/hostcare/settings"
	hostCareReboot   = "/api/servers/primary/hostcare/reboot"
	hostCareSettings = `{"mode":"C","window":{"days":["sun"],"start":"03:00","minutes":120},"grace_days":14,"updates":"security"}`
	hostCareNow      = `{"when":"now",` + proofJSON + `}`
)

func noStored(t *testing.T, at string, r *http.Response) {
	t.Helper()
	if r.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("%s: Cache-Control %q, want no-store", at, r.Header.Get("Cache-Control"))
	}
}

func TestHostCareGetAdminOnly(t *testing.T) {
	e := newHostCareEnv(t)
	e.on(t, 0)
	routes := []struct{ method, path, body string }{
		{"GET", hostCareGet, ""},
		{"PUT", hostCarePut, hostCareSettings},
		{"POST", hostCareReboot, hostCareNow},
	}
	for _, user := range []string{"dana", "nobody", ""} {
		for _, c := range routes {
			r, b := doAs(t, e.hub, user, c.method, c.path, c.body)
			if r.StatusCode != 403 {
				t.Errorf("%q %s %s = %d %s, want 403", user, c.method, c.path, r.StatusCode, b)
			}
			noStored(t, c.method+" "+c.path, r)
		}
	}
	for _, c := range routes {
		if r, _ := doAs(t, e.ppl, "root", c.method, c.path, c.body); r.StatusCode != 404 && r.StatusCode != 405 {
			t.Errorf("people %s %s = %d, want 404", c.method, c.path, r.StatusCode)
		}
	}
	if w := e.written(t); len(w) != 0 || e.fa.calls.Load() != 0 {
		t.Errorf("written %v, %d proofs checked", w, e.fa.calls.Load())
	}
}

func TestHostCareGetKeysExact(t *testing.T) {
	e := newHostCareEnv(t)
	want := []string{"fresh_auth", "last_off", "pending_request", "pending_settings", "read_at", "server", "state", "status", "windows", "zone"}
	check := func(state string) map[string]json.RawMessage {
		t.Helper()
		r, b := doAs(t, e.hub, "root", "GET", hostCareGet, "")
		if r.StatusCode != 200 {
			t.Fatalf("GET = %d %s", r.StatusCode, b)
		}
		noStored(t, state, r)
		var m map[string]json.RawMessage
		if err := json.Unmarshal([]byte(b), &m); err != nil {
			t.Fatal(err)
		}
		if got := slices.Sorted(maps.Keys(m)); !slices.Equal(got, want) {
			t.Errorf("%s: keys %v, want %v", state, got, want)
		}
		if string(m["state"]) != `"`+state+`"` || string(m["server"]) != `"primary"` {
			t.Errorf("%s: %s", state, b)
		}
		for k, v := range map[string]string{"windows": "[]", "zone": "null", "last_off": "null"} {
			if string(m[k]) != v {
				t.Errorf("%s: %s = %s, want %s", state, k, m[k], v)
			}
		}
		if !strings.Contains(string(m["fresh_auth"]), `"client_id"`) {
			t.Errorf("%s: fresh_auth = %s", state, m["fresh_auth"])
		}
		return m
	}
	if m := check("off"); string(m["status"]) != "null" {
		t.Errorf("off: status %s", m["status"])
	}
	e.on(t, 0)
	if m := check("on"); !strings.Contains(string(m["status"]), `"boot_id"`) {
		t.Errorf("on: status %s", m["status"])
	}
	e.on(t, 3*time.Hour)
	check("stale")
	// The unreadable error class isn't in the answer.
	os.WriteFile(e.status, []byte("{"), 0o640)
	check("unreadable")
}

func TestHostCareSettingsStrict(t *testing.T) {
	e := newHostCareEnv(t)
	e.on(t, 0)
	for _, c := range []struct{ body, want string }{
		{`{"mode":"C","window":{"days":["sun"],"start":"03:00","minutes":120},"grace_days":14,"updates":"security","seq":9}`, "body must be"},
		{`{"mode":"C","window":{"days":["sun"],"start":"03:00","minutes":120,"tz":"UTC"},"grace_days":14,"updates":"security"}`, "body must be"},
		{hostCareSettings + `{}`, "body must be"},
		{`{"mode":"C","window":{"days":["sun"],"start":"03:00","minutes":30},"grace_days":14,"updates":"security"}`, "bad_minutes"},
	} {
		r, b := doAs(t, e.hub, "root", "PUT", hostCarePut, c.body)
		if r.StatusCode != 400 || !strings.Contains(b, c.want) {
			t.Errorf("PUT %s = %d %s, want 400 %s", c.body, r.StatusCode, b, c.want)
		}
		noStored(t, c.body, r)
	}
	if w := e.written(t); len(w) != 0 {
		t.Errorf("written %v", w)
	}
	r, b := doAs(t, e.hub, "root", "PUT", hostCarePut, hostCareSettings)
	if r.StatusCode != 200 || strings.TrimSpace(b) != `{"seq":1}` {
		t.Fatalf("PUT = %d %s", r.StatusCode, b)
	}
	noStored(t, "PUT", r)
	if a := e.auditActions(t, "host.settings"); len(a) == 0 || a[len(a)-1] != "host.settings:ok:root:primary" {
		t.Errorf("audit %v", a)
	}
}

func TestHostCareOff409(t *testing.T) {
	e := newHostCareEnv(t)
	for _, c := range []struct{ method, path, body string }{{"PUT", hostCarePut, hostCareSettings}, {"POST", hostCareReboot, hostCareNow}} {
		r, b := doAs(t, e.hub, "root", c.method, c.path, c.body)
		if r.StatusCode != 409 || !strings.Contains(b, "host care is off on primary: enable it on the host with ./portcullis host enable") {
			t.Errorf("%s %s = %d %s", c.method, c.path, r.StatusCode, b)
		}
		noStored(t, c.path, r)
	}
	if _, err := os.Stat(e.dir); err == nil {
		t.Errorf("%s was created", e.dir)
	}
}

// impersonated sends a write as someone signed in as someone else: the
// listener chain refuses it before the handler.
func (e *hostCareEnv) impersonated(t *testing.T, method, path, body string) {
	t.Helper()
	e.on(t, 0)
	r, b := doH(t, e.hub, "root", method, path, body, map[string]string{ImpersonationHeader: strings.Repeat("ab", 16)})
	if r.StatusCode != 403 || !strings.Contains(b, errWhileImpersonated) {
		t.Errorf("%s %s impersonated = %d %s", method, path, r.StatusCode, b)
	}
	if w := e.written(t); len(w) != 0 || e.fa.calls.Load() != 0 {
		t.Errorf("written %v, %d proofs checked", w, e.fa.calls.Load())
	}
}

func TestHostCareSettingsImpersonated403(t *testing.T) {
	newHostCareEnv(t).impersonated(t, "PUT", hostCarePut, hostCareSettings)
}

func TestHostCareRebootImpersonated403(t *testing.T) {
	newHostCareEnv(t).impersonated(t, "POST", hostCareReboot, hostCareNow)
}

func TestHostCareRebootNeedsFresh(t *testing.T) {
	e := newHostCareEnv(t)
	e.on(t, 0)
	const secret = `"code":"sekret-code","code_verifier":"sekret-verifier","nonce":"sekret-nonce"`
	refused := func(body string) {
		t.Helper()
		r, b := doAs(t, e.hub, "root", "POST", hostCareReboot, body)
		if r.StatusCode != 403 {
			t.Fatalf("POST %s = %d %s, want 403", body, r.StatusCode, b)
		}
		noStored(t, body, r)
		a := readAudit(t, e.audit)
		last := a[len(a)-1]
		if last.Action != "host.reboot_request" || last.Result != "refused" || last.Target != "primary" ||
			!strings.HasPrefix(last.Detail, "fresh sign-in refused: ") {
			t.Errorf("audit %+v", last)
		}
	}
	refused(`{"when":"now"}`)
	e.fa.err = &freshauth.Error{Reason: "too old"}
	refused(`{"when":"window",` + secret + `}`)
	if w := e.written(t); len(w) != 0 {
		t.Errorf("written %v", w)
	}
	// A bad when or body is refused before the proof is checked.
	e.fa.err = nil
	calls := e.fa.calls.Load()
	for _, body := range []string{`{"when":"later",` + secret + `}`, `{` + secret + `}`, `{"when":"now","x":1,` + secret + `}`} {
		r, b := doAs(t, e.hub, "root", "POST", hostCareReboot, body)
		if r.StatusCode != 400 || strings.Contains(b, "sekret") {
			t.Errorf("POST %s = %d %s, want 400", body, r.StatusCode, b)
		}
		noStored(t, body, r)
	}
	if e.fa.calls.Load() != calls {
		t.Errorf("the verifier was called for a bad body")
	}
	if code, b := e.do(t, "root", "POST", hostCareReboot, `{"when":"window",`+secret+`}`); code != 202 {
		t.Fatalf("fresh = %d %s", code, b)
	}
	for _, a := range readAudit(t, e.audit) {
		if strings.Contains(a.Detail, "sekret") {
			t.Errorf("audit carries the proof: %+v", a)
		}
	}
}

func TestHostCareRebootStaleStillAccepted(t *testing.T) {
	e := newHostCareEnv(t)
	e.on(t, 3*time.Hour)
	r, b := doAs(t, e.hub, "root", "POST", hostCareReboot, hostCareNow)
	var out map[string]string
	json.Unmarshal([]byte(b), &out)
	if r.StatusCode != 202 || len(out) != 1 || len(out["request_id"]) != 16 {
		t.Fatalf("POST = %d %s", r.StatusCode, b)
	}
	noStored(t, "POST", r)
	raw, err := os.ReadFile(filepath.Join(e.dir, "request.json"))
	if err != nil {
		t.Fatal(err)
	}
	req, err := hostcare.DecodeRequest(raw, time.Now())
	if err != nil || req.ID != out["request_id"] || req.Kind != "reboot_now" || req.Actor != "root" {
		t.Fatalf("request.json %+v %v", req, err)
	}
}

func TestHostCareUnknownServer404(t *testing.T) {
	e := newHostCareEnv(t)
	e.on(t, 0)
	for _, c := range []struct{ method, path, body string }{
		{"GET", "/hostcare", ""},
		{"PUT", "/hostcare/settings", hostCareSettings},
		{"POST", "/hostcare/reboot", hostCareNow},
	} {
		for _, s := range []struct {
			id   string
			code int
		}{{"nas", 404}, {"Bad!", 400}} {
			r, b := doAs(t, e.hub, "root", c.method, "/api/servers/"+s.id+c.path, c.body)
			if r.StatusCode != s.code {
				t.Errorf("%s %s%s = %d %s, want %d", c.method, s.id, c.path, r.StatusCode, b, s.code)
			}
			noStored(t, c.method+" "+s.id+c.path, r)
		}
	}
	if w := e.written(t); len(w) != 0 {
		t.Errorf("written %v", w)
	}
}

// The host care routes' schemas against the Go types the handlers write and
// decode (§21.16, §21.6), and the states of §21.16.
func TestOpenAPIHostCareSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type
	}{
		{"get", "/api/servers/{id}/hostcare", "200", reflect.TypeFor[hostCareAnswer](), nil},
		{"put", "/api/servers/{id}/hostcare/settings", "200", reflect.TypeFor[hostCareSettingsSaved](), reflect.TypeFor[hub.SettingsInput]()},
		{"post", "/api/servers/{id}/hostcare/reboot", "202", reflect.TypeFor[hostCareRebootAccepted](), reflect.TypeFor[hostCareRebootBody]()},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op := spec.Paths[c.path][c.method]
		resp := op.Responses[c.status].Content["application/json"].Schema
		if resp == nil {
			t.Errorf("%s: no %s answer schema", k, c.status)
			continue
		}
		checkSchema(t, spec, k+" "+c.status, resp, c.resp)
		if c.req != nil {
			rs := op.RequestBody.Content["application/json"].Schema
			if !op.RequestBody.Required || rs == nil {
				t.Errorf("%s: want a required application/json request body", k)
				continue
			}
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	// checkSchema follows HostCareView.status into HostCareStatus only if
	// it is that $ref.
	checkSchema(t, spec, "HostCareStatus", spec.Components.Schemas["HostCareStatus"], reflect.TypeFor[hostcare.Status]())
	props, _ := spec.Components.Schemas["HostCareView"]["properties"].(map[string]any)
	state, _ := props["state"].(map[string]any)
	want := []any{string(hostcare.Off), string(hostcare.On), string(hostcare.Stale), string(hostcare.Unreadable), string(hostcare.OlderAgent)}
	if got := asList(state["enum"]); !reflect.DeepEqual(got, want) {
		t.Errorf("HostCareView.state enum = %v, want %v", got, want)
	}
}
