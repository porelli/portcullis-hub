package hub

import (
	"context"
	"encoding/base64"
	"errors"
	"github.com/portcullis/hub/internal/meshplan"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/jsonstrict"
	"github.com/portcullis/hub/internal/mailprovider"
	"github.com/portcullis/hub/internal/nodeadm"
	"github.com/portcullis/hub/internal/nodeagent"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/servers"
	"github.com/portcullis/hub/internal/state"
)

// fakeNodeadm is nodeadm's internal API: a snapshot the test moves on,
// the calls made, and refusals per call.
type fakeNodeadm struct {
	// fakeHostCare: nodeadm's host-care routes (hostcare_kube_test.go).
	fakeHostCare
	mu     sync.Mutex
	snap   nodeadm.Snapshot
	calls  []string
	codes  []string
	refuse map[string]error // "drain", "remove:cooperative", …
	// failOnce: errors answered in turn before the call succeeds (an
	// answer cut, then the new nodeadm's).
	failOnce map[string][]error
	// ca is the pki_node CA's sha256 the codes name.
	ca string
	// onCluster runs on each snapshot read (the test's clock of the node).
	onCluster func(n int, s *nodeadm.Snapshot)
	reads     int
	// mesh: each nodeagent's last PUT /v1/mesh/peers; meshOrder the PUTs.
	mesh      map[string]nodeagent.MeshPlan
	meshOrder []string
	// codeMesh: each code's bootstrap plan.
	codeMesh []nodeadm.MeshPlan
	// closed: endpoints ("<ip:port>") nothing answers on (no handshake);
	// liar: nodes whose health claims a handshake on every endpoint.
	closed map[string]bool
	liar   map[string]bool
	// silent: pairs ("a|b", relayKey) whose direct path drops everything:
	// neither reports a handshake with the other (relay B).
	silent map[string]bool
	// outbound: a node's source address as its peers see it when it dials;
	// claims: forged handshakes a node reports (node → peer → endpoint).
	outbound map[string]string
	claims   map[string]map[string]string
	// rtt: a node's GET /v1/mesh/rtt answer (unset: 2 ms to every other
	// node of the snapshot).
	rtt map[string]map[string]int
	// rttBlock: set, every RTT read waits for it to close (or its ctx).
	rttBlock chan struct{}
	// watchdog: the nodes whose host checks find a watchdog (none: no
	// node has one).
	watchdog map[string]bool
	// removeHook: set, Remove runs it first with its context (a revoke
	// that takes a while; the caller gone meanwhile).
	removeHook func(ctx context.Context) error
}

const testSecret = "q5idMrnFv0N4pQ2KjXHAzmYEjbEkpmCaKEHY_moMciM"

func (f *fakeNodeadm) record(c string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, c)
	return f.refuse[c]
}

func (f *fakeNodeadm) Calls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.calls)
}

func (f *fakeNodeadm) IssueCode(_ context.Context, r nodeadm.CodeRequest) (nodeadm.CodeAnswer, error) {
	if err := f.record("codes:" + r.ServerID + ":" + r.Role + ":" + r.MeshIP); err != nil {
		return nodeadm.CodeAnswer{}, err
	}
	if r.PublicEndpoint != "" {
		f.record("forward:" + r.ServerID + ":" + r.PublicEndpoint)
	}
	if r.ProbePublic {
		f.record("probe:" + r.ServerID)
	}
	hex := strings.Repeat("a", 64)
	f.mu.Lock()
	ca := f.ca
	f.mu.Unlock()
	c := servers.JoinCodeV2{V: 2, Kind: "cluster", Endpoint: "https://example.org/node", Servers: []string{"10.215.0.1"}, ServerID: r.ServerID,
		Role: r.Role, Class: r.Class, Site: r.Site, CASHA256: ca, ScriptSHA256: hex, AgentSHA256: servers.AgentSHA256{AMD64: hex, ARM64: hex},
		HostcareSHA256: servers.AgentSHA256{AMD64: hex, ARM64: hex}, MeshIP: r.MeshIP, Secret: testSecret}.EncodeV2()
	f.mu.Lock()
	f.codes = append(f.codes, c)
	f.codeMesh = append(f.codeMesh, r.Mesh)
	f.mu.Unlock()
	return nodeadm.CodeAnswer{Code: servers.JoinCodeSecret(c), ExpiresAt: time.Now().Add(15 * time.Minute).UTC().Format(time.RFC3339)}, nil
}

func (f *fakeNodeadm) Cluster(context.Context) (nodeadm.Snapshot, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reads++
	if f.onCluster != nil {
		f.onCluster(f.reads, &f.snap)
	}
	s := f.snap
	s.Nodes = slices.Clone(s.Nodes)
	s.Enrolling = slices.Clone(s.Enrolling)
	return s, nil
}

func (f *fakeNodeadm) SetLabels(_ context.Context, id string, l nodeadm.Labels) error {
	if err := f.record("labels:" + id); err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if n := f.snap.Node(id); n != nil {
		n.Labels = map[string]string{nodeadm.LabelClass: l.Class, nodeadm.LabelSite: l.Site}
		if l.Storage {
			n.Labels[nodeadm.LabelStorage] = "true"
		}
		if l.Ingress {
			n.Labels[nodeadm.LabelIngress] = "true"
		}
	}
	return nil
}

func (f *fakeNodeadm) Cordon(_ context.Context, id string) error   { return f.record("cordon:" + id) }
func (f *fakeNodeadm) Uncordon(_ context.Context, id string) error { return f.record("uncordon:" + id) }
func (f *fakeNodeadm) Drain(_ context.Context, id string) error    { return f.record("drain:" + id) }
func (f *fakeNodeadm) DBHold(_ context.Context, on bool) (nodeadm.DBHoldAnswer, error) {
	c := "dbhold:off"
	if on {
		c = "dbhold:on"
	}
	f.mu.Lock()
	err := f.refuse[c]
	if once := f.failOnce[c]; len(once) > 0 {
		err, f.failOnce[c] = once[0], once[1:]
	}
	f.calls = append(f.calls, c)
	f.mu.Unlock()
	if err != nil {
		return nodeadm.DBHoldAnswer{}, err
	}
	a := nodeadm.DBHoldAnswer{On: on}
	if on {
		a.Since, a.Until = "2026-12-09T10:00:00Z", "2026-12-09T12:00:00Z"
	}
	return a, nil
}
func (f *fakeNodeadm) Maintenance(_ context.Context, id string, on, confirm bool) (nodeadm.MaintenanceAnswer, error) {
	c := "maintenance:" + id + ":off"
	if on {
		c = "maintenance:" + id + ":on"
		if confirm {
			c += ":confirm"
		}
	}
	f.mu.Lock()
	err := f.refuse[c]
	if once := f.failOnce[c]; len(once) > 0 {
		err, f.failOnce[c] = once[0], once[1:]
	}
	f.calls = append(f.calls, c)
	f.mu.Unlock()
	if err != nil {
		return nodeadm.MaintenanceAnswer{}, err
	}
	a := nodeadm.MaintenanceAnswer{Node: id, On: on}
	if on {
		a.Until = "2026-12-04T12:00:00Z"
	}
	return a, nil
}
func (f *fakeNodeadm) Remove(ctx context.Context, id string, m nodeadm.RemoveMode) error {
	f.mu.Lock()
	hook := f.removeHook
	f.mu.Unlock()
	if hook != nil {
		if err := hook(ctx); err != nil {
			return err
		}
	}
	return f.record("remove:" + id + ":" + string(m))
}

type fakeNodeagent struct {
	f  *fakeNodeadm
	id string
}

func (a fakeNodeagent) Uninstall(context.Context) error { return a.f.record("uninstall:" + a.id) }

// fakeMeshKey is node id's pcmesh key in the fakes.
func fakeMeshKey(id string) string {
	b := make([]byte, 32)
	copy(b, id)
	return base64.StdEncoding.EncodeToString(b)
}

func (a fakeNodeagent) Health(context.Context) (nodeagent.Health, error) {
	a.f.mu.Lock()
	err := a.f.refuse["health:"+a.id]
	a.f.mu.Unlock()
	if err != nil {
		return nodeagent.Health{}, err
	}
	// A handshake with peer q when this node dialled it (its plan has an
	// endpoint for q nothing closed), or when q dialled this node (q's
	// plan has an endpoint for it): then the device holds q's source,
	// outbound[q] (a port-preserving NAT's mapping) when set. A liar claims
	// one on every endpoint its plan names.
	now := time.Now().UTC()
	fresh := jsonstrict.Some(now.Add(-10 * time.Second).Format(time.RFC3339))
	peers := map[string]nodeagent.PeerStatus{}
	a.f.mu.Lock()
	for _, q := range a.f.mesh[a.id].Peers {
		ps := nodeagent.PeerStatus{}
		if a.f.silent[relayKey(a.id, q.ID)] {
			peers[q.ID] = ps
			continue
		}
		switch {
		case q.Endpoint.Valid && (!a.f.closed[q.Endpoint.V] || a.f.liar[a.id]):
			ps.LatestHandshake, ps.Endpoint = fresh, q.Endpoint
		default:
			for _, back := range a.f.mesh[q.ID].Peers {
				if back.ID == a.id && back.Endpoint.Valid && !a.f.closed[back.Endpoint.V] {
					ps.LatestHandshake = fresh
					if src := a.f.outbound[q.ID]; src != "" {
						ps.Endpoint = jsonstrict.Some(src)
					}
				}
			}
		}
		peers[q.ID] = ps
	}
	for peer, ep := range a.f.claims[a.id] { // forged reports, plan or not
		peers[peer] = nodeagent.PeerStatus{LatestHandshake: fresh, Endpoint: jsonstrict.Some(ep)}
	}
	a.f.mu.Unlock()
	return nodeagent.Health{ID: a.id, MeshPub: fakeMeshKey(a.id), K3s: "running", Time: now.Format(time.RFC3339), Peers: peers}, nil
}

// setRTT sets the nodes' RTT answers (under the fake's lock: the Hub's
// collector may be reading them).
func (f *fakeNodeadm) setRTT(m map[string]map[string]int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.rtt = m
}

// RTT answers the node's round trips (not in calls).
func (a fakeNodeagent) RTT(ctx context.Context) (map[string]int, error) {
	a.f.mu.Lock()
	block := a.f.rttBlock
	a.f.mu.Unlock()
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	a.f.mu.Lock()
	defer a.f.mu.Unlock()
	if err := a.f.refuse["rtt:"+a.id]; err != nil {
		return nil, err
	}
	if m, ok := a.f.rtt[a.id]; ok {
		return maps.Clone(m), nil
	}
	out := map[string]int{}
	for _, n := range a.f.snap.Nodes {
		if n.Name != a.id {
			out[n.Name] = 2
		}
	}
	return out, nil
}

// Checks answers the node's host checks: its watchdog check only.
func (a fakeNodeagent) Checks(context.Context) (nodeagent.Checks, error) {
	a.f.mu.Lock()
	defer a.f.mu.Unlock()
	if err := a.f.refuse["checks:"+a.id]; err != nil {
		return nodeagent.Checks{}, err
	}
	return nodeagent.Checks{Checks: []nodeagent.Check{{ID: "watchdog", OK: a.f.watchdog[a.id]}}}, nil
}

// PutMeshPeers records the plan (not in calls: the removal and enrolment
// tests assert those exactly).
func (a fakeNodeagent) PutMeshPeers(_ context.Context, p nodeagent.MeshPlan) error {
	a.f.mu.Lock()
	defer a.f.mu.Unlock()
	if err := a.f.refuse["mesh:"+a.id]; err != nil {
		return err
	}
	if a.f.mesh == nil {
		a.f.mesh = map[string]nodeagent.MeshPlan{}
	}
	a.f.mesh[a.id] = p
	a.f.meshOrder = append(a.f.meshOrder, a.id)
	return nil
}

func serverNode(name, mesh string, ready bool) nodeadm.Node {
	return nodeadm.Node{Name: name, Role: "server", Ready: ready, Labels: map[string]string{nodeadm.LabelClass: "home", nodeadm.LabelSite: "main"},
		Addresses: nodeadm.NodeAddresses{Mesh: mesh}}
}

type clusterFixture struct {
	*fixture
	na    *fakeNodeadm
	audit *fakeAudit
}

func newClusterFixture(t *testing.T, nodes ...nodeadm.Node) *clusterFixture {
	t.Helper()
	f := newFixture(t)
	f.h.cfg.Runtime = runtime.KindKubernetes
	f.h.cfg.Domain = "example.org"
	nca := newTestNodeCA(t)
	f.h.SetNodeSigner(nca)
	na := &fakeNodeadm{snap: nodeadm.Snapshot{V: 1, Nodes: nodes}, refuse: map[string]error{}, failOnce: map[string][]error{}, ca: caSHA256(nca.cert)}
	f.h.SetNodeadm(na)
	f.h.cl.poll = 2 * time.Millisecond
	f.h.cl.ms.allowDoc = true // the tests' public addresses are TEST-NET
	f.h.cl.agentFor = func(id, _ string) NodeagentAPI { return fakeNodeagent{na, id} }
	a := &fakeAudit{}
	f.h.SetAudit(a)
	return &clusterFixture{fixture: f, na: na, audit: a}
}

func (cf *clusterFixture) actions() []string {
	cf.audit.mu.Lock()
	defer cf.audit.mu.Unlock()
	var out []string
	for _, e := range cf.audit.entries {
		out = append(out, e.Action+":"+e.Result)
	}
	return out
}

func (cf *clusterFixture) stopEnrol(t *testing.T, id string) {
	t.Helper()
	t.Cleanup(func() { cf.h.StopServerEnrol(id, admin, ""); waitServerOp(t, cf.h, serverOpKey(id)) })
}

// TestAddClusterNodeSuggestsRole: with 1 server the new node is a server
// (with the cluster-admin sentence); with 3 healthy servers an agent; the
// admin's override is kept, and a 4th server warns about the even count.
func TestAddClusterNodeSuggestsRole(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	cf.stopEnrol(t, "n2")
	out, code, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2"})
	if err != nil || out.Role != "server" || out.Notice != ServerJoinNotice || !strings.HasPrefix(code.Reveal(), "pcj2.") || len(out.Warnings) != 0 {
		t.Fatalf("1 server: %+v %v", out, err)
	}
	if out.Site != "main" || out.Class != "home" || !out.Storage || out.Ingress || out.Command != "curl -fsSL https://example.org/node/join.sh | sudo sh" {
		t.Errorf("defaults: %+v", out)
	}
	if c := cf.na.Calls(); !slices.Contains(c, "codes:n2:server:10.215.0.2") {
		t.Errorf("nodeadm calls %v: want a code for n2 at 10.215.0.2", c)
	}

	cf = newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	cf.stopEnrol(t, "n4")
	cf.stopEnrol(t, "n5")
	out, _, err = cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n4"})
	if err != nil || out.Role != "agent" || out.Notice != "" {
		t.Fatalf("3 servers: %+v %v", out, err)
	}
	out, _, err = cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n5", Role: "server", Class: "cloud", Site: "main"})
	if err != nil || out.Role != "server" || !slices.Equal(out.Warnings, []string{"an even number of servers doesn't add failure tolerance"}) || out.Notice != ServerJoinNotice || !out.Ingress {
		t.Fatalf("override: %+v %v", out, err)
	}
	if s, _ := cf.serverEntry("n5"); s.Kind != "cluster-node" || s.Role != "server" || s.Class != "cloud" || s.MeshIP != "10.215.0.5" {
		t.Errorf("state %+v", s)
	}
}

func (cf *clusterFixture) serverEntry(id string) (s0 serverEntryT, ok bool) {
	s, ok := cf.h.serverEntry(id)
	return serverEntryT{Kind: s.Kind, Role: s.Role, Class: s.Class, MeshIP: s.MeshIP, State: s.State}, ok
}

type serverEntryT struct{ Kind, Role, Class, MeshIP, State string }

// TestServerJoinDialogText: the answer for a server carries the
// cluster-admin sentence verbatim.
func TestServerJoinDialogText(t *testing.T) {
	if ServerJoinNotice != "Joining as a server gives this machine full control of the cluster (cluster-admin)." {
		t.Fatal(ServerJoinNotice)
	}
	cf := newClusterFixture(t)
	cf.na.snap.Nodes = []nodeadm.Node{serverNode("n1", "10.215.0.1", true)}
	cf.stopEnrol(t, "n2")
	out, _, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2", Role: "server"})
	if err != nil || out.Notice != ServerJoinNotice {
		t.Fatalf("%+v %v", out, err)
	}
}

// TestEnrolStepsFromSnapshot: the snapshots in order take the op through
// enrolled → mesh_ready → k3s_joined → node_ready → storage_ready → done;
// no code in the state, the op record or the audit. A Stop before
// k3s_joined voids the code (DELETE …?mode=cooperative) and leaves
// nothing; a Stop after it removes the node.
func TestEnrolStepsFromSnapshot(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	cf.na.onCluster = func(n int, s *nodeadm.Snapshot) {
		switch {
		case n == 3:
			s.Enrolling = []nodeadm.Enrolling{{ID: "n2", Role: "server", Class: "home", Site: "main", MeshIP: "10.215.0.2", Mesh: nodeadm.MeshReport{Pub: fakeMeshKey("n2")}}}
		case n == 6:
			s.Enrolling = nil
			nd := serverNode("n2", "10.215.0.2", false)
			nd.Labels = map[string]string{}
			s.Nodes = append(s.Nodes, nd)
		case n == 9:
			s.Node("n2").Ready = true
		}
	}
	_, code, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2", Name: "Node 2"})
	if err != nil {
		t.Fatal(err)
	}
	r := waitServerOp(t, cf.h, serverOpKey("n2"))
	if !r.OK || r.Op != OpServerEnrol {
		t.Fatalf("op %+v", r)
	}
	var keys []string
	for _, s := range r.Steps {
		keys = append(keys, s.Key)
		if s.State != StepDone {
			t.Errorf("step %s is %s", s.Key, s.State)
		}
	}
	if !slices.Equal(keys, []string{"enrolled", "mesh_ready", "k3s_joined", "node_ready", "storage_ready", "done"}) {
		t.Errorf("steps %v", keys)
	}
	if s, _ := cf.serverEntry("n2"); s.State != ServerReady {
		t.Errorf("state %+v", s)
	}
	if c := cf.na.Calls(); !slices.Contains(c, "labels:n2") {
		t.Errorf("the missing labels weren't set: %v", c)
	}
	if a := cf.actions(); !slices.Equal(a, []string{"server.add:ok", "server.enrolled:ok"}) {
		t.Errorf("audit %v", a)
	}
	raw, _ := base64.RawURLEncoding.DecodeString(testSecret)
	assertNoClusterSecret(t, cf, []string{code.Reveal(), testSecret, string(raw)})

	// A Stop before k3s_joined: the code voided, nothing left.
	cf = newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	if _, _, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2"}); err != nil {
		t.Fatal(err)
	}
	if err := cf.h.StopServerEnrol("n2", admin, ""); err != nil {
		t.Fatal(err)
	}
	r = waitServerOp(t, cf.h, serverOpKey("n2"))
	if r.OK || r.StoppedBy != admin.User {
		t.Errorf("op %+v, want stopped", r)
	}
	if c := cf.na.Calls(); !slices.Contains(c, "remove:n2:cooperative") || slices.Contains(c, "drain:n2") || slices.Contains(c, "remove:n2:revoke") {
		t.Errorf("calls %v: want the code voided, no drain", c)
	}
	if s, _ := cf.serverEntry("n2"); s.State != ServerRevoked {
		t.Errorf("a voided entry is watched (revoked): %+v", s)
	}

	// A Stop once k3s joined: revoked (never a cordon or drain).
	cf = newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	joined := make(chan struct{})
	var once sync.Once
	cf.na.onCluster = func(n int, s *nodeadm.Snapshot) {
		if n == 2 {
			nd := serverNode("n2", "10.215.0.2", false)
			s.Nodes = append(s.Nodes, nd)
		}
		if n >= 4 {
			once.Do(func() { close(joined) })
		}
	}
	if _, _, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2"}); err != nil {
		t.Fatal(err)
	}
	<-joined
	if err := cf.h.StopServerEnrol("n2", admin, ""); err != nil {
		t.Fatal(err)
	}
	waitServerOp(t, cf.h, serverOpKey("n2"))
	c := cf.na.Calls()
	if !slices.Contains(c, "remove:n2:revoke") || !slices.Contains(c, "uninstall:n2") || slices.Contains(c, "cordon:n2") || slices.Contains(c, "uncordon:n2") {
		t.Errorf("calls %v: want nodeadm's revoke and the uninstall", c)
	}
	if s, _ := cf.serverEntry("n2"); s.State != ServerRevoked {
		t.Errorf("entry %+v", s)
	}
}

func assertNoClusterSecret(t *testing.T, cf *clusterFixture, secrets []string) {
	t.Helper()
	var hay []string
	filepath.Walk(cf.h.cfg.DataDir, func(p string, fi os.FileInfo, err error) error {
		if err == nil && !fi.IsDir() {
			b, _ := os.ReadFile(p)
			hay = append(hay, p+": "+string(b))
		}
		return nil
	})
	cf.audit.mu.Lock()
	for _, e := range cf.audit.entries {
		hay = append(hay, e.Detail+" "+e.Error)
	}
	cf.audit.mu.Unlock()
	for _, h := range hay {
		for _, s := range secrets {
			if s != "" && strings.Contains(h, s) {
				t.Errorf("a secret is stored: %.120s", h)
			}
		}
	}
}

// TestRemoveRefusedBelowQuorum: removing a server while 3 healthy servers
// exist is 409 with nodeadm's text and changes nothing; with more, a
// nodeadm quorum_minimum refusal fails the op with the same text and
// uncordons the node.
func TestRemoveRefusedBelowQuorum(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	_, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Cooperative)
	if errStatus(err) != 409 || err.Error() != "removing n3 would leave fewer than 3 servers" {
		t.Fatalf("%d %v", errStatus(err), err)
	}
	if c := cf.na.Calls(); len(c) != 0 {
		t.Errorf("nodeadm was asked %v", c)
	}
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n2", nodeadm.Cooperative); errStatus(err) != 400 {
		t.Errorf("a wrong typed id: %v", err)
	}

	cf = newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true), serverNode("n4", "10.215.0.4", true))
	cf.na.setRefuse("drain:n4", &nodeadm.APIError{Status: 409, Kind: nodeadm.KindQuorumMinimum, Text: "removing n4 would leave fewer than 3 servers"})
	a, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n4", "n4", nodeadm.Cooperative)
	if err != nil || a == nil || a.Op != OpNodeRemove {
		t.Fatalf("%+v %v", a, err)
	}
	r := waitServerOp(t, cf.h, serverOpKey("n4"))
	if r.OK || r.Error != "removing n4 would leave fewer than 3 servers" || r.Status != 409 {
		t.Errorf("op %+v", r)
	}
	if c := cf.na.Calls(); !slices.Equal(c, []string{"cordon:n4", "drain:n4", "uncordon:n4"}) {
		t.Errorf("calls %v", c)
	}
	if a := cf.actions(); !slices.Equal(a, []string{"server.removed:refused"}) {
		t.Errorf("audit %v", a)
	}
}

// TestRemoveAndRevokeClusterNode: a removal runs cordon → drain → DELETE
// cooperative → the nodeagent's uninstall and drops the entry; a revoke
// is DELETE …?mode=revoke at once.
func TestRemoveAndRevokeClusterNode(t *testing.T) {
	nodes := []nodeadm.Node{serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true), serverNode("n4", "10.215.0.4", true)}
	cf := newClusterFixture(t, nodes...)
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n4", "n4", nodeadm.Cooperative); err != nil {
		t.Fatal(err)
	}
	if r := waitServerOp(t, cf.h, serverOpKey("n4")); !r.OK {
		t.Fatalf("op %+v", r)
	}
	if c := cf.na.Calls(); !slices.Equal(c, []string{"cordon:n4", "drain:n4", "remove:n4:cooperative", "uninstall:n4"}) {
		t.Errorf("calls %v", c)
	}
	cf = newClusterFixture(t, nodes[:3]...)
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	if c := cf.na.Calls(); !slices.Equal(c, []string{"remove:n3:revoke"}) {
		t.Errorf("calls %v", c)
	}
	if a := cf.actions(); !slices.Equal(a, []string{"server.revoked:ok"}) {
		t.Errorf("audit %v", a)
	}
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n9", "n9", nodeadm.Revoke); errStatus(err) != 404 {
		t.Errorf("an unknown node: %v", err)
	}
}

// TestWorkersRefusedOnKube: a Docker worker on Kubernetes is refused with
// the R9 text; a cluster node on Docker is refused too.
func TestWorkersRefusedOnKube(t *testing.T) {
	cf := newClusterFixture(t)
	_, _, err := cf.h.AddServer(context.Background(), admin, "nas", "NAS")
	if errStatus(err) != 409 || err.Error() != "Docker workers can't join a Kubernetes cluster: add it as a cluster node" {
		t.Errorf("worker on kube: %d %v", errStatus(err), err)
	}
	f := newFixture(t)
	f.h.SetNodeadm(&fakeNodeadm{})
	_, _, err = f.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2"})
	if errStatus(err) != 409 || !strings.Contains(err.Error(), "cluster nodes need a Kubernetes primary") {
		t.Errorf("cluster node on docker: %d %v", errStatus(err), err)
	}
}

// TestSettleInterruptedClusterEnrol: a Hub restart during an enrolment
// before k3s joined voids the code and drops the entry.
func TestSettleInterruptedClusterEnrol(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	cf.na.setRefuse("remove:n2:cooperative", errors.New("nodeadm down"))
	cf.h.mu.Lock()
	cf.h.st.Servers = map[string]state.Server{"n2": {Kind: "cluster-node", State: ServerEnrolling, Enrol: &state.Enrol{Step: StepEnrolled}}}
	cf.h.mu.Unlock()
	cf.h.settleClusterNodes(context.Background())
	if _, ok := cf.serverEntry("n2"); !ok {
		t.Fatal("dropped although nodeadm didn't take the void")
	}
	cf.na.setRefuse("remove:n2:cooperative", nil)
	cf.h.settleClusterNodes(context.Background())
	if s, _ := cf.serverEntry("n2"); s.State != ServerRevoked {
		t.Fatalf("after the void: %+v, want revoked (watched)", s)
	}
	if c := cf.na.Calls(); slices.Contains(c, "remove:n2:revoke") {
		t.Errorf("a never-enrolled code was revoked: %v", c)
	}
}

// TestRevokeParkedIsAccepted (I1): nodeadm's parked revoke (409
// quorum_minimum, the vector "revoke: etcd without quorum") and its 503
// "goes on in the background" are accepted: the mesh peer removed at
// once, the entry kept revoked with the parked line, audited ok; the
// entry goes once the cluster no longer lists the node.
func TestRevokeParkedIsAccepted(t *testing.T) {
	const parkedText = "removing n3 would leave etcd 1 healthy of 3 members: parked; security steps done; the server stays an etcd member until quorum returns; a compromised server needs rotate-ca"
	for _, refusal := range []*nodeadm.APIError{
		{Status: 409, Kind: nodeadm.KindQuorumMinimum, Text: parkedText},
		{Status: 503, Text: "the revocation of n3 goes on in the background: retry to see it finish"},
	} {
		cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", false), serverNode("n3", "10.215.0.3", false))
		var meshGone []string
		cf.h.cl.meshRemove = func(_ context.Context, id string) error { meshGone = append(meshGone, id); return nil }
		cf.na.setRefuse("remove:n3:revoke", refusal)
		_, parked, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke)
		if err != nil || parked != refusal.Text {
			t.Fatalf("%d: %q %v", refusal.Status, parked, err)
		}
		// Out only past the token apply (ruling A after VM run 16): a
		// quorum park is (after the apply), a background op isn't yet.
		want := []string{"n3"}
		if refusal.Status == 503 {
			want = nil
		}
		if !slices.Equal(meshGone, want) {
			t.Errorf("%d: mesh peer removed %v, want %v", refusal.Status, meshGone, want)
		}
		if s, ok := cf.serverEntry("n3"); !ok || s.State != ServerRevoked {
			t.Errorf("entry %+v %v", s, ok)
		}
		var view ServerView
		for _, v := range cf.h.Servers(context.Background()) {
			if v.ID == "n3" {
				view = v
			}
		}
		if view.State != ServerRevoked || view.Error != "revoked; waiting for quorum to remove its etcd member" {
			t.Errorf("view %+v", view)
		}
		cf.audit.mu.Lock()
		last := cf.audit.entries[len(cf.audit.entries)-1]
		cf.audit.mu.Unlock()
		if last.Action != "server.revoked" || last.Result != "ok" || !strings.Contains(last.Detail, "parked") {
			t.Errorf("audit %+v", last)
		}
		cf.h.settleClusterNodes(context.Background())
		if _, ok := cf.serverEntry("n3"); !ok {
			t.Error("dropped while the cluster still lists it")
		}
		cf.na.mu.Lock()
		cf.na.snap.Nodes = cf.na.snap.Nodes[:2]
		cf.na.mu.Unlock()
		clock := &offsetClock{}
		cf.h.srvT.now = clock.now
		cf.h.settleClusterNodes(context.Background())
		if _, ok := cf.serverEntry("n3"); !ok {
			t.Error("dropped at once: a Node may still register within 10 min")
		}
		clock.add(NodeGoneWait + time.Second)
		cf.h.settleClusterNodes(context.Background())
		_, kept := cf.serverEntry("n3")
		if refusal.Status == 409 && kept {
			t.Error("a confirmed (parked) revocation kept 10 min after the cluster dropped it")
		}
		if refusal.Status == 503 {
			// Unconfirmed: time alone never drops it; asked again.
			if !kept {
				t.Error("an unconfirmed revocation dropped on time alone")
			}
			cf.na.setRefuse("remove:n3:revoke", nil) // nodeadm now answers done
			cf.h.settleClusterNodes(context.Background())
			if _, kept := cf.serverEntry("n3"); kept {
				t.Error("kept after nodeadm confirmed and 10 min without a Node")
			}
		}
	}
}

// TestEnrolEndNeverVoidsAJoinedNode (I2): the three ends of an enrolment.
// No node listed → only the code voided; a node listed in the poll the
// Stop lands on → removed (cordon, drain, remove, uninstall); a restart
// at step k3s_joined with the node listed → removed too.
func TestEnrolEndNeverVoidsAJoinedNode(t *testing.T) {
	// nodeadm's revoke and the uninstall; never a void, a cordon or an
	// uncordon (security review round 3).
	revoked := func(c []string) bool {
		return slices.Contains(c, "remove:n2:revoke") && slices.Contains(c, "uninstall:n2") && !slices.Contains(c, "remove:n2:cooperative") &&
			!slices.Contains(c, "cordon:n2") && !slices.Contains(c, "uncordon:n2")
	}
	// 1. Nothing joined: a void only.
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	if _, _, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2"}); err != nil {
		t.Fatal(err)
	}
	cf.h.StopServerEnrol("n2", admin, "")
	waitServerOp(t, cf.h, serverOpKey("n2"))
	if c := cf.na.Calls(); !slices.Contains(c, "remove:n2:cooperative") || slices.Contains(c, "cordon:n2") || slices.Contains(c, "uninstall:n2") {
		t.Errorf("void: %v", c)
	}

	// 2. The node registers in the poll the Stop lands on (the op never
	// saw it): removed, never only voided.
	cf = newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	stopped := make(chan struct{})
	var once sync.Once
	cf.na.onCluster = func(n int, s *nodeadm.Snapshot) {
		if n >= 3 {
			once.Do(func() {
				s.Nodes = append(s.Nodes, serverNode("n2", "10.215.0.2", false))
				close(stopped)
			})
		}
	}
	if _, _, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2"}); err != nil {
		t.Fatal(err)
	}
	<-stopped
	cf.h.StopServerEnrol("n2", admin, "")
	waitServerOp(t, cf.h, serverOpKey("n2"))
	if c := cf.na.Calls(); !revoked(c) {
		t.Errorf("joined in the last poll: %v", c)
	}

	// 3. A restart at k3s_joined with the node listed.
	cf = newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true))
	cf.h.mu.Lock()
	cf.h.st.Servers = map[string]state.Server{"n2": {Kind: "cluster-node", State: ServerEnrolling, MeshIP: "10.215.0.2", Enrol: &state.Enrol{Step: StepK3sJoined}}}
	cf.h.mu.Unlock()
	cf.h.settleClusterNodes(context.Background())
	if c := cf.na.Calls(); !revoked(c) {
		t.Errorf("restart at k3s_joined: %v", c)
	}
}

// TestSettleInterruptedRemoval (M9): an interrupted removal is a Stop:
// before its DELETE (the node listed) the node is uncordoned and ready
// again; after it the uninstall is finished and the entry goes.
func TestSettleInterruptedRemoval(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n4", "10.215.0.4", true))
	cf.h.mu.Lock()
	cf.h.st.Servers = map[string]state.Server{"n4": {Kind: "cluster-node", State: ServerRemoving, MeshIP: "10.215.0.4"},
		"n5": {Kind: "cluster-node", State: ServerRemoving, MeshIP: "10.215.0.5"}}
	cf.h.mu.Unlock()
	cf.h.settleClusterNodes(context.Background())
	if s, _ := cf.serverEntry("n4"); s.State != ServerReady {
		t.Errorf("n4 %+v", s)
	}
	if _, ok := cf.serverEntry("n5"); ok {
		t.Error("n5 left")
	}
	if c := cf.na.Calls(); !slices.Equal(c, []string{"uncordon:n4", "uninstall:n5"}) {
		t.Errorf("calls %v", c)
	}
}

// TestAddClusterNodeChecksTheCode (M8): a code naming another CA or
// endpoint is voided and nothing is added.
func TestAddClusterNodeChecksTheCode(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	cf.na.ca = strings.Repeat("c", 64)
	_, _, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2"})
	if errStatus(err) != 502 {
		t.Fatalf("%v", err)
	}
	if _, ok := cf.serverEntry("n2"); ok {
		t.Error("added")
	}
	if c := cf.na.Calls(); !slices.Contains(c, "remove:n2:cooperative") {
		t.Errorf("not voided: %v", c)
	}
	if a := cf.actions(); !slices.Equal(a, []string{"server.add:error"}) {
		t.Errorf("audit %v", a)
	}
}

// TestInitNodesListed (M5): the cluster's nodes the Hub didn't add are
// listed from the last snapshot.
func TestInitNodesListed(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	cf.h.settleClusterNodes(context.Background())
	var ids []string
	for _, v := range cf.h.Servers(context.Background()) {
		ids = append(ids, v.ID+":"+v.Kind+":"+v.Role)
	}
	if !slices.Equal(ids, []string{"primary::", "n1:cluster-node:server"}) {
		t.Errorf("list %v", ids)
	}
}

// TestNodeadmStatusesMapped (M11): a nodeadm 403 is a 502 (never the
// fresh sign-in's 403); its 503 names nodeadm.
func TestNodeadmStatusesMapped(t *testing.T) {
	if err := nodeadmErr(&nodeadm.APIError{Status: 403, Text: "this client may not call this route"}); errStatus(err) != 502 || err.Error() != "nodeadm refused the Hub's certificate" {
		t.Errorf("403: %v", err)
	}
	if err := nodeadmErr(&nodeadm.APIError{Status: 503, Kind: "not_leader", Text: "this nodeadm isn't the leader: retry"}); errStatus(err) != 503 || err.Error() != "nodeadm: this nodeadm isn't the leader: retry" {
		t.Errorf("503: %v", err)
	}
	// Review #149: an upstream 401 never reaches the browser (the UI
	// reads an /api/ 401 as a lost session).
	if err := nodeadmErr(&nodeadm.APIError{Status: 401, Text: "unauthorized"}); errStatus(err) != 502 || err.Error() != "nodeadm refused the Hub's credentials" {
		t.Errorf("401: %v", err)
	}
	if err := nodeadmErr(&nodeadm.APIError{Status: 409, Text: "busy"}); errStatus(err) != 409 {
		t.Errorf("409: %v", err)
	}
}

// TestMailTestErrMapped (review #149): the provider's 401 is a 502 (never
// the browser's lost-session 401); its other 4xx pass through; the rest
// is a 503.
func TestMailTestErrMapped(t *testing.T) {
	if err := mailTestErr(&mailprovider.APIError{Status: 401, Msg: "bad token"}); errStatus(err) != 502 || !strings.Contains(err.Error(), "refused the Hub's credentials") {
		t.Errorf("401: %v", err)
	}
	if err := mailTestErr(&mailprovider.APIError{Status: 400, Msg: "bad address"}); errStatus(err) != 400 || err.Error() != "bad address" {
		t.Errorf("400: %v", err)
	}
	if err := mailTestErr(errors.New("dial tcp: refused")); errStatus(err) != 503 {
		t.Errorf("down: %v", err)
	}
}

// TestMyUserOddNameIs403 (review #149): a forwarded name that isn't a
// username is a refusal (403), not a lost session; no name at all is 401.
func TestMyUserOddNameIs403(t *testing.T) {
	if _, err := myUser("bob@example.org"); errStatus(err) != 403 {
		t.Errorf("odd name: %v", err)
	}
	if _, err := myUser("  "); errStatus(err) != 401 {
		t.Errorf("no name: %v", err)
	}
	if u, err := myUser(" Bob "); err != nil || u != "bob" {
		t.Errorf("bob: %q %v", u, err)
	}
}

// TestStopBetweenReleaseAndRegistration (re-review N1): a Stop once the
// machine enrolled (nodeadm may have released its k3s material) but
// before its Node registers is a revoke, never a void: nodeadm's revoke,
// the nodeagent's uninstall, the entry kept revoked and watched. A Node
// that registers afterwards is removed for good; with none for 10 min
// the entry goes, and the list never shows the node again.
func TestStopBetweenReleaseAndRegistration(t *testing.T) {
	start := func(t *testing.T) *clusterFixture {
		cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
		inJoin := make(chan struct{})
		var once sync.Once
		cf.na.onCluster = func(n int, s *nodeadm.Snapshot) {
			if n == 2 {
				s.Enrolling = []nodeadm.Enrolling{{ID: "n2", Role: "server", Class: "home", Site: "main", MeshIP: "10.215.0.2", Mesh: nodeadm.MeshReport{Pub: fakeMeshKey("n2")}}}
			}
			if n >= 4 {
				once.Do(func() { close(inJoin) }) // waiting in k3s_joined
			}
		}
		if _, _, err := cf.h.AddClusterNode(context.Background(), admin, AddClusterNodeRequest{ID: "n2"}); err != nil {
			t.Fatal(err)
		}
		<-inJoin
		if err := cf.h.StopServerEnrol("n2", admin, ""); err != nil {
			t.Fatal(err)
		}
		if r := waitServerOp(t, cf.h, serverOpKey("n2")); r.OK {
			t.Fatalf("op %+v", r)
		}
		c := cf.na.Calls()
		if !slices.Contains(c, "remove:n2:revoke") || slices.Contains(c, "remove:n2:cooperative") || !slices.Contains(c, "uninstall:n2") {
			t.Fatalf("calls %v: want a revoke and the uninstall, never a void", c)
		}
		if s, ok := cf.serverEntry("n2"); !ok || s.State != ServerRevoked {
			t.Fatalf("entry %+v %v", s, ok)
		}
		return cf
	}

	// The Node registers afterwards: removed for good.
	cf := start(t)
	cf.na.mu.Lock()
	cf.na.onCluster = nil
	cf.na.snap.Enrolling = nil
	cf.na.snap.Nodes = append(cf.na.snap.Nodes, serverNode("n2", "10.215.0.2", true))
	cf.na.calls = nil
	cf.na.mu.Unlock()
	cf.h.settleClusterNodes(context.Background())
	if c := cf.na.Calls(); !slices.Equal(c, []string{"remove:n2:revoke"}) {
		t.Errorf("registered after the revoke: %v, want nodeadm's revoke again (never a cordon, a drain or an uncordon)", c)
	}
	if s, _ := cf.serverEntry("n2"); s.State != ServerRevoked {
		t.Errorf("entry %+v, want kept revoked", s)
	}
	for _, v := range cf.h.Servers(context.Background()) {
		if v.ID == "n2" && v.State != ServerRevoked {
			t.Errorf("listed as %s", v.State)
		}
	}

	// No Node for 10 min: the entry goes.
	cf = start(t)
	clock := &offsetClock{}
	cf.h.srvT.now = clock.now
	cf.na.mu.Lock()
	cf.na.onCluster = nil
	cf.na.snap.Enrolling = nil
	cf.na.mu.Unlock()
	cf.h.settleClusterNodes(context.Background())
	clock.add(NodeGoneWait - time.Minute)
	cf.h.settleClusterNodes(context.Background())
	if _, ok := cf.serverEntry("n2"); !ok {
		t.Error("dropped before 10 min without a Node")
	}
	clock.add(2 * time.Minute)
	cf.h.settleClusterNodes(context.Background())
	if _, ok := cf.serverEntry("n2"); ok {
		t.Error("kept past 10 min without a Node")
	}
}

// TestRevokedNodeNotListedAgain (re-review N2): after a revoke the cached
// snapshot no longer lists the node.
func TestRevokedNodeNotListedAgain(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	cf.h.settleClusterNodes(context.Background()) // caches the snapshot
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	for _, v := range cf.h.Servers(context.Background()) {
		if v.ID == "n3" && v.State != ServerRevoked {
			t.Errorf("n3 listed as %s after its revoke: %+v", v.State, v)
		}
	}
}

// TestRevokedNodeAppearsIsRevokedAgain (round 3, ruling 1 and 4): a
// watched, revoked entry whose Node is listed is revoked again through
// nodeadm (never cordoned, drained or uncordoned, even when nodeadm
// refuses), kept revoked, and dropped only after NodeGoneWait without a
// Node.
func TestRevokedNodeAppearsIsRevokedAgain(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true), serverNode("n4", "10.215.0.4", true))
	clock := &offsetClock{}
	cf.h.srvT.now = clock.now
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n4", "n4", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	// nodeadm refuses the next revoke: still never an uncordon.
	cf.na.setRefuse("remove:n4:revoke", &nodeadm.APIError{Status: 502, Text: "down"})
	cf.h.settleClusterNodes(context.Background())
	cf.na.setRefuse("remove:n4:revoke", nil)
	cf.h.settleClusterNodes(context.Background())
	c := cf.na.Calls()
	if n := len(slices.DeleteFunc(slices.Clone(c), func(x string) bool { return x != "remove:n4:revoke" })); n != 3 {
		t.Errorf("calls %v: want three revokes", c)
	}
	for _, x := range c {
		if strings.HasPrefix(x, "cordon:") || strings.HasPrefix(x, "uncordon:") || strings.HasPrefix(x, "drain:") || x == "remove:n4:cooperative" {
			t.Errorf("a revoked node got %s", x)
		}
	}
	cf.na.mu.Lock()
	cf.na.snap.Nodes = cf.na.snap.Nodes[:3]
	cf.na.mu.Unlock()
	cf.h.settleClusterNodes(context.Background())
	clock.add(NodeGoneWait - time.Second)
	cf.h.settleClusterNodes(context.Background())
	if _, ok := cf.serverEntry("n4"); !ok {
		t.Fatal("dropped before 10 min without a Node")
	}
	clock.add(2 * time.Second)
	cf.h.settleClusterNodes(context.Background())
	if _, ok := cf.serverEntry("n4"); ok {
		t.Error("kept past 10 min without a Node, confirmed")
	}
}

// TestUnknownNodeIsNotProof (round 3, ruling 3): nodeadm's unknown_node
// to a revoke never confirms it: with no Node listed for hours, the entry
// stays until nodeadm answers the revoke done.
func TestUnknownNodeIsNotProof(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	clock := &offsetClock{}
	cf.h.srvT.now = clock.now
	cf.h.mu.Lock()
	cf.h.st.Servers = map[string]state.Server{"n2": {Kind: "cluster-node", State: ServerEnrolling, MeshIP: "10.215.0.2", Enrol: &state.Enrol{Step: StepK3sJoined}}}
	cf.h.mu.Unlock()
	cf.na.setRefuse("remove:n2:revoke", &nodeadm.APIError{Status: 404, Kind: nodeadm.KindUnknownNode, Text: "unknown node n2"})
	for i := 0; i < 5; i++ {
		cf.h.settleClusterNodes(context.Background())
		clock.add(time.Hour)
	}
	if s, ok := cf.serverEntry("n2"); !ok || s.State != ServerRevoked {
		t.Fatalf("entry %+v %v: unknown_node and time alone dropped it", s, ok)
	}
	cf.na.setRefuse("remove:n2:revoke", nil)
	cf.h.settleClusterNodes(context.Background()) // confirmed now; the gone clock runs on
	clock.add(NodeGoneWait)
	cf.h.settleClusterNodes(context.Background())
	if _, ok := cf.serverEntry("n2"); ok {
		t.Error("kept after nodeadm confirmed")
	}
}

// TestVoidIsWatched (round 3, ruling 2): a code a fresh snapshot reports
// unused is voided, never revoked; if its machine registers afterwards
// (the read-to-void window), it is revoked with the uninstall.
func TestVoidIsWatched(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true))
	cf.h.mu.Lock()
	cf.h.st.Servers = map[string]state.Server{"n2": {Kind: "cluster-node", State: ServerEnrolling, MeshIP: "10.215.0.2", Enrol: &state.Enrol{Step: StepEnrolled}}}
	cf.h.mu.Unlock()
	cf.h.settleClusterNodes(context.Background())
	if c := cf.na.Calls(); !slices.Equal(c, []string{"remove:n2:cooperative"}) {
		t.Fatalf("void: %v", c)
	}
	var view ServerView
	for _, v := range cf.h.Servers(context.Background()) {
		if v.ID == "n2" {
			view = v
		}
	}
	if view.State != ServerRevoked || view.Error != VoidedText {
		t.Errorf("view %+v", view)
	}
	cf.na.mu.Lock()
	cf.na.snap.Nodes = append(cf.na.snap.Nodes, serverNode("n2", "10.215.0.2", true))
	cf.na.calls = nil
	cf.na.mu.Unlock()
	cf.h.settleClusterNodes(context.Background())
	if c := cf.na.Calls(); !slices.Equal(c, []string{"remove:n2:revoke", "uninstall:n2"}) {
		t.Errorf("registered after its void: %v", c)
	}
}

// TestRevokeOutlivesItsCaller (Task 30 fix round 1): `./portcullis node
// revoke`'s exec into the Hub breaks while the servers restart for the
// token rotation. The revoke goes on without the caller: once nodeadm
// answers, the entry is revoked (confirmed), audited, and listed so.
func TestRevokeOutlivesItsCaller(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	caller, hangUp := context.WithCancel(context.Background())
	answer := make(chan struct{})
	cf.na.mu.Lock()
	cf.na.removeHook = func(ctx context.Context) error {
		hangUp() // the CLI's exec breaks mid-revoke
		select {
		case <-answer:
			return ctx.Err()
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	cf.na.mu.Unlock()
	done := make(chan error, 1)
	go func() {
		_, _, err := cf.h.RemoveClusterNode(caller, admin, "n3", "n3", nodeadm.Revoke)
		done <- err
	}()
	time.Sleep(50 * time.Millisecond)
	close(answer)
	if err := <-done; err != nil {
		t.Fatalf("the revoke died with its caller: %v", err)
	}
	if s, ok := cf.h.serverEntry("n3"); !ok || s.State != ServerRevoked || !s.RevokeConfirmed {
		t.Fatalf("entry %+v %v", s, ok)
	}
	for _, v := range cf.h.Servers(context.Background()) {
		if v.ID == "n3" && (v.State != ServerRevoked || !v.RevokeConfirmed) {
			t.Errorf("listed %+v", v)
		}
	}
	if a := cf.actions(); !slices.Equal(a, []string{"server.revoked:ok"}) {
		t.Errorf("audit %v", a)
	}
}

// TestRevokeRecordedBeforeNodeadm (Task 33b VM run 15, controller
// ruling): the revoke is recorded durably — the entry revoked and
// watched, unconfirmed, its mesh peer out — before nodeadm is asked, so a
// Hub that dies during the call (it ran on the node being revoked) still
// finishes it.
func TestRevokeRecordedBeforeNodeadm(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	var at state.Server
	var meshOut bool
	cf.na.mu.Lock()
	cf.na.removeHook = func(ctx context.Context) error {
		at, _ = cf.h.serverEntry("n3")
		cf.h.mu.RLock()
		meshOut = cf.h.st.Mesh["n3"].Removed
		cf.h.mu.RUnlock()
		return nil
	}
	cf.na.mu.Unlock()
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	// The peer stays until nodeadm is past the token apply (ruling A after
	// VM run 16): out only after its answer.
	if at.State != ServerRevoked || !at.RevokeWatch || at.RevokeConfirmed || meshOut {
		t.Fatalf("when nodeadm was asked: entry %+v, mesh peer out %v; want revoked, watched, unconfirmed, the peer still in", at, meshOut)
	}
	if s, _ := cf.h.serverEntry("n3"); !s.RevokeConfirmed {
		t.Fatalf("not confirmed after nodeadm's answer: %+v", s)
	}
	cf.h.mu.RLock()
	meshOut = cf.h.st.Mesh["n3"].Removed
	cf.h.mu.RUnlock()
	if !meshOut {
		t.Fatal("the mesh peer isn't out after nodeadm's answer")
	}
}

// TestRevokeCutoffPendingIsParked (core Task 33b security review):
// nodeadm's 409 cutoff_pending (the server not yet proven cut off) is
// accepted, parked and never confirmed; the list says why and the way
// out; once nodeadm finishes, the next pass confirms it.
func TestRevokeCutoffPendingIsParked(t *testing.T) {
	const text = "waiting for n3 to be cut off: its Node is Ready; power the machine off (or cut its network) and nodeadm finishes the revoke (retried: ./portcullis node revoke n3)"
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	cf.na.setRefuse("remove:n3:revoke", &nodeadm.APIError{Status: 409, Kind: nodeadm.KindCutoffPending, Text: text})
	_, parked, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke)
	if err != nil || parked != text {
		t.Fatalf("%q %v", parked, err)
	}
	s, _ := cf.h.serverEntry("n3")
	if s.State != ServerRevoked || s.RevokeConfirmed || !s.RevokeWatch {
		t.Fatalf("entry %+v: want revoked, watched, unconfirmed", s)
	}
	var view ServerView
	for _, v := range cf.h.Servers(context.Background()) {
		if v.ID == "n3" {
			view = v
		}
	}
	if view.Error != "revoked; "+text || view.RevokeConfirmed {
		t.Errorf("view %+v", view)
	}
	cf.na.setRefuse("remove:n3:revoke", nil)
	cf.h.settleClusterNodes(context.Background())
	if s, _ := cf.h.serverEntry("n3"); !s.RevokeConfirmed || s.RevokeParked != "" {
		t.Fatalf("after nodeadm finished: %+v", s)
	}
}

// TestRevokeFinishedAfterHubDied: the Hub's call to nodeadm dies (the Hub
// with it) after the record, and the mesh peer's removal was lost; the
// next pass asks nodeadm again, puts the peer out and confirms.
func TestRevokeFinishedAfterHubDied(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	cf.na.setRefuse("remove:n3:revoke", &nodeadm.APIError{Status: 502, Text: "connection reset"})
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke); err == nil {
		t.Fatal("the failed call answered ok")
	}
	s, ok := cf.h.serverEntry("n3")
	if !ok || s.State != ServerRevoked || !s.RevokeWatch || s.RevokeConfirmed {
		t.Fatalf("after the failed call: %+v %v; want revoked, watched, unconfirmed", s, ok)
	}
	// An error is no word that the op runs: the peer goes at once
	// (security review of ruling A). Lost here with the Hub:
	cf.h.mu.Lock()
	r := cf.h.st.Mesh["n3"]
	r.Removed = false
	cf.h.st.Mesh["n3"] = r
	cf.h.mu.Unlock()
	cf.na.setRefuse("remove:n3:revoke", nil)
	cf.h.settleClusterNodes(context.Background())
	if s, _ := cf.h.serverEntry("n3"); !s.RevokeConfirmed || s.State != ServerRevoked {
		t.Fatalf("the next pass didn't finish the revoke: %+v", s)
	}
	cf.h.mu.RLock()
	out := cf.h.st.Mesh["n3"].Removed
	cf.h.mu.RUnlock()
	if !out {
		t.Fatal("the next pass left the revoked node's mesh peer in")
	}
	if c := cf.na.Calls(); len(slices.DeleteFunc(slices.Clone(c), func(x string) bool { return x != "remove:n3:revoke" })) != 2 {
		t.Errorf("calls %v: want the revoke asked twice", c)
	}
	cf.na.mu.Lock()
	for id, p := range cf.na.mesh {
		for _, peer := range p.Peers {
			if peer.ID == "n3" && id != "n3" {
				t.Errorf("%s's mesh plan still names n3: %+v", id, p)
			}
		}
	}
	cf.na.mu.Unlock()
}

// TestAllocMeshIPSkipsReserved (Task 33 part B, VM run 6): a removed
// node's mesh address that nodeadm still holds (its snapshot's
// reserved_mesh_ips, until the admission params let it go) is never
// offered to the next node: nodeadm's code issue would refuse it ("mesh
// ip … is used by …"; seen: node add right after node remove got the
// removed node's address and a 409).
func TestAllocMeshIPSkipsReserved(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true))
	snap := nodeadm.Snapshot{V: 1, Nodes: []nodeadm.Node{serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true)},
		ReservedMeshIPs: []string{"10.215.0.3", "10.215.0.5"}}
	cf.h.mu.Lock()
	got, err := cf.h.allocMeshIPLocked(snap)
	cf.h.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if got != "10.215.0.4" {
		t.Fatalf("allocated %s, want 10.215.0.4 (.1 and .2 nodes, .3 reserved by a removed node)", got)
	}
	snap.ReservedMeshIPs = nil
	cf.h.mu.Lock()
	got, err = cf.h.allocMeshIPLocked(snap)
	cf.h.mu.Unlock()
	if err != nil || got != "10.215.0.3" {
		t.Fatalf("with nothing reserved: allocated %s (%v), want 10.215.0.3", got, err)
	}
}

// TestRevokedKeptInPlansUntilPastApply (ruling A after Task 33b VM run
// 16): a recorded, unconfirmed revoke keeps the node in the mesh plans
// while nodeadm's op runs (the apply restarts keep their quorum margin);
// a background answer still keeps it; past the apply (cutoff_pending) it
// leaves every plan.
func TestRevokedKeptInPlansUntilPastApply(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	cf.h.settleClusterNodes(context.Background())
	names := func() bool {
		cf.na.mu.Lock()
		defer cf.na.mu.Unlock()
		for id, p := range cf.na.mesh {
			for _, q := range p.Peers {
				if q.ID == "n3" && id != "n3" {
					return true
				}
			}
		}
		return false
	}
	if !names() {
		t.Fatal("n3 isn't in the plans to begin with")
	}
	cf.na.setRefuse("remove:n3:revoke", &nodeadm.APIError{Status: 503, Text: "the revocation of n3 goes on in the background: retry to see it finish"})
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	cf.h.settleClusterNodes(context.Background())
	if !names() {
		t.Fatal("n3 left the plans while nodeadm's op runs (before the token apply is known done)")
	}
	cf.na.setRefuse("remove:n3:revoke", &nodeadm.APIError{Status: 409, Kind: nodeadm.KindCutoffPending, Text: "waiting for n3 to be cut off: still a mesh peer of n1 (its plan)"})
	cf.h.settleClusterNodes(context.Background())
	cf.h.settleClusterNodes(context.Background())
	if names() {
		t.Fatal("n3 is still in a plan past the token apply")
	}
}

// TestMeshCutByNodeadmReconciled (core Task 33b review C1): a Hub that
// died mid-revoke (its record mid-apply, nodeadm still answering 503 in
// the background) agrees with nodeadm once nodeadm lists the node in
// mesh_cut: the node leaves every plan at once, its mid-apply mark goes
// and its peer is recorded removed, well before RevokeMeshMax. A node
// mesh_cut lists that the Hub never recorded revoked is planned by no one
// either.
func TestMeshCutByNodeadmReconciled(t *testing.T) {
	// planned: who's peer is in the last plan of any of the survivors of.
	planned := func(cf *clusterFixture, who string, of ...string) bool {
		cf.na.mu.Lock()
		defer cf.na.mu.Unlock()
		for _, id := range of {
			for _, q := range cf.na.mesh[id].Peers {
				if q.ID == who {
					return true
				}
			}
		}
		return false
	}
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	ctx := context.Background()
	cf.h.settleClusterNodes(ctx)
	cf.na.setRefuse("remove:n3:revoke", &nodeadm.APIError{Status: 503, Text: "the revocation of n3 goes on in the background: retry to see it finish"})
	if _, _, err := cf.h.RemoveClusterNode(ctx, admin, "n3", "n3", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	cf.h.settleClusterNodes(ctx)
	if !planned(cf, "n3", "n1", "n2") {
		t.Fatal("n3 left the plans before nodeadm cut it (mid-apply)")
	}
	cf.na.mu.Lock()
	cf.na.snap.MeshCut = []string{"n3"}
	cf.na.mu.Unlock()
	cf.h.settleClusterNodes(ctx)
	if planned(cf, "n3", "n1", "n2") {
		t.Fatal("n3, which nodeadm cut off the mesh, is still in a survivor's plan")
	}
	s, _ := cf.h.serverEntry("n3")
	cf.h.mu.RLock()
	removed := cf.h.st.Mesh["n3"].Removed
	cf.h.mu.RUnlock()
	if s.RevokeMidApply || !removed {
		t.Fatalf("n3 after nodeadm's cut: mid-apply %v, peer removed %v", s.RevokeMidApply, removed)
	}
	// One the Hub never recorded revoked (it died before it could).
	cf.na.mu.Lock()
	cf.na.snap.MeshCut = []string{"n2", "n3"}
	cf.na.mu.Unlock()
	cf.h.settleClusterNodes(ctx)
	if planned(cf, "n2", "n1") {
		t.Fatal("n2, which nodeadm cut off the mesh, is still in n1's plan")
	}
	// The plan inputs leave a mesh_cut node out on their own (before any
	// reconcile recorded its peer removed).
	cf2 := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	cf2.h.settleClusterNodes(ctx)
	snap, _ := cf2.na.Cluster(ctx)
	snap.MeshCut = []string{"n3"}
	for _, n := range cf2.h.meshInputsOf(snap).established {
		if n.ID == "n3" {
			t.Fatal("the mesh inputs plan n3, which mesh_cut lists")
		}
	}
}

// TestRevokeMeshCutBounded (security review of ruling A): a revoked node
// keeps its mesh peer only while nodeadm says its op runs (the 503
// background answer), and never past RevokeAt + RevokeMeshMax; nodeadm
// unreachable, unknown_node or another error cut it at once. The plans
// follow the same rule.
func TestRevokeMeshCutBounded(t *testing.T) {
	inPlans := func(cf *clusterFixture) bool {
		cf.na.mu.Lock()
		defer cf.na.mu.Unlock()
		for id, p := range cf.na.mesh {
			for _, q := range p.Peers {
				if q.ID == "n3" && id != "n3" {
					return true
				}
			}
		}
		return false
	}
	for _, c := range []struct {
		name    string
		refusal error
		kept    bool
	}{
		{"nodeadm unreachable", errors.New("dial tcp 10.43.0.9:8443: connect: connection refused"), false},
		{"nodeadm times out", context.DeadlineExceeded, false},
		{"unknown_node", &nodeadm.APIError{Status: 404, Kind: nodeadm.KindUnknownNode, Text: "unknown node n3"}, false},
		{"another error", &nodeadm.APIError{Status: 500, Text: "nodeadm couldn't complete the request"}, false},
		{"mid-apply (background)", &nodeadm.APIError{Status: 503, Text: "the revocation of n3 goes on in the background: retry to see it finish"}, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
			clock := &offsetClock{}
			cf.h.srvT.now = clock.now
			cf.h.settleClusterNodes(context.Background())
			cf.na.setRefuse("remove:n3:revoke", c.refusal)
			cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke)
			cf.h.mu.RLock()
			out := cf.h.st.Mesh["n3"].Removed
			s := cf.h.st.Servers["n3"]
			cf.h.mu.RUnlock()
			if s.RevokeAt.IsZero() || s.State != ServerRevoked {
				t.Fatalf("not recorded first with RevokeAt: %+v", s)
			}
			if out == c.kept {
				t.Fatalf("mesh peer removed %v, want kept %v", out, c.kept)
			}
			cf.h.settleClusterNodes(context.Background())
			if got := inPlans(cf); got != c.kept {
				t.Fatalf("in the plans %v, want %v", got, c.kept)
			}
			if !c.kept {
				return
			}
			// Still mid-apply, but past the deadline: out, whatever nodeadm says.
			clock.mu.Lock()
			clock.off = RevokeMeshMax + time.Second
			clock.mu.Unlock()
			cf.h.settleClusterNodes(context.Background())
			cf.h.mu.RLock()
			out = cf.h.st.Mesh["n3"].Removed
			cf.h.mu.RUnlock()
			if !out || inPlans(cf) {
				t.Fatalf("past RevokeAt + RevokeMeshMax: peer removed %v, in plans %v", out, inPlans(cf))
			}
		})
	}
}

// TestRevokeMeshKeptRule: the rule itself, at the edges.
func TestRevokeMeshKeptRule(t *testing.T) {
	at := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	base := state.Server{Kind: state.KindClusterNode, State: ServerRevoked, RevokeAt: at, RevokeMidApply: true}
	for _, c := range []struct {
		name string
		mod  func(s *state.Server)
		now  time.Time
		want bool
	}{
		{"mid-apply, in time", func(*state.Server) {}, at.Add(RevokeMeshMax - time.Second), true},
		{"mid-apply, at the deadline", func(*state.Server) {}, at.Add(RevokeMeshMax), false},
		{"not mid-apply", func(s *state.Server) { s.RevokeMidApply = false }, at.Add(time.Second), false},
		{"no RevokeAt", func(s *state.Server) { s.RevokeAt = time.Time{} }, at.Add(time.Second), false},
		{"not revoked", func(s *state.Server) { s.State = ServerReady }, at.Add(time.Second), false},
	} {
		s := base
		c.mod(&s)
		if got := revokeMeshKept(s, c.now); got != c.want {
			t.Errorf("%s: kept %v, want %v", c.name, got, c.want)
		}
	}
}

// TestRevokeMeshPlanRule: meshInputsOf applies revokeMeshKept itself, its
// mesh record not yet Removed (a Hub restarted with the removal lost): a
// revoked node mid-apply in time is planned; not mid-apply, or past the
// deadline, it isn't.
func TestRevokeMeshPlanRule(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	clock := &offsetClock{}
	cf.h.srvT.now = clock.now
	cf.h.settleClusterNodes(context.Background())
	snap, err := cf.na.Cluster(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	planned := func() bool {
		in := cf.h.meshInputsOf(snap)
		for _, n := range append(append([]meshplan.Node{}, in.established...), in.joining...) {
			if n.ID == "n3" {
				return true
			}
		}
		return false
	}
	set := func(mid bool, at time.Time) {
		cf.h.mu.Lock()
		if cf.h.st.Servers == nil {
			cf.h.st.Servers = map[string]state.Server{}
		}
		s := cf.h.st.Servers["n3"]
		s.Kind, s.State, s.RevokeMidApply, s.RevokeAt = state.KindClusterNode, ServerRevoked, mid, at
		s.MeshIP = "10.215.0.3"
		cf.h.st.Servers["n3"] = s
		if cf.h.st.Mesh != nil {
			m := cf.h.st.Mesh["n3"]
			m.Removed = false
			cf.h.st.Mesh["n3"] = m
		}
		cf.h.mu.Unlock()
	}
	set(true, clock.now())
	if !planned() {
		t.Error("mid-apply in time: left out of the plan")
	}
	set(false, clock.now())
	if planned() {
		t.Error("not mid-apply: still planned")
	}
	set(true, clock.now().Add(-RevokeMeshMax-time.Second))
	if planned() {
		t.Error("mid-apply past the deadline: still planned")
	}
}

// TestRevokeMeshCutEveryPass: a confirmed revoke whose mesh removal was
// lost (a Hub that died) gets it on the next pass, nodeadm not asked again.
func TestRevokeMeshCutEveryPass(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true))
	if _, _, err := cf.h.RemoveClusterNode(context.Background(), admin, "n3", "n3", nodeadm.Revoke); err != nil {
		t.Fatal(err)
	}
	cf.na.mu.Lock()
	cf.na.snap.Nodes = cf.na.snap.Nodes[:2] // its Node gone
	cf.na.calls = nil
	cf.na.mu.Unlock()
	cf.h.mu.Lock()
	m := cf.h.st.Mesh["n3"]
	m.Removed = false
	cf.h.st.Mesh["n3"] = m
	cf.h.mu.Unlock()
	var gone []string
	cf.h.cl.meshRemove = func(_ context.Context, id string) error { gone = append(gone, id); return nil }
	cf.h.settleClusterNodes(context.Background())
	if !slices.Equal(gone, []string{"n3"}) {
		t.Fatalf("mesh removals %v: the lost removal of a confirmed revoke wasn't redone", gone)
	}
	if slices.Contains(cf.na.Calls(), "remove:n3:revoke") {
		t.Error("nodeadm asked again for a confirmed revoke")
	}
}
