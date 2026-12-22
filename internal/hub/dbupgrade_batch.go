package hub

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/doctor"
)

// "Upgrade all databases" (the Updates tab, contract §13.19): every app
// whose database major waits on its own upgrade, one after another, each
// its own db_upgrade op (the same preflight, whole-instance backup, data
// check and rollback as the Database card's). One confirmation names them
// all: the batch plan hash (every app's own plan hash) and the typed line.
// The browser only, with a fresh sign-in: no AI tool starts it. The first
// failure stops the rest. The batch is op db_upgrade_batch under the
// update batch's key, so it never runs alongside an update batch or the
// maintenance window, and Stop is the update batch's.

// OpDBUpgradeBatch is the batch's op name.
const OpDBUpgradeBatch = "db_upgrade_batch"

// DBBatchItem is one app of the batch preview.
type DBBatchItem struct {
	Instance string                  `json:"instance"`
	Services []dbupgrade.ServicePlan `json:"services"`
	PlanHash string                  `json:"plan_hash"`
	// Refusals: why it can't run now (it is left out of the batch).
	Refusals []string `json:"refusals"`
}

// DBBatchPreview is GET /api/updates/db-upgrades.
type DBBatchPreview struct {
	Items []DBBatchItem `json:"items"`
	// PlanHash covers every item that would run (empty: none can).
	PlanHash string `json:"plan_hash"`
	Typed    string `json:"typed"`
}

// DBBatchRequest is the start's body.
type DBBatchRequest struct {
	PlanHash string
	Typed    string
}

func dbBatchStepKey(id string) string { return "database:" + id }

func dbBatchTyped(n int) string {
	if n == 1 {
		return "upgrade the database of 1 app"
	}
	return fmt.Sprintf("upgrade the databases of %d apps", n)
}

// DBUpgradeBatchPreview lists every app with a database upgrade waiting
// (the Updates tab's pending and kept rows), sorted by id, each with its
// own preview's plan hash and refusals.
func (h *Hub) DBUpgradeBatchPreview() *DBBatchPreview {
	h.mu.RLock()
	seen := map[string]bool{}
	var ids []string
	for _, d := range h.doctorDatabasesLocked() {
		if (d.Kind == doctor.KindDBUpgradePending || d.Kind == doctor.KindDBUpgradeKept) && !seen[d.Instance] {
			seen[d.Instance] = true
			ids = append(ids, d.Instance)
		}
	}
	h.mu.RUnlock()
	sort.Strings(ids)
	out := &DBBatchPreview{Items: []DBBatchItem{}}
	var runnable []string
	for _, id := range ids {
		p, err := h.DBUpgradePreview(id)
		if err != nil {
			out.Items = append(out.Items, DBBatchItem{Instance: id, Services: []dbupgrade.ServicePlan{}, Refusals: []string{clipRunes(h.RedactErr(id, err), 200)}})
			continue
		}
		out.Items = append(out.Items, DBBatchItem{Instance: id, Services: p.Services, PlanHash: p.PlanHash, Refusals: p.Refusals})
		if len(p.Refusals) == 0 {
			runnable = append(runnable, id+" "+p.PlanHash)
		}
	}
	if len(runnable) > 0 {
		sum := sha256.Sum256([]byte(strings.Join(runnable, "\n")))
		out.PlanHash = hex.EncodeToString(sum[:])
		out.Typed = dbBatchTyped(len(runnable))
	}
	return out
}

// CheckDBUpgradeBatch is what the start would refuse (read only): the
// preview changed, the typed line, nothing to run, a batch running.
func (h *Hub) CheckDBUpgradeBatch(req DBBatchRequest) error {
	_, err := h.checkDBBatch(req)
	return err
}

func (h *Hub) checkDBBatch(req DBBatchRequest) ([]DBBatchItem, error) {
	if r := h.LastOp(opKeyUpdates); r != nil && r.Running {
		return nil, statusErr(http.StatusConflict, "an update batch is running: wait for it, or stop it")
	}
	p := h.DBUpgradeBatchPreview()
	switch {
	case p.PlanHash == "":
		return nil, statusErr(http.StatusConflict, "no database upgrade can run now")
	case req.PlanHash != p.PlanHash:
		return nil, statusErr(http.StatusConflict, "the database upgrades changed since the preview: preview them again")
	case strings.TrimSpace(req.Typed) != p.Typed:
		return nil, statusErr(http.StatusBadRequest, "type exactly %q to confirm", p.Typed)
	}
	var run []DBBatchItem
	for _, it := range p.Items {
		if len(it.Refusals) == 0 {
			run = append(run, it)
		}
	}
	return run, nil
}

// dbChanges is what an upgraded app's batch step lists (Step.Changes):
// one ChangeDatabase per upgraded service, its old and new image.
func dbChanges(plan dbupgrade.Plan) []UpdateChange {
	out := make([]UpdateChange, 0, len(plan.Services))
	for _, s := range plan.Services {
		out = append(out, UpdateChange{Service: s.Service, Change: ChangeDatabase, From: s.FromImage, To: s.ToImage})
	}
	return out
}

// StartDBUpgradeBatch starts the batch (202): each app's upgrade with the
// plan confirmed for it (a plan changed meanwhile fails that app's
// upgrade before anything is touched, and stops the batch).
func (h *Hub) StartDBUpgradeBatch(req DBBatchRequest, actor directory.Actor) (*AsyncOp, error) {
	items, err := h.checkDBBatch(req)
	if err != nil {
		return nil, err
	}
	steps := make([]Step, 0, len(items))
	for _, it := range items {
		steps = append(steps, Step{Key: dbBatchStepKey(it.Instance), Label: "Upgrading the database of " + it.Instance})
	}
	return h.startAsync(opKeyUpdates, OpDBUpgradeBatch, actor, steps, func(ctx context.Context, ready func()) (map[string]string, []string, error) {
		ready()
		p := progressFrom(ctx)
		var upgraded, failed, skipped []string
		var warnings []string
		result := func() map[string]string {
			return map[string]string{"upgraded": strings.Join(upgraded, ","), "failed": strings.Join(failed, ","), "skipped": strings.Join(skipped, ",")}
		}
		notStarted := func(rest []DBBatchItem, why string) {
			for _, r := range rest {
				p.Outcome(dbBatchStepKey(r.Instance), OutcomeNotStarted, "not started: "+why)
			}
		}
		for i, it := range items {
			id, key := it.Instance, dbBatchStepKey(it.Instance)
			if ctx.Err() != nil {
				notStarted(items[i:], "the batch was stopped")
				return result(), warnings, ErrStopped
			}
			p.Start(key)
			h.mu.RLock()
			plan, _, _ := h.dbPlanLocked(id)
			h.mu.RUnlock()
			// The typed line is the app's own (the batch's confirmation
			// named it); the plan hash is the one confirmed.
			dreq := DBUpgradeRequest{PlanHash: it.PlanHash, Typed: plan.Typed(), Backup: ScopeInstance}
			err := h.CheckDBUpgrade(id, dreq)
			if err == nil {
				_, _, err = h.runOpSyncAccepted(id, OpDBUpgrade, actor, dbPlanSteps(plan), func(opID string) { p.Link(key, opID) }, func(octx context.Context, oready func()) (map[string]string, []string, error) {
					return h.runDBUpgrade(octx, id, dreq, actor, oready)
				})
			}
			var busy ErrBusy
			switch {
			case err == nil:
				upgraded = append(upgraded, id)
				p.Updated(key, "upgraded", appChanges(h.secretRedactor(id), dbChanges(plan)))
				p.Done(key)
				continue
			case errors.As(err, &busy):
				// Nothing was changed: not a failure.
				skipped = append(skipped, id)
				p.Outcome(key, OutcomeSkipped, "skipped: another operation on "+id+" was running (its own result is on the app's page)")
				p.Done(key)
				continue
			}
			failed = append(failed, id)
			msg := clipRunes(h.RedactErr(id, err), 200)
			p.Outcome(key, appOutcome(err), "failed: "+msg)
			warnings = append(warnings, fmt.Sprintf("%s: %s", id, msg))
			p.Done(key)
			notStarted(items[i+1:], "an earlier upgrade failed")
			return result(), warnings, nil
		}
		return result(), warnings, nil
	})
}
