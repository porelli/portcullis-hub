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
	// ErrSeqExhausted (seq_exhausted, R30): the cluster's last settings
	// seq is at §21.1's bound; no next seq exists (NextSeq's reset path).
	ErrSeqExhausted = errors.New("seq_exhausted: the settings seq is at its bound")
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

// NextSeq is the seq the Hub writes next (R23, R27, R30), hubLast being
// the seq the Hub last wrote: max(stored, hubLast) + 1 while nodeadm has
// settings stored (§21.3). Only after a nodeadm reset (nothing stored)
// do the on nodes' applied and refused seqs count, so a node that still
// holds the old seq doesn't refuse the next one as not newer, and only up
// to MaxSeq/2: a node's report can't push the cluster's seq near §21.1's
// bound.
//
// It is never above MaxSeq: once the last seq is at the bound it is
// ErrSeqExhausted and nothing may be written (fail closed). That is
// unreachable through saves (only the Hub writes nodeadm's stored seq, one
// step at a time). The reset path, if it is ever hit: turn host care off
// on every node (`hub hostcare cluster off --actor cli:<user>`: each
// node's disable removes its applied seq), clear the cluster settings in
// nodeadm's state — the Secret nodeadm-state of the core namespace, key
// state.json, field hostcare.settings set to null — with the CLI's
// identity, restart the Hub (its last write is kept in memory), then save
// again: the seq restarts at 1.
func (a NodeadmAnswer) NextSeq(hubLast uint64) (uint64, error) {
	if last := a.lastSeq(hubLast); last < MaxSeq {
		return last + 1, nil
	}
	return 0, ErrSeqExhausted
}

// lastSeq is NextSeq's last seq: max(stored, hubLast), or after a nodeadm
// reset max(hubLast, the on nodes' seqs up to MaxSeq/2).
func (a NodeadmAnswer) lastSeq(hubLast uint64) uint64 {
	if a.Settings != nil {
		return max(a.Settings.Seq, hubLast)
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
	return last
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

// ErrKubeSettingsPath refuses a per-node settings call on a Kubernetes
// node: the cluster's settings are saved only through the Hub's
// writeClusterHostCareSettings (NextSeq under the Hub's lock, R30).
var ErrKubeSettingsPath = errors.New("kubernetes host-care settings go through writeClusterHostCareSettings, not a node's source")

// SettingsSeq always fails (R48 m4, fail closed): the cluster's seq is
// NodeadmAnswer.NextSeq's, read where the settings are written.
func (s *NodeadmSource) SettingsSeq(context.Context) (uint64, error) {
	return 0, ErrKubeSettingsPath
}

// WriteSettings always fails, nothing written (R48 m4, fail closed).
func (s *NodeadmSource) WriteSettings(context.Context, Settings) error {
	return ErrKubeSettingsPath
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
