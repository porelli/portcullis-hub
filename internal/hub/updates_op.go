package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// The app update operation (contract §11.7 "update", §11.12; design
// 2026-12-09): preflight → pull (the target's images, the app still up)
// → backup (cold: the app stops and stays down; never skipped) → switch
// (the held version dropped, the record set to the target) → start →
// healthy → verify (every service ready, the template's updated hooks) →
// finalize (the commit: the old snapshot removed). A failure or a Stop
// from the backup on puts the held version and the record back, refills
// the volumes from the backup once the switch happened, and starts the
// app on its old pins if it ran; a failure also pauses its automatic
// updates (state.yaml update_failed). A marker <data>/updates/<id>.json
// makes a Hub crash mid-way recoverable (RecoverUpdates).

// The operations and the backup reason.
const (
	OpUpdate      = "update"
	OpUpdateBatch = "update_batch"
	BackupUpdate  = "update"
	// opKeyUpdates is the batch's op record key.
	opKeyUpdates = "_updates"
)

// Step keys (§11.7 "Steps per operation"; preflight, pull, backup,
// start, healthy, verify and finalize are the database upgrade's).
const (
	StepSwitch = "switch"
	UndoHold   = UndoPrefix + "hold"
)

// updateHealthWait bounds the update's strict health check.
var updateHealthWait = 10 * time.Minute

// UpdateRequest is the start's body (POST, the MCP's, the window's).
// There is no field to skip the backup.
type UpdateRequest struct {
	PlanHash string
	ViaAI    bool
	// Auto: the window's run (audited auto=true).
	Auto bool
}

func updateSteps(running bool) []Step {
	return []Step{
		{Key: StepPreflight, Label: "Checking that the update can run"},
		{Key: StepPull, Label: "Downloading the new images"},
		{Key: StepBackup, Label: "Stopping the app and backing it up"},
		{Key: StepSwitch, Label: "Switching to the new template version"},
		{Key: StepStart, Label: "Starting the app on the new version"},
		{Key: StepHealthy, Label: "Waiting for the app to be healthy"},
		{Key: StepDBVerify, Label: "Checking the app (its health and the template's checks)"},
		{Key: StepFinalize, Label: "Finishing"},
	}
}

// updateMarker is <data>/updates/<id>.json.
type updateMarker struct {
	OpID         string                       `json:"op_id"`
	Archive      string                       `json:"archive"`
	Kept         state.KeptTemplate           `json:"kept"`
	Prior        state.Revision               `json:"prior"`
	Target       state.Revision               `json:"target"`
	DataVersions map[string]state.DataVersion `json:"data_versions,omitempty"`
	Running      bool                         `json:"running"`
	// Step: stopped (backed up, nothing switched) | switched | finalizing.
	Step string `json:"step"`
}

func (h *Hub) updateMarkerDir() string { return filepath.Join(h.cfg.DataDir, "updates") }

func (h *Hub) updateMarkerPath(id string) string {
	return filepath.Join(h.updateMarkerDir(), id+".json")
}

func (h *Hub) writeUpdateMarker(id string, m *updateMarker) error {
	if err := fsutil.MkdirAll(h.updateMarkerDir(), 0700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	return fsutil.WriteFileAtomic(h.updateMarkerPath(id), append(b, '\n'), 0600)
}

func (h *Hub) readUpdateMarker(id string) (*updateMarker, error) {
	b, err := os.ReadFile(h.updateMarkerPath(id))
	if err != nil {
		return nil, err
	}
	var m updateMarker
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	return &m, nil
}

func (h *Hub) removeUpdateMarker(id string) {
	if err := fsutil.Remove(h.updateMarkerPath(id)); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("instance %s: removing its update marker: %v", id, err)
	}
}

// CheckUpdate answers what a start would refuse before anything runs.
func (h *Hub) CheckUpdate(id string, req UpdateRequest) error {
	pv, err := h.UpdatePreviewOf(id)
	if err != nil {
		return err
	}
	return checkUpdateRequest(pv, req)
}

func checkUpdateRequest(pv *UpdatePreview, req UpdateRequest) error {
	if len(pv.Refusals) > 0 {
		return statusErr(409, "%s", strings.Join(pv.Refusals, "; "))
	}
	if req.PlanHash == "" || req.PlanHash != pv.PlanHash {
		return statusErr(409, "the update changed since the preview: preview it again")
	}
	return nil
}

// StartUpdate starts the op (202): admins only (the callers check).
func (h *Hub) StartUpdate(id string, req UpdateRequest, actor directory.Actor) (*AsyncOp, error) {
	if err := h.CheckUpdate(id, req); err != nil {
		return nil, err
	}
	h.mu.RLock()
	enabled := h.st.IsEnabled(id)
	h.mu.RUnlock()
	return h.startAsync(id, OpUpdate, actor, updateSteps(enabled), func(ctx context.Context, ready func()) (map[string]string, []string, error) {
		return h.runUpdate(ctx, id, req, actor, ready)
	})
}

// updateAuditDetail is instance.update's detail.
func updateAuditDetail(kind string, prior, target state.Revision, archive string, req UpdateRequest) string {
	d := fmt.Sprintf("kind=%s from=%s to=%s", kind, short(prior.Commit), short(target.Commit))
	if archive != "" {
		d += " backup=" + archive
	}
	if req.Auto {
		d += " auto=true"
	}
	if req.ViaAI {
		d += " via=ai"
	}
	return d
}

// runUpdate is the op (its lock held from the preflight on).
func (h *Hub) runUpdate(ctx context.Context, id string, req UpdateRequest, actor directory.Actor, ready func()) (result map[string]string, warnings []string, err error) {
	detail := ""
	defer func() {
		h.auditOp(actor, "instance.update", id, detail, err)
	}()
	// Runs after the lock is released (a delivery skips a busy instance).
	redeliver := func() {}
	defer func() { redeliver() }()
	unlock, err := h.lockApp(id)
	if err != nil {
		return nil, nil, h.busyErr(id, err)
	}
	defer unlock()
	defer h.lifecycleAILock(id)()
	if err := h.pending(id); err != nil {
		return nil, nil, err
	}
	if err := h.holdGate(id); err != nil {
		return nil, nil, err
	}
	pv, err := h.UpdatePreviewOf(id)
	if err != nil {
		return nil, nil, err
	}
	if err := checkUpdateRequest(pv, req); err != nil {
		return nil, nil, err
	}
	if h.noEngine() {
		return nil, nil, statusErr(503, "Docker is not available: cannot update %s", id)
	}
	h.mu.RLock()
	target := h.updateTargetLocked(id)
	var tv templates.Template
	if target != nil {
		tv = *target
	}
	kept := h.st.KeptTemplates[id]
	prior := h.st.Revisions[id]
	dv := maps.Clone(h.st.DataVersions[id])
	src, isGit := h.gitSourceLocked(prior.Source)
	h.mu.RUnlock()
	if target == nil || !isGit {
		return nil, nil, statusErr(409, "%s has no update to apply", id)
	}
	head := gitHead(src.Path)
	tree := gitTree(src.Path, head, tv.TemplateID)
	if head == "" || tree == "" {
		return nil, nil, statusErr(503, "the template source %s can't be read: nothing was updated", prior.Source)
	}
	next := state.Revision{Template: tv.TemplateID, Source: prior.Source, Commit: head, Tree: tree, Images: templates.ServiceImages(tv.ReadCompose())}
	detail = updateAuditDetail(pv.Kind, prior, next, "", req)
	p := progressFrom(ctx)
	ready()
	p.Start(StepPreflight)
	p.Detail(StepPreflight, fmt.Sprintf("%s update: %s → %s", pv.Kind, short(prior.Commit), short(head)))
	p.Done(StepPreflight)

	p.Start(StepPull)
	refs := h.pullRefs(ctx, &tv)
	slices.Sort(refs)
	refs = slices.Compact(refs)
	// Bounded by the op alone (a 1 GB image can take many minutes; a
	// Stop cancels it), the bytes in the step's detail.
	if ref, err := h.pullOpImages(ctx, p, StepPull, id, refs); err != nil {
		if ctx.Err() != nil {
			return nil, nil, h.settleOp(id, OpUpdate, p, ctx.Err())
		}
		if ref == "" {
			return nil, nil, err // refused before any pull
		}
		return nil, nil, statusErr(503, "image %s: %v — nothing was updated", ref, err)
	}
	p.Done(StepPull)
	if ctx.Err() != nil {
		return nil, nil, h.settleOp(id, OpUpdate, p, ctx.Err())
	}

	// The backup: the app stops here and stays down.
	running, err := h.projectRunning(ctx, id)
	if err != nil {
		return nil, nil, statusErr(503, "cannot check whether %s runs: %v", id, err)
	}
	p.Before(beforeRunning, strconv.FormatBool(running))
	p.Start(StepBackup)
	entry, err := h.backupCtx(ctx, id, BackupUpdate, true)
	if err != nil {
		if ctx.Err() != nil {
			return nil, nil, h.settleOp(id, OpUpdate, p, ctx.Err())
		}
		if running {
			if serr := h.startAgainID(id); serr != nil {
				return nil, nil, fmt.Errorf("the backup failed — nothing was updated: %v — and starting %s again failed: %v", err, id, serr)
			}
		}
		return nil, nil, fmt.Errorf("the backup failed — nothing was updated: %w", err)
	}
	p.Detail(StepBackup, entry.Archive)
	p.Before("archive", entry.Archive)
	p.Done(StepBackup)
	detail = updateAuditDetail(pv.Kind, prior, next, entry.Archive, req)
	m := &updateMarker{OpID: p.snapshot().OpID, Archive: entry.Archive, Kept: kept, Prior: prior, Target: next, DataVersions: dv, Running: running, Step: "stopped"}
	if err := h.writeUpdateMarker(id, m); err != nil {
		if running {
			_ = h.startAgainID(id)
		}
		return nil, nil, statusErr(500, "recording the update failed — nothing was updated: %v", err)
	}
	// From here on, any failure or Stop rolls back (marker-driven).
	fail := func(step string, cause error) (map[string]string, []string, error) {
		if isStopErr(cause) || ctx.Err() != nil {
			return nil, nil, h.settleOp(id, OpUpdate, p, ctx.Err())
		}
		p.Fail(step, cause)
		rerr := h.rollbackUpdate(id, p, "the update failed at "+step)
		h.recordUpdateFailure(id, state.UpdateFailure{At: h.now().UTC(), Error: clipRunes(h.RedactErr(id, cause), 300), Archive: entry.Archive, Target: next.Commit, OpID: m.OpID})
		if rerr != nil {
			err := fmt.Errorf("%s: %v — and the rollback failed: %v (restore backup %s)", step, cause, rerr, entry.Archive)
			return nil, nil, &OpError{Record: h.opRecordOf(id, OpUpdate, err, false), Err: err}
		}
		err := fmt.Errorf("%s: %v — rolled back: it runs its previous version, backup %s kept; its automatic updates are paused", step, cause, entry.Archive)
		p.RolledBack()
		return map[string]string{"archive": entry.Archive, "result": "rolled_back"}, nil, &OpError{Record: h.opRecordOf(id, OpUpdate, err, true), Err: err}
	}

	p.Start(StepSwitch)
	h.mu.Lock()
	cur := h.updateTargetLocked(id)
	if cur == nil || h.updatePlanHashLocked(id, cur) != req.PlanHash {
		h.mu.Unlock()
		return fail(StepSwitch, errors.New("the template changed during the update: preview it again"))
	}
	gens := h.deliveryGensLocked()
	h.dropKeptLocked(id)
	h.st.Revisions[id] = next
	h.rebuildLocked()
	h.refreshPublishedLocked()
	h.saveLocked()
	h.mu.Unlock()
	m.Step = "switched"
	_ = h.writeUpdateMarker(id, m)
	h.writePolicyLogged()
	// The data files, claims, headers and hooks follow the version it
	// runs (as a sync's did before app updates), once the lock is free.
	redeliver = func() { h.redeliverChanged(gens) }
	p.Done(StepSwitch)
	if ctx.Err() != nil {
		return fail(StepSwitch, ctx.Err())
	}

	if running {
		p.Start(StepStart)
		h.mu.RLock()
		live := h.findLocked(id)
		var lv templates.Template
		if live != nil {
			lv = *live
		}
		h.mu.RUnlock()
		if live == nil {
			return fail(StepStart, errors.New("its new template version doesn't load"))
		}
		if err := h.composeUp(ctx, &lv); err != nil {
			return fail(StepStart, err)
		}
		p.Done(StepStart)
		if !p.Has(StepHealthy) || stepState(p.snapshot(), StepHealthy) != StepDone {
			p.Done(StepHealthy)
		}
		p.Start(StepDBVerify)
		if err := h.verifyUpdate(ctx, &lv, p); err != nil {
			return fail(StepDBVerify, err)
		}
		p.Done(StepDBVerify)
	} else {
		for _, k := range []string{StepStart, StepHealthy, StepDBVerify} {
			p.Detail(k, "skipped: the app wasn't running")
			p.Done(k)
		}
	}
	// The commit: no Stop from here on.
	if !p.CloseStop() {
		return fail(StepFinalize, context.Canceled)
	}
	p.Start(StepFinalize)
	m.Step = "finalizing"
	_ = h.writeUpdateMarker(id, m)
	h.finalizeUpdate(id)
	p.Done(StepFinalize)
	detail += " result=ok"
	log.Printf("instance %s: updated (%s, %s → %s), backup %s", id, pv.Kind, short(prior.Commit), short(next.Commit), entry.Archive)
	return map[string]string{"archive": entry.Archive, "result": "ok", "kind": pv.Kind, "from": prior.Commit, "to": next.Commit}, warnings, nil
}

// startAgainID starts id again with its current view.
func (h *Hub) startAgainID(id string) error {
	h.mu.RLock()
	v := h.findLocked(id)
	var c templates.Template
	if v != nil {
		c = *v
	}
	h.mu.RUnlock()
	if v == nil {
		return errors.New("its template can't be resolved")
	}
	return h.startAgain(&c)
}

// verifyUpdate is the strict check: every service the project renders
// ready (healthy, or running without a healthcheck; a one-shot exited 0)
// within updateHealthWait — a failed job fails at once —, then every
// hook with when: [updated] exits 0.
func (h *Hub) verifyUpdate(ctx context.Context, t *templates.Template, p *Progress) error {
	begin := time.Now()
	services := h.renderedServices(ctx, t)
	for {
		n, m, others, failedJobs, err := h.countContainers(ctx, t, services, containerReady)
		if err == nil {
			if len(failedJobs) > 0 {
				return fmt.Errorf("job %s failed", strings.Join(failedJobs, ", "))
			}
			p.Percent(StepDBVerify, percentOf(n, m)/2, fmt.Sprintf("ready: %d of %d", n, m))
			if n == m {
				break
			}
		}
		if cerr := ctx.Err(); cerr != nil {
			return cerr
		}
		if time.Since(begin) >= updateHealthWait {
			if err != nil {
				return fmt.Errorf("its health can't be read after %s: %v", updateHealthWait, err)
			}
			return fmt.Errorf("not healthy after %s: %s", updateHealthWait, strings.Join(others, ", "))
		}
		if err := h.sleep(ctx, aiReadyPoll); err != nil {
			return err
		}
	}
	for _, hk := range t.Manifest.Hooks {
		if !slices.Contains(hk.When, templates.HookUpdated) {
			continue
		}
		p.Detail(StepDBVerify, "hook "+hk.Name)
		u := h.runHook(ctx, t, hk, settings.HookInput{})
		if u.Error != "" {
			return fmt.Errorf("hook %s: %s", hk.Name, u.Error)
		}
		if u.Skipped != "" {
			return fmt.Errorf("hook %s didn't run: %s", hk.Name, u.Skipped)
		}
	}
	return nil
}

// finalizeUpdate removes the old snapshot and the marker, and ends a
// failure's pause (an update by hand that worked).
func (h *Hub) finalizeUpdate(id string) {
	h.removeKeptDir(id)
	h.mu.Lock()
	delete(h.st.UpdateFailed, id)
	h.saveLocked()
	h.mu.Unlock()
	h.removeUpdateMarker(id)
}

// recordUpdateFailure pauses id's automatic updates.
func (h *Hub) recordUpdateFailure(id string, f state.UpdateFailure) {
	h.mu.Lock()
	if h.findLocked(id) != nil {
		h.st.UpdateFailed[id] = f
		h.saveLocked()
	}
	h.mu.Unlock()
}

// rollbackUpdate puts id back as before its update, from its marker
// (failure, Stop and recovery): the project down; once the switch
// happened, the held version, the record and the data versions back and
// every volume refilled from the backup; the app started on its old pins
// if it ran.
func (h *Hub) rollbackUpdate(id string, p *Progress, why string) error {
	m, err := h.readUpdateMarker(id)
	if err != nil {
		return fmt.Errorf("its marker: %w", err)
	}
	ctx := context.Background()
	if err := h.rtOf(id).DownByName(ctx, projectName(id)); err != nil {
		return fmt.Errorf("taking %s down: %w", id, err)
	}
	if m.Step != "stopped" {
		p.AddStep(UndoHold, "Putting the previous template version back")
		p.Start(UndoHold)
		h.mu.Lock()
		h.st.KeptTemplates[id] = m.Kept
		h.st.Revisions[id] = m.Prior
		if len(m.DataVersions) > 0 {
			h.st.DataVersions[id] = maps.Clone(m.DataVersions)
		} else {
			delete(h.st.DataVersions, id)
		}
		h.saveLocked()
		h.mu.Unlock()
		h.Discover()
		h.writePolicyLogged()
		p.Done(UndoHold)
		p.AddStep(UndoRestoreDB, "Restoring the app's data from the backup")
		p.Start(UndoRestoreDB)
		if err := h.refillFromBackup(ctx, id, m.Archive); err != nil {
			p.Fail(UndoRestoreDB, err)
			return fmt.Errorf("restoring the data from backup %s: %w", m.Archive, err)
		}
		p.Done(UndoRestoreDB)
	}
	if m.Running {
		p.AddStep(UndoStartOld, "Starting the app on its previous version")
		p.Start(UndoStartOld)
		if err := h.startAgainID(id); err != nil {
			p.Fail(UndoStartOld, err)
			h.removeUpdateMarker(id)
			return fmt.Errorf("its data and version are back, but starting %s failed: %w", id, err)
		}
		p.Done(UndoStartOld)
	}
	h.removeUpdateMarker(id)
	log.Printf("instance %s: update rolled back (%s); backup %s kept", id, why, m.Archive)
	return nil
}

// refillFromBackup refills every volume archive holds (an update's own
// backup of id) into id's volumes.
func (h *Hub) refillFromBackup(ctx context.Context, id, archive string) error {
	if mm := archiveRe.FindStringSubmatch(archive); mm == nil || mm[1] != id {
		return fmt.Errorf("archive %q isn't one of %s's", archive, id)
	}
	man, err := readManifest(filepath.Join(h.backupsDir(), filepath.FromSlash(archive)))
	if err != nil {
		return err
	}
	if man.Instance != id || man.Reason != BackupUpdate {
		return fmt.Errorf("archive %s is not %s's update backup", archive, id)
	}
	keep := map[string]bool{}
	for k := range man.Volumes {
		keep[k] = true
	}
	if len(keep) == 0 {
		return nil
	}
	dir, tars, err := h.stageDBVolumes(ctx, archive, keep, nil)
	if dir != "" {
		defer fsutil.RemoveAll(dir)
	}
	if err != nil {
		return err
	}
	vols, err := h.projectVolumes(ctx, id)
	if err != nil {
		return err
	}
	for _, k := range sortedServices(keep) {
		v, ok := vols[k]
		if !ok {
			v = composeVolume(id, k, man.Volumes[k])
		}
		if _, err := h.fillVolume(ctx, id, v, ok, tars[k]); err != nil {
			return fmt.Errorf("volume %s: %w", k, err)
		}
	}
	return nil
}

// undoUpdate is the Stop's undo (undoerFor): the marker-driven rollback;
// before the backup stopped the app, nothing to undo (a backup's partial
// archive is removed by the backup itself).
func (h *Hub) undoUpdate(id string, p *Progress) error {
	if _, err := os.Stat(h.updateMarkerPath(id)); errors.Is(err, os.ErrNotExist) {
		rec := p.snapshot()
		if rec.Before[beforeRunning] == "true" && rec.Before[beforeStopped] == "true" {
			return h.startAgainID(id)
		}
		return nil
	}
	return h.rollbackUpdate(id, p, "stopped")
}

// RecoverUpdates finishes or rolls back, in the background once the
// engine is verified, the updates a Hub stop interrupted (their markers;
// Init calls it).
func (h *Hub) RecoverUpdates() {
	ents, err := os.ReadDir(h.updateMarkerDir())
	if err != nil {
		return
	}
	for _, e := range ents {
		id, ok := strings.CutSuffix(e.Name(), ".json")
		if !ok || !templates.ValidID(id) {
			continue
		}
		h.goBackground(func() {
			if !h.waitEngine() {
				log.Printf("instance %s: interrupted update not recovered now (%v): the next start does it", id, h.cfg.Guard.Err())
				return
			}
			unlock, err := h.lockApp(id)
			if err != nil {
				log.Printf("instance %s: interrupted update not recovered now (%v): the next start does it", id, err)
				return
			}
			defer unlock()
			defer h.lifecycleAILock(id)()
			m, err := h.readUpdateMarker(id)
			if err != nil {
				log.Printf("instance %s: unreadable update marker: %v (left for an administrator)", id, err)
				return
			}
			if m.Step == "finalizing" {
				h.finalizeUpdate(id)
				log.Printf("instance %s: finished its interrupted update", id)
				return
			}
			if err := h.rollbackUpdate(id, nil, "the Hub stopped mid-way"); err != nil {
				log.Printf("instance %s: rolling back its interrupted update failed: %v", id, err)
				h.recordUpdateFailure(id, state.UpdateFailure{At: h.now().UTC(), Error: "the Hub stopped mid-way and the rollback failed: " + clipRunes(err.Error(), 200), Archive: m.Archive, Target: m.Target.Commit, OpID: m.OpID})
				return
			}
			h.recordUpdateFailure(id, state.UpdateFailure{At: h.now().UTC(), Error: "the Hub stopped mid-way: rolled back", Archive: m.Archive, Target: m.Target.Commit, OpID: m.OpID})
		})
	}
}

// SetUpdateMode sets id's mode (audited instance.update_mode).
func (h *Hub) SetUpdateMode(id, mode string, actor directory.Actor) (err error) {
	defer func() { h.auditOp(actor, "instance.update_mode", id, "mode="+clip(mode, 20), err) }()
	switch mode {
	case state.UpdateManual, state.UpdateAutoMinor, state.UpdateAutoAll:
	default:
		return statusErr(400, "mode %q must be manual, auto_minor or auto_all", clip(mode, 20))
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.installedViewLocked(id) == nil {
		return statusErr(404, "instance not found: %s", id)
	}
	if mode == state.UpdateAutoMinor {
		delete(h.st.UpdateModes, id)
	} else {
		h.st.UpdateModes[id] = mode
	}
	h.saveLocked()
	return nil
}

// ResumeUpdates ends a failure's pause (audited instance.update_resume).
func (h *Hub) ResumeUpdates(id string, actor directory.Actor) (err error) {
	defer func() { h.auditOp(actor, "instance.update_resume", id, "", err) }()
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.installedViewLocked(id) == nil {
		return statusErr(404, "instance not found: %s", id)
	}
	if _, ok := h.st.UpdateFailed[id]; !ok {
		return statusErr(409, "%s's automatic updates aren't paused", id)
	}
	delete(h.st.UpdateFailed, id)
	h.saveLocked()
	return nil
}

var hhmmRe = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)

// UpdateSettingsOf is Hub Settings → Updates (defaults filled in).
func (h *Hub) UpdateSettingsOf() state.UpdateSettings {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.st.Updates.Effective()
}

// SetUpdateSettings saves Hub Settings → Updates (audited
// settings.updates).
func (h *Hub) SetUpdateSettings(s state.UpdateSettings, actor directory.Actor) (err error) {
	detail := fmt.Sprintf("window=%s-%s security_days=%d", clip(s.WindowStart, 8), clip(s.WindowEnd, 8), s.SecurityDays)
	defer func() { h.auditOp(actor, "settings.updates", "updates", detail, err) }()
	switch {
	case !hhmmRe.MatchString(s.WindowStart) || !hhmmRe.MatchString(s.WindowEnd):
		return statusErr(400, "the window's start and end are times written HH:MM (00:00 to 23:59)")
	case s.WindowStart == s.WindowEnd:
		return statusErr(400, "the window's start and end must differ")
	case s.SecurityDays < 1 || s.SecurityDays > 90:
		return statusErr(400, "security_days must be from 1 to 90")
	}
	h.mu.Lock()
	h.st.Updates = s
	h.saveLocked()
	h.mu.Unlock()
	return nil
}
