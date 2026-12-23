package hub

import (
	"context"
	"log"
	"reflect"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/runtime"

	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// App instances (contract §11). Every template in the catalog has a
// default instance whose id is the template id, with today's names and
// hostnames; it needs no state entry. Other instances live in state.yaml
// `instances`. Everything per app — enable state, settings, policies,
// public access, sign-in mode, published snapshot, ops record, env and
// override files, compose project — is keyed by instance id. In the Hub,
// an instance is a templates.Template view (Template.Instance) whose ID is
// the instance id.

// Instance states (contract §11.2).
const (
	StateCreated  = "created"
	StateEnabled  = "enabled"
	StateDisabled = "disabled"
	StateDeleting = "deleting"
	// StateRestoring: a same-instance restore started and hasn't finished
	// (an interrupted one is rolled back on the next restore or start).
	StateRestoring = "restoring"
	StateError     = "error"
	// The view-only states (multiple servers, contract §11.2): derived,
	// never persisted by the view. Precedence: deleting, moving,
	// orphaned, unreachable, then the persisted state.
	StateMoving      = "moving"
	StateOrphaned    = "orphaned"
	StateUnreachable = "unreachable"
)

// InstanceView is one instance as GET /api/instances shows it (§11.7).
type InstanceView struct {
	ID              string            `json:"id"`
	Template        string            `json:"template"`
	Default         bool              `json:"default"`
	State           string            `json:"state"`
	Hosts           map[string]string `json:"hosts"`
	AccessGroup     string            `json:"access_group"`
	AdminGroup      string            `json:"admin_group"`
	KeycloakClients []string          `json:"keycloak_clients"`
	Project         string            `json:"project"`
	// Label and Name (`<App> · <label>`) name the instance to people;
	// GroupsMode is "existing" for an instance bound to existing groups,
	// else "new" (contract §11.7, §11.9).
	Label      string `json:"label"`
	Name       string `json:"name"`
	GroupsMode string `json:"groups_mode"`
	// Setup: locked once the first start succeeded (§11.7, §13.18).
	Setup SetupView `json:"setup"`
	// Error says why an instance can't be resolved (state "error"): its
	// template is missing or no longer fits its hostnames.
	Error string `json:"error,omitempty"`
	// Compat is the instance's runtime verdict with its own
	// values (contract §11.10; podman and kubernetes, absent under Docker).
	Compat *templates.Compat `json:"compat,omitempty"`
	// Server is the server the instance runs on ("" = the primary); Move
	// is set while a move runs, MovedFrom while a move's source copy is
	// kept (contract §11.7; never a volume list).
	Server    string         `json:"server"`
	Move      *MoveView      `json:"move,omitempty"`
	MovedFrom *MovedFromView `json:"moved_from,omitempty"`
	// Bypass lists how the instance skips part of Portcullis's normal
	// protection (bypassLocked: open hosts and routers, public paths, a
	// weaker TLS tier); always an array (contract §11.7).
	Bypass []Bypass `json:"bypass"`
	// Databases are its declared database services' data versions and
	// upgrade states (contract §13.19; absent: none declared).
	Databases []DatabaseView `json:"databases,omitempty"`
	// Status is an enabled instance's container summary, filled in by
	// GET /api/instances only (StatusSummaries): null otherwise, and
	// when its server can't be read — StatusError then says why
	// (contract §11.7).
	Status      *InstanceStatus `json:"status"`
	StatusError string          `json:"status_error,omitempty"`
}

// MoveView is a running move as the views show it.
type MoveView struct {
	From      string    `json:"from"`
	To        string    `json:"to"`
	Phase     string    `json:"phase"`
	StartedAt time.Time `json:"started_at"`
}

// MovedFromView is a move's kept source copy: where and since when.
type MovedFromView struct {
	Server string    `json:"server"`
	At     time.Time `json:"at"`
}

// serverViewLocked fills v's server fields and its view state from e
// (precedence: deleting, moving, orphaned, unreachable, the rest).
// Caller holds mu.
func (h *Hub) serverViewLocked(v *InstanceView, e state.Instance) {
	v.Server = e.Server
	if m := e.Move; m != nil {
		v.Move = &MoveView{From: m.From, To: m.To, Phase: m.Phase, StartedAt: m.StartedAt}
	}
	if mf := e.MovedFrom; mf != nil {
		v.MovedFrom = &MovedFromView{Server: mf.Server, At: mf.At}
	}
	if v.State == StateDeleting {
		return
	}
	srv, placed := h.st.Servers[e.Server]
	switch {
	case e.State == state.InstanceMoving || e.Move != nil:
		v.State = StateMoving
	case e.State == state.InstanceOrphaned || (e.Server != "" && (!placed || srv.State == ServerRevoked)):
		v.State = StateOrphaned
	case e.Server != "" && (srv.State == ServerOffline || srv.State == ServerEnrolling):
		v.State = StateUnreachable
	}
}

// rebuildLocked recomputes the instance views from the catalog and state
// and the catalog's enabled flags and instance lists. Caller must hold mu
// (write).
func (h *Hub) rebuildLocked() {
	// The instance → server index follows state (an entry removed or
	// re-placed never keeps routing to its old server).
	defer h.noteServersLocked()
	extra := extraFunc(h.enrolledLocked())
	var out []templates.Template
	byTemplate := map[string][]string{}
	broken := map[string]string{}
	for i := range h.templates {
		t := &h.templates[i]
		// An instance kept on its previous template version (dbkept.go)
		// is built from its snapshot.
		if k := h.keptViewLocked(t.ID); k != nil {
			t = k
		}
		var hosts map[string]string
		if e, ok := h.st.Instances[t.ID]; ok && e.Template == t.ID && len(e.Hosts) > 0 {
			hosts = e.Hosts
		}
		v, err := h.newViewLocked(t, t.ID, hosts, extra)
		if err != nil {
			log.Printf("instance %s: %v", t.ID, err)
			broken[t.ID] = err.Error()
			continue
		}
		v.Enabled = h.st.IsEnabled(t.ID)
		out = append(out, v)
	}
	// A default instance kept on a version of a template the catalog no
	// longer has (§11.12: it keeps running its recorded version).
	for _, id := range sortedServices(h.keptViews) {
		if h.catalogLocked(id) != nil {
			continue
		}
		k := h.keptViews[id]
		if k.ID != id {
			continue
		}
		if e, ok := h.st.Instances[id]; ok && e.Template != id {
			continue
		}
		var hosts map[string]string
		if e, ok := h.st.Instances[id]; ok && len(e.Hosts) > 0 {
			hosts = e.Hosts
		}
		v, err := h.newViewLocked(&k, id, hosts, extra)
		if err != nil {
			log.Printf("instance %s: %v", id, err)
			broken[id] = err.Error()
			continue
		}
		v.Enabled = h.st.IsEnabled(id)
		out = append(out, v)
	}
	ids := make([]string, 0, len(h.st.Instances))
	for id := range h.st.Instances {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		e := h.st.Instances[id]
		if id == e.Template {
			continue // the default instance with stored hosts: above
		}
		t := h.catalogLocked(e.Template)
		if k := h.keptViewLocked(id); k != nil {
			t = k
		}
		if t == nil {
			// Fail-closed via the published snapshot; listed as error.
			broken[id] = "template " + e.Template + " is missing"
			continue
		}
		v, err := h.newViewLocked(t, id, e.Hosts, extra)
		if err != nil {
			// Kept (listed as error, enforced from its published snapshot)
			// rather than dropped: its containers may still run.
			log.Printf("instance %s: %v", id, err)
			broken[id] = err.Error()
			continue
		}
		v.Enabled = h.st.IsEnabled(id)
		out = append(out, v)
	}
	for i := range h.templates {
		t := &h.templates[i]
		t.Enabled = h.st.IsEnabled(t.ID)
	}
	for _, v := range out {
		byTemplate[v.TemplateID] = append(byTemplate[v.TemplateID], v.ID)
	}
	for i := range h.templates {
		h.templates[i].Instances = byTemplate[h.templates[i].ID]
	}
	h.instances = out
	h.brokenInstances = broken
	h.dropHostHeadersLocked()
	h.kickMailSendersLocked()
}

// pendingLocked refuses (409) changes to an instance a guarded delete or
// a restore hasn't finished ("deleting" / "restoring"). Caller must hold
// mu.
func (h *Hub) pendingLocked(id string) error {
	if fid, ok := h.folderApplying[id]; ok {
		name := fid
		if f, ok := h.st.Folders[fid]; ok {
			name = f.Name
		}
		return statusErr(409, "shared folder %s is being applied to %s: try again when it has finished", name, id)
	}
	switch e := h.st.Instances[id]; e.State {
	case state.InstanceMoving:
		return statusErr(409, "instance %s is being moved: wait for the move (or its recovery) to end", id)
	case state.InstanceDeleting:
		return statusErr(409, "instance %s is being deleted: delete it again to finish", id)
	case state.InstanceRestoring:
		if e.RestoreAs != "" {
			return statusErr(409, "instance %s is being restored from %s (a restore into a new id): wait for it — an interrupted one is removed at the next Hub start, or delete it", id, e.RestoreAs)
		}
		return statusErr(409, "instance %s has an unfinished restore: restore it again (its pre-restore backup %s is put back first)", id, e.Backup)
	}
	return nil
}

// pending is pendingLocked taking mu.
func (h *Hub) pending(id string) error {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.pendingLocked(id)
}

// catalogLocked returns the catalog entry of a template id. Caller must
// hold mu.
func (h *Hub) catalogLocked(templateID string) *templates.Template {
	for i := range h.templates {
		if h.templates[i].ID == templateID {
			return &h.templates[i]
		}
	}
	return nil
}

// instanceTemplateLocked returns the template id of instance id ("" if
// unknown). Caller must hold mu.
func (h *Hub) instanceTemplateLocked(id string) string {
	if e, ok := h.st.Instances[id]; ok {
		return e.Template
	}
	if h.catalogLocked(id) != nil {
		return id
	}
	return ""
}

// keepsListed: ops holds a record for id that keeps a default instance
// with no state entry listed — any but a finished, successful delete's.
// That record outlives the instance (§11.7: its outcome stays readable)
// but the instance is gone (§11.4: the template stays in the catalog,
// nothing is installed).
func keepsListed(ops map[string]OpRecord, id string) bool {
	r, ok := ops[id]
	return ok && !deletedRecord(r)
}

// deletedRecord: r is a finished, successful delete's (or forget's) record.
func deletedRecord(r OpRecord) bool { return r.Op == OpDelete && r.OK && !r.Running }

// listed is the Apps page's rule for an instance view t: what "installed"
// means everywhere (Instances, the app-update record, fleet, batches and
// window, the database-upgrade fleet). Every instance but a template's
// default one is installed (it has a state entry); the default instance
// is installed when it is enabled, has a state entry (inState), or a
// lifecycle record that keeps it listed (keepsListed). A default
// instance of a template nobody installed, or whose install was deleted,
// is not: the fleet-wide loops over h.instances skip it.
func listed(t *templates.Template, inState bool, ops map[string]OpRecord) bool {
	return !t.IsDefault() || t.Enabled || inState || keepsListed(ops, t.ID)
}

// installedLocked is listed for t with the Hub's own state and op
// records. Caller holds mu (read or write), not opsMu.
func (h *Hub) installedLocked(t *templates.Template) bool {
	if t == nil {
		return false
	}
	_, inState := h.st.Instances[t.ID]
	if !t.IsDefault() || t.Enabled || inState {
		return true
	}
	h.opsMu.Lock()
	r, ok := h.ops[t.ID]
	h.opsMu.Unlock()
	return ok && !deletedRecord(r)
}

// installedViewLocked is id's view when id is installed (installedLocked),
// else nil. Caller holds mu, not opsMu.
func (h *Hub) installedViewLocked(id string) *templates.Template {
	if v := h.findLocked(id); h.installedLocked(v) {
		return v
	}
	return nil
}

// Instances lists every instance, sorted by id: the default instance of
// each template that is enabled or has a lifecycle record (not a
// finished delete's: keepsListed), and every instance in state (listed).
func (h *Hub) Instances() []InstanceView {
	h.mu.RLock()
	defer h.mu.RUnlock()
	h.opsMu.Lock()
	ops := make(map[string]OpRecord, len(h.ops))
	for k, v := range h.ops {
		ops[k] = v
	}
	h.opsMu.Unlock()
	out := []InstanceView{}
	for i := range h.instances {
		t := &h.instances[i]
		e, inState := h.st.Instances[t.ID]
		if !listed(t, inState, ops) {
			continue
		}
		v := h.instanceViewLocked(t)
		op, hasOp := ops[t.ID]
		switch {
		case e.State == state.InstanceDeleting:
			v.State = StateDeleting
		case e.State == state.InstanceRestoring:
			v.State = StateRestoring
		case hasOp && op.Failed():
			v.State = StateError
		case t.Enabled:
			v.State = StateEnabled
		case e.State == state.InstanceCreated:
			v.State = StateCreated
		default:
			v.State = StateDisabled
		}
		h.serverViewLocked(&v, e)
		out = append(out, v)
	}
	for id, reason := range h.brokenInstances {
		e, inState := h.st.Instances[id]
		tid := e.Template
		if !inState {
			tid = id
		}
		st := StateError
		switch e.State {
		case state.InstanceDeleting:
			st = StateDeleting
		case state.InstanceRestoring:
			st = StateRestoring
		}
		// Named like a resolved one (instanceName, instanceLabel's
		// default) with what is known: the manifest's name when its
		// template is in the catalog, else the template id.
		app := tid
		if ct := h.catalogLocked(tid); ct != nil {
			app = ct.Manifest.Name
		}
		label := e.Label
		switch {
		case label != "":
		case id == tid:
			label = app
		default:
			label = id
		}
		out = append(out, InstanceView{ID: id, Template: tid, Default: id == tid, State: st, Error: reason,
			Hosts: copyMap(e.Hosts), KeycloakClients: []string{}, Project: projectName(id),
			AccessGroup: e.UsersGroup, AdminGroup: e.AdminsGroup,
			Label: label, Name: displayName(app, label), GroupsMode: groupsMode(e), Setup: h.setupViewLocked(id), Bypass: []Bypass{}})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// instanceViewLocked is instance t's view without its state: groups
// from instanceGroupsLocked, label and name. Caller holds mu.
func (h *Hub) instanceViewLocked(t *templates.Template) InstanceView {
	n := t.NamesFor(t.ID)
	users, admins := h.instanceGroupsLocked(t)
	v := InstanceView{ID: t.ID, Template: t.TemplateID, Default: t.IsDefault(), Hosts: copyMap(t.Hosts),
		AccessGroup: users, AdminGroup: admins, KeycloakClients: append([]string{}, n.Clients...), Project: n.Project,
		Label: instanceLabel(t), Name: instanceName(t), GroupsMode: groupsMode(h.st.Instances[t.ID]), Setup: h.setupViewLocked(t.ID),
		Bypass: h.bypassLocked(t), Databases: h.instanceDatabasesLocked(t.ID)}
	if h.compatOn() {
		c := h.instanceCompat(t, h.st.Settings[t.ID])
		v.Compat = &c
	}
	return v
}

func copyMap(m map[string]string) map[string]string {
	out := make(map[string]string, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// CreateInstance creates instance id of a template without enabling it
// (state "created", contract §11.1–11.3), with no label stored (it shows
// its default, §11.9) and its derived groups: createEntry with only
// those. The API path (createInstance) requires a label.
func (h *Hub) CreateInstance(templateID, id string, hosts map[string]string) error {
	_, err := h.createEntry(CreateRequest{Template: templateID, ID: id, Hosts: hosts}, "", "")
	return err
}

// priorSettings is a default instance's settings entry (exists or not)
// right before its first create stored the setup values in it (§11.9):
// what undoing that create puts back exactly (removeNewInstance). In
// memory only (on the operation's Progress), never in a record.
type priorSettings struct {
	had bool
	s   state.InstanceSettings
	// pick: the default instance's sign-in template pick its entry held
	// before the create (pickOnlyEntry): an undo puts it back.
	pick string
}

// pickOnlyEntry: a default instance's state entry that holds nothing but
// a sign-in template pick (a save on the implicit default instance
// creates one): it doesn't make the instance exist (§11.9 "First
// instance").
func pickOnlyEntry(e state.Instance, id string) bool {
	e.SignInTemplate = ""
	return e.Template == id && entryHoldsNothing(e)
}

// createEntry creates instance req.ID of req.Template without enabling
// it (state "created", contract §11.1–11.3), storing req.Label and the
// binding users / admins ("" = the derived names, §11.9). Hosts nil
// means the defaults on the main domain. id = the template id creates
// the template's first instance, its default instance (§11.9 "First
// instance"): accepted while it has no state entry and isn't enabled.
// Refused before anything is created: a bad id (400), a single
// template (409), and any derived-name or hostname collision (409).
// A default instance's create answers its settings entry as it was
// before (priorSettings; nil for any other instance).
func (h *Hub) createEntry(req CreateRequest, users, admins string) (*priorSettings, error) {
	templateID, id, hosts := req.Template, req.ID, req.Hosts
	def := id == templateID
	if !def {
		if !templates.InstanceIDRe.MatchString(id) {
			return nil, fieldErr(400, "id", CodeInvalid, "instance id %q must match %s", id, templates.InstanceIDRe)
		}
		if strings.HasPrefix(id, templates.ReservedInstancePrefix) {
			return nil, fieldErr(400, "id", CodeNotAllowed, "instance id %q: ids starting with %q are reserved", id, templates.ReservedInstancePrefix)
		}
	} else if !templates.ValidID(id) {
		return nil, fieldErr(400, "id", CodeInvalid, "invalid template id %q", id)
	}
	if err := templates.CheckIDShape(id); err != nil {
		return nil, fieldErr(400, "id", CodeInvalid, "instance %v", err)
	}
	h.mu.RLock()
	cur, exists := h.st.Instances[id]
	exists = exists && !(def && pickOnlyEntry(cur, id))
	exists = exists || (def && h.st.IsEnabled(id))
	h.mu.RUnlock()
	if exists {
		return nil, fieldErr(409, "id", CodeTaken, "instance %s already exists", id)
	}
	// A recorded copy of id on the target (final review M1): never adopted.
	if keptOn(cur, req.Server) {
		return nil, fieldErr(409, "server", CodeInUse, "%s still holds an earlier copy of %s: remove it first", serverLabel(req.Server), id)
	}
	// Runtime compatibility (contract §11.10): a template that can't run
	// here is never created (the API's create and restore into a new id
	// come through here too).
	if h.compatOn() && req.Server == "" {
		h.mu.RLock()
		var tc *templates.Template
		if t := h.catalogLocked(templateID); t != nil {
			c := *t
			tc = &c
		}
		h.mu.RUnlock()
		if tc != nil {
			if err := compatRefusal(id, h.templateCompat(tc)); err != nil {
				return nil, err
			}
		}
	}
	// A leftover project of that name (e.g. a deleted instance whose
	// containers survived) is someone else's: refuse. Docker first, never
	// under mu.
	// The engine it will run on (Task 10: a worker's for a placement).
	target, terr := h.rtForServer(req.Server)
	if terr != nil {
		return nil, terr
	}
	if !h.noEngine() {
		cs, err := target.List(context.Background(), runtime.Filter{Instance: id})
		if err != nil && req.Server != "" && docker.IsNotFound(err) {
			// A worker's agent answers 404 for a project it holds no bundle
			// of (its scope, contract §17.4): none there.
			cs, err = nil, nil
		}
		if err != nil {
			return nil, statusErr(503, "cannot check for an existing compose project %s: %v", projectName(id), err)
		}
		for _, c := range cs {
			if c.Project == projectName(id) {
				return nil, fieldErr(409, "id", CodeTaken, "compose project %s already exists (stop and remove it first)", projectName(id))
			}
		}
	}
	// Nor may it adopt an existing volume: a deleted instance's leftover,
	// or anything else's (§11.1). The default instance's volume names are
	// its own (it exists implicitly, §11.1: a disabled one keeps its
	// data), so its first create doesn't check them.
	if !h.noEngine() && !def {
		h.mu.RLock()
		var want map[string]string
		if t := h.catalogLocked(templateID); t != nil {
			want = h.volumeNamesFor(t, id)
		}
		h.mu.RUnlock()
		vs, err := target.ListVolumes(context.Background(), runtime.Filter{})
		if err != nil {
			return nil, statusErr(503, "cannot check for existing volumes: %v", err)
		}
		mine := map[string]bool{}
		for _, n := range want {
			mine[strings.ToLower(n)] = true
		}
		for _, v := range vs {
			if mine[strings.ToLower(v.Name)] || v.Labels[docker.LabelProject] == projectName(id) {
				return nil, fieldErr(409, "id", CodeTaken, "volume %s already exists (a leftover of a deleted instance or someone else's): remove it, or choose another instance id", v.Name)
			}
		}
	}

	// The binding checked once more right before the commit (§11.9): a
	// users group that became privileged meanwhile is refused.
	if req.recheck != nil {
		if err := req.recheck(); err != nil {
			return nil, err
		}
	}
	runtime := h.runtimeCopy() // driftMu before mu
	h.mu.Lock()
	defer h.mu.Unlock()
	t := h.catalogLocked(templateID)
	if t == nil {
		return nil, statusErr(404, "template not found: %s", templateID)
	}
	cur, ok := h.st.Instances[id]
	if (ok && !(def && pickOnlyEntry(cur, id))) || (def && h.st.IsEnabled(id)) {
		return nil, fieldErr(409, "id", CodeTaken, "instance %s already exists", id)
	}
	if !def {
		if !t.Manifest.Multi() {
			return nil, fieldErr(409, "id", CodeNotAllowed, "template %s is instances: single — it runs only as its default instance%s", templateID, singleReason(t))
		}
		if err := h.checkInstanceNamesLocked(t, id); err != nil {
			return nil, err
		}
		if c := templates.CoreContainerClash(id, t.Services); c != "" {
			return nil, fieldErr(409, "id", CodeNotAllowed, "instance id %s: its container %s would be a core service's container name", id, c)
		}
		if err := aliasesFitInstance(t, id); err != nil {
			return nil, err
		}
	}
	if hosts == nil && def {
		hosts = t.DefaultHosts(h.cfg.Domain)
	} else if hosts == nil {
		var err error
		if hosts, err = defaultHostsFor(t, id, h.cfg.Domain); err != nil {
			return nil, err
		}
	}
	view, err := h.resolveHostsLocked(t, id, hosts, nil)
	if err != nil {
		return nil, err
	}
	if err := h.checkInstanceHostsLocked(&view, runtime); err != nil {
		return nil, err
	}
	// The setup choices (§11.9) against what is stored (a default
	// instance's earlier settings: a fixed choice stays locked once it
	// started) and the required / requires rules: refused before
	// anything is created.
	// The values parseSetup checked (every save check), only against the
	// catalog they were checked against: a source sync since is a 409,
	// never a second, partial parse. Then every setup option's effective
	// value is stored (pinSetupValuesLocked): a later default change
	// can't move a choice.
	var prior *priorSettings
	if def {
		s, had := h.st.Settings[id]
		prior = &priorSettings{had: had, s: s.Clone(), pick: cur.SignInTemplate}
	}
	next := h.st.Settings[id].Clone()
	if len(req.Setup) > 0 {
		if !req.checked {
			return nil, statusErr(500, "instance %s: setup values reached the create unchecked", id)
		}
		if h.catalogGen != req.setupGen {
			return nil, fieldErr(409, "", CodeSyncing, "the template changed while creating: try again")
		}
		if req.setup != nil {
			if next, _, _, _, err = h.nextSettingsLocked(t, next, req.setup); err != nil {
				return nil, setupField(err)
			}
		}
	}
	next = h.pinSetupValuesLocked(t, next, false)
	setupNext := &next
	if req.Server != "" {
		if err := h.placeableLocked(req.Server); err != nil {
			return nil, err
		}
	}
	e := state.Instance{ID: id, Template: templateID, Hosts: view.Hosts, State: state.InstanceCreated,
		Label: req.Label, UsersGroup: users, AdminsGroup: admins, SignInTemplate: cur.SignInTemplate, Server: req.Server}
	if def && !hasImmutableHosts(t) && reflect.DeepEqual(view.Hosts, t.DefaultHosts(h.cfg.Domain)) {
		// The default instance on its default hostnames stores none: a
		// main-domain change moves them (§11.3).
		e.Hosts = nil
	}
	h.st.Instances[id] = e
	h.noteInstanceServer(id, req.Server)
	if setupNext != nil {
		// Stored as the instance's values before anything starts.
		if setupNext.IsZero() {
			delete(h.st.Settings, id)
		} else {
			h.st.Settings[id] = *setupNext
		}
	}
	h.rebuildLocked()
	if v := h.findLocked(id); v != nil {
		h.seedSettingsLocked(v)
		h.seedAIProvidersLocked(v)
		h.recordClientsLocked(v)
	}
	h.saveLocked()
	log.Printf("instance %s of %s created (hosts %v)", id, templateID, view.Hosts)
	return prior, nil
}

// singleReason points at the template's notes for why it is single.
func singleReason(t *templates.Template) string {
	if strings.TrimSpace(t.Manifest.Auth.Notes) != "" {
		return " (see the template's auth notes for why)"
	}
	return ""
}

// checkInstanceNamesLocked refuses an id whose derived names (§11.2)
// collide with any template's default instance (enabled or not), with any
// template id, or with another instance (§11.1). Caller must hold mu.
func (h *Hub) checkInstanceNamesLocked(t *templates.Template, id string) error {
	if _, ok := h.st.Instances[id]; ok {
		return fieldErr(409, "id", CodeTaken, "instance %s already exists", id)
	}
	if h.templateIDs[id] || h.catalogLocked(id) != nil {
		return fieldErr(409, "id", CodeTaken, "instance id %s is a template id (the default instance of that template)", id)
	}
	r := h.reservationsLocked(func(tid string) *templates.Template { return h.catalogLocked(tid) }, "")
	for _, tt := range h.allTemplates {
		for _, c := range nameClaims(tt.NamesFor(tt.ID)) {
			r.exact[c] = "the default instance of " + tt.ID
		}
	}
	if c, who := r.match(nameClaims(t.NamesFor(id))); who != "" {
		kind, name, _ := strings.Cut(c, "\x00")
		return fieldErr(409, "id", CodeTaken, "instance id %s: its %s %s is already used by %s", id, kind, name, who)
	}
	return nil
}

// reservations are names existing instances hold: exact claims
// (nameClaims form) and, for instances whose template can't be resolved,
// prefixes of the names they may derive.
type reservations struct {
	exact    map[string]string // claim → owner
	prefixes []struct{ prefix, who string }
}

// match returns the first claim (and its owner) that is reserved.
func (r *reservations) match(claims []string) (string, string) {
	for _, c := range claims {
		if who, ok := r.exact[c]; ok {
			return c, who
		}
		for _, p := range r.prefixes {
			if strings.HasPrefix(c, p.prefix) {
				return c, p.who
			}
		}
	}
	return "", ""
}

// reservationsLocked collects the names every instance in state holds,
// whether or not its template resolves (a missing template must not free
// its instances' names, §11.1): for each non-default instance id, its
// project, users_<id>, admin_<id> and client <id> always; its exact
// derived names when lookup finds its template, else the patterns
// portcullis_<id>-* (volumes), <id>-* (further clients) and <id>_*
// (Traefik names). Default
// instances whose template is missing keep their project and the groups
// of their published snapshot. Instances of skipTemplate (and its default
// instance) are left out. Caller must hold mu.
func (h *Hub) reservationsLocked(lookup func(templateID string) *templates.Template, skipTemplate string) *reservations {
	r := &reservations{exact: map[string]string{}}
	claim := func(kind, name, who string) {
		r.exact[kind+"\x00"+strings.ToLower(name)] = who
	}
	ids := make([]string, 0, len(h.st.Instances))
	for id := range h.st.Instances {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		e := h.st.Instances[id]
		if id == e.Template || (skipTemplate != "" && e.Template == skipTemplate) {
			continue
		}
		who := "instance " + id
		claim("project", projectName(id), who)
		claim("group", "users_"+id, who)
		claim("group", "admin_"+id, who)
		claim("Keycloak client", id, who)
		if ot := lookup(e.Template); ot != nil {
			for _, c := range nameClaims(ot.NamesFor(id)) {
				r.exact[c] = who
			}
			continue
		}
		who += " (template " + e.Template + " missing)"
		snapshotClaims(r, h.st.Published[id], who)
		r.prefixes = append(r.prefixes,
			struct{ prefix, who string }{"volume\x00portcullis_" + id + "-", who},
			struct{ prefix, who string }{"Keycloak client\x00" + id + "-", who},
			struct{ prefix, who string }{traefikClaim + "\x00" + templates.InstanceName(id, ""), who})
	}
	// Default instances whose template is gone: last known names.
	for id, snap := range h.st.Published {
		if id == skipTemplate || lookup(id) != nil {
			continue
		}
		if e, ok := h.st.Instances[id]; ok && e.Template != id {
			continue // a non-default instance: above
		}
		who := "the default instance of " + id + " (template missing)"
		claim("project", projectName(id), who)
		if snap.AccessGroup != "" {
			claim("group", snap.AccessGroup, who)
		}
		if snap.AdminGroup != "" {
			claim("group", snap.AdminGroup, who)
		}
		snapshotClaims(r, snap, who)
	}
	return r
}

// snapshotClaims adds the volume, Keycloak client and Traefik names a
// published snapshot records (an enabled instance whose template is
// missing keeps them, §11.1).
func snapshotClaims(r *reservations, snap state.PublishedApp, who string) {
	for _, v := range snap.Volumes {
		r.exact["volume\x00"+strings.ToLower(v)] = who
	}
	for _, c := range snap.Clients {
		r.exact["Keycloak client\x00"+strings.ToLower(c)] = who
	}
	for _, n := range snap.Traefik {
		r.exact[traefikClaim+"\x00"+strings.ToLower(n)] = who
	}
}

// nameClaims are an instance's derived names as comparable claims
// ("<kind>\x00<lower-cased name>", §11.1: case-insensitive), in a fixed
// order: project, groups, volumes (by key), Keycloak clients, Traefik
// names.
func nameClaims(n templates.InstanceNames) []string {
	var out []string
	add := func(kind, name string) {
		if name != "" {
			out = append(out, kind+"\x00"+strings.ToLower(name))
		}
	}
	add("project", n.Project)
	add("group", n.AccessGroup)
	add("group", n.AdminGroup)
	keys := make([]string, 0, len(n.Volumes))
	for k := range n.Volumes {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		add("volume", n.Volumes[k])
	}
	for _, c := range n.Clients {
		add("Keycloak client", c)
	}
	for _, c := range n.Traefik {
		add(traefikClaim, c)
	}
	return out
}

// traefikClaim is the claim kind of a Traefik router / service /
// middleware name (Traefik merges same-name objects across containers: a
// template defining another app's service name would receive its traffic,
// forward-auth identity headers included).
const traefikClaim = "Traefik name"

// defaultClaimKinds: the claims two templates' default instances may not
// share (Discover; the first template — enabled ones first — keeps them).
// Groups are left out: templates may share an access group on purpose.
var defaultClaimKinds = map[string]bool{"volume": true, traefikClaim: true}

// defaultClaims are t's default-instance claims of defaultClaimKinds.
func defaultClaims(t *templates.Template) []string {
	var out []string
	for _, c := range nameClaims(t.NamesFor(t.ID)) {
		if kind, _, _ := strings.Cut(c, "\x00"); defaultClaimKinds[kind] {
			out = append(out, c)
		}
	}
	return out
}

// claimCollision reports (as "<kind> <name> of <owner>") whether template
// t's default instance would use a name an existing instance of another
// template holds (reservationsLocked; byID resolves templates discovered
// now). Caller must hold mu.
func (h *Hub) claimCollision(t *templates.Template, byID map[string]*templates.Template) string {
	r := h.reservationsLocked(func(tid string) *templates.Template { return byID[tid] }, t.ID)
	if c, who := r.match(nameClaims(t.NamesFor(t.ID))); who != "" {
		kind, name, _ := strings.Cut(c, "\x00")
		return kind + " " + name + " of " + who
	}
	return ""
}

// templateDir is the directory name of t's support files under
// <core>/templates (shared by all its instances).
func templateDir(t *templates.Template) string {
	if t.TemplateID != "" {
		return t.TemplateID
	}
	return t.ID
}

// firstClaimed returns the first of claims already in claimed, and its
// owner.
func firstClaimed(claims []string, claimed map[string]string) (string, string) {
	for _, c := range claims {
		if who, ok := claimed[c]; ok {
			return c, who
		}
	}
	return "", ""
}

// recordClientsLocked records view v's Keycloak client ids on its state
// entry (none: nothing; review B-M3). Caller holds mu (write).
func (h *Hub) recordClientsLocked(v *templates.Template) bool {
	in, ok := h.st.Instances[v.ID]
	if !ok {
		return false
	}
	ids := append([]string{}, in.KeycloakClients...)
	for _, c := range v.Manifest.Clients {
		if c.ClientID != "" && !slices.Contains(ids, c.ClientID) {
			ids = append(ids, c.ClientID)
		}
	}
	if len(ids) == len(in.KeycloakClients) {
		return false
	}
	slices.Sort(ids)
	in.KeycloakClients = ids
	h.st.Instances[v.ID] = in
	return true
}
