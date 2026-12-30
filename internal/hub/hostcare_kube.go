package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/servers"
)

// Host care on Kubernetes (contract §20.2, §21.16): every cluster node's
// host care goes through nodeadm. The settings are the cluster's; the Hub
// can only turn a node off (U2): a node is turned on on itself.

// hubNodeadm is nodeadm's host-care API through the Hub's nodeadm client
// (built per call: the control certificate may have been renewed).
type hubNodeadm struct{ h *Hub }

var _ hostcare.Nodeadm = hubNodeadm{}

func (n hubNodeadm) HostCare(ctx context.Context) (hostcare.NodeadmAnswer, error) {
	api, err := n.h.nodeadmAPI(ctx)
	if err != nil {
		return hostcare.NodeadmAnswer{}, err
	}
	return api.HostCare(ctx)
}

func (n hubNodeadm) PutHostCareSettings(ctx context.Context, s hostcare.Settings) error {
	api, err := n.h.nodeadmAPI(ctx)
	if err != nil {
		return err
	}
	return api.PutHostCareSettings(ctx, s)
}

func (n hubNodeadm) HostCareOff(ctx context.Context, node, actor string) error {
	api, err := n.h.nodeadmAPI(ctx)
	if err != nil {
		return err
	}
	return api.HostCareOff(ctx, node, actor)
}

func (n hubNodeadm) HostCareRequest(ctx context.Context, node string, r hostcare.Request) error {
	api, err := n.h.nodeadmAPI(ctx)
	if err != nil {
		return err
	}
	return api.HostCareRequest(ctx, node, r)
}

func (n hubNodeadm) PutRunningOps(ctx context.Context, o hostcare.RunningOps) error {
	api, err := n.h.nodeadmAPI(ctx)
	if err != nil {
		return err
	}
	return api.PutRunningOps(ctx, o)
}

// HostCareOnNodeText is the only answer to turning host care on from the
// Hub or the Hub's CLI (§21.16, U2).
const HostCareOnNodeText = "host care is turned on on the node itself: ./portcullis host enable on the install host, " +
	"sudo nodeagent hostcare enable on another node, or the join command's --hostcare"

// HostCareSeqExhaustedText is the 409 (exit 1 from `hub hostcare
// settings`) once the cluster's settings seq is at its bound (R30,
// seq_exhausted; the reset path is NodeadmAnswer.NextSeq's).
const HostCareSeqExhaustedText = "host-care settings seq is exhausted: see the reset path"

// hostCareKubeErr is a nodeadm host-care error as the routes answer it.
func hostCareKubeErr(node string, err error) error {
	switch {
	case errors.Is(err, hostcare.ErrUnknownNode):
		return ErrUnknownServer
	case errors.Is(err, hostcare.ErrSeqNotNewer):
		return statusErr(http.StatusConflict, "the cluster's host care settings changed meanwhile: reload and save again")
	case errors.Is(err, hostcare.ErrOff):
		return hostCareWriteErr(node, hostcare.ErrOff)
	}
	return nodeadmErr(err)
}

// writeClusterHostCareSettings stores the cluster's settings in nodeadm
// with the next seq (NodeadmAnswer.NextSeq, R23 / R27 / R30: above
// nodeadm's stored seq and this Hub's last write; the nodes' only after a
// nodeadm reset, bounded; at the bound 409 seq exhausted, nothing
// written) and returns that seq, also when refused (0 when unknown). node,
// when not "", is the node the save came from: refused while it is off.
func (h *Hub) writeClusterHostCareSettings(ctx context.Context, a directory.Actor, node string, in SettingsInput) (uint64, error) {
	if !h.kubeOn() {
		return 0, ErrUnknownServer
	}
	if err := h.clusterNodesOn(); err != nil {
		return 0, err
	}
	api := hubNodeadm{h}
	h.hostcareMu.Lock()
	defer h.hostcareMu.Unlock()
	ans, err := api.HostCare(ctx)
	if err != nil {
		return 0, hostCareKubeErr(node, err)
	}
	var view hostcare.View
	if node != "" {
		if view, err = ans.View(node, h.now()); err != nil {
			return 0, hostCareKubeErr(node, err)
		}
	}
	seq, err := ans.NextSeq(h.hostcare.seq)
	if err != nil {
		// R30: fail closed, nothing written (NextSeq's reset path).
		return 0, statusErr(http.StatusConflict, "%s", HostCareSeqExhaustedText)
	}
	s := hostcare.Settings{V: 1, Seq: seq, Mode: in.Mode, Window: in.Window, GraceDays: in.GraceDays,
		Updates: in.Updates, WrittenAt: hostCareTime(h.now()), Actor: a.User}
	if err := s.Validate(); err != nil {
		return s.Seq, statusErr(http.StatusBadRequest, "invalid host care settings: %w", err)
	}
	if node != "" && view.State == hostcare.Off {
		return s.Seq, hostCareWriteErr(node, hostcare.ErrOff)
	}
	if err := api.PutHostCareSettings(ctx, s); err != nil {
		return s.Seq, hostCareKubeErr(node, err)
	}
	h.hostcare.seq = s.Seq
	return s.Seq, nil
}

// SetClusterHostCareSettings is `hub hostcare settings` (§21.16): a §21.3
// document from the host's CLI (actor cli:<user>, source cli). The Hub
// keeps its content and actor and picks seq and written_at itself. Saves
// and refusals are audited host.settings, server=cluster.
func (h *Hub) SetClusterHostCareSettings(ctx context.Context, doc []byte) (uint64, error) {
	s, err := hostcare.DecodeSettings(doc)
	a := directory.Human(HostActor)
	var in SettingsInput
	var seq uint64
	switch {
	case err != nil:
		err = statusErr(http.StatusBadRequest, "invalid host care settings: %w", err)
	case !hostcare.ValidCLIActor(s.Actor):
		err = statusErr(http.StatusBadRequest, "the settings' actor must be cli:<user>")
	default:
		a = directory.Human(s.Actor)
		in = SettingsInput{Mode: s.Mode, Window: s.Window, GraceDays: s.GraceDays, Updates: s.Updates}
		in.Window.Days = sortedDays(in.Window.Days)
		seq, err = h.writeClusterHostCareSettings(ctx, a, "", in)
	}
	h.auditHostCareSettings(a, "cluster", seq, in, err)
	if err != nil {
		return 0, err
	}
	return seq, nil
}

// TurnOffHostCare turns host care off on node ("*": every cluster node)
// through nodeadm's off (§20.2, U2); audited host.node_disabled.
func (h *Hub) TurnOffHostCare(ctx context.Context, a directory.Actor, node string) error {
	err := h.turnOffHostCare(ctx, a, node)
	h.auditOp(a, "host.node_disabled", clipRunes(node, 128), clipRunes("node="+node, 600), err)
	return err
}

// RefuseHostCareOn audits a request to turn host care on from the Hub
// (refused: it is turned on on the node itself) and returns the refusal.
// Off Kubernetes the node switch doesn't exist: the same 409 as an off
// (R25), the runtime checked first.
func (h *Hub) RefuseHostCareOn(a directory.Actor, node string) error {
	err := errNoNodeSwitch(h)
	if err == nil {
		err = statusErr(http.StatusBadRequest, "%s", HostCareOnNodeText)
	}
	h.auditOp(a, "host.node_disabled", clipRunes(node, 128), clipRunes("node="+node+" enabled=true", 600), err)
	return err
}

// errNoNodeSwitch is the node switch's refusal off Kubernetes (R25): the
// host's own CLI turns host care on and off there.
func errNoNodeSwitch(h *Hub) error {
	if h.kubeOn() {
		return nil
	}
	return statusErr(http.StatusConflict, "only a Kubernetes node's host care is turned off from the Hub: run ./portcullis host disable on the host")
}

func (h *Hub) turnOffHostCare(ctx context.Context, a directory.Actor, node string) error {
	if err := errNoNodeSwitch(h); err != nil {
		return err
	}
	if node != "*" && (node == servers.PrimaryID || servers.ValidID(node) != nil) {
		return ErrUnknownServer
	}
	if err := h.clusterNodesOn(); err != nil {
		return err
	}
	if err := (hubNodeadm{h}).HostCareOff(ctx, node, a.User); err != nil {
		return hostCareKubeErr(node, err)
	}
	return nil
}

// HostCareNode is one node of `hub hostcare status --json` (§21.15).
type HostCareNode struct {
	Node    string              `json:"node"`
	Enabled bool                `json:"enabled"`
	Status  *hostcare.Status    `json:"status"`
	LastOff *hostcare.OffRecord `json:"last_off"`
	// State is the Hub's reading of the node (§21.16), for the text form.
	State hostcare.State `json:"-"`
}

// HostCareCluster is `hub hostcare status --json` (§21.16, ruling R34):
// every node, and the cluster's settings as nodeadm stores them (a §21.3
// document, null while none is stored), so `./portcullis host enable` on
// the install host can tell whether the cluster holds settings yet (R32).
type HostCareCluster struct {
	Nodes    []HostCareNode  `json:"nodes"`
	Settings json.RawMessage `json:"settings"`
}

// HostCareNodes is every cluster node's host care, by name (one nodeadm
// read).
func (h *Hub) HostCareNodes(ctx context.Context) ([]HostCareNode, error) {
	c, err := h.HostCareStatus(ctx)
	return c.Nodes, err
}

// HostCareStatus is every cluster node's host care, by name, and the
// cluster's stored settings (one nodeadm read): `hub hostcare status`.
// Stored settings that don't encode (§21.3's rules) fail the read: never
// a null that would read as "no settings yet".
func (h *Hub) HostCareStatus(ctx context.Context) (HostCareCluster, error) {
	if !h.kubeOn() {
		return HostCareCluster{}, statusErr(http.StatusConflict, "the nodes' host care is Kubernetes only: run ./portcullis host status")
	}
	if err := h.clusterNodesOn(); err != nil {
		return HostCareCluster{}, err
	}
	ans, err := hubNodeadm{h}.HostCare(ctx)
	if err != nil {
		return HostCareCluster{}, hostCareKubeErr("", err)
	}
	out := HostCareCluster{Nodes: []HostCareNode{}, Settings: json.RawMessage("null")}
	if ans.Settings != nil {
		b, err := hostcare.EncodeSettings(*ans.Settings)
		if err != nil {
			return HostCareCluster{}, fmt.Errorf("nodeadm's stored host-care settings don't encode: %w", err)
		}
		out.Settings = b
	}
	for _, n := range ans.Nodes {
		v, err := ans.View(n.Node, h.now())
		if err != nil {
			return HostCareCluster{}, err
		}
		out.Nodes = append(out.Nodes, HostCareNode{Node: n.Node, Enabled: n.Enabled, Status: v.Status, LastOff: v.LastOff, State: v.State})
	}
	slices.SortFunc(out.Nodes, func(x, y HostCareNode) int { return strings.Compare(x.Node, y.Node) })
	return out, nil
}

// pushNodeadmOps is one pass of the running operations on Kubernetes
// (§21.5 "The Hub → nodeadm"): while nodeadm lists at least one node on,
// every running op. Nothing while nodeadm isn't configured, or no node is
// on (ErrOff: not logged).
func (h *Hub) pushNodeadmOps(ctx context.Context) error {
	if h.clusterNodesOn() != nil {
		return hostcare.ErrOff
	}
	api := hubNodeadm{h}
	ans, err := api.HostCare(ctx)
	if err != nil {
		return fmt.Errorf("nodeadm: %w", err)
	}
	if !slices.ContainsFunc(ans.Nodes, func(n hostcare.NodeadmNode) bool { return n.Enabled }) {
		return hostcare.ErrOff
	}
	return api.PutRunningOps(ctx, h.RunningOps())
}
