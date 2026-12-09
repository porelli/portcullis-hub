package hub

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/nodeadm"
	"github.com/portcullis/hub/internal/servers"
)

// Maintenance mode (contract §20.1 "The HA page", §20.2): a planned
// reboot of one node. nodeadm does the work (the quorum rules, a 2 h
// window, the cordon, the Postgres switchover, the drain, Longhorn's
// eviction when the copies can move; no fencing meanwhile) and ends the
// window on its own at its end. The Hub's part: the admin's request
// (fresh sign-in on the HA page; the CLI through the host socket), the
// audit ha.maintenance, and ha.maintenance.expired once per window
// nodeadm ended on its own.

// maintenanceWait bounds one call (nodeadm drains: up to its drain,
// switchover and eviction bounds).
const maintenanceWait = 16 * time.Minute

// HAMaintenance turns node id's maintenance on (confirm: going below 3
// working servers) or off, audited as ha.maintenance.
func (h *Hub) HAMaintenance(ctx context.Context, actor directory.Actor, id string, on, confirm bool) (a nodeadm.MaintenanceAnswer, err error) {
	if servers.ValidID(id) != nil {
		return a, statusErr(http.StatusBadRequest, "invalid node id")
	}
	if err := h.HAOn(); err != nil {
		return a, err
	}
	detail := "off"
	if on {
		detail = "on"
		if confirm {
			detail += ", confirmed below 3 servers"
		}
	}
	defer func() {
		d := detail
		if err == nil && on {
			d += ", until " + a.Until
			if a.Storage != "" {
				d += ", storage " + a.Storage
			}
			if a.Postgres != "" {
				d += ", postgres " + a.Postgres
			}
		}
		h.auditOp(actor, "ha.maintenance", id, clipRunes(d, 500), err)
	}()
	api, err := h.nodeadmAPI(ctx)
	if err != nil {
		return a, err
	}
	snap, err := h.clusterSnapshot(ctx, api)
	if err != nil {
		return a, nodeadmErr(err)
	}
	if snap.Node(id) == nil {
		return a, statusErr(http.StatusNotFound, "no node %s in the cluster", id)
	}
	c, cancel := context.WithTimeout(ctx, maintenanceWait)
	defer cancel()
	// HA follow-ups 4, item 1: an answer cut (nodeadm moving between
	// servers, its Lease changing hands) is asked again of the nodeadm that
	// answers now, within the same bound: nodeadm finishes an operation
	// its caller left and both directions are idempotent, so the retry's
	// answer is the state. A refusal (nodeadm's own answer) never is.
	for {
		a, err = api.Maintenance(c, id, on, confirm)
		if err == nil || !maintenanceRetryable(err) {
			break
		}
		log.Printf("ha: maintenance %s %s: nodeadm's answer was cut (%v): asking again in %s", id, detail, err, maintenanceRetry)
		select {
		case <-c.Done():
			return a, nodeadmErr(err)
		case <-time.After(maintenanceRetry):
		}
		if next, e := h.nodeadmAPI(c); e == nil {
			api = next
		}
	}
	if err != nil {
		return a, nodeadmErr(err)
	}
	return a, nil
}

// maintenanceRetry: between the tries of a maintenance call whose answer
// was cut. A variable: tests.
var maintenanceRetry = 5 * time.Second

// maintenanceRetryable: no answer from nodeadm (a transport error, an
// answer cut), or nodeadm standing by (503: not the Lease holder yet).
func maintenanceRetryable(err error) bool {
	var ae *nodeadm.APIError
	if errors.As(err, &ae) {
		return ae.Status == http.StatusServiceUnavailable
	}
	var se *StatusError
	return !errors.As(err, &se) && !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded)
}

// auditMaintenanceExpired audits each window nodeadm ended on its own
// once (by its Seq; the last audited one is kept in state).
func (h *Hub) auditMaintenanceExpired(snap nodeadm.Snapshot) {
	h.mu.RLock()
	last := h.st.MaintExpiredAudited
	h.mu.RUnlock()
	next := last
	for _, e := range snap.MaintenanceExpired {
		if e.Seq <= last {
			continue
		}
		h.auditOp(directory.Human("hub"), "ha.maintenance.expired", e.Node,
			fmt.Sprintf("the maintenance window ended on its own at %s: the node is fenced again if it fails", e.At), nil)
		log.Printf("ha: %s's maintenance window ended on its own at %s", e.Node, e.At)
		next = max(next, e.Seq)
	}
	if next != last {
		h.mu.Lock()
		h.st.MaintExpiredAudited = next
		h.saveLocked()
		h.mu.Unlock()
	}
}

// HADBHold takes (or renews) or releases nodeadm's database-upgrade hold
// (POST /v1/holds/db-upgrade): core's `./portcullis db upgrade` on an HA
// cluster holds nodeadm's op lock for the whole CloudNativePG major
// upgrade (Hub design 2026-12-08 §4.2, plan 4 part B). nodeadm refuses it
// while a revocation, a removal or a maintenance window is under way, and
// refuses node operations (but a revoke) while it holds. Audited
// ha.db_upgrade_hold. An answer cut is asked again (both directions are
// idempotent), a refusal never.
func (h *Hub) HADBHold(ctx context.Context, actor directory.Actor, on bool) (a nodeadm.DBHoldAnswer, err error) {
	if err := h.HAOn(); err != nil {
		return a, err
	}
	detail := "off"
	if on {
		detail = "on"
	}
	defer func() {
		d := detail
		if err == nil && on {
			d += ", until " + a.Until
		}
		h.auditOp(actor, "ha.db_upgrade_hold", "cluster", clipRunes(d, 500), err)
	}()
	api, err := h.nodeadmAPI(ctx)
	if err != nil {
		return a, err
	}
	c, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	for {
		a, err = api.DBHold(c, on)
		if err == nil || !maintenanceRetryable(err) {
			break
		}
		log.Printf("ha: database upgrade hold %s: nodeadm's answer was cut (%v): asking again in %s", detail, err, maintenanceRetry)
		select {
		case <-c.Done():
			return a, nodeadmErr(err)
		case <-time.After(maintenanceRetry):
		}
		if next, e := h.nodeadmAPI(c); e == nil {
			api = next
		}
	}
	if err != nil {
		return a, nodeadmErr(err)
	}
	return a, nil
}
