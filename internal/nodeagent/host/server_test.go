package host

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"slices"
	"strings"
	"testing"

	na "github.com/portcullis/hub/internal/nodeagent"
)

// TestOnlyFixedOperations: the routing table is §20.4's list with its
// clients; any other method or path is 404.
func TestOnlyFixedOperations(t *testing.T) {
	want := []Route{
		{"GET", "/v1/health", []string{na.CNHub, na.CNNodeadm}},
		{"GET", "/v1/checks", []string{na.CNHub}},
		{"PUT", "/v1/mesh/peers", []string{na.CNHub}},
		{"GET", "/v1/mesh/rtt", []string{na.CNHub}},
		{"GET", "/v1/probes", []string{na.CNHub, na.CNFrontdoor}},
		{"PUT", "/v1/probes/targets", []string{na.CNNodeadm}},
		{"POST", "/v1/etcd/remove-member", []string{na.CNNodeadm}},
		{"POST", "/v1/k3s/uninstall", []string{na.CNHub}},
		{"POST", "/v1/k3s/token-rotate", []string{na.CNNodeadm}},
		{"POST", "/v1/agent/upgrade", []string{na.CNNodeadm}},
		{"POST", "/v1/mesh/revoke", []string{na.CNNodeadm}},
		{"POST", "/v1/mesh/probe", []string{na.CNNodeadm}},
	}
	if len(Routes) != len(want) {
		t.Fatalf("%d routes", len(Routes))
	}
	for i := range want {
		if Routes[i].Method != want[i].Method || Routes[i].Path != want[i].Path || !slices.Equal(Routes[i].Clients, want[i].Clients) {
			t.Errorf("route %d: %+v, want %+v", i, Routes[i], want[i])
		}
	}
	r := newRig(t, "server")
	s := r.server()
	hub := r.client(r.ca, na.CNHub)
	for _, x := range [][2]string{{"GET", "/"}, {"GET", "/v1"}, {"GET", "/v1/exec"}, {"POST", "/v1/health"}, {"GET", "/v1/mesh/peers"},
		{"DELETE", "/v1/k3s/uninstall"}, {"GET", "/v1/health/"}, {"GET", "/v1/health?x=1"}, {"GET", "/V1/health"}, {"GET", "/v1/../v1/health"}} {
		if code, _ := do(t, hub, x[0], s.URL+x[1], ""); code != 404 {
			t.Errorf("%s %s: %d, want 404", x[0], x[1], code)
		}
	}
	code, body := do(t, hub, "GET", s.URL+"/v1/health", "")
	var h na.Health
	if code != 200 || json.Unmarshal([]byte(body), &h) != nil || h.ID != "n2" || h.MeshIP != "10.215.0.2" || h.MeshPub != r.pub || h.K3s != "absent" {
		t.Errorf("health %d %s", code, body)
	}
	// Each route's clients only.
	cns := []string{na.CNHub, na.CNFrontdoor, na.CNNodeadm, "link.control", "n3.cluster.portcullis.internal"}
	for _, rt := range Routes {
		if rt.Path == "/v1/k3s/uninstall" {
			continue // a 204 starts the uninstall
		}
		for _, cn := range cns {
			code, _ := do(t, r.client(r.ca, cn), rt.Method, s.URL+rt.Path, "{}")
			if allowed := slices.Contains(rt.Clients, cn); allowed == (code == 403) {
				t.Errorf("%s %s as %s: %d", rt.Method, rt.Path, cn, code)
			}
		}
	}
	// Another CA: refused at the handshake.
	other := newCA(t)
	if code, _ := do(t, r.client(other, na.CNHub), "GET", s.URL+"/v1/health", ""); code != 0 {
		t.Errorf("another CA's certificate: %d", code)
	}
	// A body over 1 MiB.
	big := `{"peers":[],"forward":false,"x":"` + strings.Repeat("a", na.MaxBody) + `"}`
	if code, _ := do(t, hub, "PUT", s.URL+"/v1/mesh/peers", big); code != http.StatusRequestEntityTooLarge {
		t.Errorf("over 1 MiB: %d", code)
	}
}

// TestFrontdoorCertOnlyProbes: frontdoor.control reads GET /v1/probes and
// nothing else.
func TestFrontdoorCertOnlyProbes(t *testing.T) {
	r := newRig(t, "server")
	s := r.server()
	fd := r.client(r.ca, na.CNFrontdoor)
	if code, body := do(t, fd, "GET", s.URL+"/v1/probes", ""); code != 200 || !strings.Contains(body, `"rounds":[]`) {
		t.Errorf("GET /v1/probes: %d %s", code, body)
	}
	if code, _ := do(t, fd, "PUT", s.URL+"/v1/mesh/peers", `{"peers":[],"forward":false}`); code != 403 {
		t.Errorf("PUT /v1/mesh/peers as the front door: %d", code)
	}
	if code, _ := do(t, fd, "GET", s.URL+"/v1/health", ""); code != 403 {
		t.Errorf("GET /v1/health as the front door: %d", code)
	}
}

type callVector struct {
	Name    string `json:"name"`
	Call    string `json:"call"`
	Method  string `json:"method"`
	Path    string `json:"path"`
	Body    string `json:"body"`
	Via     string `json:"via"`
	ViaMesh string `json:"via_mesh"`
	Node    string `json:"node"`
	NodeMsh string `json:"node_mesh"`
	Token   string `json:"token"`
	Step    string `json:"step"`
}

// TestNodeagentCallVectors: nodeadm's calls (core's
// nodeagent_call_vectors.json) decode strictly and are answered for
// nodeadm.control.
func TestNodeagentCallVectors(t *testing.T) {
	b, err := os.ReadFile("../testdata/nodeagent_call_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Calls []map[string]any `json:"calls"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		t.Fatal(err)
	}
	r := newRig(t, "server")
	r.a.cfg.Addresses = func(ctx2 ctxT) (map[string]DocNode, error) {
		return map[string]DocNode{"n3": {Mesh: "10.215.0.3", State: "removed"}}, nil
	}
	etcd := &fakeEtcd{members: []Member{{ID: 1, Name: "n2-1a2b3c4d", PeerURLs: []string{"https://10.215.0.2:2380"}}, {ID: 3, Name: "n3-5e6f7a8b", PeerURLs: []string{"https://10.215.0.3:2380"}}}}
	r.a.cfg.Etcd = etcd
	sup := &fakeSup{}
	r.a.cfg.Supervisor = sup
	installK3s(t, r, "server", "K10"+strings.Repeat("a", 64)+"::server:old")
	// The upgrade vector's sums are those of this binary: "current".
	writeFile(t, r.root, AgentBinary, "nodeagent vector\n", 0o755)
	// The probe vector's target answered by a local responder.
	pc := localUDP(t)
	pr := startProbeResponder(pc, testProbeKey)
	t.Cleanup(pr.Close)
	local := pc.LocalAddr().(*net.UDPAddr).AddrPort()
	r.a.cfg.ProbeRoute = func(netip.AddrPort) netip.AddrPort { return local }
	s := r.server()
	c := r.client(r.ca, na.CNNodeadm)
	for _, v := range doc.Calls {
		path, body := v["path"].(string), v["body"].(string)
		switch v["call"] {
		case "etcd_remove_member":
			var q na.EtcdRemove
			if err := decode([]byte(body), &q); err != nil || q.Node == "" {
				t.Errorf("%s: %v", v["name"], err)
			}
			// The vector removes n2 via n1; on this node (n2) the same
			// shape for n3 is accepted.
			body = `{"mesh_ip":"10.215.0.3","node":"n3"}`
		case "agent_upgrade":
			var q na.AgentUpgrade
			if err := decode([]byte(body), &q); err != nil || q.AMD64 != v["amd64"] || q.ARM64 != v["arm64"] ||
				q.HostcareAMD64 != v["hostcare_amd64"] || q.HostcareARM64 != v["hostcare_arm64"] {
				t.Errorf("%s: %v", v["name"], err)
			}
		case "mesh_revoke":
			var q na.MeshRevoke
			if err := decode([]byte(body), &q); err != nil || q.Node != "n2" || q.MeshPub != v["mesh_pub"] || !q.PodCIDR.Valid || q.PodCIDR.V != v["pod_cidr"] {
				t.Errorf("%s: %v %+v", v["name"], err, q)
			}
			// The vector revokes n2 on n1; on this node (n2) the same shape
			// for n3.
			body = strings.NewReplacer(`"n2"`, `"n3"`, "10.215.0.2", "10.215.0.3", "10.42.2.0/24", "10.42.3.0/24").Replace(body)
		case "mesh_probe":
			var q na.MeshProbe
			if err := decode([]byte(body), &q); err != nil || q.Target != v["target"] || q.Challenge != v["challenge"] {
				t.Errorf("%s: %v %+v", v["name"], err, q)
			}
		case "token_rotate":
			var q na.TokenRotate
			if err := decode([]byte(body), &q); err != nil || q.Step != "rotate" || !K10Re.MatchString(q.NewToken) {
				t.Errorf("%s: %v", v["name"], err)
			}
			// The vector's token pins the vectors' CA: this node's CA here.
			m := K10Re.FindStringSubmatch(q.NewToken)
			body = strings.Replace(body, m[1], caHash, 1)
		}
		code, out := do(t, c, v["method"].(string), s.URL+path, body)
		if code/100 != 2 {
			t.Errorf("%s: %d %s", v["name"], code, out)
		}
	}
	if g := etcd.gone(); len(g) != 1 || g[0] != 3 {
		t.Errorf("etcd removed %v", g)
	}
	if sup.calls != 1 {
		t.Errorf("supervisor calls %d", sup.calls)
	}
}

// TestProbesOnlyHandler: `serve --probes-only` answers the health, the
// probe rounds and their targets, and 404 for every other route of the
// table (each method, each client, nothing run on the host), plus the
// paths the full API already 404s.
func TestProbesOnlyHandler(t *testing.T) {
	if !slices.Equal(ProbesOnlyRoutes, []string{"GET /v1/health", "GET /v1/probes", "PUT /v1/probes/targets"}) {
		t.Fatalf("ProbesOnlyRoutes %v", ProbesOnlyRoutes)
	}
	for _, x := range ProbesOnlyRoutes {
		if !slices.ContainsFunc(Routes, func(rt Route) bool { return rt.Method+" "+rt.Path == x }) {
			t.Errorf("%s is not a route", x)
		}
	}
	r := newRig(t, "server")
	s := httptest.NewUnstartedServer(r.a.ProbesOnlyHandler(context.Background()))
	s.TLS = r.a.TLSConfig()
	s.Config.ErrorLog = log.New(io.Discard, "", 0)
	s.StartTLS()
	t.Cleanup(s.Close)
	cns := []string{na.CNHub, na.CNFrontdoor, na.CNNodeadm, "link.control", "n3.cluster.portcullis.internal"}
	methods := []string{"GET", "HEAD", "POST", "PUT", "DELETE", "PATCH"}
	r.run.mu.Lock()
	before := len(r.run.cmds)
	r.run.mu.Unlock()
	blocked := 0
	for _, rt := range Routes {
		if slices.Contains(ProbesOnlyRoutes, rt.Method+" "+rt.Path) {
			continue
		}
		blocked++
		for _, cn := range cns {
			for _, m := range methods {
				if code, body := do(t, r.client(r.ca, cn), m, s.URL+rt.Path, "{}"); code != 404 {
					t.Errorf("probes-only %s %s as %s: %d %s, want 404", m, rt.Path, cn, code, body)
				}
			}
		}
	}
	if blocked != len(Routes)-len(ProbesOnlyRoutes) || blocked == 0 {
		t.Errorf("%d routes blocked of %d", blocked, len(Routes))
	}
	r.run.mu.Lock()
	if len(r.run.cmds) != before {
		t.Errorf("probes-only ran on the host: %v", r.run.cmds[before:])
	}
	r.run.mu.Unlock()
	hub := r.client(r.ca, na.CNHub)
	for _, x := range [][2]string{{"GET", "/"}, {"GET", "/v1"}, {"POST", "/v1/health"}, {"GET", "/v1/probes/targets"},
		{"GET", "/v1/health?x=1"}, {"GET", "/v1/health/"}} {
		if code, _ := do(t, hub, x[0], s.URL+x[1], ""); code != 404 {
			t.Errorf("probes-only %s %s: %d, want 404", x[0], x[1], code)
		}
	}
	// The allowed routes answer, for their clients only.
	code, body := do(t, hub, "GET", s.URL+"/v1/health", "")
	var h na.Health
	if code != 200 || json.Unmarshal([]byte(body), &h) != nil || h.ID != "n2" {
		t.Errorf("probes-only health %d %s", code, body)
	}
	if code, body := do(t, r.client(r.ca, na.CNFrontdoor), "GET", s.URL+"/v1/probes", ""); code != 200 || !strings.Contains(body, `"rounds":[]`) {
		t.Errorf("probes-only GET /v1/probes: %d %s", code, body)
	}
	tg := `{"domain":"example.org","targets":[{"node":"n1","site":"main","address":"198.51.100.1"}],"egress_host":""}`
	if code, body := do(t, r.client(r.ca, na.CNNodeadm), "PUT", s.URL+"/v1/probes/targets", tg); code != 204 {
		t.Errorf("probes-only PUT /v1/probes/targets: %d %s", code, body)
	}
	if code, _ := do(t, r.client(r.ca, na.CNFrontdoor), "PUT", s.URL+"/v1/probes/targets", tg); code != 403 {
		t.Errorf("probes-only PUT /v1/probes/targets as the front door: %d, want 403", code)
	}
	if code, _ := do(t, r.client(r.ca, na.CNFrontdoor), "GET", s.URL+"/v1/health", ""); code != 403 {
		t.Errorf("probes-only GET /v1/health as the front door: %d, want 403", code)
	}
}
