package hostcare

import (
	"context"
	"errors"
	"time"
)

// The refusals of nodeadm's host-care routes (contract §20.2) as the
// nodeadm client returns them (wrapped with nodeadm's own error).
var (
	// ErrUnknownNode: nodeadm knows no node of that name (unknown_node, or
	// a name missing from GET /v1/hostcare's nodes).
	ErrUnknownNode = errors.New("unknown node")
	// ErrSeqNotNewer: nodeadm already stores settings with a seq at least
	// the written one's (seq_not_newer).
	ErrSeqNotNewer = errors.New("settings seq not newer than nodeadm's")
)

// NodeadmAnswer is nodeadm's GET /v1/hostcare (§20.2), decoded strictly by
// the nodeadm client: the cluster's settings, every cluster node and the
// window log (oldest first).
type NodeadmAnswer struct {
	Settings *Settings
	Nodes    []NodeadmNode
	Windows  []NodeadmWindow
}

// NodeadmNode is one cluster node as nodeadm sees its host care. Status is
// the node's raw §21.6 report (nil: none), decoded only by View.
type NodeadmNode struct {
	Node       string
	Enabled    bool
	ReportedAt *time.Time
	Status     []byte
	Zone       *string
	LastOff    *OffRecord
}

// NodeadmWindow is one entry of nodeadm's window log.
type NodeadmWindow struct {
	Node string
	WindowEntry
}

// Nodeadm is nodeadm's host-care API (the hub.control routes of §20.2).
type Nodeadm interface {
	HostCare(ctx context.Context) (NodeadmAnswer, error)
	PutHostCareSettings(ctx context.Context, s Settings) error
	// HostCareOff turns host care off on node ("*": every node). It never
	// turns anything on (U2).
	HostCareOff(ctx context.Context, node, actor string) error
	HostCareRequest(ctx context.Context, node string, r Request) error
	PutRunningOps(ctx context.Context, o RunningOps) error
}

// node is the answer's entry for name, if any.
func (a NodeadmAnswer) node(name string) (NodeadmNode, bool) {
	for _, n := range a.Nodes {
		if n.Node == name {
			return n, true
		}
	}
	return NodeadmNode{}, false
}

// View is node's host care as GET /api/servers/{id}/hostcare shows it
// (§21.16): off while nodeadm says enabled false (its report, if any, is
// not shown); else its report read like a status file, which only that
// node may have written. LastOff and Zone are nodeadm's, never made up;
// Windows are the node's entries of the log. ErrUnknownNode for a name not
// in the answer.
func (a NodeadmAnswer) View(node string, now time.Time) (View, error) {
	n, ok := a.node(node)
	if !ok {
		return View{}, ErrUnknownNode
	}
	now = now.UTC().Truncate(time.Second)
	v := View{Server: node, State: Off, ReadAt: now, LastOff: n.LastOff, Zone: n.Zone, Windows: []WindowEntry{}}
	for _, w := range a.Windows {
		if w.Node == node {
			v.Windows = append(v.Windows, w.WindowEntry)
		}
	}
	if !n.Enabled {
		return v, nil
	}
	s, err := n.status()
	switch {
	case err != nil:
		v.State, v.Err = Unreadable, class(err)
	case now.Sub(s.WrittenAt) > StaleAfter || s.WrittenAt.Sub(now) > futureSkew:
		v.State, v.Status = Stale, &s
	default:
		v.State, v.Status = On, &s
	}
	if a.Settings != nil && (v.Status == nil || !v.Status.Settings.dealtWith(a.Settings.Seq)) {
		ps := *a.Settings
		v.PendingSettings = &ps
	}
	return v, nil
}

var errNoStatus = errors.New("no_status")

// status is n's report, decoded strictly, refused unless n wrote it.
func (n NodeadmNode) status() (Status, error) {
	if n.Status == nil {
		return Status{}, errNoStatus
	}
	s, err := DecodeStatus(n.Status)
	if err != nil {
		return Status{}, err
	}
	if s.Carrier != "kubernetes" || s.Server != n.Node {
		return Status{}, errWrongServer
	}
	return s, nil
}

// NextSeq is the seq the Hub writes next (R23, R27), hubLast being the
// seq the Hub last wrote: max(stored, hubLast) + 1 while nodeadm has
// settings stored (§21.3). Only after a nodeadm reset (nothing stored)
// do the on nodes' applied and refused seqs count, so a node that still
// holds the old seq doesn't refuse the next one as not newer, and only up
// to MaxSeq/2: a node's report can't push the cluster's seq near §21.1's
// bound, where every later save would be bad_seq.
func (a NodeadmAnswer) NextSeq(hubLast uint64) uint64 {
	if a.Settings != nil {
		return max(a.Settings.Seq, hubLast) + 1
	}
	last := hubLast
	for _, n := range a.Nodes {
		if !n.Enabled {
			continue
		}
		s, err := n.status()
		if err != nil {
			continue
		}
		seqs := []*uint64{s.Settings.Seq}
		if r := s.Settings.Refused; r != nil {
			seqs = append(seqs, r.Seq)
		}
		for _, q := range seqs {
			if q != nil && *q <= MaxSeq/2 {
				last = max(last, *q)
			}
		}
	}
	return last + 1
}

// NodeadmSource is a Kubernetes node's Source: everything goes through
// nodeadm (§20.2). Settings are the cluster's, whichever node writes them.
type NodeadmSource struct {
	api  Nodeadm
	node string
	now  func() time.Time
}

var _ Source = (*NodeadmSource)(nil)

// NewNodeadmSource is node's host care through api.
func NewNodeadmSource(api Nodeadm, node string, now func() time.Time) *NodeadmSource {
	return &NodeadmSource{api: api, node: node, now: now}
}

// Status reads nodeadm's answer and picks the node's entry (View).
func (s *NodeadmSource) Status(ctx context.Context) (View, error) {
	a, err := s.api.HostCare(ctx)
	if err != nil {
		return View{}, err
	}
	return a.View(s.node, s.now())
}

// SettingsSeq is the cluster's last seq: the next save is NextSeq's, one
// above it (R27).
func (s *NodeadmSource) SettingsSeq(ctx context.Context) (uint64, error) {
	a, err := s.api.HostCare(ctx)
	if err != nil {
		return 0, err
	}
	return a.NextSeq(0) - 1, nil
}

// WriteSettings stores the cluster's settings in nodeadm.
func (s *NodeadmSource) WriteSettings(ctx context.Context, set Settings) error {
	return s.api.PutHostCareSettings(ctx, set)
}

// WriteRequest hands nodeadm a reboot request for the node.
func (s *NodeadmSource) WriteRequest(ctx context.Context, r Request) error {
	return s.api.HostCareRequest(ctx, s.node, r)
}

// PushRunningOps hands nodeadm the Hub's running operations (cluster-wide).
func (s *NodeadmSource) PushRunningOps(ctx context.Context, o RunningOps) error {
	return s.api.PutRunningOps(ctx, o)
}

// TurnOff turns host care off on the node (nodeadm's off order, U2).
func (s *NodeadmSource) TurnOff(ctx context.Context, actor string) error {
	return s.api.HostCareOff(ctx, s.node, actor)
}
