package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/templates"
)

// App instances, backups and restore (contract §11.7): Hub listener only
// (never people), admins only (lldap_admin; delegates 403), proxy-secret +
// CSRF like every route, audited in the Hub with the X-Forwarded-User actor
// (instance.create|update|delete|backup|restore).

func (s *Server) registerInstances(mux routeMux) {
	mux.HandleFunc("GET /api/instances", s.handleInstances)
	mux.HandleFunc("POST /api/instances", s.handleCreateInstance)
	mux.HandleFunc("GET /api/instances/defaults", s.handleInstanceDefaults)
	mux.HandleFunc("PUT /api/instances/{id}/hosts", s.handleInstanceHosts)
	mux.HandleFunc("PUT /api/instances/{id}/label", s.handleInstanceLabel)
	mux.HandleFunc("GET /api/instances/{id}/env", s.handleInstanceEnv)
	mux.HandleFunc("PUT /api/instances/{id}/env/{name}", s.handleSetEnvOverride)
	mux.HandleFunc("DELETE /api/instances/{id}/env/{name}", s.handleClearEnvOverride)
	mux.HandleFunc("DELETE /api/instances/{id}", s.handleDeleteInstance)
	mux.HandleFunc("GET /api/backups", s.handleBackups)
	// The Backups tab (backups_tab.go).
	mux.HandleFunc("GET /api/backups/core", s.handleCoreBackups)
	mux.HandleFunc("GET /api/backups/schedules", s.handleBackupSchedules)
	mux.HandleFunc("GET /api/nav-counts", s.handleNavCounts)
	// Deleting a backup (§11.5): Hub listener, admins, no MCP tool.
	mux.HandleFunc("DELETE /api/backups/{id}/{name}", s.handleDeleteBackup)
	mux.HandleFunc("GET /api/instances/{id}/backups", s.handleBackups)
	mux.HandleFunc("POST /api/instances/{id}/backups", s.handleBackupInstance)
	mux.HandleFunc("POST /api/instances/{id}/restore", s.handleRestoreInstance)
	mux.HandleFunc("POST /api/instances/restore", s.handleRestoreAs)
	mux.HandleFunc("GET /api/instances/ops", s.handleInstanceOps)
	mux.HandleFunc("GET /api/instances/{id}/op", s.handleInstanceOp)
	mux.HandleFunc("POST /api/instances/{id}/op/stop", s.handleStopOp)
	mux.HandleFunc("GET /api/instances/missing-groups", s.handleMissingGroups)
	mux.HandleFunc("POST /api/instances/missing-groups", s.handleCreateMissingGroups)
	mux.HandleFunc("GET /api/keycloak/user-sweep", s.handleUserSweep)
	mux.HandleFunc("POST /api/keycloak/user-sweep/resume", s.handleResumeUserSweep)
	// Admin credential routes (Task 12, plan 3).
	mux.HandleFunc("GET /api/instances/{id}/credentials", s.handleAdminCredentials)
	mux.HandleFunc("DELETE /api/instances/{id}/credentials/{key}/{user}", s.handleAdminRevokeCredential)
}

// handleUserSweep: the guarded stale-record cleanup's status (banner).
func (s *Server) handleUserSweep(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Hub.UserSweep())
}

// userSweepResumeBody is POST /api/keycloak/user-sweep/resume's body.
type userSweepResumeBody struct {
	Confirm string `json:"confirm"`
}

// handleResumeUserSweep resumes a paused cleanup ({"confirm": "resume"}),
// as the signed-in admin; audited.
func (s *Server) handleResumeUserSweep(w http.ResponseWriter, r *http.Request) {
	var b userSweepResumeBody
	if !decodeStrict(w, r, &b, `{"confirm": "resume"}`) {
		return
	}
	st, err := s.resumeUserSweep(r.Context(), requestActor(r), b.Confirm)
	if err != nil {
		writeErr(w, err, http.StatusBadRequest)
		return
	}
	writeJSON(w, st)
}

// resumeUserSweep is the resume's work (route and resume_user_sweep);
// audited keycloak.sweep_resume by the Hub.
func (s *Server) resumeUserSweep(ctx context.Context, a directory.Actor, confirm string) (hub.UserSweepStatus, error) {
	s.rec("ResumeUserSweep", confirm)
	st, err := s.Hub.ResumeUserSweep(ctx, a, confirm)
	return st, defaultStatus(err, http.StatusBadRequest)
}

// handleMissingGroups lists the enabled instances whose access / admin
// groups are missing in LLDAP (the Apps page banner).
func (s *Server) handleMissingGroups(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, s.Hub.MissingGroups(r.Context()))
}

// handleCreateMissingGroups creates them as the signed-in admin ({"ids":
// [...]} or {} = every enabled instance), audited in Users & Groups.
func (s *Server) handleCreateMissingGroups(w http.ResponseWriter, r *http.Request) {
	var b missingGroupsBody
	if !decodeStrict(w, r, &b, `{"ids": ["<instance id>", ...]} (or {} for all)`) {
		return
	}
	res, err := s.createMissingGroups(r.Context(), requestActor(r), b.IDs)
	if err != nil {
		writeErr(w, err, http.StatusBadRequest)
		return
	}
	writeJSON(w, missingGroupsCreated{Results: res})
}

// missingGroupsBody is POST /api/instances/missing-groups's body: ids
// absent (or null) = every enabled instance.
type missingGroupsBody struct {
	IDs []string `json:"ids,omitempty"`
}

// missingGroupsCreated is its answer: one result per instance.
type missingGroupsCreated struct {
	Results []hub.CreateGroupsResult `json:"results"`
}

// createMissingGroups is the banner's work (route and
// create_missing_groups).
func (s *Server) createMissingGroups(ctx context.Context, a directory.Actor, ids []string) ([]hub.CreateGroupsResult, error) {
	s.rec("CreateMissingGroups", ids)
	res, err := s.Hub.CreateMissingGroups(ctx, ids, a)
	return res, defaultStatus(err, http.StatusBadRequest)
}

// decodeStrict decodes a small JSON body into v (unknown fields refused);
// usage is the message of a 400.
func decodeStrict(w http.ResponseWriter, r *http.Request, v interface{}, usage string) bool {
	if !strictBody(w, r, v) {
		http.Error(w, "body must be "+usage, http.StatusBadRequest)
		return false
	}
	return true
}

// strictBody decodes one JSON document of at most 64 KiB into v: unknown
// fields and trailing data refused. The caller answers a failure with a
// fixed message (never the decoder's error: it may quote the body).
func strictBody(w http.ResponseWriter, r *http.Request, v interface{}) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	dec.DisallowUnknownFields()
	return dec.Decode(v) == nil && dec.Decode(&struct{}{}) == io.EOF
}

// writeJSONStatus writes v as JSON with status code.
func writeJSONStatus(w http.ResponseWriter, code int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

// instanceID reads the {id} path value: an instance id or a template id
// (the default instance).
func instanceID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("id")
	if !templates.InstanceIDRe.MatchString(id) && !templates.ValidID(id) {
		http.Error(w, "invalid instance id", http.StatusBadRequest)
		return "", false
	}
	return id, true
}

func (s *Server) handleInstances(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	views := s.Hub.Instances()
	// Each enabled instance's container summary (contract §11.7): one
	// list per server, outside the Hub's lock; a server that can't be
	// read leaves its instances' status null with the reason, still 200.
	var ids []string
	for _, v := range views {
		if v.State == hub.StateEnabled {
			ids = append(ids, v.ID)
		}
	}
	if len(ids) > 0 {
		sums, errs := s.Hub.StatusSummaries(r.Context(), ids)
		for i := range views {
			v := &views[i]
			if sum, ok := sums[v.ID]; ok {
				v.Status = &sum
			} else if err, ok := errs[v.ID]; ok {
				v.StatusError = err.Error()
			}
		}
	}
	noStore(w)
	writeJSON(w, views)
}

func (s *Server) handleCreateInstance(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	var b instanceCreateBody
	if !decodeStrict(w, r, &b, `{"template": "<template>", "id": "<instance-id>", "label": "<label>", "hosts": {"<host router>": "<hostname>", ...}, "groups": {"mode": "new"} or {"mode": "existing", "users": "<group>", "admins": "<group>"}, "setup": {"<setup option>": <value>, ...}}`) {
		return
	}
	op, err := s.createInstance(requestActor(r), b.request())
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusBadGateway)
		return
	}
	writeAccepted(w, op)
}

// instanceCreateBody is POST /api/instances's body (contract §11.9 "Create
// body"); create_instance takes the same fields.
type instanceCreateBody struct {
	Template string            `json:"template"`
	ID       string            `json:"id,omitempty"`
	Label    string            `json:"label"`
	Hosts    map[string]string `json:"hosts,omitempty"`
	Groups   *groupsBody       `json:"groups,omitempty"`
	// Setup: the template's setup options (option key → JSON value,
	// §11.9, §13.18).
	Setup map[string]json.RawMessage `json:"setup,omitempty"`
	// Server: the worker to place it on ("" = the primary; contract §11).
	Server string `json:"server,omitempty"`
}

// groupsBody is the create body's groups (§11.9).
type groupsBody struct {
	Mode   string `json:"mode" jsonschema:"new (create empty users_<id> / admin_<id>) or existing (bind to existing groups)"`
	Users  string `json:"users,omitempty" jsonschema:"existing: the group whose people may use the app"`
	Admins string `json:"admins,omitempty" jsonschema:"existing: the group whose people administer it (lldap_admin allowed)"`
}

func (b instanceCreateBody) request() hub.CreateRequest {
	req := hub.CreateRequest{Template: b.Template, ID: b.ID, Label: b.Label, Hosts: b.Hosts, Setup: b.Setup, Server: b.Server}
	if b.Groups != nil {
		req.Groups = hub.GroupChoice{Mode: b.Groups.Mode, Users: b.Groups.Users, Admins: b.Groups.Admins}
		if req.Groups.Mode == "" {
			// An explicit groups object names its mode.
			req.Groups.Mode = "-"
		}
	}
	return req
}

// createInstance is the create's work (route and create_instance), in
// the background (202, op create, the new id's record; its result
// "instance", the warnings the record's); audited instance.create by the
// Hub.
func (s *Server) createInstance(a directory.Actor, req hub.CreateRequest) (*hub.AsyncOp, error) {
	if !templates.ValidID(req.Template) {
		return nil, &hub.StatusError{Status: http.StatusBadRequest, Err: errors.New("invalid template id")}
	}
	if len(req.Hosts) == 0 {
		req.Hosts = nil // the defaults on the main domain
	}
	s.rec("StartCreate", req.Template, req.ID, req.Label, req.Hosts, req.Groups)
	op, err := s.Hub.StartCreate(req, a)
	return op, defaultStatus(err, http.StatusBadGateway)
}

// handleInstanceDefaults feeds the hostname editor: a template's host
// routers (immutable ones flagged), the domains hostnames may go on, and
// the pre-filled hostnames of instance id on domain (default: the main
// domain; contract §11.3).
func (s *Server) handleInstanceDefaults(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	q := r.URL.Query()
	v, err := s.instanceDefaults(q.Get("template"), q.Get("id"), q.Get("domain"))
	if err != nil {
		writeErr(w, err, http.StatusBadRequest)
		return
	}
	noStore(w)
	writeJSON(w, v)
}

// instanceDefaults is the hostname editor's data (route and
// instance_defaults).
// instanceDefaultsView is GET /api/instances/defaults' answer.
type instanceDefaultsView struct {
	Template string               `json:"template"`
	ID       string               `json:"id"`
	Domain   string               `json:"domain"`
	Multi    bool                 `json:"multi"`
	Legacy   bool                 `json:"legacy"`
	Routers  []hub.HostRouter     `json:"routers"`
	Domains  []hub.InstanceDomain `json:"domains"`
	Hosts    map[string]string    `json:"hosts"`
}

func (s *Server) instanceDefaults(tid, id, domain string) (*instanceDefaultsView, error) {
	domain = hub.NormalizeHost(domain)
	if !templates.ValidID(tid) {
		return nil, &hub.StatusError{Status: http.StatusBadRequest, Err: errors.New("invalid template id")}
	}
	routers, multi, legacy, ok := s.Hub.HostRouters(tid)
	if !ok {
		return nil, &hub.StatusError{Status: http.StatusNotFound, Err: errors.New("template not found: " + tid)}
	}
	domains := s.Hub.InstanceDomains()
	if domain != "" {
		known := false
		for _, d := range domains {
			known = known || d.Name == domain
		}
		if !known {
			return nil, &hub.StatusError{Status: http.StatusBadRequest, Err: errors.New("unknown domain: " + domain)}
		}
	}
	hosts := map[string]string{}
	if id == tid || templates.InstanceIDRe.MatchString(id) {
		hosts = s.Hub.DefaultHosts(tid, id, domain)
	}
	if routers == nil {
		routers = []hub.HostRouter{} // no host routers: [], never null
	}
	return &instanceDefaultsView{Template: tid, ID: id, Domain: domain, Multi: multi, Legacy: legacy,
		Routers: routers, Domains: domains, Hosts: hosts}, nil
}

// instanceHostsBody is PUT /api/instances/{id}/hosts' body.
type instanceHostsBody struct {
	Hosts map[string]string `json:"hosts"`
}

// instanceLabelBody is PUT /api/instances/{id}/label's body.
type instanceLabelBody struct {
	Label string `json:"label"`
}

func (s *Server) handleInstanceHosts(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b instanceHostsBody
	if !decodeStrict(w, r, &b, `{"hosts": {"<host router>": "<hostname>", ...}}`) {
		return
	}
	v, err := s.setHosts(requestActor(r), id, b.Hosts)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusBadGateway)
		return
	}
	writeJSON(w, v)
}

// setHosts is the hostname change's work (route and set_hosts); audited
// instance.update by the Hub. Changed but no longer resolvable (e.g. a
// concurrent delete) is a 409, never a zero-value answer.
func (s *Server) setHosts(a directory.Actor, id string, hosts map[string]string) (*hub.InstanceView, error) {
	s.rec("SetHosts", id, hosts)
	if err := s.Hub.SetHosts(id, hosts, a); err != nil {
		return nil, defaultStatus(err, http.StatusBadGateway)
	}
	v, ok := s.Hub.InstanceView(id)
	if !ok {
		return nil, &hub.StatusError{Status: http.StatusConflict, Err: errors.New("hostnames changed, but instance " + id + " can no longer be listed")}
	}
	return &v, nil
}

func (s *Server) handleInstanceLabel(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b instanceLabelBody
	if !decodeStrict(w, r, &b, `{"label": "<label>"}`) {
		return
	}
	v, err := s.setLabel(r.Context(), requestActor(r), id, b.Label)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusBadGateway)
		return
	}
	writeJSON(w, v)
}

// setLabel is the label change's work (route and set_instance_label,
// contract §11.9); audited instance.update by the Hub.
func (s *Server) setLabel(ctx context.Context, a directory.Actor, id, label string) (*hub.InstanceView, error) {
	s.rec("SetLabel", id, label)
	if err := s.Hub.SetLabel(ctx, id, label, a); err != nil {
		return nil, defaultStatus(err, http.StatusBadGateway)
	}
	v, ok := s.Hub.InstanceView(id)
	if !ok {
		return nil, &hub.StatusError{Status: http.StatusConflict, Err: errors.New("label changed, but instance " + id + " can no longer be listed")}
	}
	return &v, nil
}

// handleInstanceEnv: the instance's environment rows (§11.9).
func (s *Server) handleInstanceEnv(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	rows, err := s.envRows(id)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, rows)
}

// envView is GET /api/instances/{id}/env's answer.
type envView struct {
	Rows []hub.EnvRow `json:"rows"`
}

// envValueBody is PUT /api/instances/{id}/env/{name}'s body (a missing or
// null value is refused, 400).
type envValueBody struct {
	Value *string `json:"value"`
}

// envRows is the env rows' read (route and get_env): {"rows": […]}.
// Secret rows never carry a value.
func (s *Server) envRows(id string) (*envView, error) {
	rows, err := s.Hub.EnvRows(id)
	if err != nil {
		return nil, defaultStatus(err, http.StatusInternalServerError)
	}
	return &envView{Rows: rows}, nil
}

// handleSetEnvOverride overrides a variable or adds one ({"value"}).
func (s *Server) handleSetEnvOverride(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b envValueBody
	if !decodeStrict(w, r, &b, `{"value": "<text>"}`) {
		return
	}
	if b.Value == nil {
		http.Error(w, `"value" is required`, http.StatusBadRequest)
		return
	}
	res, err := s.setEnvOverride(requestActor(r), id, r.PathValue("name"), *b.Value)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, res)
}

// handleClearEnvOverride resets a variable to its default (an added one
// is removed).
func (s *Server) handleClearEnvOverride(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	res, err := s.clearEnvOverride(requestActor(r), id, r.PathValue("name"))
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, res)
}

// setEnvOverride is the override's work (route and set_env_override);
// audited settings.env by the Hub, never with the value.
func (s *Server) setEnvOverride(a directory.Actor, id, name, value string) (*hub.EnvChange, error) {
	s.rec("SetEnvOverride", id, name, value)
	res, err := s.Hub.SetEnvOverride(id, name, value, a)
	if err != nil {
		return nil, defaultStatus(err, http.StatusInternalServerError)
	}
	return res, nil
}

// clearEnvOverride is the reset's work (route and clear_env_override).
func (s *Server) clearEnvOverride(a directory.Actor, id, name string) (*hub.EnvChange, error) {
	s.rec("ClearEnvOverride", id, name)
	res, err := s.Hub.ClearEnvOverride(id, name, a)
	if err != nil {
		return nil, defaultStatus(err, http.StatusInternalServerError)
	}
	return res, nil
}

// deleteInstanceBody is DELETE /api/instances/{id}'s body.
type deleteInstanceBody struct {
	Confirm string `json:"confirm"`
	// Backup: false = the admin's explicit choice to delete without a
	// backup (§11.4); omitted, null or true = back up first. Only this
	// route takes it: the MCP's delete_instance always backs up.
	Backup *bool `json:"backup,omitempty"`
}

func (s *Server) handleDeleteInstance(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b deleteInstanceBody
	if !decodeStrict(w, r, &b, `{"confirm": "<instance-id>", "backup"?: false}`) {
		return
	}
	noBackup := b.Backup != nil && !*b.Backup
	if q, asked := r.URL.Query()["forget"]; asked {
		// Forget an orphaned instance (contract §11, multiple servers).
		if len(q) != 1 || q[0] != "1" {
			http.Error(w, "forget must be 1", http.StatusBadRequest)
			return
		}
		if b.Backup != nil {
			http.Error(w, "a forget never takes a backup: leave out backup", http.StatusBadRequest)
			return
		}
		s.rec("StartForget", id, b.Confirm)
		op, err := s.Hub.StartForget(id, b.Confirm, requestActor(r))
		noStore(w)
		if err != nil {
			writeErr(w, err, http.StatusBadGateway)
			return
		}
		writeAccepted(w, op)
		return
	}
	var op *hub.AsyncOp
	var err error
	if noBackup {
		s.rec("StartDeleteNoBackup", id, b.Confirm)
		op, err = s.Hub.StartDeleteWith(id, b.Confirm, requestActor(r), hub.DeleteOptions{NoBackup: true})
		err = defaultStatus(err, http.StatusBadGateway)
	} else {
		op, err = s.startDelete(requestActor(r), id, b.Confirm)
	}
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusBadGateway)
		return
	}
	writeAccepted(w, op)
}

// startDelete is the guarded delete's work (route and delete_instance;
// confirm = the id typed); audited instance.delete by the Hub.
func (s *Server) startDelete(a directory.Actor, id, confirm string) (*hub.AsyncOp, error) {
	s.rec("StartDelete", id, confirm)
	op, err := s.Hub.StartDelete(id, confirm, a)
	return op, defaultStatus(err, http.StatusBadGateway)
}

// handleDeleteBackup removes one archive for good (§11.5 "Deleting a
// backup"): DELETE /api/backups/{id}/{name} with {"confirm":
// "<id>/<name>"}, admins only; 204. Audited instance.backup_delete by
// the Hub. No MCP tool: the AI channel never deletes a backup.
func (s *Server) handleDeleteBackup(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	var b deleteBackupBody
	if !decodeStrict(w, r, &b, `{"confirm": "<instance-id>/<YYYYMMDDTHHMMSSZ>.tar"}`) {
		return
	}
	archive := r.PathValue("id") + "/" + r.PathValue("name")
	s.rec("DeleteBackup", archive, b.Confirm)
	if err := s.Hub.DeleteBackup(archive, b.Confirm, requestActor(r)); err != nil {
		writeErr(w, defaultStatus(err, http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// deleteBackupBody is DELETE /api/backups/{id}/{name}'s: the archive
// ("<id>/<name>") typed.
type deleteBackupBody struct {
	Confirm string `json:"confirm"`
}

// restoreBody is POST /api/instances/{id}/restore's.
type restoreBody struct {
	Archive string `json:"archive"`
}

// restoreAsBody is POST /api/instances/restore's (hosts and label are
// optional).
type restoreAsBody struct {
	Archive string            `json:"archive"`
	ID      string            `json:"id"`
	Hosts   map[string]string `json:"hosts,omitempty"`
	Label   string            `json:"label,omitempty"`
}

func (s *Server) handleBackups(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id := ""
	if r.PathValue("id") != "" {
		var ok bool
		if id, ok = instanceID(w, r); !ok {
			return
		}
	}
	list, err := s.listBackups(r.Context(), id)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, list)
}

// listBackups is the backups list (routes, list_backups and
// list_backups_all; id "" = every instance's, deleted ones included), with
// in_core filled from one core backup status read bounded by ctx.
func (s *Server) listBackups(ctx context.Context, id string) ([]hub.BackupEntry, error) {
	list, err := s.Hub.ListBackups(id)
	if err != nil {
		return nil, defaultStatus(err, http.StatusInternalServerError)
	}
	if list == nil {
		list = []hub.BackupEntry{}
	}
	s.Hub.FillInCore(ctx, list)
	return list, nil
}

func (s *Server) handleBackupInstance(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	op, err := s.startBackup(requestActor(r), id)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeAccepted(w, op)
}

func (s *Server) handleRestoreInstance(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b restoreBody
	if !decodeStrict(w, r, &b, `{"archive": "<instance-id>/<YYYYMMDDTHHMMSSZ>.tar"}`) {
		return
	}
	op, err := s.startRestore(requestActor(r), id, b.Archive)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeAccepted(w, op)
}

func (s *Server) handleRestoreAs(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	var b restoreAsBody
	if !decodeStrict(w, r, &b, `{"archive": "<instance-id>/<YYYYMMDDTHHMMSSZ>.tar", "id": "<new instance-id>", "hosts": {"<host router>": "<hostname>"} (optional), "label": "<label>" (optional)}`) {
		return
	}
	op, err := s.startRestoreAs(requestActor(r), b.Archive, b.ID, b.Hosts, b.Label)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeAccepted(w, op)
}

// startBackup, startRestore and startRestoreAs are the background
// operations' work (routes and backup_instance / restore_instance /
// restore_as); audited instance.backup|restore by the Hub.
func (s *Server) startBackup(a directory.Actor, id string) (*hub.AsyncOp, error) {
	s.rec("StartBackup", id)
	op, err := s.Hub.StartBackup(id, a)
	return op, defaultStatus(err, http.StatusInternalServerError)
}

func (s *Server) startRestore(a directory.Actor, id, archive string) (*hub.AsyncOp, error) {
	s.rec("StartRestore", id, archive)
	op, err := s.Hub.StartRestore(id, archive, a)
	return op, defaultStatus(err, http.StatusInternalServerError)
}

func (s *Server) startRestoreAs(a directory.Actor, archive, id string, hosts map[string]string, label string) (*hub.AsyncOp, error) {
	s.rec("StartRestoreAs", archive, id, hosts, label)
	op, err := s.Hub.StartRestoreAs(archive, id, a, hosts, label)
	return op, defaultStatus(err, http.StatusInternalServerError)
}

// writeAccepted answers a long operation the Hub runs in the background
// (enable, disable, restart, an AI switch, create, backup, restore,
// delete; contract §11.7): 202 with the op id and where to poll its op
// record.
func writeAccepted(w http.ResponseWriter, op *hub.AsyncOp) {
	writeJSONStatus(w, http.StatusAccepted, acceptedBody(op))
}

// acceptedBody is a long operation's 202 body (the Portcullis MCP's
// OpStarted too): poll names the operation (contract §11.7 "Op history").
func acceptedBody(op *hub.AsyncOp) OpStarted {
	return OpStarted{OpID: op.OpID, Op: op.Op, Instance: op.Instance, Poll: instanceOpPoll(op)}
}

// instanceOpPoll is where an instance operation's record is polled: the
// instance's op route with its op id.
func instanceOpPoll(op *hub.AsyncOp) string {
	return "/api/instances/" + op.Instance + "/op?op_id=" + op.OpID
}

// handleInstanceOp is an instance's op record (also of a deleted
// instance, or of a new id a restore creates). ?op_id=<16 hex>: that
// operation's record, running or ended (the op history, contract §11.7):
// 404 unknown or pruned, 400 malformed — poll it until running is false.
// Without it: the instance's current record.
func (s *Server) handleInstanceOp(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	noStore(w)
	if q, asked := r.URL.Query()["op_id"]; asked {
		if len(q) != 1 || !stopOpIDRe.MatchString(q[0]) {
			http.Error(w, "op_id must be 16 lowercase hex digits, once", http.StatusBadRequest)
			return
		}
		rec := s.Hub.OpByID(id, q[0])
		if rec == nil {
			http.Error(w, "no operation "+q[0]+" recorded for "+id, http.StatusNotFound)
			return
		}
		writeJSON(w, rec)
		return
	}
	rec := s.Hub.LastOp(id)
	if rec == nil {
		http.Error(w, "no operation recorded for "+id, http.StatusNotFound)
		return
	}
	writeJSON(w, rec)
}

// handleRuntime is GET /api/runtime (contract §11): the container engine,
// its verification and, under podman, the id maps and port start.
func (s *Server) handleRuntime(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	noStore(w)
	writeJSON(w, s.runtime(r.Context()))
}

// runtime is the runtime view (the route and get_runtime).
func (s *Server) runtime(ctx context.Context) hub.RuntimeView {
	s.rec("Runtime")
	return s.Hub.Runtime(ctx)
}

// handleInstanceOps is every instance's current record in short (the
// UI's card states in one request; contract §11.7).
func (s *Server) handleInstanceOps(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	noStore(w)
	writeJSON(w, s.Hub.OpSummaries())
}

// stopOpIDRe is an operation id (hub.newOpID: 16 lowercase hex digits).
var stopOpIDRe = hub.OpIDRe

// stopOpBody is POST /api/instances/{id}/op/stop's: {} or {"op_id"}.
// RawMessage: a present "op_id" is seen whatever its value, so
// {"op_id": null} is a 400, never read as {}. (omitempty only documents
// that the key is optional; it is a decode-only type.)
type stopOpBody struct {
	OpID json.RawMessage `json:"op_id,omitempty"`
}

// handleStopOp stops the instance's operation and undoes what it did
// (contract §11.7 "Stop"; body {"op_id": "<16 hex>"} — only that
// operation, another one now is 409 "the operation changed" with the
// current record, nothing stopped; {} — whatever runs, for API callers):
// 202 with the record (stopping); 409 with the record when nothing
// runs, past the point of no return or already stopping; 404 for an
// unknown instance or no record. Audited <op>.stop by the Hub.
func (s *Server) handleStopOp(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b stopOpBody
	const usage = `{} or {"op_id": "<16 hex>"}`
	if !decodeStrict(w, r, &b, usage) {
		return
	}
	expected := ""
	if b.OpID != nil {
		var id string
		if len(b.OpID) == 0 || b.OpID[0] != '"' || json.Unmarshal(b.OpID, &id) != nil || !stopOpIDRe.MatchString(id) {
			http.Error(w, "body must be "+usage, http.StatusBadRequest)
			return
		}
		expected = id
	}
	rec, err := s.stopOp(requestActor(r), id, expected)
	noStore(w)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSONStatus(w, http.StatusAccepted, rec)
}

// stopOp is the Stop's work (route and stop_op): expectedOpID "" stops
// whatever runs (a {} body: API callers), else only that operation (the
// route's {"op_id"} — the browser always sends the shown record's —, or
// stop_op: the one its class and confirmation were for); another is 409
// "the operation changed", judged by the Hub under the operation's lock. A 409 refusal
// carries the current record (recordError: the body / the tool error's
// JSON).
func (s *Server) stopOp(a directory.Actor, id, expectedOpID string) (*hub.OpRecord, error) {
	s.rec("StopOp", id)
	rec, err := s.Hub.StopOpExpect(id, a, expectedOpID)
	if err != nil {
		if rec != nil && errStatus(err, http.StatusInternalServerError) == http.StatusConflict {
			return nil, &recordError{err: err, rec: rec}
		}
		return nil, defaultStatus(err, http.StatusInternalServerError)
	}
	return rec, nil
}
