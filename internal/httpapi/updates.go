package httpapi

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/state"
)

// App updates (contract §11.12, §11.7 "update", §15.10): the fleet list,
// an instance's preview and update, its mode and the resume of its
// paused automatic updates, the batch ("update all minors") and its
// Stop, Hub Settings → Updates. Hub listener, administrators. No body has
// a field that skips the backup: an unknown field is a 400.

func (s *Server) registerUpdates(mux routeMux) {
	mux.HandleFunc("GET /api/updates", s.handleUpdates)
	mux.HandleFunc("POST /api/updates/apply", s.handleUpdateBatch)
	mux.HandleFunc("POST /api/updates/stop", s.handleStopUpdateBatch)
	mux.HandleFunc("GET /api/instances/{id}/update", s.handleUpdatePreview)
	mux.HandleFunc("POST /api/instances/{id}/update", s.handleUpdate)
	mux.HandleFunc("PUT /api/instances/{id}/update-mode", s.handleUpdateMode)
	mux.HandleFunc("POST /api/instances/{id}/update/resume", s.handleUpdateResume)
	mux.HandleFunc("GET /api/settings/updates", s.handleUpdateSettings)
	mux.HandleFunc("PUT /api/settings/updates", s.handleSetUpdateSettings)
}

func (s *Server) handleUpdates(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	writeJSON(w, s.Hub.Updates())
}

func (s *Server) handleUpdatePreview(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	p, err := s.Hub.UpdatePreviewOf(id)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, p)
}

const updateUsage = `{"plan_hash": "<the preview's>"}`

// updateBody is POST /api/instances/{id}/update's.
type updateBody struct {
	PlanHash string `json:"plan_hash"`
}

func (s *Server) handleUpdate(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b updateBody
	if !decodeStrict(w, r, &b, updateUsage) {
		return
	}
	op, err := s.startUpdate(id, b.PlanHash, false, requestActor(r))
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeAccepted(w, op)
}

func (s *Server) startUpdate(id, planHash string, viaAI bool, a directory.Actor) (*hub.AsyncOp, error) {
	s.rec("StartUpdate", id, planHash)
	op, err := s.Hub.StartUpdate(id, hub.UpdateRequest{PlanHash: planHash, ViaAI: viaAI}, a)
	return op, defaultStatus(err, http.StatusInternalServerError)
}

const updateModeUsage = `{"mode": "manual" | "auto_minor" | "auto_all"}`

// updateModeBody is PUT /api/instances/{id}/update-mode's.
type updateModeBody struct {
	Mode string `json:"mode"`
}

func (s *Server) handleUpdateMode(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b updateModeBody
	if !decodeStrict(w, r, &b, updateModeUsage) {
		return
	}
	v, err := s.setUpdateMode(id, b.Mode, requestActor(r))
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, v)
}

func (s *Server) setUpdateMode(id, mode string, a directory.Actor) (*hub.UpdateView, error) {
	s.rec("SetUpdateMode", id, mode)
	if err := s.Hub.SetUpdateMode(id, mode, a); err != nil {
		return nil, err
	}
	return s.Hub.UpdateViewOf(id)
}

// updateResumeBody is POST /api/instances/{id}/update/resume's: {} or
// no body.
type updateResumeBody struct{}

func (s *Server) handleUpdateResume(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b updateResumeBody
	if !decodeOptionalStrict(w, r, &b, `{}`) {
		return
	}
	v, err := s.resumeUpdates(id, requestActor(r))
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, v)
}

func (s *Server) resumeUpdates(id string, a directory.Actor) (*hub.UpdateView, error) {
	s.rec("ResumeUpdates", id)
	if err := s.Hub.ResumeUpdates(id, a); err != nil {
		return nil, err
	}
	return s.Hub.UpdateViewOf(id)
}

const batchUsage = `{"kind": "minor"}`

// updateBatchBody is POST /api/updates/apply's.
type updateBatchBody struct {
	Kind string `json:"kind"`
}

func (s *Server) handleUpdateBatch(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	var b updateBatchBody
	if !decodeStrict(w, r, &b, batchUsage) {
		return
	}
	op, err := s.startUpdateBatch(b.Kind, requestActor(r))
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeAccepted(w, op)
}

func (s *Server) startUpdateBatch(kind string, a directory.Actor) (*hub.AsyncOp, error) {
	s.rec("StartUpdateBatch", kind)
	op, err := s.Hub.StartUpdateBatch(kind, a)
	return op, defaultStatus(err, http.StatusInternalServerError)
}

// stopBatchBody is POST /api/updates/stop's: {} or {"op_id"} (optional:
// omitempty only documents that; it is a decode-only type).
type stopBatchBody struct {
	OpID string `json:"op_id,omitempty"`
}

func (s *Server) handleStopUpdateBatch(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	var b stopBatchBody
	const usage = `{} or {"op_id": "<16 hex>"}`
	if !decodeOptionalStrict(w, r, &b, usage) {
		return
	}
	if b.OpID != "" && !stopOpIDRe.MatchString(b.OpID) {
		http.Error(w, "body must be "+usage, http.StatusBadRequest)
		return
	}
	s.rec("StopUpdateBatch", b.OpID)
	rec, err := s.Hub.StopUpdateBatch(requestActor(r), b.OpID)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, rec)
}

// updateSettingsBody is Hub Settings → Updates.
type updateSettingsBody struct {
	WindowStart  string `json:"window_start"`
	WindowEnd    string `json:"window_end"`
	SecurityDays int    `json:"security_days"`
}

func updateSettingsOut(st state.UpdateSettings) updateSettingsBody {
	return updateSettingsBody{WindowStart: st.WindowStart, WindowEnd: st.WindowEnd, SecurityDays: st.SecurityDays}
}

func (s *Server) handleUpdateSettings(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	writeJSON(w, updateSettingsOut(s.Hub.UpdateSettingsOf()))
}

const updateSettingsUsage = `{"window_start": "HH:MM", "window_end": "HH:MM", "security_days": 1-90}`

func (s *Server) handleSetUpdateSettings(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	var b updateSettingsBody
	if !decodeStrict(w, r, &b, updateSettingsUsage) {
		return
	}
	out, err := s.setUpdateSettings(b, requestActor(r))
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, out)
}

func (s *Server) setUpdateSettings(b updateSettingsBody, a directory.Actor) (updateSettingsBody, error) {
	s.rec("SetUpdateSettings", b.WindowStart, b.WindowEnd, b.SecurityDays)
	if err := s.Hub.SetUpdateSettings(state.UpdateSettings{WindowStart: b.WindowStart, WindowEnd: b.WindowEnd, SecurityDays: b.SecurityDays}, a); err != nil {
		return updateSettingsBody{}, err
	}
	return updateSettingsOut(s.Hub.UpdateSettingsOf()), nil
}

// The MCP tools (contract §15.10): list_updates and preview_update (R);
// update_instance (W for a patch or minor update, D for a major or an
// unreadable preview: the browser confirmation types the instance id);
// update_all_minors, resume_auto_updates, set_update_window (W);
// set_update_mode (W, D for auto_all: unattended majors). No tool has an
// argument that skips the backup, and the Hub function they call takes
// none.

type updateArgs struct {
	ID       string `json:"id" jsonschema:"the instance id"`
	PlanHash string `json:"plan_hash" jsonschema:"plan_hash from preview_update"`
}

type updateModeArgs struct {
	ID   string `json:"id" jsonschema:"the instance id"`
	Mode string `json:"mode" jsonschema:"manual, auto_minor (the default: patch and minor updates in the maintenance window) or auto_all (majors too)"`
}

type updateWindowArgs struct {
	WindowStart  string `json:"window_start" jsonschema:"the window's start, HH:MM of the server's time"`
	WindowEnd    string `json:"window_end" jsonschema:"the window's end, HH:MM (it may cross midnight)"`
	SecurityDays int    `json:"security_days" jsonschema:"days a held security update may wait before the doctor warns (1-90)"`
}

func (s *Server) registerUpdateTools() {
	for _, t := range s.updateTools() {
		s.registerTool(t)
	}
}

// updateClass: W for a patch or minor update the preview shows (or none:
// the start refuses it), D for a major one or an unreadable preview.
func (s *Server) updateClass(_ context.Context, args json.RawMessage) ToolClass {
	a, err := decode[updateArgs](args)
	if err != nil || instanceIDOK(a.ID) != nil {
		return ClassDestructive
	}
	p, err := s.Hub.UpdatePreviewOf(a.ID)
	if err != nil || p.Kind == "major" || (p.Kind == "" && p.Status != hub.UpdateCurrent) {
		return ClassDestructive
	}
	// A patch or minor update, or none (the start refuses it).
	return ClassWrite
}

func (s *Server) updateConsequences(_ context.Context, args json.RawMessage) []string {
	a, _ := decode[updateArgs](args)
	if instanceIDOK(a.ID) != nil {
		return []string{"Updates an instance (its id isn't valid)."}
	}
	kind := "an"
	if p, err := s.Hub.UpdatePreviewOf(a.ID); err == nil && p.Kind != "" {
		kind = "a " + p.Kind
	}
	return []string{"Applies " + kind + " update to " + a.ID + ": the app stops, a backup is taken (it can't be skipped), the new version starts and is checked.",
		"If anything fails, the backup is put back and the app starts on its previous version; its automatic updates are then paused."}
}

func (s *Server) modeClass(_ context.Context, args json.RawMessage) ToolClass {
	a, err := decode[updateModeArgs](args)
	if err != nil || a.Mode != state.UpdateManual && a.Mode != state.UpdateAutoMinor {
		return ClassDestructive
	}
	return ClassWrite
}

func (s *Server) updateTools() []Tool {
	return []Tool{
		admin("list_updates", "Every instance's update state: what it runs (its recorded template revision and images), the update available (each service's from → to image and patch/minor/major), its mode, whether the maintenance window would run it, security advisories it fixes, and paused (failed) updates; plus the window and the last template sync. Read-only.",
			ClassRead, "GET /api/updates", "", func(_ context.Context, _ directory.Actor, _ noArgs) (any, error) {
				return s.Hub.Updates(), nil
			}),
		admin("preview_update", "An instance's update: what changes, its kind, the plan_hash update_instance takes, its steps, the stored settings it drops, and why it can't run now (refusals). Read-only.",
			ClassRead, "GET /api/instances/{id}/update", "", func(_ context.Context, _ directory.Actor, in idArgs) (any, error) {
				if err := instanceIDOK(in.ID); err != nil {
					return nil, err
				}
				return s.Hub.UpdatePreviewOf(in.ID)
			}),
		perCallCtx(admin("update_instance", "Update an instance to its template's current version: the app stops, a backup is taken (it can't be skipped), the new images start and are checked; any failure restores the backup and starts the previous version. Takes the plan_hash of preview_update. A major update needs your confirmation in the browser. Runs in the background: see wait_for_op.",
			ClassWrite, "POST /api/instances/{id}/update", "instance.update", func(ctx context.Context, a directory.Actor, in updateArgs) (any, error) {
				if err := instanceIDOK(in.ID); err != nil {
					return nil, err
				}
				return started(s.startUpdate(in.ID, in.PlanHash, true, a))
			}), s.updateClass, idOf, s.updateConsequences),
		admin("update_all_minors", "Apply every patch and minor update that can run now, one instance at a time (each backed up first, rolled back on failure). Runs in the background under the key _updates: see wait_for_op.",
			ClassWrite, "POST /api/updates/apply", "instance.update", func(_ context.Context, a directory.Actor, _ noArgs) (any, error) {
				return started(s.startUpdateBatch("minor", a))
			}),
		perCallCtx(admin("set_update_mode", "Set an instance's update mode: manual, auto_minor (the default: patch and minor updates in the maintenance window) or auto_all (majors too; needs your confirmation in the browser).",
			ClassWrite, "PUT /api/instances/{id}/update-mode", "instance.update_mode", func(_ context.Context, a directory.Actor, in updateModeArgs) (any, error) {
				if err := instanceIDOK(in.ID); err != nil {
					return nil, err
				}
				return s.setUpdateMode(in.ID, in.Mode, a)
			}), s.modeClass, idOf, func(_ context.Context, args json.RawMessage) []string {
			a, _ := decode[updateModeArgs](args)
			return []string{"Lets the maintenance window apply major updates to " + idOf(args) + " without asking (mode " + q(a.Mode) + "); each is still backed up first and rolled back on failure."}
		}),
		admin("resume_auto_updates", "Resume an instance's automatic updates after a failed (rolled back) update paused them.",
			ClassWrite, "POST /api/instances/{id}/update/resume", "instance.update_resume", func(_ context.Context, a directory.Actor, in idArgs) (any, error) {
				if err := instanceIDOK(in.ID); err != nil {
					return nil, err
				}
				return s.resumeUpdates(in.ID, a)
			}),
		admin("set_update_window", "Set the Hub's Updates tab settings: the maintenance window for automatic updates (HH:MM to HH:MM of the server's time) and the days a held security update may wait before the doctor warns.",
			ClassWrite, "PUT /api/settings/updates", "settings.updates", func(_ context.Context, a directory.Actor, in updateWindowArgs) (any, error) {
				return s.setUpdateSettings(updateSettingsBody(in), a)
			}),
	}
}
