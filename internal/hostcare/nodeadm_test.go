package hostcare

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"
)

// fakeNodeadm is nodeadm's host-care API: a stored answer and the calls.
type fakeNodeadm struct {
	ans   NodeadmAnswer
	err   error
	calls []string
	set   []Settings
	reqs  []Request
	ops   []RunningOps
	// refuse: the error a write answers.
	refuse error
}

func (f *fakeNodeadm) HostCare(context.Context) (NodeadmAnswer, error) {
	f.calls = append(f.calls, "get")
	return f.ans, f.err
}

func (f *fakeNodeadm) PutHostCareSettings(_ context.Context, s Settings) error {
	f.calls = append(f.calls, "put")
	f.set = append(f.set, s)
	return f.refuse
}

func (f *fakeNodeadm) HostCareOff(_ context.Context, node, actor string) error {
	f.calls = append(f.calls, "off:"+node+":"+actor)
	return f.refuse
}

func (f *fakeNodeadm) HostCareRequest(_ context.Context, node string, r Request) error {
	f.calls = append(f.calls, "request:"+node)
	f.reqs = append(f.reqs, r)
	return f.refuse
}

func (f *fakeNodeadm) PutRunningOps(_ context.Context, o RunningOps) error {
	f.calls = append(f.calls, "ops")
	f.ops = append(f.ops, o)
	return f.refuse
}

// kubeStatus is the first shared status vector as node's own report,
// written at at, edit applied.
func kubeStatus(t *testing.T, node string, at time.Time, seq uint64, edit func(*Status)) []byte {
	t.Helper()
	s, err := DecodeStatus(caseBytes(t, loadVectors(t, "status")[0]))
	if err != nil {
		t.Fatal(err)
	}
	s.Carrier, s.Server, s.WrittenAt = "kubernetes", node, at
	s.Maintenance = &Maintenance{State: "none"}
	s.Settings.Seq, s.Settings.Refused = &seq, nil
	if edit != nil {
		edit(&s)
	}
	b, err := EncodeStatus(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func ptrTime(t time.Time) *time.Time { return &t }

func kubeSettings(seq uint64) *Settings {
	return &Settings{V: 1, Seq: seq, Mode: "C", Window: Window{Days: []string{"sun"}, Start: "03:00", Minutes: 120},
		GraceDays: 14, Updates: "security", WrittenAt: fileNow.Add(-time.Hour), Actor: "alice"}
}

func nodeadmFixture(t *testing.T) *fakeNodeadm {
	t.Helper()
	zone := "Europe/Rome"
	return &fakeNodeadm{ans: NodeadmAnswer{
		Settings: kubeSettings(7),
		Nodes: []NodeadmNode{
			{Node: "n1", Enabled: true, ReportedAt: ptrTime(fileNow.Add(-time.Minute)), Status: kubeStatus(t, "n1", fileNow.Add(-time.Minute), 7, nil), Zone: &zone},
			{Node: "n2", Enabled: false, LastOff: &OffRecord{Actor: "alice", At: fileNow.Add(-24 * time.Hour)}},
			{Node: "n3", Enabled: false},
		},
		Windows: []NodeadmWindow{
			{Node: "n1", WindowEntry: WindowEntry{OnAt: ptrTime(fileNow.Add(-48 * time.Hour)), OffAt: ptrTime(fileNow.Add(-47 * time.Hour)), Why: "window"}},
			{Node: "n2", WindowEntry: WindowEntry{OnAt: ptrTime(fileNow.Add(-30 * time.Hour)), OffAt: ptrTime(fileNow.Add(-29 * time.Hour)), Why: "request"}},
			{Node: "n1", WindowEntry: WindowEntry{OnAt: ptrTime(fileNow.Add(-10 * time.Minute)), Why: "request"}},
		},
	}}
}

func nodeSource(f *fakeNodeadm, node string) *NodeadmSource {
	return NewNodeadmSource(f, node, func() time.Time { return fileNow })
}

// nodeadm_source_decodes_node_status: the node's own entry, decoded
// strictly; a report another node wrote, a bad one or a stale one is not
// read as on.
func TestNodeadmSourceDecodesNodeStatus(t *testing.T) {
	f := nodeadmFixture(t)
	v, err := nodeSource(f, "n1").Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if v.Server != "n1" || v.State != On || v.Status == nil || v.Status.Server != "n1" || v.Status.Carrier != "kubernetes" || !v.ReadAt.Equal(fileNow) {
		t.Fatalf("view = %+v", v)
	}
	if v.PendingSettings != nil || v.PendingRequest != nil {
		t.Fatalf("pending = %+v %+v", v.PendingSettings, v.PendingRequest)
	}
	for name, c := range map[string]struct {
		raw   []byte
		state State
		err   string
	}{
		"another node's report": {kubeStatus(t, "n9", fileNow, 7, nil), Unreadable, "wrong_server"},
		"a primary's report": {kubeStatus(t, "n1", fileNow, 7, func(s *Status) {
			s.Carrier, s.Server, s.Maintenance = "primary", "primary", nil
		}), Unreadable, "wrong_server"},
		"not JSON":     {[]byte("{"), Unreadable, "bad_json"},
		"no report":    {nil, Unreadable, "no_status"},
		"stale report": {kubeStatus(t, "n1", fileNow.Add(-StaleAfter-time.Second), 7, nil), Stale, ""},
		"future":       {kubeStatus(t, "n1", fileNow.Add(futureSkew+time.Second), 7, nil), Stale, ""},
	} {
		f.ans.Nodes[0].Status = c.raw
		v, err := nodeSource(f, "n1").Status(context.Background())
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if v.State != c.state || v.Err != c.err || (c.state == Unreadable) != (v.Status == nil) {
			t.Errorf("%s: %s %q %v", name, v.State, v.Err, v.Status != nil)
		}
	}
	if _, err := nodeSource(f, "n7").Status(context.Background()); !errors.Is(err, ErrUnknownNode) {
		t.Fatalf("unknown node: %v", err)
	}
	f.err = errors.New("nodeadm: down")
	if _, err := nodeSource(f, "n1").Status(context.Background()); err == nil || err.Error() != "nodeadm: down" {
		t.Fatalf("nodeadm down: %v", err)
	}
}

// nodeadm_source_settings_cluster_wide: a save on any node is the cluster's
// one settings document; pending until the node's report shows its seq.
func TestNodeadmSourceSettingsClusterWide(t *testing.T) {
	f := nodeadmFixture(t)
	s := *kubeSettings(8)
	if err := nodeSource(f, "n1").WriteSettings(context.Background(), s); err != nil {
		t.Fatal(err)
	}
	if err := nodeSource(f, "n3").WriteSettings(context.Background(), s); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(f.calls, []string{"put", "put"}) || f.set[0].Seq != 8 || f.set[1].Seq != 8 {
		t.Fatalf("calls %v %+v", f.calls, f.set)
	}
	f.ans.Settings = kubeSettings(8)
	v, err := nodeSource(f, "n1").Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if v.PendingSettings == nil || v.PendingSettings.Seq != 8 {
		t.Fatalf("pending = %+v", v.PendingSettings)
	}
	// An off node shows no pending settings: nothing there reads them.
	if v, _ := nodeSource(f, "n2").Status(context.Background()); v.PendingSettings != nil {
		t.Fatalf("off pending = %+v", v.PendingSettings)
	}
	f.refuse = ErrSeqNotNewer
	if err := nodeSource(f, "n1").WriteSettings(context.Background(), s); !errors.Is(err, ErrSeqNotNewer) {
		t.Fatalf("refused: %v", err)
	}
}

// nodeadm_source_seq_from_stored_plus_one (FR9, §21.3): the last seq is
// nodeadm's stored one (cluster-wide), or a node's applied or refused seq
// above it (a node's own enable wrote seq 1 itself).
func TestNodeadmSourceSeqFromStoredPlusOne(t *testing.T) {
	f := nodeadmFixture(t)
	for _, node := range []string{"n1", "n2", "n3"} {
		if seq, err := nodeSource(f, node).SettingsSeq(context.Background()); err != nil || seq != 7 {
			t.Fatalf("%s: %d %v", node, seq, err)
		}
	}
	f.ans.Settings = nil
	if seq, err := nodeSource(f, "n2").SettingsSeq(context.Background()); err != nil || seq != 7 {
		t.Fatalf("no stored settings, n1 applied 7: %d %v", seq, err)
	}
	f.ans.Nodes[0].Status = kubeStatus(t, "n1", fileNow, 1, func(s *Status) {
		r := uint64(9)
		s.Settings.Refused = &Refused{Seq: &r, Why: "seq_not_newer"}
	})
	if seq, err := nodeSource(f, "n2").SettingsSeq(context.Background()); err != nil || seq != 9 {
		t.Fatalf("n1 refused 9: %d %v", seq, err)
	}
	f.ans.Nodes[0].Enabled, f.ans.Nodes[0].Status = false, nil
	if seq, err := nodeSource(f, "n1").SettingsSeq(context.Background()); err != nil || seq != 0 {
		t.Fatalf("nothing stored: %d %v", seq, err)
	}
	f.err = errors.New("nodeadm: down")
	if _, err := nodeSource(f, "n1").SettingsSeq(context.Background()); err == nil {
		t.Fatal("nodeadm down: no error")
	}
}

// NextSeq (R23, R27, R30): max(stored, the Hub's last) + 1 while nodeadm
// has settings stored; a node's applied / refused seq counts only after a
// nodeadm reset (nothing stored) and only up to MaxSeq/2, so no node can
// push the cluster's seq near §21.1's bound; the result is never above
// MaxSeq: at the bound it is ErrSeqExhausted.
func TestNodeadmAnswerNextSeqBounded(t *testing.T) {
	f := nodeadmFixture(t)
	next := func(hubLast uint64) uint64 {
		t.Helper()
		got, err := f.ans.NextSeq(hubLast)
		if err != nil {
			t.Fatalf("NextSeq(%d): %v", hubLast, err)
		}
		if got < 1 || got > MaxSeq {
			t.Fatalf("NextSeq(%d) = %d: outside 1..MaxSeq", hubLast, got)
		}
		return got
	}
	if got := next(0); got != 8 {
		t.Fatalf("stored 7: %d", got)
	}
	if got := next(30); got != 31 {
		t.Fatalf("the Hub wrote 30: %d", got)
	}
	// Stored settings: a node's seq never counts, near the bound or not.
	for _, q := range []uint64{12, MaxSeq / 2, MaxSeq - 1, MaxSeq} {
		f.ans.Nodes[0].Status = kubeStatus(t, "n1", fileNow, q, nil)
		if got := next(0); got != 8 {
			t.Fatalf("stored 7, n1 applied %d: %d", q, got)
		}
		f.ans.Nodes[0].Status = kubeStatus(t, "n1", fileNow, 7, func(s *Status) {
			s.Settings.Refused = &Refused{Seq: &q, Why: "seq_not_newer"}
		})
		if got := next(0); got != 8 {
			t.Fatalf("stored 7, n1 refused %d: %d", q, got)
		}
	}
	// The reset case: nothing stored, the nodes' seqs count up to MaxSeq/2.
	f.ans.Settings = nil
	f.ans.Nodes[0].Status = kubeStatus(t, "n1", fileNow, 7, nil)
	if got := next(0); got != 8 {
		t.Fatalf("reset, n1 at 7: %d", got)
	}
	if got := next(20); got != 21 {
		t.Fatalf("reset, n1 at 7, the Hub wrote 20: %d", got)
	}
	f.ans.Nodes[0].Status = kubeStatus(t, "n1", fileNow, MaxSeq/2, nil)
	if got := next(0); got != MaxSeq/2+1 {
		t.Fatalf("reset, n1 at MaxSeq/2: %d", got)
	}
	for _, q := range []uint64{MaxSeq/2 + 1, MaxSeq - 1, MaxSeq} {
		f.ans.Nodes[0].Status = kubeStatus(t, "n1", fileNow, q, nil)
		if got := next(0); got != 1 {
			t.Fatalf("reset, n1 at %d: %d", q, got)
		}
		f.ans.Nodes[0].Status = kubeStatus(t, "n1", fileNow, 7, func(s *Status) {
			s.Settings.Refused = &Refused{Seq: &q, Why: "seq_not_newer"}
		})
		if got := next(0); got != 8 {
			t.Fatalf("reset, n1 refused %d: %d", q, got)
		}
	}
	// An off node's report never counts.
	f.ans.Nodes[0].Enabled = false
	f.ans.Nodes[0].Status = kubeStatus(t, "n1", fileNow, 9, nil)
	if got := next(0); got != 1 {
		t.Fatalf("reset, n1 off: %d", got)
	}
}

// R30: the bound itself. Stored MaxSeq−1 gives MaxSeq (accepted by
// Validate); stored MaxSeq or the Hub's last at MaxSeq is ErrSeqExhausted,
// never a seq above the bound.
func TestNodeadmAnswerNextSeqExhausted(t *testing.T) {
	f := nodeadmFixture(t)
	f.ans.Settings = kubeSettings(MaxSeq - 1)
	got, err := f.ans.NextSeq(0)
	if err != nil || got != MaxSeq {
		t.Fatalf("stored MaxSeq-1: %d %v", got, err)
	}
	if s := (Settings{V: 1, Seq: got, Mode: "C", Window: Window{Days: []string{"sun"}, Start: "03:00", Minutes: 120},
		GraceDays: 14, Updates: "security", WrittenAt: fileNow, Actor: "alice"}); s.Validate() != nil {
		t.Fatalf("MaxSeq refused: %v", s.Validate())
	}
	f.ans.Settings = kubeSettings(MaxSeq)
	if got, err := f.ans.NextSeq(0); !errors.Is(err, ErrSeqExhausted) || got != 0 {
		t.Fatalf("stored MaxSeq: %d %v", got, err)
	}
	f.ans.Settings = kubeSettings(7)
	if got, err := f.ans.NextSeq(MaxSeq); !errors.Is(err, ErrSeqExhausted) || got != 0 {
		t.Fatalf("the Hub's last at MaxSeq: %d %v", got, err)
	}
	f.ans.Settings = nil
	if got, err := f.ans.NextSeq(MaxSeq); !errors.Is(err, ErrSeqExhausted) || got != 0 {
		t.Fatalf("reset, the Hub's last at MaxSeq: %d %v", got, err)
	}
	// SettingsSeq (the last seq) never overflows either.
	f.ans.Settings = kubeSettings(MaxSeq)
	if seq, err := nodeSource(f, "n1").SettingsSeq(context.Background()); err != nil || seq != MaxSeq {
		t.Fatalf("SettingsSeq at the bound: %d %v", seq, err)
	}
}

// nodeadm_source_off_node_has_last_off: enabled false is off, with the
// node's last off as nodeadm gave it.
func TestNodeadmSourceOffNodeHasLastOff(t *testing.T) {
	f := nodeadmFixture(t)
	v, err := nodeSource(f, "n2").Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if v.State != Off || v.Status != nil || v.LastOff == nil || v.LastOff.Actor != "alice" || !v.LastOff.At.Equal(fileNow.Add(-24*time.Hour)) {
		t.Fatalf("view = %+v", v)
	}
	// A report nodeadm still holds with the node off (an unread order) is
	// not shown: off is off.
	f.ans.Nodes[1].Status = kubeStatus(t, "n2", fileNow, 7, nil)
	if v, _ := nodeSource(f, "n2").Status(context.Background()); v.State != Off || v.Status != nil {
		t.Fatalf("off with a report = %+v", v)
	}
	if err := nodeSource(f, "n2").TurnOff(context.Background(), "alice"); err != nil || !slices.Equal(f.calls[len(f.calls)-1:], []string{"off:n2:alice"}) {
		t.Fatalf("turn off: %v %v", err, f.calls)
	}
}

// nodeadm_source_local_off_keeps_last_off: a node nodeadm dropped on a
// local off is off; its last off is what nodeadm returned (an older Hub
// off, or none), never invented.
func TestNodeadmSourceLocalOffKeepsLastOff(t *testing.T) {
	f := nodeadmFixture(t)
	v, err := nodeSource(f, "n3").Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if v.State != Off || v.LastOff != nil || v.Zone != nil {
		t.Fatalf("view = %+v", v)
	}
	f.ans.Nodes[2].LastOff = &OffRecord{Actor: "bob", At: fileNow.Add(-72 * time.Hour)}
	if v, _ := nodeSource(f, "n3").Status(context.Background()); v.LastOff == nil || v.LastOff.Actor != "bob" {
		t.Fatalf("older off = %+v", v.LastOff)
	}
}

// nodeadm_source_zone_and_windows (P6): the pinned zone of the node, and
// only its own entries of the window log, oldest first.
func TestNodeadmSourceZoneAndWindows(t *testing.T) {
	f := nodeadmFixture(t)
	v, err := nodeSource(f, "n1").Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if v.Zone == nil || *v.Zone != "Europe/Rome" {
		t.Fatalf("zone = %v", v.Zone)
	}
	if len(v.Windows) != 2 || v.Windows[0].Why != "window" || v.Windows[1].Why != "request" || v.Windows[1].OffAt != nil ||
		!v.Windows[0].OnAt.Equal(fileNow.Add(-48*time.Hour)) {
		t.Fatalf("windows = %+v", v.Windows)
	}
	v, _ = nodeSource(f, "n3").Status(context.Background())
	if v.Windows == nil || len(v.Windows) != 0 {
		t.Fatalf("n3 windows = %#v", v.Windows)
	}
	v, _ = nodeSource(f, "n2").Status(context.Background())
	if len(v.Windows) != 1 || v.Windows[0].Why != "request" {
		t.Fatalf("n2 windows = %+v", v.Windows)
	}
}

// A reboot request goes to nodeadm for that node; its refusal while the
// node is off is ErrOff.
func TestNodeadmSourceRequest(t *testing.T) {
	f := nodeadmFixture(t)
	r := Request{V: 1, ID: "0123456789abcdef", Kind: "reboot_now", At: fileNow, Actor: "alice"}
	if err := nodeSource(f, "n1").WriteRequest(context.Background(), r); err != nil || f.calls[0] != "request:n1" || f.reqs[0] != r {
		t.Fatalf("request: %v %v", err, f.calls)
	}
	f.refuse = ErrOff
	if err := nodeSource(f, "n1").WriteRequest(context.Background(), r); !errors.Is(err, ErrOff) {
		t.Fatalf("off: %v", err)
	}
}
