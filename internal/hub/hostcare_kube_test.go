package hub

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/nodeadm"
	"github.com/portcullis/hub/internal/runtime"
)

// fakeHostCare is nodeadm's host-care routes as nodeadm answers them
// (§20.2): the stored answer, its settings refused when not newer, an off
// that drops the report and records the last off, requests refused while
// a node is off.
type fakeHostCare struct {
	hcMu    sync.Mutex
	hcAns   hostcare.NodeadmAnswer
	hcErr   error
	hcCalls []string
	hcReqs  []hostcare.Request
	hcOps   []hostcare.RunningOps
	hcNow   func() time.Time
}

func (f *fakeHostCare) HostCare(context.Context) (hostcare.NodeadmAnswer, error) {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	f.hcCalls = append(f.hcCalls, "get")
	a := f.hcAns
	a.Nodes = slices.Clone(a.Nodes)
	return a, f.hcErr
}

func (f *fakeHostCare) PutHostCareSettings(_ context.Context, s hostcare.Settings) error {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	f.hcCalls = append(f.hcCalls, "put")
	if old := f.hcAns.Settings; old != nil && old.Seq >= s.Seq {
		return &nodeadm.APIError{Status: 409, Kind: "seq_not_newer", Text: "not newer"}
	}
	f.hcAns.Settings = &s
	return nil
}

func (f *fakeHostCare) HostCareOff(_ context.Context, node, actor string) error {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	f.hcCalls = append(f.hcCalls, "off:"+node+":"+actor)
	found := false
	for i, n := range f.hcAns.Nodes {
		if node == "*" || n.Node == node {
			found = true
			f.hcAns.Nodes[i].Enabled, f.hcAns.Nodes[i].Status, f.hcAns.Nodes[i].Zone = false, nil, nil
			f.hcAns.Nodes[i].LastOff = &hostcare.OffRecord{Actor: actor, At: f.hcNow()}
		}
	}
	if !found && node != "*" {
		return errors.Join(hostcare.ErrUnknownNode, &nodeadm.APIError{Status: 404, Kind: "unknown_node", Text: "unknown node " + node})
	}
	return nil
}

func (f *fakeHostCare) HostCareRequest(_ context.Context, node string, r hostcare.Request) error {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	f.hcCalls = append(f.hcCalls, "request:"+node)
	for _, n := range f.hcAns.Nodes {
		if n.Node == node && !n.Enabled {
			return errors.Join(hostcare.ErrOff, &nodeadm.APIError{Status: 409, Kind: "hostcare_off", Text: "off"})
		}
	}
	f.hcReqs = append(f.hcReqs, r)
	return nil
}

func (f *fakeHostCare) PutRunningOps(_ context.Context, o hostcare.RunningOps) error {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	f.hcCalls = append(f.hcCalls, "ops")
	f.hcOps = append(f.hcOps, o)
	return nil
}

func (f *fakeHostCare) hostCareCalls() []string {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	return slices.Clone(f.hcCalls)
}

func (f *fakeHostCare) pushed() []hostcare.RunningOps {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	return slices.Clone(f.hcOps)
}

func (f *fakeHostCare) setEnabled(node string, on bool, raw []byte) {
	f.hcMu.Lock()
	defer f.hcMu.Unlock()
	for i, n := range f.hcAns.Nodes {
		if n.Node == node {
			f.hcAns.Nodes[i].Enabled, f.hcAns.Nodes[i].Status = on, raw
		}
	}
}

type kubeHostCareFixture struct {
	*hostCareFixture
	na *fakeNodeadm
}

// kubeStatusDoc is the first status vector as node's report, written now,
// settings.seq seq.
func (f *kubeHostCareFixture) kubeStatusDoc(t *testing.T, node string, seq uint64) []byte {
	t.Helper()
	raw, err := os.ReadFile("../hostcare/testdata/contract/status/v1/status_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors struct {
		Cases []struct {
			Doc json.RawMessage `json:"doc"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &vectors); err != nil {
		t.Fatal(err)
	}
	s, err := hostcare.DecodeStatus(vectors.Cases[0].Doc)
	if err != nil {
		t.Fatal(err)
	}
	s.Carrier, s.Server, s.WrittenAt, s.Maintenance = "kubernetes", node, f.now(), &hostcare.Maintenance{State: "none"}
	s.Settings.Seq, s.Settings.Refused = &seq, nil
	b, err := hostcare.EncodeStatus(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// newKubeHostCareFixture: a Kubernetes Hub whose nodeadm lists n1 (on,
// applied seq 7), n2 (off, turned off by alice) and n3 (off, never).
func newKubeHostCareFixture(t *testing.T) *kubeHostCareFixture {
	t.Helper()
	f := &kubeHostCareFixture{hostCareFixture: newHostCareFixture(t)}
	f.h.cfg.Runtime = runtime.KindKubernetes
	f.na = &fakeNodeadm{}
	f.na.hcNow = f.now
	zone := "Europe/Rome"
	set := hostcare.Settings{V: 1, Seq: 7, Mode: "C", Window: hostcare.Window{Days: []string{"sun"}, Start: "03:00", Minutes: 120},
		GraceDays: 14, Updates: "security", WrittenAt: f.now().Add(-time.Hour), Actor: "alice"}
	on := f.now().Add(-48 * time.Hour)
	f.na.hcAns = hostcare.NodeadmAnswer{Settings: &set, Nodes: []hostcare.NodeadmNode{
		{Node: "n1", Enabled: true, Status: f.kubeStatusDoc(t, "n1", 7), Zone: &zone},
		{Node: "n2", LastOff: &hostcare.OffRecord{Actor: "alice", At: f.now().Add(-time.Hour)}},
		{Node: "n3"},
	}, Windows: []hostcare.NodeadmWindow{{Node: "n1", WindowEntry: hostcare.WindowEntry{OnAt: &on, Why: "window"}}}}
	f.h.SetNodeadm(f.na)
	return f
}

// The Kubernetes Hub reads each node's host care from nodeadm; the
// "primary" isn't a host there; a name nodeadm doesn't list is 404.
func TestHostCareKubeNodesThroughNodeadm(t *testing.T) {
	f := newKubeHostCareFixture(t)
	ctx := context.Background()
	v, err := f.h.HostCare(ctx, "n1")
	if err != nil || v.State != hostcare.On || v.Status.Server != "n1" || *v.Zone != "Europe/Rome" || len(v.Windows) != 1 {
		t.Fatalf("n1: %+v %v", v, err)
	}
	if v, err := f.h.HostCare(ctx, "n2"); err != nil || v.State != hostcare.Off || v.LastOff.Actor != "alice" {
		t.Fatalf("n2: %+v %v", v, err)
	}
	for _, id := range []string{"primary", "n9", "Bad"} {
		if _, err := f.h.HostCare(ctx, id); !errors.Is(err, ErrUnknownServer) {
			t.Errorf("%s: %v", id, err)
		}
	}
	f.na.hcErr = errors.New("connection refused")
	if _, err := f.h.HostCare(ctx, "n1"); statusOf(err) != 502 {
		t.Fatalf("nodeadm down: %v", err)
	}
}

// nodeadm_source_seq_from_stored_plus_one, through the Hub: a save on any
// node writes the cluster's settings with nodeadm's stored seq + 1,
// audited server=cluster; an off node refuses.
func TestHostCareKubeSettingsClusterWide(t *testing.T) {
	f := newKubeHostCareFixture(t)
	a := f.audit()
	seq, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "n1", settingsInput())
	if err != nil || seq != 8 || f.na.hcAns.Settings.Seq != 8 || f.na.hcAns.Settings.Actor != "alice" ||
		!slices.Equal(f.na.hcAns.Settings.Window.Days, []string{"wed", "sun"}) {
		t.Fatalf("save: %d %v %+v", seq, err, f.na.hcAns.Settings)
	}
	e := a.last()
	if e.Action != "host.settings" || e.Target != "cluster" || e.Result != "ok" || !strings.HasPrefix(e.Detail, "server=cluster seq=8 ") {
		t.Fatalf("audit %+v", e)
	}
	if _, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "n3", settingsInput()); statusOf(err) != 409 {
		t.Fatalf("off node: %v", err)
	}
	if e := a.last(); e.Result != "refused" || e.Target != "cluster" {
		t.Fatalf("refused audit %+v", e)
	}
	// Another writer stored seq 9 meanwhile: nodeadm's refusal is a 409.
	f.na.hcMu.Lock()
	s9 := *f.na.hcAns.Settings
	s9.Seq = 20
	f.na.hcAns.Settings = &s9
	f.na.hcMu.Unlock()
	f.h.hostcare.seq = 30 // a seq this process wrote before
	if seq, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "n1", settingsInput()); err != nil || seq != 31 {
		t.Fatalf("above memory: %d %v", seq, err)
	}
}

// R23 / R27: no node report can push the cluster's seq to §21.1's bound;
// two saves in a row are both accepted in every case.
func TestHostCareKubeSeqBoundedAcrossSaves(t *testing.T) {
	for _, c := range []struct {
		name   string
		stored bool
		node   uint64
		want   [2]uint64
	}{
		{"stored, node at MaxSeq-1", true, hostcare.MaxSeq - 1, [2]uint64{8, 9}},
		{"stored, node at MaxSeq", true, hostcare.MaxSeq, [2]uint64{8, 9}},
		{"no stored, node at MaxSeq/2+1", false, hostcare.MaxSeq/2 + 1, [2]uint64{1, 2}},
		{"no stored, node at MaxSeq-1", false, hostcare.MaxSeq - 1, [2]uint64{1, 2}},
		{"no stored, node at MaxSeq", false, hostcare.MaxSeq, [2]uint64{1, 2}},
		{"reset, node at 7", false, 7, [2]uint64{8, 9}},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newKubeHostCareFixture(t)
			if !c.stored {
				f.na.hcAns.Settings = nil
			}
			f.na.setEnabled("n1", true, f.kubeStatusDoc(t, "n1", c.node))
			for i, want := range c.want {
				seq, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "n1", settingsInput())
				if err != nil || seq != want || f.na.hcAns.Settings.Seq != want {
					t.Fatalf("save %d: %d %v, want %d", i+1, seq, err, want)
				}
			}
		})
	}
}

// R30: stored MaxSeq−1 → the save writes MaxSeq; then (stored MaxSeq) and
// with the Hub's last at MaxSeq every save is 409 seq exhausted, audited
// refused, nothing written — from the browser and from the CLI.
func TestHostCareKubeSeqExhausted(t *testing.T) {
	f := newKubeHostCareFixture(t)
	a := f.audit()
	f.na.hcMu.Lock()
	f.na.hcAns.Settings.Seq = hostcare.MaxSeq - 1
	f.na.hcMu.Unlock()
	if seq, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "n1", settingsInput()); err != nil || seq != hostcare.MaxSeq {
		t.Fatalf("stored MaxSeq-1: %d %v", seq, err)
	}
	puts := func() int { return strings.Count(strings.Join(f.na.hostCareCalls(), " "), "put") }
	before := puts()
	if _, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "n1", settingsInput()); statusOf(err) != 409 || !strings.Contains(err.Error(), HostCareSeqExhaustedText) {
		t.Fatalf("stored MaxSeq: %v", err)
	}
	if e := a.last(); e.Action != "host.settings" || e.Result != "refused" || e.Target != "cluster" {
		t.Fatalf("audit %+v", e)
	}
	doc := `{"v":1,"seq":1,"mode":"A","window":{"days":["sun"],"start":"04:00","minutes":90},"grace_days":3,"updates":"all","written_at":"2020-01-01T00:00:00Z","actor":"cli:pc"}`
	if _, err := f.h.SetClusterHostCareSettings(context.Background(), []byte(doc)); statusOf(err) != 409 || !strings.Contains(err.Error(), HostCareSeqExhaustedText) {
		t.Fatalf("cli, stored MaxSeq: %v", err)
	}
	if e := a.last(); e.Actor != "cli:pc" || e.Result != "refused" {
		t.Fatalf("cli audit %+v", e)
	}
	// nodeadm reset but the Hub's last write is at the bound.
	f.na.hcMu.Lock()
	f.na.hcAns.Settings = nil
	f.na.hcMu.Unlock()
	if f.h.hostcare.seq != hostcare.MaxSeq {
		t.Fatalf("the Hub's last = %d", f.h.hostcare.seq)
	}
	if _, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "n1", settingsInput()); statusOf(err) != 409 || !strings.Contains(err.Error(), HostCareSeqExhaustedText) {
		t.Fatalf("hubLast MaxSeq: %v", err)
	}
	if puts() != before {
		t.Fatalf("written after exhaustion: %v", f.na.hostCareCalls())
	}
}

// hub hostcare settings: the CLI's document keeps its content and actor;
// the Hub picks the seq. An actor other than cli:<user> is refused.
func TestHostCareKubeClusterSettingsFromCLI(t *testing.T) {
	f := newKubeHostCareFixture(t)
	a := f.audit()
	doc := `{"v":1,"seq":1,"mode":"A","window":{"days":["sun","mon"],"start":"04:00","minutes":90},"grace_days":3,"updates":"all","written_at":"2020-01-01T00:00:00Z","actor":"cli:pc"}`
	seq, err := f.h.SetClusterHostCareSettings(context.Background(), []byte(doc))
	s := f.na.hcAns.Settings
	if err != nil || seq != 8 || s.Seq != 8 || s.Actor != "cli:pc" || s.Mode != "A" || !s.WrittenAt.Equal(f.now()) || !slices.Equal(s.Window.Days, []string{"mon", "sun"}) {
		t.Fatalf("cli save: %d %v %+v", seq, err, s)
	}
	if e := a.last(); e.Actor != "cli:pc" || e.Target != "cluster" || e.Result != "ok" {
		t.Fatalf("audit %+v", e)
	}
	for _, bad := range []string{strings.Replace(doc, `"cli:pc"`, `"alice"`, 1), strings.Replace(doc, `"A"`, `"D"`, 1), "{"} {
		if _, err := f.h.SetClusterHostCareSettings(context.Background(), []byte(bad)); statusOf(err) != 400 {
			t.Errorf("%s: %v", bad, err)
		}
	}
	// All nodes off: the settings still go to the cluster (`host enable`'s
	// first step on the install host).
	f.na.setEnabled("n1", false, nil)
	if _, err := f.h.SetClusterHostCareSettings(context.Background(), []byte(doc)); err != nil {
		t.Fatalf("all off: %v", err)
	}
}

// node_off_audited_host_node_disabled: an off is nodeadm's off order for
// that node (or "*"), audited host.node_disabled; on is refused.
func TestHostCareKubeTurnOff(t *testing.T) {
	f := newKubeHostCareFixture(t)
	a := f.audit()
	ctx := context.Background()
	if err := f.h.TurnOffHostCare(ctx, hostCareAdmin, "n1"); err != nil {
		t.Fatal(err)
	}
	e := a.last()
	if e.Action != "host.node_disabled" || e.Target != "n1" || e.Detail != "node=n1" || e.Actor != "alice" || e.Result != "ok" {
		t.Fatalf("audit %+v", e)
	}
	if v, _ := f.h.HostCare(ctx, "n1"); v.State != hostcare.Off || v.LastOff.Actor != "alice" {
		t.Fatalf("after off %+v", v)
	}
	cli := directory.Human("cli:pc")
	if err := f.h.TurnOffHostCare(ctx, cli, "*"); err != nil || a.last().Detail != "node=*" || a.last().Actor != "cli:pc" {
		t.Fatalf("all: %v %+v", err, a.last())
	}
	if err := f.h.TurnOffHostCare(ctx, hostCareAdmin, "n9"); !errors.Is(err, ErrUnknownServer) || a.last().Result != "refused" {
		t.Fatalf("unknown: %v %+v", err, a.last())
	}
	if err := f.h.TurnOffHostCare(ctx, hostCareAdmin, "primary"); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("primary: %v", err)
	}
	if err := f.h.RefuseHostCareOn(hostCareAdmin, "n2"); statusOf(err) != 400 || err.Error() != HostCareOnNodeText || a.last().Result != "refused" ||
		a.last().Action != "host.node_disabled" {
		t.Fatalf("on: %v %+v", err, a.last())
	}
	want := []string{"off:n1:alice", "get", "off:*:cli:pc", "off:n9:alice"}
	if got := f.na.hostCareCalls(); !slices.Equal(got, want) {
		t.Fatalf("calls %v", got)
	}
	f.h.cfg.Runtime = runtime.KindDocker
	if err := f.h.TurnOffHostCare(ctx, hostCareAdmin, "n1"); statusOf(err) != 409 {
		t.Fatalf("docker: %v", err)
	}
	// R25: on is the same 409 there, audited refused.
	if err := f.h.RefuseHostCareOn(hostCareAdmin, "n1"); statusOf(err) != 409 || err.Error() == HostCareOnNodeText || a.last().Result != "refused" {
		t.Fatalf("docker on: %v %+v", err, a.last())
	}
}

// A reboot request goes to nodeadm for the node; 409 while it is off.
func TestHostCareKubeRebootRequest(t *testing.T) {
	f := newKubeHostCareFixture(t)
	if _, err := f.h.RequestHostReboot(context.Background(), hostCareAdmin, "n1", "window"); err != nil || len(f.na.hcReqs) != 1 || f.na.hcReqs[0].Kind != "reboot_window" {
		t.Fatalf("request: %v %+v", err, f.na.hcReqs)
	}
	if _, err := f.h.RequestHostReboot(context.Background(), hostCareAdmin, "n2", "now"); statusOf(err) != 409 {
		t.Fatalf("off: %v", err)
	}
}

// push_running_ops_only_while_a_node_is_on: every running op goes to
// nodeadm on each pass while at least one node is on; none otherwise.
func TestHostCareKubePushRunningOpsOnlyWhileANodeIsOn(t *testing.T) {
	f := newKubeHostCareFixture(t)
	f.na.setEnabled("n1", false, nil)
	f.h.PutOpForTest("grafana", runningRec("0123456789abcdef", f.now()))
	tick := f.loop(t)
	if n := len(f.na.pushed()); n != 0 {
		t.Fatalf("%d pushes with every node off", n)
	}
	f.na.setEnabled("n3", true, f.kubeStatusDoc(t, "n3", 7))
	tick()
	p := f.na.pushed()
	if len(p) != 1 || len(p[0].Ops) != 1 || p[0].Ops[0].Key != "grafana" {
		t.Fatalf("pushed %+v", p)
	}
	tick()
	if n := len(f.na.pushed()); n != 2 {
		t.Fatalf("%d pushes", n)
	}
	f.na.setEnabled("n3", false, nil)
	tick()
	if n := len(f.na.pushed()); n != 2 {
		t.Fatalf("%d pushes after the last node went off", n)
	}
}

// Every node's host care at once, for `hub hostcare status`.
func TestHostCareKubeNodes(t *testing.T) {
	f := newKubeHostCareFixture(t)
	c, err := f.h.HostCareStatus(context.Background())
	nodes := c.Nodes
	if err != nil || len(nodes) != 3 {
		t.Fatalf("%+v %v", nodes, err)
	}
	if !nodes[0].Enabled || nodes[0].Status == nil || nodes[1].Enabled || nodes[1].LastOff == nil || nodes[2].LastOff != nil {
		t.Fatalf("%+v", nodes)
	}
	b, _ := json.Marshal(nodes[1])
	if string(b) != `{"node":"n2","enabled":false,"status":null,"last_off":{"actor":"alice","at":"2026-12-28T11:00:00Z"}}` {
		t.Fatalf("json %s", b)
	}
}

// R34: `hub hostcare status --json` carries the cluster's stored settings
// (the §21.3 document nodeadm holds), null while none is stored, and
// stored settings that don't encode fail the read (never a null).
func TestHostCareKubeStatusSettings(t *testing.T) {
	f := newKubeHostCareFixture(t)
	c, err := f.h.HostCareStatus(context.Background())
	if err != nil || len(c.Nodes) != 3 {
		t.Fatalf("%+v %v", c, err)
	}
	s, err := hostcare.DecodeSettings(c.Settings)
	if err != nil || s.Seq != 7 || s.Mode != "C" || s.Actor != "alice" {
		t.Fatalf("settings %s: %+v %v", c.Settings, s, err)
	}
	b, _ := json.Marshal(c)
	if !strings.HasPrefix(string(b), `{"nodes":[{"node":"n1",`) || !strings.Contains(string(b), `],"settings":{"v":1,"seq":7,`) {
		t.Fatalf("json %s", b)
	}
	f.na.hcAns.Settings = nil
	c, err = f.h.HostCareStatus(context.Background())
	if err != nil || string(c.Settings) != "null" || len(c.Nodes) != 3 {
		t.Fatalf("no settings: %s %v", c.Settings, err)
	}
	if b, _ := json.Marshal(c); !strings.HasSuffix(string(b), `],"settings":null}`) {
		t.Fatalf("json %s", b)
	}
	bad := hostcare.Settings{V: 1, Seq: 7, Mode: "X"}
	f.na.hcAns.Settings = &bad
	if _, err := f.h.HostCareStatus(context.Background()); err == nil {
		t.Fatal("invalid stored settings read as an answer")
	}
}
