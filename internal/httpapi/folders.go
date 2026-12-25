package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/settings"
)

// Shared folders and local networks (contract §14.8, Task 13): Hub
// listener only (never people), admins only (folderAdmin: no
// X-Forwarded-User 401, delegates 403, no Users & Groups 503),
// proxy-secret + CSRF like every route. Bodies are strict JSON
// (decodeStrict: DisallowUnknownFields, trailing data refused, 64 KiB, a
// fixed usage message — never the decoder's error). Errors answer
// {"error"} (writeAPIErr) with the Hub's status: 400 bad input, 404
// unknown folder or snapshot, 409 refused / busy / "the setup changed
// since the preview", 503 the Hub's own image not found, 507 no space.

func (s *Server) registerFolders(mux routeMux) {
	mux.HandleFunc("GET /api/folders", s.handleFolders)
	mux.HandleFunc("POST /api/folders", s.handleCreateFolder)
	mux.HandleFunc("PUT /api/folders/{id}", s.handleUpdateFolder)
	mux.HandleFunc("DELETE /api/folders/{id}", s.handleDeleteFolder)
	mux.HandleFunc("POST /api/folders/check", s.handleCheckFolderPath)
	mux.HandleFunc("POST /api/folders/{id}/assign/preview", s.handleAssignPreview)
	mux.HandleFunc("POST /api/folders/{id}/assign/apply", s.handleAssignApply)
	mux.HandleFunc("POST /api/folders/{id}/undo/preview", s.handleUndoPreview)
	mux.HandleFunc("POST /api/folders/{id}/undo/apply", s.handleUndoApply)
	mux.HandleFunc("POST /api/folders/{id}/recheck/preview", s.handleRecheckPreview)
	mux.HandleFunc("POST /api/folders/{id}/recheck/apply", s.handleRecheckApply)
	mux.HandleFunc("GET /api/folders/{id}/op", s.handleFolderOp)
	mux.HandleFunc("GET /api/settings/local-networks", s.handleLocalNetworks)
	mux.HandleFunc("PUT /api/settings/local-networks", s.handleSetLocalNetworks)
	// The editor's per-line notes while typing (Plan 7b; nothing stored).
	mux.HandleFunc("POST /api/settings/local-networks/check", s.handleCheckLocalNetworks)
}

// Usage texts of the bodies (a 400 answers "body must be " + usage).
const (
	folderCreateUsage = `{"id": "<folder id>", "name": "<name>", "path": "<host path>", "description": "<text>", "gid": <number> (optional), "create": true | false, "server": "<server id>" (optional, "" = the primary)}`
	folderUpdateUsage = `{"name": "<name>", "path": "<host path>", "description": "<text>"}`
	folderCheckUsage  = `{"path": "<host path>", "create": true | false, "server": "<server id, \"\" = the primary>"}`
	assignUsage       = `{"uses": [{"instance": "<id>", "key": "<option>", "subpath": "<relative path>", "write": true | false}]}`
	assignApplyUsage  = `{"plan_hash": "<hash>", "uses": [{"instance": "<id>", "key": "<option>", "subpath": "<relative path>", "write": true | false}]}`
	undoApplyUsage    = `{"plan_hash": "<hash>"}`
	recheckUsage      = `{"plan_hash": "<hash from the re-check preview>", "confirm_different_directory": true | false}`
	localNetsUsage    = `{"networks": ["<cidr>", ...] | null}`
	// The check takes a list (at most 256 lines of at most 64 characters).
	localNetsCheckUsage = `{"networks": ["<cidr>", ...]} (at most 256 lines of at most 64 characters)`
)

// folderAdmin: a signed-in admin (no user 401; then adminOnly: no Users
// & Groups 503, anyone else 403).
func (s *Server) folderAdmin(w http.ResponseWriter, r *http.Request) bool {
	if requestActor(r).User == "" {
		writeJSONError(w, http.StatusUnauthorized, "no signed-in user (X-Forwarded-User)")
		return false
	}
	return s.adminOnly(w, r)
}

// folderID reads the {id} path value (settings.FolderIDRe; else 400).
func folderID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("id")
	if !settings.FolderIDRe.MatchString(id) {
		writeJSONError(w, http.StatusBadRequest, "invalid shared folder id")
		return "", false
	}
	return id, true
}

// writeJSONError answers {"error": msg} with code.
func writeJSONError(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	writeJSONStatus(w, code, map[string]string{"error": msg})
}

// writeAPIErr maps a Hub error to its status (StatusError, ErrBusy 409,
// else 500) as {"error"}; a failed operation (*hub.OpError) is
// {error, op, output, hint, rolled_back} like writeErr's, a busy
// instance's refusal its running op record (opRecordOf). Hub messages
// carry ids, paths and counts, never secrets (op records are redacted
// before they are clipped); clipped for display.
func writeAPIErr(w http.ResponseWriter, err error) {
	var oe *hub.OpError
	if errors.As(err, &oe) || opRecordOf(err) != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	code := http.StatusInternalServerError
	var se *hub.StatusError
	var busy hub.ErrBusy
	switch {
	case errors.As(err, &se):
		code = se.Status
	case errors.As(err, &busy):
		code = http.StatusConflict
	}
	msg := err.Error()
	if errors.Is(err, hub.ErrNotFound) && msg == hub.ErrNotFound.Error() {
		msg = "no such shared folder, finding or snapshot"
	}
	setErrorHeaders(w, err)
	writeJSONError(w, code, clipMessage(msg, 2000))
}

// writeOpAccepted answers an operation the Hub runs in the background
// (contract §14.8, §11.7): 202 {op_id, op, instance, poll} — instance is
// the op key; a folder's (_folder.<id>) also names the folder and is
// polled at /api/folders/<id>/op, the doctor's (_doctor) at
// /api/doctor/op, anything else (a rebind) at the instance's record of
// that operation (?op_id=).
func writeOpAccepted(w http.ResponseWriter, op *hub.AsyncOp) {
	noStore(w)
	writeJSONStatus(w, http.StatusAccepted, opAcceptedBody(op))
}

// OpAccepted is writeOpAccepted's body (also the Portcullis MCP tools'
// answer to a started operation): Folder is set for a shared folder's
// operation, Domain for a doctor DNS fix.
type OpAccepted struct {
	OpID     string `json:"op_id"`
	Op       string `json:"op"`
	Instance string `json:"instance"`
	Poll     string `json:"poll"`
	Folder   string `json:"folder,omitempty"`
	Domain   string `json:"domain,omitempty"`
}

func opAcceptedBody(op *hub.AsyncOp) OpAccepted {
	body := OpAccepted{OpID: op.OpID, Op: op.Op, Instance: op.Instance}
	switch fid, isFolder := strings.CutPrefix(op.Instance, "_folder."); {
	case isFolder:
		body.Folder = fid
		body.Poll = "/api/folders/" + fid + "/op"
	case strings.HasPrefix(op.Instance, "_domain."):
		// A doctor DNS fix (DNS hardening, F2).
		name := strings.TrimPrefix(op.Instance, "_domain.")
		body.Domain = name
		body.Poll = "/api/domains/" + name + "/op"
	case op.Instance == "_doctor":
		body.Poll = "/api/doctor/op"
	case op.Instance == "_usage":
		body.Poll = "/api/usage/storage/op"
	default:
		body.Poll = instanceOpPoll(op)
	}
	return body
}

// writeOpRecord answers the op record under key (404 when none).
func (s *Server) writeOpRecord(w http.ResponseWriter, key, what string) {
	noStore(w)
	rec := s.Hub.LastOp(key)
	if rec == nil {
		writeJSONError(w, http.StatusNotFound, "no operation recorded for "+what)
		return
	}
	writeJSON(w, rec)
}

// ── definitions ──────────────────────────────────────────

func (s *Server) handleFolders(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	fs := s.Hub.Folders()
	if fs == nil {
		fs = []hub.FolderView{}
	}
	noStore(w)
	writeJSON(w, foldersView{Folders: fs})
}

// foldersView is GET /api/folders' answer.
type foldersView struct {
	Folders []hub.FolderView `json:"folders"`
}

func (s *Server) handleCreateFolder(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	var in hub.FolderInput
	if !decodeAPI(w, r, &in, folderCreateUsage) {
		return
	}
	view, warns, err := s.createFolder(r.Context(), in, requestActor(r))
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	if warns == nil {
		warns = []string{}
	}
	writeJSONStatus(w, http.StatusCreated, map[string]any{"folder": view, "warnings": warns})
}

func (s *Server) handleUpdateFolder(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	var b struct {
		Name        string `json:"name"`
		Path        string `json:"path"`
		Description string `json:"description"`
	}
	if !decodeAPI(w, r, &b, folderUpdateUsage) {
		return
	}
	view, err := s.updateFolder(r.Context(), id, hub.FolderInput{Name: b.Name, Path: b.Path, Description: b.Description}, requestActor(r))
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, map[string]any{"folder": view})
}

func (s *Server) handleDeleteFolder(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	if err := s.deleteFolder(id, requestActor(r)); err != nil {
		writeAPIErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleCheckFolderPath(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	var b struct {
		Path   string `json:"path"`
		Create bool   `json:"create"`
		Server string `json:"server"`
	}
	if !decodeAPI(w, r, &b, folderCheckUsage) {
		return
	}
	pc, err := s.checkFolderPath(r.Context(), b.Server, b.Path, b.Create)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	noStore(w)
	writeJSON(w, pc)
}

// ── assignment and undo ──────────────────────────────────

// readUses decodes an assignment body; uses is required (the full desired
// set: [] removes every use, a missing list is a 400, never "remove all").
func readUses(w http.ResponseWriter, r *http.Request, withHash bool) (hub.AssignRequest, string, bool) {
	var b struct {
		PlanHash *string          `json:"plan_hash"`
		Uses     *[]hub.FolderUse `json:"uses"`
	}
	usage := assignUsage
	if withHash {
		usage = assignApplyUsage
	}
	if !decodeAPI(w, r, &b, usage) {
		return hub.AssignRequest{}, "", false
	}
	if b.Uses == nil || (withHash != (b.PlanHash != nil)) {
		writeJSONError(w, http.StatusBadRequest, "body must be "+usage)
		return hub.AssignRequest{}, "", false
	}
	hash := ""
	if b.PlanHash != nil {
		hash = *b.PlanHash
	}
	return hub.AssignRequest{Uses: *b.Uses}, hash, true
}

func (s *Server) handleAssignPreview(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	req, _, ok := readUses(w, r, false)
	if !ok {
		return
	}
	p, err := s.Hub.PreviewAssign(r.Context(), id, req)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	noStore(w)
	writeJSON(w, p)
}

func (s *Server) handleAssignApply(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	req, hash, ok := readUses(w, r, true)
	if !ok {
		return
	}
	op, err := s.startAssign(id, req, hash, requestActor(r))
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeOpAccepted(w, op)
}

// handleUndoPreview: the undo of the folder's last fix (404 without an
// apply snapshot); the body is ignored.
func (s *Server) handleUndoPreview(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	p, err := s.Hub.PreviewUndo(r.Context(), id)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	noStore(w)
	writeJSON(w, p)
}

func (s *Server) handleUndoApply(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	var b struct {
		PlanHash *string `json:"plan_hash"`
	}
	if !decodeAPI(w, r, &b, undoApplyUsage) {
		return
	}
	if b.PlanHash == nil {
		writeJSONError(w, http.StatusBadRequest, "body must be "+undoApplyUsage)
		return
	}
	op, err := s.startUndo(id, *b.PlanHash, requestActor(r))
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeOpAccepted(w, op)
}

// handleRecheckPreview is Re-check identity's preview (H2): the stored
// and the current device, inode and mount root; nothing changes.
func (s *Server) handleRecheckPreview(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	c, err := s.Hub.PreviewRecheck(r.Context(), id)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	noStore(w)
	writeJSON(w, c)
}

// handleRecheckApply stores the identity the preview showed (its
// plan_hash; another = 409) → {folder}.
func (s *Server) handleRecheckApply(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	var b struct {
		PlanHash *string `json:"plan_hash"`
		// A different directory (the preview's different_directory)
		// needs this second confirmation.
		ConfirmDifferent bool `json:"confirm_different_directory"`
	}
	if !decodeAPI(w, r, &b, recheckUsage) {
		return
	}
	if b.PlanHash == nil {
		writeJSONError(w, http.StatusBadRequest, "body must be "+recheckUsage)
		return
	}
	v, err := s.applyRecheck(r.Context(), id, *b.PlanHash, b.ConfirmDifferent, requestActor(r))
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, map[string]any{"folder": v})
}

// handleFolderOp is the folder's op record (_folder.<id>): poll it until
// running is false and op_id is the request's.
func (s *Server) handleFolderOp(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	id, ok := folderID(w, r)
	if !ok {
		return
	}
	s.writeOpRecord(w, "_folder."+id, "shared folder "+id)
}

// ── local networks ───────────────────────────────────────

// writeLocalNetworks answers {networks, default, notes} (notes: the
// Hub's judgement of the list shown, Plan 7b).
func (s *Server) writeLocalNetworks(w http.ResponseWriter) {
	cidrs, isDefault := s.Hub.LocalNetworksView()
	if cidrs == nil {
		cidrs = []string{}
	}
	noStore(w)
	writeJSON(w, map[string]any{"networks": cidrs, "default": isDefault, "notes": hub.LocalNetworkNotes(cidrs)})
}

// The check route's limits: lines and characters per line.
const (
	localNetsCheckMaxLines = 256
	localNetsCheckMaxLine  = 64
)

// handleCheckLocalNetworks is POST /api/settings/local-networks/check
// (Plan 7b, UI only, no MCP tool): {"networks": [...]} → {notes}, the
// save's judgement of the list without storing or auditing anything.
func (s *Server) handleCheckLocalNetworks(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	var b struct {
		Networks *[]string `json:"networks"`
	}
	if !decodeAPI(w, r, &b, localNetsCheckUsage) {
		return
	}
	if b.Networks == nil || len(*b.Networks) > localNetsCheckMaxLines {
		writeJSONError(w, http.StatusBadRequest, "body must be "+localNetsCheckUsage)
		return
	}
	for _, l := range *b.Networks {
		if utf8.RuneCountInString(l) > localNetsCheckMaxLine {
			writeJSONError(w, http.StatusBadRequest, "body must be "+localNetsCheckUsage)
			return
		}
	}
	noStore(w)
	writeJSON(w, map[string]any{"notes": hub.LocalNetworkNotes(*b.Networks)})
}

func (s *Server) handleLocalNetworks(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	s.writeLocalNetworks(w)
}

// handleSetLocalNetworks: {"networks": [...]} stores the list ([] =
// loopback only), {"networks": null} goes back to the defaults; the
// field is required.
func (s *Server) handleSetLocalNetworks(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	var b struct {
		Networks json.RawMessage `json:"networks"`
	}
	if !decodeAPI(w, r, &b, localNetsUsage) {
		return
	}
	var cidrs []string
	if len(b.Networks) == 0 || json.Unmarshal(b.Networks, &cidrs) != nil {
		writeJSONError(w, http.StatusBadRequest, "body must be "+localNetsUsage)
		return
	}
	if string(b.Networks) != "null" && cidrs == nil {
		cidrs = []string{}
	}
	if err := s.setLocalNetworks(requestActor(r), cidrs); err != nil {
		writeAPIErr(w, err)
		return
	}
	s.writeLocalNetworks(w)
}

// decodeAPI is decodeStrict (64 KiB, unknown fields and trailing data
// refused, never the decoder's error) answering {"error": "body must be
// <usage>"}.
func decodeAPI(w http.ResponseWriter, r *http.Request, v any, usage string) bool {
	if !strictBody(w, r, v) {
		writeJSONError(w, http.StatusBadRequest, "body must be "+usage)
		return false
	}
	return true
}

// setLocalNetworks is the local networks save (route and
// set_local_networks; nil = back to the defaults, [] = loopback only);
// audited settings.local_networks by the Hub.
func (s *Server) setLocalNetworks(a directory.Actor, cidrs []string) error {
	s.rec("SetLocalNetworks", cidrs)
	return s.Hub.SetLocalNetworks(cidrs, a)
}

// The shared folders' shared work (route and Portcullis MCP tool, Task
// 20): the same Hub call with the caller's actor; s.rec reports it.

func (s *Server) createFolder(ctx context.Context, in hub.FolderInput, a directory.Actor) (*hub.FolderView, []string, error) {
	s.rec("CreateFolder", in)
	return s.Hub.CreateFolder(ctx, in, a)
}

func (s *Server) updateFolder(ctx context.Context, id string, in hub.FolderInput, a directory.Actor) (*hub.FolderView, error) {
	s.rec("UpdateFolder", id, in)
	return s.Hub.UpdateFolder(ctx, id, in, a)
}

func (s *Server) deleteFolder(id string, a directory.Actor) error {
	s.rec("DeleteFolder", id)
	return s.Hub.DeleteFolder(id, a)
}

func (s *Server) startAssign(id string, req hub.AssignRequest, planHash string, a directory.Actor) (*hub.AsyncOp, error) {
	s.rec("StartAssign", id, req, planHash)
	return s.Hub.StartAssign(id, req, planHash, a)
}

func (s *Server) startUndo(id, planHash string, a directory.Actor) (*hub.AsyncOp, error) {
	s.rec("StartUndo", id, planHash)
	return s.Hub.StartUndo(id, planHash, a)
}

func (s *Server) applyRecheck(ctx context.Context, id, planHash string, confirmDifferent bool, a directory.Actor) (*hub.FolderView, error) {
	s.rec("ApplyRecheck", id, planHash, confirmDifferent)
	return s.Hub.ApplyRecheck(ctx, id, planHash, confirmDifferent, a)
}

func (s *Server) checkFolderPath(ctx context.Context, server, p string, create bool) (*hub.PathCheck, error) {
	s.rec("CheckFolderPath", p, create)
	return s.Hub.CheckFolderPath(ctx, server, p, create)
}
