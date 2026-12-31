package nodeadm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/jsonstrict"
)

// Host care's internal routes (contract §20.2, hub.control). The client
// is a hostcare.Nodeadm.

var _ hostcare.Nodeadm = (*Client)(nil)

// maxHostCare bounds GET /v1/hostcare's answer: every node's report (each
// up to 64 KiB) and the 100-entry window log.
const maxHostCare = maxSnapshot

// The wire shape of GET /v1/hostcare (§20.2).
type hcAnswerWire struct {
	V        int                                  `json:"v"`
	Settings jsonstrict.Nullable[json.RawMessage] `json:"settings"`
	Nodes    []hcNodeWire                         `json:"nodes"`
	Windows  []hcWindowWire                       `json:"windows"`
}

type hcNodeWire struct {
	Node       string                               `json:"node"`
	Enabled    bool                                 `json:"enabled"`
	ReportedAt jsonstrict.Nullable[time.Time]       `json:"reported_at"`
	Status     jsonstrict.Nullable[json.RawMessage] `json:"status"`
	Zone       jsonstrict.Nullable[string]          `json:"zone"`
	LastOff    jsonstrict.Nullable[hcOffWire]       `json:"last_off"`
}

type hcOffWire struct {
	Actor string    `json:"actor"`
	At    time.Time `json:"at"`
}

type hcWindowWire struct {
	Node  string                         `json:"node"`
	OnAt  time.Time                      `json:"on_at"`
	OffAt jsonstrict.Nullable[time.Time] `json:"off_at"`
	Why   string                         `json:"why"`
}

// HostCare is GET /v1/hostcare: the cluster's settings (decoded as §21.3
// strictly), every node (its report raw, for the reader) and the window
// log. Anything outside the contract fails the whole answer.
func (c *Client) HostCare(ctx context.Context) (hostcare.NodeadmAnswer, error) {
	var w hcAnswerWire
	if err := c.do(ctx, http.MethodGet, "/v1/hostcare", nil, &w, http.StatusOK, maxHostCare, callTimeout); err != nil {
		return hostcare.NodeadmAnswer{}, err
	}
	a, err := w.answer()
	if err != nil {
		return hostcare.NodeadmAnswer{}, fmt.Errorf("nodeadm's host care answer: %w", err)
	}
	return a, nil
}

func (w hcAnswerWire) answer() (hostcare.NodeadmAnswer, error) {
	if w.V != 1 {
		return hostcare.NodeadmAnswer{}, fmt.Errorf("version %d (1 is understood)", w.V)
	}
	a := hostcare.NodeadmAnswer{Nodes: make([]hostcare.NodeadmNode, 0, len(w.Nodes)), Windows: make([]hostcare.NodeadmWindow, 0, len(w.Windows))}
	if w.Settings.Valid {
		s, err := hostcare.DecodeSettings(w.Settings.V)
		if err != nil {
			return hostcare.NodeadmAnswer{}, fmt.Errorf("settings: %w", err)
		}
		a.Settings = &s
	}
	seen := map[string]bool{}
	for _, n := range w.Nodes {
		if !nodeName(n.Node) || seen[n.Node] {
			return hostcare.NodeadmAnswer{}, errors.New("a node name is invalid or repeated")
		}
		seen[n.Node] = true
		v := hostcare.NodeadmNode{Node: n.Node, Enabled: n.Enabled}
		if n.ReportedAt.Valid {
			at := n.ReportedAt.V.UTC()
			v.ReportedAt = &at
		}
		if n.Status.Valid {
			v.Status = []byte(n.Status.V)
		}
		if n.Zone.Valid {
			if !hostcare.ValidZone(n.Zone.V) {
				return hostcare.NodeadmAnswer{}, fmt.Errorf("node %s: invalid zone", n.Node)
			}
			z := n.Zone.V
			v.Zone = &z
		}
		if n.LastOff.Valid {
			if !hostcare.ValidActor(n.LastOff.V.Actor) {
				return hostcare.NodeadmAnswer{}, fmt.Errorf("node %s: invalid last off actor", n.Node)
			}
			v.LastOff = &hostcare.OffRecord{Actor: n.LastOff.V.Actor, At: n.LastOff.V.At.UTC()}
		}
		a.Nodes = append(a.Nodes, v)
	}
	for _, e := range w.Windows {
		if !nodeName(e.Node) || (e.Why != "window" && e.Why != "request") {
			return hostcare.NodeadmAnswer{}, errors.New("a window entry is invalid")
		}
		on := e.OnAt.UTC()
		v := hostcare.NodeadmWindow{Node: e.Node, WindowEntry: hostcare.WindowEntry{OnAt: &on, Why: e.Why}}
		if e.OffAt.Valid {
			off := e.OffAt.V.UTC()
			v.OffAt = &off
		}
		a.Windows = append(a.Windows, v)
	}
	return a, nil
}

// nodeName is nodeadm's node-name rule (its serverIDRe).
func nodeName(s string) bool {
	if len(s) == 0 || len(s) > 31 || s[0] < 'a' || s[0] > 'z' {
		return false
	}
	for _, r := range s {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
			return false
		}
	}
	return true
}

// PutHostCareSettings is PUT /v1/hostcare: the cluster's settings only.
func (c *Client) PutHostCareSettings(ctx context.Context, s hostcare.Settings) error {
	b, err := hostcare.EncodeSettings(s)
	if err != nil {
		return err
	}
	body := struct {
		Settings json.RawMessage `json:"settings"`
	}{b}
	return hcErr(c.do(ctx, http.MethodPut, "/v1/hostcare", body, nil, http.StatusNoContent, maxBody, callTimeout))
}

// HostCareOff is POST /v1/hostcare/off: node ("*": every node) off, never on.
func (c *Client) HostCareOff(ctx context.Context, node, actor string) error {
	body := struct {
		Node  string `json:"node"`
		Actor string `json:"actor"`
	}{node, actor}
	return hcErr(c.do(ctx, http.MethodPost, "/v1/hostcare/off", body, nil, http.StatusNoContent, maxBody, callTimeout))
}

// HostCareRequest is POST /v1/hostcare/requests: a reboot request nodeadm
// relays to node.
func (c *Client) HostCareRequest(ctx context.Context, node string, r hostcare.Request) error {
	b, err := hostcare.EncodeRequest(r)
	if err != nil {
		return err
	}
	body := struct {
		Node    string          `json:"node"`
		Request json.RawMessage `json:"request"`
	}{node, b}
	return hcErr(c.do(ctx, http.MethodPost, "/v1/hostcare/requests", body, nil, http.StatusNoContent, maxBody, callTimeout))
}

// PutRunningOps is PUT /v1/hostcare/running-ops: the Hub's running
// operations (§21.5).
func (c *Client) PutRunningOps(ctx context.Context, o hostcare.RunningOps) error {
	b, err := hostcare.EncodeRunningOps(o)
	if err != nil {
		return err
	}
	return hcErr(c.do(ctx, http.MethodPut, "/v1/hostcare/running-ops", json.RawMessage(b), nil, http.StatusNoContent, maxBody, callTimeout))
}

// kindErr is nodeadm's refusal with the host-care sentinel of its kind.
type kindErr struct {
	sentinel error
	api      *APIError
}

func (e *kindErr) Error() string   { return e.api.Error() }
func (e *kindErr) Unwrap() []error { return []error{e.sentinel, e.api} }

// hcErr adds the sentinel of a host-care refusal kind (§20.2).
func hcErr(err error) error {
	var ae *APIError
	if !errors.As(err, &ae) {
		return err
	}
	switch ae.Kind {
	case "hostcare_off":
		return &kindErr{hostcare.ErrOff, ae}
	case KindUnknownNode:
		return &kindErr{hostcare.ErrUnknownNode, ae}
	case "seq_not_newer":
		return &kindErr{hostcare.ErrSeqNotNewer, ae}
	}
	return err
}
