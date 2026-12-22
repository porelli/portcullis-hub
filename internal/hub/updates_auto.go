package hub

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// The maintenance window and the batch (contract §11.12; design
// 2026-12-09): every minute, inside Hub Settings → Updates' window (the
// Hub's local time, TZ), the instances whose update the window may run
// (UpdateView.Automatic: enabled, mode allows the kind, not paused, no
// database first, not the mail provider) are updated one at a time by one
// batch (op update_batch under _updates), each once per window and day.
// An administrator's "update all minors" is the same batch.

// updatesActor is the window's actor (audits, op records).
var updatesActor = directory.Actor{User: "hub", Via: "schedule"}

func hhmm(s string) int {
	h, _ := strconv.Atoi(s[:2])
	m, _ := strconv.Atoi(s[3:])
	return h*60 + m
}

// inWindow reports whether now (local) is inside s's window (it may cross
// midnight; the end is excluded).
func inWindow(s state.UpdateSettings, now time.Time) bool {
	s = s.Effective()
	if !hhmmRe.MatchString(s.WindowStart) || !hhmmRe.MatchString(s.WindowEnd) {
		return false
	}
	start, end, m := hhmm(s.WindowStart), hhmm(s.WindowEnd), now.Hour()*60+now.Minute()
	if start < end {
		return m >= start && m < end
	}
	return m >= start || m < end
}

// windowSlot names the window now is in: the date it started.
func windowSlot(s state.UpdateSettings, now time.Time) string {
	s = s.Effective()
	if hhmm(s.WindowStart) > hhmm(s.WindowEnd) && now.Hour()*60+now.Minute() < hhmm(s.WindowEnd) {
		return now.AddDate(0, 0, -1).Format("2006-01-02")
	}
	return now.Format("2006-01-02")
}

// RunAutoUpdates checks the window every `every` until ctx ends.
func (h *Hub) RunAutoUpdates(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		h.autoUpdatesTick(h.now().Local())
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// autoUpdatesTick starts the window's batch when now is inside it and an
// instance's update may run (none tried in this window yet). Returns the
// batch it started (nil: none).
func (h *Hub) autoUpdatesTick(now time.Time) *AsyncOp {
	set := h.UpdateSettingsOf()
	if !inWindow(set, now) {
		return nil
	}
	if r := h.LastOp(opKeyUpdates); r != nil && r.Running {
		return nil
	}
	slot := windowSlot(set, now)
	var ids []string
	for _, u := range h.Updates().Instances {
		// One being updated (by hand, say) is left to that update.
		if !u.Automatic || u.Failed != nil || u.Updating != nil {
			continue
		}
		if last, ok := h.autoTried.Load(u.Instance); ok && last.(string) == slot {
			continue
		}
		ids = append(ids, u.Instance)
	}
	if len(ids) == 0 {
		return nil
	}
	a, err := h.startUpdateBatch(ids, updatesActor, true)
	if err != nil {
		log.Printf("app updates: the window's run didn't start: %v", err)
		return nil
	}
	for _, id := range ids {
		h.autoTried.Store(id, slot)
	}
	return a
}

// StartUpdateBatch is "update all minors" (kind minor: every patch and
// minor update that can run now, enabled or not, not paused) or "update
// all, majors too" (kind major: every patch, minor and major update; the
// browser only — no AI tool starts it).
func (h *Hub) StartUpdateBatch(kind string, actor directory.Actor) (*AsyncOp, error) {
	if kind != string(templates.ChangeMinor) && kind != string(templates.ChangeMajor) {
		return nil, statusErr(400, "kind %q: only minor (every patch and minor update) or major (majors too) is offered", clip(kind, 20))
	}
	limit := templates.Change(kind).Rank()
	var ids []string
	for _, u := range h.Updates().Instances {
		if u.Status == UpdateAvailable && u.Failed == nil && u.Updating == nil && templates.Change(u.Kind).Rank() <= limit {
			ids = append(ids, u.Instance)
		}
	}
	if len(ids) == 0 {
		if kind == string(templates.ChangeMajor) {
			return nil, statusErr(409, "no update to apply")
		}
		return nil, statusErr(409, "no patch or minor update to apply")
	}
	return h.startUpdateBatch(ids, actor, false)
}

func batchStepKey(id string) string { return "instance:" + id }

// appOutcome is a batch's outcome for an app whose own operation ended
// with err (not nil): OutcomeStopped when it was stopped (its own Stop,
// or a Hub stop), else OutcomeFailed.
func appOutcome(err error) string {
	if isStopErr(err) {
		return OutcomeStopped
	}
	return OutcomeFailed
}

// appChanges are an app's changes for its batch step (Progress.Updated),
// their refs redacted with the app's own secrets: the batch's record is
// written under its own key, whose redaction set isn't the app's.
func appChanges(redact func(string) string, changes []UpdateChange) []UpdateChange {
	out := make([]UpdateChange, len(changes))
	for i, c := range changes {
		c.From, c.To, c.Advisories = redact(c.From), redact(c.To), slices.Clone(c.Advisories)
		out[i] = c
	}
	return out
}

func (h *Hub) startUpdateBatch(ids []string, actor directory.Actor, auto bool) (*AsyncOp, error) {
	steps := make([]Step, 0, len(ids))
	for _, id := range ids {
		steps = append(steps, Step{Key: batchStepKey(id), Label: "Updating " + id})
	}
	return h.startAsync(opKeyUpdates, OpUpdateBatch, actor, steps, func(ctx context.Context, ready func()) (map[string]string, []string, error) {
		ready()
		p := progressFrom(ctx)
		var updated, failed, skipped []string
		var warnings []string
		for i, id := range ids {
			key := batchStepKey(id)
			if ctx.Err() != nil {
				for _, rest := range ids[i:] {
					p.Outcome(batchStepKey(rest), OutcomeNotStarted, "not started: the batch was stopped")
				}
				return map[string]string{"updated": strings.Join(updated, ","), "failed": strings.Join(failed, ","), "skipped": strings.Join(skipped, ",")}, warnings, ErrStopped
			}
			p.Start(key)
			pv, err := h.UpdatePreviewOf(id)
			if err == nil && len(pv.Refusals) > 0 {
				err = statusErr(http.StatusConflict, "%s", strings.Join(pv.Refusals, "; "))
			}
			if err == nil && auto && !pv.Automatic {
				err = statusErr(http.StatusConflict, "the window no longer runs it")
			}
			if err != nil {
				skipped = append(skipped, id)
				p.Outcome(key, OutcomeSkipped, "skipped: "+clipRunes(h.RedactErr(id, err), 200))
				p.Done(key)
				continue
			}
			req := UpdateRequest{PlanHash: pv.PlanHash, Auto: auto}
			_, _, err = h.runOpSyncAccepted(id, OpUpdate, actor, updateSteps(pv.Enabled), func(opID string) { p.Link(key, opID) }, func(octx context.Context, oready func()) (map[string]string, []string, error) {
				return h.runUpdate(octx, id, req, actor, oready)
			})
			var busy ErrBusy
			if errors.As(err, &busy) {
				// Another operation (an update started by hand, a backup)
				// holds the app: nothing was changed, so it isn't a failure.
				skipped = append(skipped, id)
				p.Outcome(key, OutcomeSkipped, "skipped: another operation on "+id+" was running (its own result is on the app's page)")
				p.Done(key)
				continue
			}
			if err != nil {
				failed = append(failed, id)
				msg := clipRunes(h.RedactErr(id, err), 200)
				p.Outcome(key, appOutcome(err), "failed: "+msg)
				warnings = append(warnings, fmt.Sprintf("%s: %s", id, msg))
			} else {
				updated = append(updated, id)
				p.Updated(key, "updated ("+pv.Kind+")", appChanges(h.secretRedactor(id), pv.Changes))
			}
			p.Done(key)
		}
		return map[string]string{"updated": strings.Join(updated, ","), "failed": strings.Join(failed, ","), "skipped": strings.Join(skipped, ",")}, warnings, nil
	})
}

// StopUpdateBatch stops the running batch after the instance it updates
// (expectedOpID: that one only): 404 none recorded, 409 not running or
// another op. Each instance's update is stopped on its own record.
// Audited update_batch.stop.
func (h *Hub) StopUpdateBatch(actor directory.Actor, expectedOpID string) (*OpRecord, error) {
	rec := h.LastOp(opKeyUpdates)
	var err error
	var stopping *OpRecord
	switch {
	case rec == nil:
		err = statusErr(http.StatusNotFound, "no update batch was recorded")
	case expectedOpID != "" && rec.OpID != expectedOpID:
		err = ErrOpChanged
	default:
		stopping, err = h.cancelOpRecord(opKeyUpdates, actor, expectedOpID)
	}
	h.auditOp(actor, "update_batch.stop", "updates", "", err)
	if err != nil {
		return rec, err
	}
	return stopping, nil
}
