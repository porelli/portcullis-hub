package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/nodeadm"
)

// clusterHostCare is nodeadm's host-care routes for the route tests: n1
// on (no report needed for the off route), n2 turned off by alice, n3 off;
// the calls recorded.
type clusterHostCare struct {
	hcMu    sync.Mutex
	hcCalls []string
	hcSet   *hostcare.Settings
}

func (f *clusterHostCare) HostCare(context.Context) (hostcare.NodeadmAnswer, error) {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	zone := "Europe/Rome"
	on := time.Date(2026, 12, 26, 3, 0, 0, 0, time.UTC)
	return hostcare.NodeadmAnswer{Settings: f.hcSet, Nodes: []hostcare.NodeadmNode{
		{Node: "n1", Enabled: false, Zone: &zone},
		{Node: "n2", LastOff: &hostcare.OffRecord{Actor: "alice", At: time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)}},
		{Node: "n3"},
	}, Windows: []hostcare.NodeadmWindow{
		{Node: "n1", WindowEntry: hostcare.WindowEntry{OnAt: &on, Why: "window"}},
		{Node: "n2", WindowEntry: hostcare.WindowEntry{OnAt: &on, Why: "request"}},
	}}, nil
}

func (f *clusterHostCare) PutHostCareSettings(_ context.Context, s hostcare.Settings) error {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	f.hcCalls = append(f.hcCalls, "put")
	f.hcSet = &s
	return nil
}

func (f *clusterHostCare) HostCareOff(_ context.Context, node, actor string) error {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	f.hcCalls = append(f.hcCalls, "off:"+node+":"+actor)
	if node != "*" && node != "n1" && node != "n2" && node != "n3" {
		return errors.Join(hostcare.ErrUnknownNode, &nodeadm.APIError{Status: 404, Kind: "unknown_node", Text: "unknown node"})
	}
	return nil
}

func (f *clusterHostCare) HostCareRequest(context.Context, string, hostcare.Request) error {
	return errors.New("not used")
}

func (f *clusterHostCare) PutRunningOps(context.Context, hostcare.RunningOps) error { return nil }

func (f *clusterHostCare) hostCareCalls() []string {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	return slices.Clone(f.hcCalls)
}

const hostCareNodeOff = "/api/servers/n2/hostcare/node"

// node_route_off_only (U2): {"enabled": false} is nodeadm's off for that
// node (204); {"enabled": true} is 400 with the on-node text and nodeadm
// is never asked; anything else is the usage.
func TestHostCareNodeRouteOffOnly(t *testing.T) {
	e := newClusterEnv(t)
	r, b := doAs(t, e.hub, "root", "PUT", hostCareNodeOff, `{"enabled": true}`)
	var refusal struct {
		Error string `json:"error"`
	}
	json.Unmarshal([]byte(b), &refusal)
	if r.StatusCode != 400 || refusal.Error != hub.HostCareOnNodeText {
		t.Fatalf("on = %d %q", r.StatusCode, b)
	}
	noStored(t, "on", r)
	if c := e.na.hostCareCalls(); len(c) != 0 {
		t.Fatalf("on asked nodeadm: %v", c)
	}
	if hub.HostCareOnNodeText != "host care is turned on on the node itself: ./portcullis host enable on the install host, sudo /usr/local/lib/portcullis/nodeagent hostcare enable on another node, or the join command's --hostcare" {
		t.Fatalf("text %q", hub.HostCareOnNodeText)
	}
	for _, body := range []string{`{}`, `{"enabled": false, "node": "n3"}`, `{"enabled": "false"}`, `{"enabled": null}`, `{"enabled": false}{}`} {
		if r, b := doAs(t, e.hub, "root", "PUT", hostCareNodeOff, body); r.StatusCode != 400 || !strings.Contains(b, `body must be {"enabled": false}`) {
			t.Errorf("%s = %d %s", body, r.StatusCode, b)
		}
	}
	r, b = doAs(t, e.hub, "root", "PUT", hostCareNodeOff, `{"enabled": false}`)
	if r.StatusCode != 204 || b != "" {
		t.Fatalf("off = %d %q", r.StatusCode, b)
	}
	noStored(t, "off", r)
	if c := e.na.hostCareCalls(); !slices.Equal(c, []string{"off:n2:root"}) {
		t.Fatalf("calls %v", c)
	}
	for path, want := range map[string]int{"/api/servers/n9/hostcare/node": 404, "/api/servers/primary/hostcare/node": 404, "/api/servers/N2/hostcare/node": 400} {
		if r, b := doAs(t, e.hub, "root", "PUT", path, `{"enabled": false}`); r.StatusCode != want {
			t.Errorf("%s = %d %s, want %d", path, r.StatusCode, b, want)
		}
	}
}

// node_off_audited_host_node_disabled: an off and a refused on are both
// host.node_disabled; non-admins, the people listener and an
// impersonating admin are refused before anything happens.
func TestHostCareNodeOffAuditedHostNodeDisabled(t *testing.T) {
	e := newClusterEnv(t)
	doAs(t, e.hub, "root", "PUT", hostCareNodeOff, `{"enabled": false}`)
	doAs(t, e.hub, "root", "PUT", hostCareNodeOff, `{"enabled": true}`)
	if got := e.auditActions(t, "host.node_disabled"); !slices.Equal(got, []string{"host.node_disabled:ok:root:n2", "host.node_disabled:refused:root:n2"}) {
		t.Fatalf("audit %v", got)
	}
	for _, user := range []string{"dana", ""} {
		if r, _ := doAs(t, e.hub, user, "PUT", hostCareNodeOff, `{"enabled": false}`); r.StatusCode != 403 {
			t.Errorf("%q = %d", user, r.StatusCode)
		}
	}
	if r, _ := doAs(t, e.ppl, "root", "PUT", hostCareNodeOff, `{"enabled": false}`); r.StatusCode != 404 && r.StatusCode != 405 {
		t.Errorf("people = %d", r.StatusCode)
	}
	r, b := doH(t, e.hub, "root", "PUT", hostCareNodeOff, `{"enabled": false}`, map[string]string{ImpersonationHeader: strings.Repeat("ab", 16)})
	if r.StatusCode != 403 || !strings.Contains(b, errWhileImpersonated) {
		t.Errorf("impersonated = %d %s", r.StatusCode, b)
	}
	if c := e.na.hostCareCalls(); len(c) != 1 {
		t.Fatalf("calls %v", c)
	}
}

// On Docker the node switch doesn't exist (the host's own CLI turns host
// care off there): 409 for both bodies, the runtime checked first (R25),
// never the Kubernetes on-node text; both audited refused.
func TestHostCareNodeRouteDocker409(t *testing.T) {
	e := newHostCareEnv(t)
	e.on(t, 0)
	for _, body := range []string{`{"enabled": false}`, `{"enabled": true}`} {
		r, b := doAs(t, e.hub, "root", "PUT", "/api/servers/primary/hostcare/node", body)
		if r.StatusCode != 409 || strings.Contains(b, "nodeagent") || !strings.Contains(b, "./portcullis host") {
			t.Fatalf("docker %s = %d %s", body, r.StatusCode, b)
		}
	}
	if got := e.auditActions(t, "host.node_disabled"); !slices.Equal(got, []string{"host.node_disabled:refused:root:primary", "host.node_disabled:refused:root:primary"}) {
		t.Fatalf("audit %v", got)
	}
}

// A Kubernetes node's card: §21.16's keys, its last off, pinned zone and
// own window entries.
func TestHostCareGetKubeNode(t *testing.T) {
	e := newClusterEnv(t)
	r, b := doAs(t, e.hub, "root", "GET", "/api/servers/n2/hostcare", "")
	if r.StatusCode != 200 {
		t.Fatalf("GET = %d %s", r.StatusCode, b)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal([]byte(b), &m); err != nil {
		t.Fatal(err)
	}
	for k, v := range map[string]string{"server": `"n2"`, "state": `"off"`, "status": "null", "zone": "null",
		"last_off": `{"actor":"alice","at":"2026-12-27T12:00:00Z"}`, "windows": `[{"on_at":"2026-12-26T03:00:00Z","off_at":null,"why":"request"}]`} {
		if string(m[k]) != v {
			t.Errorf("%s = %s, want %s", k, m[k], v)
		}
	}
	if r, _ := doAs(t, e.hub, "root", "GET", "/api/servers/primary/hostcare", ""); r.StatusCode != 404 {
		t.Errorf("primary on kubernetes = %d", r.StatusCode)
	}
}

// The control socket's `hub hostcare …` routes: off for a node or every
// node with the operator's actor, the cluster's settings, the nodes'
// status; audited with actor cli:<user>.
func TestHostHostCareTwins(t *testing.T) {
	e := newClusterEnv(t)
	srv := httptest.NewServer(HostHandler(e.s.Hub))
	defer srv.Close()
	do := func(method, path, body string) (int, string) {
		req, _ := http.NewRequest(method, srv.URL+path, strings.NewReader(body))
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(b)
	}
	if code, body := do("POST", "/host/hostcare/off", `{"node":"*","actor":"cli:pc"}`); code != 204 {
		t.Fatalf("cluster off: %d %s", code, body)
	}
	if code, body := do("POST", "/host/hostcare/off", `{"node":"n3","actor":"cli:pc"}`); code != 204 {
		t.Fatalf("node off: %d %s", code, body)
	}
	for _, b := range []string{`{"node":"n3","actor":"alice"}`, `{"node":"n3"}`, `{"node":"n3","actor":"cli:pc","on":true}`} {
		if code, _ := do("POST", "/host/hostcare/off", b); code != 400 {
			t.Errorf("%s: %d", b, code)
		}
	}
	if code, _ := do("POST", "/host/hostcare/off", `{"node":"n9","actor":"cli:pc"}`); code != 404 {
		t.Errorf("unknown node: %d", code)
	}
	if got := e.auditActions(t, "host.node_disabled"); !slices.Equal(got[:2], []string{"host.node_disabled:ok:cli:pc:*", "host.node_disabled:ok:cli:pc:n3"}) {
		t.Errorf("audit %v", got)
	}
	// R34: no settings stored yet → "settings": null.
	if code, body := do("GET", "/host/hostcare", ""); code != 200 || !strings.HasSuffix(strings.TrimSpace(body), `],"settings":null}`) {
		t.Fatalf("status before settings: %d %s", code, body)
	}
	doc := `{"v":1,"seq":1,"mode":"A","window":{"days":["sun"],"start":"04:00","minutes":90},"grace_days":3,"updates":"all","written_at":"2026-12-28T00:00:00Z","actor":"cli:pc"}`
	if code, body := do("PUT", "/host/hostcare/settings", doc); code != 200 || strings.TrimSpace(body) != `{"seq":1}` {
		t.Fatalf("settings: %d %s", code, body)
	}
	if code, _ := do("PUT", "/host/hostcare/settings", strings.Replace(doc, `"cli:pc"`, `"alice"`, 1)); code != 400 {
		t.Errorf("settings with an admin's actor: %d", code)
	}
	code, body := do("GET", "/host/hostcare", "")
	if code != 200 || !strings.HasPrefix(body, `{"nodes":[{"node":"n1","enabled":false,"status":null,"last_off":null},{"node":"n2"`) {
		t.Fatalf("status: %d %s", code, body)
	}
	// R34: the stored settings, as the §21.3 document (strict reader).
	var st struct {
		Nodes    []json.RawMessage `json:"nodes"`
		Settings json.RawMessage   `json:"settings"`
	}
	dec := json.NewDecoder(strings.NewReader(body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&st); err != nil {
		t.Fatalf("status shape: %v %s", err, body)
	}
	if s, err := hostcare.DecodeSettings(st.Settings); err != nil || s.Seq != 1 || s.Mode != "A" || s.Actor != "cli:pc" {
		t.Fatalf("status settings %s: %+v %v", st.Settings, s, err)
	}
	if c := e.na.hostCareCalls(); !slices.Equal(c, []string{"off:*:cli:pc", "off:n3:cli:pc", "off:n9:cli:pc", "put"}) {
		t.Errorf("calls %v", c)
	}
	// No "on" route exists.
	if code, _ := do("POST", "/host/hostcare/on", `{"node":"n3","actor":"cli:pc"}`); code != 404 {
		t.Errorf("on route: %d", code)
	}
}

// R30: with nodeadm's stored seq at §21.1's bound, a save through the API
// and through the control socket are both 409 seq exhausted, audited
// refused, and nothing reaches nodeadm.
func TestHostCareSettingsSeqExhausted409(t *testing.T) {
	e := newClusterEnv(t)
	set := hostcare.Settings{V: 1, Seq: hostcare.MaxSeq, Mode: "C", Window: hostcare.Window{Days: []string{"sun"}, Start: "03:00", Minutes: 120},
		GraceDays: 14, Updates: "security", WrittenAt: time.Date(2026, 12, 27, 0, 0, 0, 0, time.UTC), Actor: "alice"}
	e.na.hcMu.Lock()
	e.na.hcSet = &set
	e.na.hcMu.Unlock()
	r, b := doAs(t, e.hub, "root", "PUT", "/api/servers/n1/hostcare/settings", hostCareSettings)
	if r.StatusCode != 409 || !strings.Contains(b, hub.HostCareSeqExhaustedText) {
		t.Fatalf("API = %d %s", r.StatusCode, b)
	}
	srv := httptest.NewServer(HostHandler(e.s.Hub))
	defer srv.Close()
	doc := `{"v":1,"seq":1,"mode":"A","window":{"days":["sun"],"start":"04:00","minutes":90},"grace_days":3,"updates":"all","written_at":"2026-12-28T00:00:00Z","actor":"cli:pc"}`
	req, _ := http.NewRequest(http.MethodPut, srv.URL+"/host/hostcare/settings", strings.NewReader(doc))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 409 || !strings.Contains(string(body), hub.HostCareSeqExhaustedText) {
		t.Fatalf("control socket = %d %s", resp.StatusCode, body)
	}
	if got := e.auditActions(t, "host.settings"); !slices.Equal(got, []string{"host.settings:refused:root:cluster", "host.settings:refused:cli:pc:cluster"}) {
		t.Fatalf("audit %v", got)
	}
	if c := e.na.hostCareCalls(); slices.Contains(c, "put") {
		t.Fatalf("written: %v", c)
	}
}

// The node switch's body in the API description.
func TestOpenAPIHostCareNodeRoute(t *testing.T) {
	spec := loadOpenAPI(t)
	op := spec.Paths["/api/servers/{id}/hostcare/node"]["put"]
	rs := op.RequestBody.Content["application/json"].Schema
	if !op.RequestBody.Required || rs == nil {
		t.Fatal("want a required application/json request body")
	}
	checkSchema(t, spec, "PUT /api/servers/{id}/hostcare/node request", rs, reflect.TypeFor[hostCareNodeBody]())
	if _, ok := op.Responses["204"]; !ok {
		t.Error("no 204 answer")
	}
}
