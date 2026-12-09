package hub

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/nodeadm"
)

// Maintenance mode (contract §20.1 "The HA page", §20.2): the Hub asks
// nodeadm, audits ha.maintenance (on / off, the outcome), shows each
// node's window on the HA page and audits ha.maintenance.expired once per
// window nodeadm ended on its own.

func TestHAMaintenance(t *testing.T) {
	nodes := []nodeadm.Node{serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true)}
	cf := newClusterFixture(t, nodes...)
	a, err := cf.h.HAMaintenance(context.Background(), admin, "n2", true, true)
	if err != nil || !a.On || a.Node != "n2" {
		t.Fatalf("on: %+v %v", a, err)
	}
	if _, err := cf.h.HAMaintenance(context.Background(), admin, "n2", false, false); err != nil {
		t.Fatalf("off: %v", err)
	}
	if c := cf.na.Calls(); !slices.Equal(c, []string{"maintenance:n2:on:confirm", "maintenance:n2:off"}) {
		t.Errorf("calls %v", c)
	}
	cf.audit.mu.Lock()
	es := slices.Clone(cf.audit.entries)
	cf.audit.mu.Unlock()
	if len(es) != 2 || es[0].Action != "ha.maintenance" || es[0].Target != "n2" || !strings.Contains(es[0].Detail, "on") ||
		!strings.Contains(es[0].Detail, "confirmed") || es[1].Action != "ha.maintenance" || !strings.Contains(es[1].Detail, "off") {
		t.Fatalf("audit %+v", es)
	}
	// nodeadm's refusal: its status and text, audited as an error.
	cf.na.refuse["maintenance:n3:on"] = &nodeadm.APIError{Status: 409, Kind: nodeadm.KindConfirmNeeded, Text: "maintenance on n3 leaves 2 servers working: one more failure meanwhile stops the cluster (confirm to go on)"}
	_, err = cf.h.HAMaintenance(context.Background(), admin, "n3", true, false)
	if errStatus(err) != 409 || !strings.Contains(err.Error(), "confirm to go on") {
		t.Fatalf("refused: %d %v", errStatus(err), err)
	}
	if a := cf.actions(); a[len(a)-1] != "ha.maintenance:refused" {
		t.Fatalf("audit %v", a)
	}
	// An unknown node never reaches nodeadm.
	if _, err := cf.h.HAMaintenance(context.Background(), admin, "n9", true, true); errStatus(err) != 404 {
		t.Fatalf("unknown: %v", err)
	}
	if _, err := cf.h.HAMaintenance(context.Background(), admin, "Bad!", true, true); errStatus(err) != 400 {
		t.Fatalf("invalid id: %v", err)
	}
	// Docker / Podman: HA needs Kubernetes.
	f := newFixture(t)
	if _, err := f.h.HAMaintenance(context.Background(), admin, "n2", true, true); errStatus(err) != http.StatusConflict {
		t.Fatalf("docker: %v", err)
	}
}

func TestHAMaintenanceExpiryAudited(t *testing.T) {
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true))
	snap := nodeadm.Snapshot{MaintenanceExpired: []nodeadm.MaintenanceEvent{{Seq: 1, Node: "n2", At: "2026-12-04T12:00:00Z"}}}
	cf.h.auditMaintenanceExpired(snap)
	cf.h.auditMaintenanceExpired(snap)
	if a := cf.actions(); !slices.Equal(a, []string{"ha.maintenance.expired:ok"}) {
		t.Fatalf("audit %v: want one expiry", a)
	}
	cf.audit.mu.Lock()
	e := cf.audit.entries[0]
	cf.audit.mu.Unlock()
	if e.Target != "n2" || !strings.Contains(e.Detail, "2026-12-04T12:00:00Z") || e.Actor != "hub" {
		t.Fatalf("entry %+v", e)
	}
	// A Hub restart keeps what it audited (state).
	cf.h.mu.RLock()
	seq := cf.h.st.MaintExpiredAudited
	cf.h.mu.RUnlock()
	if seq != 1 {
		t.Fatalf("audited seq %d", seq)
	}
	snap.MaintenanceExpired = append(snap.MaintenanceExpired, nodeadm.MaintenanceEvent{Seq: 2, Node: "n1", At: "2026-12-04T14:00:00Z"})
	cf.h.auditMaintenanceExpired(snap)
	if a := cf.actions(); !slices.Equal(a, []string{"ha.maintenance.expired:ok", "ha.maintenance.expired:ok"}) {
		t.Fatalf("audit %v", a)
	}
}

func TestHAViewShowsMaintenance(t *testing.T) {
	n2 := serverNode("n2", "10.215.0.2", true)
	n2.Maintenance = &nodeadm.Maintenance{Since: "2026-12-04T10:00:00Z", Until: "2026-12-04T12:00:00Z"}
	cf := newClusterFixture(t, serverNode("n1", "10.215.0.1", true), n2)
	v := &HAView{}
	snap, _ := cf.na.Cluster(context.Background())
	cf.h.haSnapshotView(v, snap)
	var got *nodeadm.Maintenance
	for _, n := range v.Nodes {
		if n.Name == "n2" {
			got = n.Maintenance
		} else if n.Maintenance != nil {
			t.Fatalf("%s shows maintenance", n.Name)
		}
	}
	if got == nil || got.Until != "2026-12-04T12:00:00Z" {
		t.Fatalf("n2's maintenance %+v", got)
	}
}

// HA follow-ups 4, item 1: nodeadm's answer cut (it moved off the node it
// put in maintenance, or its Lease changed hands: 503 standing by) is
// asked again of the nodeadm that answers now; the state it answers is
// the outcome. A refusal is never asked again.
func TestHAMaintenanceRetriesCutAnswer(t *testing.T) {
	old := maintenanceRetry
	maintenanceRetry = time.Millisecond
	t.Cleanup(func() { maintenanceRetry = old })
	nodes := []nodeadm.Node{serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true)}
	cf := newClusterFixture(t, nodes...)
	cf.na.failOnce["maintenance:n2:on:confirm"] = []error{
		fmt.Errorf("nodeadm: %w", io.ErrUnexpectedEOF),
		&nodeadm.APIError{Status: http.StatusServiceUnavailable, Text: "standing by"},
	}
	a, err := cf.h.HAMaintenance(context.Background(), admin, "n2", true, true)
	if err != nil || !a.On || a.Until == "" {
		t.Fatalf("on after a cut answer: %+v %v", a, err)
	}
	if c := cf.na.Calls(); !slices.Equal(c, []string{"maintenance:n2:on:confirm", "maintenance:n2:on:confirm", "maintenance:n2:on:confirm"}) {
		t.Fatalf("calls %v: want the cut answer and the standing-by one asked again", c)
	}
	if a := cf.actions(); a[len(a)-1] != "ha.maintenance:ok" {
		t.Fatalf("audit %v: one ha.maintenance with the outcome", a)
	}
	// nodeadm's own refusal: asked once.
	cf.na.refuse["maintenance:n3:on"] = &nodeadm.APIError{Status: 409, Kind: nodeadm.KindConfirmNeeded, Text: "confirm to go on"}
	before := len(cf.na.Calls())
	if _, err := cf.h.HAMaintenance(context.Background(), admin, "n3", true, false); errStatus(err) != 409 {
		t.Fatalf("refused: %v", err)
	}
	if n := len(cf.na.Calls()) - before; n != 1 {
		t.Fatalf("a refusal asked %d times (want once)", n)
	}
}

// TestHADBHold: the database-upgrade hold goes to nodeadm, audited
// ha.db_upgrade_hold (on with its end, off, a refusal as an error); a cut
// answer is asked again; Docker / Podman refuse (HA needs Kubernetes).
func TestHADBHold(t *testing.T) {
	nodes := []nodeadm.Node{serverNode("n1", "10.215.0.1", true), serverNode("n2", "10.215.0.2", true), serverNode("n3", "10.215.0.3", true)}
	cf := newClusterFixture(t, nodes...)
	maintenanceRetry = time.Millisecond
	defer func() { maintenanceRetry = 5 * time.Second }()
	cf.na.failOnce["dbhold:on"] = []error{io.ErrUnexpectedEOF}
	a, err := cf.h.HADBHold(context.Background(), admin, true)
	if err != nil || !a.On || a.Until == "" {
		t.Fatalf("on: %+v %v", a, err)
	}
	if _, err := cf.h.HADBHold(context.Background(), admin, false); err != nil {
		t.Fatalf("off: %v", err)
	}
	if c := cf.na.Calls(); !slices.Equal(c, []string{"dbhold:on", "dbhold:on", "dbhold:off"}) {
		t.Errorf("calls %v", c)
	}
	cf.na.refuse["dbhold:on"] = &nodeadm.APIError{Status: 409, Kind: nodeadm.KindRevocationPending, Text: "a revocation is under way ([n3]): revocation comes first — upgrade once it is done"}
	if _, err := cf.h.HADBHold(context.Background(), admin, true); errStatus(err) != 409 || !strings.Contains(err.Error(), "revocation comes first") {
		t.Fatalf("refused: %d %v", errStatus(err), err)
	}
	if c := cf.na.Calls(); len(c) != 4 {
		t.Errorf("a refusal was asked again: %v", c)
	}
	cf.audit.mu.Lock()
	es := slices.Clone(cf.audit.entries)
	cf.audit.mu.Unlock()
	var got []string
	for _, e := range es {
		if e.Action == "ha.db_upgrade_hold" {
			got = append(got, e.Detail)
		}
	}
	if len(got) != 3 || !strings.HasPrefix(got[0], "on, until ") || got[1] != "off" || !strings.HasPrefix(got[2], "on") {
		t.Fatalf("audit %q", got)
	}
	if a := cf.actions(); a[len(a)-1] != "ha.db_upgrade_hold:refused" {
		t.Fatalf("audit %v", a)
	}
	f := newFixture(t)
	if _, err := f.h.HADBHold(context.Background(), admin, true); errStatus(err) != http.StatusConflict {
		t.Fatalf("docker: %v", err)
	}
}
