package hub

import (
	"context"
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
	a, err = api.Maintenance(c, id, on, confirm)
	if err != nil {
		return a, nodeadmErr(err)
	}
	return a, nil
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
