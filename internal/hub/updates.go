package hub

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// App updates (contract §11.12; design 2026-12-09): what an instance's
// held update changes, whether the window would run it, and its preview.
// The hold itself is updates_hold.go, the op updates_op.go, the window
// and the batch updates_auto.go.

// Update statuses.
const (
	UpdateCurrent   = "current"   // it runs the catalog's version
	UpdateAvailable = "available" // held: an update applies it
	UpdateDatabase  = "database"  // the database must be upgraded first (§13.19)
	UpdateMail      = "mail"      // the wired mail provider: its Mail tab (§19.9)
	UpdateFailedSt  = "failed"    // its last update failed (paused)
)

// Change kinds beyond the image kinds.
const (
	ChangeAdded    = "added"
	ChangeRemoved  = "removed"
	ChangeDatabase = "database"
)

// UpdateChange is one service's change.
type UpdateChange struct {
	Service string `json:"service"`
	Change  string `json:"change"` // patch | minor | major | added | removed | database
	From    string `json:"from,omitempty"`
	To      string `json:"to,omitempty"`
	// Advisories the change fixes (the target's updates.security).
	Advisories []string `json:"advisories,omitempty"`
}

// RevisionView is a template revision as the views show it.
type RevisionView struct {
	Commit     string            `json:"commit,omitempty"`
	RecordedAt *time.Time        `json:"recorded_at,omitempty"`
	Images     map[string]string `json:"images"`
}

// UpdateSecurity is a held update's security part.
type UpdateSecurity struct {
	Advisories []string   `json:"advisories"`
	Since      *time.Time `json:"since,omitempty"`
	// Overdue: a patch/minor security update held longer than the
	// security delay (the doctor warns).
	Overdue bool `json:"overdue"`
}

// UpdateView is one instance's update state (GET /api/updates).
type UpdateView struct {
	Instance string `json:"instance"`
	Template string `json:"template"`
	Enabled  bool   `json:"enabled"`
	Mode     string `json:"mode"`
	Status   string `json:"status"`
	// Kind is the update's kind (patch | minor | major; "" when none).
	Kind string `json:"kind,omitempty"`
	// Automatic: the window would run it.
	Automatic bool `json:"automatic"`
	// Reason: why it can't update now, or what holds it.
	Reason        string                 `json:"reason,omitempty"`
	Since         *time.Time             `json:"since,omitempty"`
	Security      *UpdateSecurity        `json:"security,omitempty"`
	Failed        *state.UpdateFailure   `json:"failed,omitempty"`
	Current       RevisionView           `json:"current"`
	Target        *RevisionView          `json:"target,omitempty"`
	Changes       []UpdateChange         `json:"changes"`
	TemplateMajor *TemplateMajorChange   `json:"template_major,omitempty"`
	Databases     []UpdateDatabaseChange `json:"databases,omitempty"`
	// SharedFilesMixed: another instance of its template runs another
	// revision and the template has support files (they are shared:
	// update them together).
	SharedFilesMixed bool `json:"shared_files_mixed"`
	// MailHeld (status mail): the mail provider waits for a template
	// change to be confirmed in its Mail tab.
	MailHeld bool `json:"mail_held,omitempty"`
	// Updating: the instance's update op is running (alone or in a
	// batch): where it is.
	Updating *UpdateNow `json:"updating,omitempty"`
}

// UpdateNow is a running update's position: its running step (1-based
// Index of Total), when that step and the update started, and every
// step's label and state in order.
type UpdateNow struct {
	OpID      string     `json:"op_id"`
	Step      string     `json:"step"`
	Index     int        `json:"index"`
	Total     int        `json:"total"`
	StartedAt time.Time  `json:"started_at"`
	StepAt    *time.Time `json:"step_at,omitempty"`
	Steps     []Step     `json:"steps"`
	// The record's actor and Stop state (§11.7), so a batch's inline
	// details show the progress panel's notes without another request.
	Actor           string `json:"actor,omitempty"`
	Stoppable       bool   `json:"stoppable"`
	Stopping        bool   `json:"stopping,omitempty"`
	PointOfNoReturn bool   `json:"point_of_no_return,omitempty"`
}

// updateNow reads id's running update op (nil: none running).
func (h *Hub) updateNow(id string) *UpdateNow {
	r := h.LastOp(id)
	if r == nil || !r.Running || r.Op != OpUpdate {
		return nil
	}
	n := &UpdateNow{OpID: r.OpID, Total: len(r.Steps), StartedAt: r.At, Steps: r.Steps,
		Actor: r.Actor, Stoppable: r.Stoppable, Stopping: r.Stopping, PointOfNoReturn: r.PointOfNoReturn}
	for i, s := range r.Steps {
		if s.State == StepRunning {
			n.Step, n.Index, n.StepAt = s.Label, i+1, s.StartedAt
			break
		}
	}
	return n
}

// TemplateMajorChange is the template's own major moving.
type TemplateMajorChange struct {
	From int `json:"from"`
	To   int `json:"to"`
}

// UpdateDatabaseChange is a declared database whose major the target moves.
type UpdateDatabaseChange struct {
	Service string `json:"service"`
	From    string `json:"from"`
	To      string `json:"to"`
}

// updateTargetLocked is id's update target: the catalog's version of a
// held instance (nil: not held, or no catalog template). Caller holds mu.
func (h *Hub) updateTargetLocked(id string) *templates.Template {
	k, ok := h.st.KeptTemplates[id]
	if !ok {
		return nil
	}
	_ = k
	return h.dbTargetLocked(id)
}

// updateViewLocked computes id's view (nil: unknown instance, or one that
// isn't installed — the default instance of a template nobody installed,
// or whose install was deleted: listed's rule — so the fleet, the counts,
// the batches, the window and a single update never see it). Caller
// holds mu, not opsMu.
func (h *Hub) updateViewLocked(id string, now time.Time) *UpdateView {
	v := h.installedViewLocked(id)
	if v == nil {
		return nil
	}
	u := &UpdateView{Instance: id, Template: v.TemplateID, Enabled: h.st.IsEnabled(id), Mode: h.st.UpdateMode(id), Status: UpdateCurrent, Changes: []UpdateChange{}}
	cur := templates.ServiceImages(v.ReadCompose())
	u.Current = RevisionView{Images: cur}
	if rec, ok := h.st.Revisions[id]; ok {
		at := rec.RecordedAt
		u.Current.Commit, u.Current.RecordedAt = rec.Commit, &at
	}
	if f, ok := h.st.UpdateFailed[id]; ok {
		fc := f
		u.Failed = &fc
	}
	if p := h.st.Mail.Provider; p != nil && p.Instance == id {
		u.Status = UpdateMail
		u.Reason = "the mail provider updates through its Mail tab (it is held after a template change until it is confirmed there)"
		if h.st.Mail.Held != nil {
			u.Reason = h.st.Mail.Held.Reason
			u.MailHeld = true
		}
		return u
	}
	k, held := h.st.KeptTemplates[id]
	if !held {
		if u.Failed != nil {
			u.Status = UpdateFailedSt
		}
		return u
	}
	since := k.Since
	u.Since = &since
	target := h.updateTargetLocked(id)
	if target == nil {
		u.Status, u.Reason = UpdateAvailable, "its template is no longer in the catalog: it keeps running its recorded version"
		if k.Kind != state.KeptUpdate {
			u.Status, u.Reason = UpdateDatabase, k.Reason
		}
		return u
	}
	to := templates.ServiceImages(target.ReadCompose())
	u.Target = &RevisionView{Images: to}
	kind := templates.ChangeNone
	dbMajor := map[string]UpdateDatabaseChange{}
	oldDB := map[string]templates.Database{}
	for _, d := range v.Manifest.Databases {
		oldDB[d.Service] = d
	}
	for _, d := range target.Manifest.Databases {
		if o, ok := oldDB[d.Service]; ok && o.Major != d.Major {
			dbMajor[d.Service] = UpdateDatabaseChange{Service: d.Service, From: o.Major.String(), To: d.Major.String()}
		}
	}
	var advisories []string
	sec := map[string][]templates.SecurityFix{}
	if target.Manifest.Updates != nil {
		for _, f := range target.Manifest.Updates.Security {
			sec[f.Service] = append(sec[f.Service], f)
		}
	}
	services := map[string]bool{}
	for s := range cur {
		services[s] = true
	}
	for s := range to {
		services[s] = true
	}
	for _, s := range sortedServices(services) {
		from, too := cur[s], to[s]
		if from == too {
			continue
		}
		c := UpdateChange{Service: s, From: from, To: too}
		switch {
		case from == "":
			c.Change = ChangeAdded
			kind = templates.MaxChange(kind, templates.ChangeMajor)
		case too == "":
			c.Change = ChangeRemoved
			kind = templates.MaxChange(kind, templates.ChangeMajor)
		default:
			ch := templates.ClassifyImage(from, too)
			if d, ok := dbMajor[s]; ok && ch == templates.ChangeMajor {
				c.Change = ChangeDatabase
				u.Databases = append(u.Databases, d)
			} else {
				c.Change = string(ch)
				kind = templates.MaxChange(kind, ch)
			}
			for _, f := range sec[s] {
				if templates.FixedBy(f.FixedIn, from, too) {
					c.Advisories = append(c.Advisories, f.Advisories...)
				}
			}
		}
		advisories = append(advisories, c.Advisories...)
		u.Changes = append(u.Changes, c)
	}
	if a, b := v.Manifest.TemplateMajor(), target.Manifest.TemplateMajor(); a != b {
		u.TemplateMajor = &TemplateMajorChange{From: a, To: b}
		if b > a {
			kind = templates.MaxChange(kind, templates.ChangeMajor)
		}
	}
	if kind == templates.ChangeNone {
		// Only the template's files changed.
		kind = templates.ChangeMinor
	}
	u.Kind = string(kind)
	u.Status = UpdateAvailable
	if len(advisories) > 0 {
		slices.Sort(advisories)
		u.Security = &UpdateSecurity{Advisories: slices.Compact(advisories), Since: k.SecuritySince}
		days := h.st.Updates.Effective().SecurityDays
		if kind != templates.ChangeMajor && k.SecuritySince != nil && now.Sub(*k.SecuritySince) > time.Duration(days)*24*time.Hour {
			u.Security.Overdue = true
		}
	}
	switch {
	case k.Kind != state.KeptUpdate:
		u.Status, u.Reason = UpdateDatabase, "the database must be upgraded first: the database upgrade applies this update too ("+k.Reason+")"
	default:
		if why := h.dbHeldReasonLocked(target); why != "" {
			u.Status, u.Reason = UpdateDatabase, "the database must be upgraded first: the database upgrade applies this update too ("+why+")"
		}
	}
	if u.Status == UpdateAvailable && u.Failed != nil {
		u.Status = UpdateFailedSt
		u.Reason = "its last update failed and was rolled back: automatic updates are paused until an administrator resumes them"
	}
	u.Automatic = u.Status == UpdateAvailable && u.Enabled && modeAllows(u.Mode, kind)
	u.SharedFilesMixed = h.sharedFilesMixedLocked(v)
	return u
}

// modeAllows: mode runs an update of kind automatically.
func modeAllows(mode string, kind templates.Change) bool {
	switch mode {
	case state.UpdateAutoAll:
		return true
	case state.UpdateAutoMinor:
		return kind.Rank() <= templates.ChangeMinor.Rank()
	}
	return false
}

// sharedFilesMixedLocked: v's template has support files and another of
// its instances runs another revision. Caller holds mu.
func (h *Hub) sharedFilesMixedLocked(v *templates.Template) bool {
	if !strings.Contains(string(v.ReadCompose()), "./templates/"+v.TemplateID+"/") {
		return false
	}
	mine := h.st.Revisions[v.ID].Tree
	for i := range h.instances {
		o := &h.instances[i]
		if o.ID != v.ID && o.TemplateID == v.TemplateID && h.installedLocked(o) {
			if t := h.st.Revisions[o.ID].Tree; t != "" && mine != "" && t != mine {
				return true
			}
		}
	}
	return false
}

// UpdateViewOf is instance id's update view (404 unknown).
func (h *Hub) UpdateViewOf(id string) (*UpdateView, error) {
	h.mu.RLock()
	u := h.updateViewLocked(id, h.now())
	h.mu.RUnlock()
	if u == nil {
		return nil, statusErr(404, "instance not found: %s", id)
	}
	h.fillTargetCommit(u)
	return u, nil
}

// fillTargetCommit names the target's commit (its source's HEAD; git,
// outside mu).
func (h *Hub) fillTargetCommit(u *UpdateView) {
	if u.Target == nil {
		return
	}
	h.mu.RLock()
	var path string
	if rec, ok := h.st.Revisions[u.Instance]; ok {
		if src, ok := h.gitSourceLocked(rec.Source); ok {
			path = src.Path
		}
	}
	h.mu.RUnlock()
	if path != "" {
		u.Target.Commit = gitHead(path)
	}
}

// UpdatesList is GET /api/updates.
type UpdatesList struct {
	Window       UpdateWindow      `json:"window"`
	SecurityDays int               `json:"security_days"`
	LastSync     *SourceSyncStatus `json:"last_sync"`
	Instances    []UpdateView      `json:"instances"`
	Batch        *OpRecord         `json:"batch,omitempty"`
	Counts       map[string]int    `json:"counts"`
	// Databases: the database majors waiting on their own upgrade (the
	// doctor's db_upgrade_* inputs, §13.19), so the Updates page lists
	// them; the upgrade itself runs from the instance's Database card.
	Databases []DatabaseUpgradeView `json:"databases"`
}

// DatabaseUpgradeView is one database service waiting on its upgrade:
// State pending (the app runs pinned on its old server), kept (the
// instance keeps its previous template version), held (no start until it
// is upgraded or restored) or failed (a rollback failed).
type DatabaseUpgradeView struct {
	Instance string `json:"instance"`
	Service  string `json:"service"`
	Engine   string `json:"engine"`
	From     string `json:"from"`
	To       string `json:"to"`
	State    string `json:"state"`
	Reason   string `json:"reason,omitempty"`
}

// dbUpgradeStates maps the doctor's kinds to DatabaseUpgradeView.State.
var dbUpgradeStates = map[string]string{
	doctor.KindDBUpgradePending: "pending",
	doctor.KindDBUpgradeKept:    "kept",
	doctor.KindDBUpgradeHeld:    "held",
	doctor.KindDBUpgradeFailed:  "failed",
}

// UpdateWindow is the maintenance window.
type UpdateWindow struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

// Updates lists every instance's update view (sorted by id).
func (h *Hub) Updates() *UpdatesList {
	h.mu.RLock()
	set := h.st.Updates.Effective()
	out := &UpdatesList{Window: UpdateWindow{Start: set.WindowStart, End: set.WindowEnd}, SecurityDays: set.SecurityDays, Instances: []UpdateView{}, Counts: map[string]int{}}
	now := h.now()
	for i := range h.instances {
		if u := h.updateViewLocked(h.instances[i].ID, now); u != nil {
			out.Instances = append(out.Instances, *u)
		}
	}
	out.Databases = []DatabaseUpgradeView{}
	for _, d := range h.doctorDatabasesLocked() {
		st, ok := dbUpgradeStates[d.Kind]
		if !ok {
			continue
		}
		v := DatabaseUpgradeView{Instance: d.Instance, Service: d.Service, Engine: d.Engine, State: st, Reason: d.Reason}
		if !d.From.IsZero() {
			v.From = d.From.String()
		}
		if !d.To.IsZero() {
			v.To = d.To.String()
		}
		out.Databases = append(out.Databases, v)
	}
	h.mu.RUnlock()
	sort.Slice(out.Databases, func(i, j int) bool {
		a, b := out.Databases[i], out.Databases[j]
		if a.Instance != b.Instance {
			return a.Instance < b.Instance
		}
		return a.Service < b.Service
	})
	heads := map[string]string{}
	for i := range out.Instances {
		u := &out.Instances[i]
		out.Counts[u.Status]++
		u.Updating = h.updateNow(u.Instance)
		if u.Target == nil {
			continue
		}
		h.mu.RLock()
		var path string
		if rec, ok := h.st.Revisions[u.Instance]; ok {
			if src, ok := h.gitSourceLocked(rec.Source); ok {
				path = src.Path
			}
		}
		h.mu.RUnlock()
		if path == "" {
			continue
		}
		if _, ok := heads[path]; !ok {
			heads[path] = gitHead(path)
		}
		u.Target.Commit = heads[path]
	}
	sort.Slice(out.Instances, func(i, j int) bool { return out.Instances[i].Instance < out.Instances[j].Instance })
	out.LastSync = h.SourceSync()
	out.Batch = h.LastOp(opKeyUpdates)
	return out
}

// noteUpdates stamps when a held update first fixed advisories (the
// doctor's delay counts from it) and clears it when it no longer does.
func (h *Hub) noteUpdates() {
	h.mu.Lock()
	defer h.mu.Unlock()
	now := h.now().UTC()
	changed := false
	for id, k := range h.st.KeptTemplates {
		if k.Kind != state.KeptUpdate {
			continue
		}
		u := h.updateViewLocked(id, now)
		sec := u != nil && u.Security != nil
		switch {
		case sec && k.SecuritySince == nil:
			t := now
			k.SecuritySince = &t
		case !sec && k.SecuritySince != nil:
			k.SecuritySince = nil
		default:
			continue
		}
		h.st.KeptTemplates[id] = k
		changed = true
	}
	if changed {
		h.saveLocked()
	}
}

// UpdatePreview is GET /api/instances/{id}/update.
type UpdatePreview struct {
	UpdateView
	PlanHash        string   `json:"plan_hash"`
	Refusals        []string `json:"refusals"`
	Steps           []Step   `json:"steps"`
	DroppedSettings []string `json:"dropped_settings"`
}

// UpdatePreviewOf is id's preview: its view, the plan hash the start
// must name, why it can't run now, its steps and the stored settings the
// target no longer declares.
func (h *Hub) UpdatePreviewOf(id string) (*UpdatePreview, error) {
	h.mu.RLock()
	p, err := h.updatePreviewLocked(id)
	h.mu.RUnlock()
	if err != nil {
		return nil, err
	}
	if p.Status != UpdateCurrent {
		if _, err := h.rtFor(id); err != nil {
			p.Refusals = append(p.Refusals, err.Error())
		}
	}
	h.fillTargetCommit(&p.UpdateView)
	return p, nil
}

func (h *Hub) updatePreviewLocked(id string) (*UpdatePreview, error) {
	u := h.updateViewLocked(id, h.now())
	if u == nil {
		return nil, statusErr(404, "instance not found: %s", id)
	}
	p := &UpdatePreview{UpdateView: *u, Refusals: []string{}, DroppedSettings: []string{}}
	switch u.Status {
	case UpdateCurrent:
		p.Refusals = append(p.Refusals, "no update available: it runs its template's current version")
	case UpdateDatabase, UpdateMail:
		p.Refusals = append(p.Refusals, u.Reason)
	}
	if e, ok := h.st.Instances[id]; ok && e.State != "" {
		p.Refusals = append(p.Refusals, fmt.Sprintf("%s is %s", id, e.State))
	}
	target := h.updateTargetLocked(id)
	if target != nil {
		p.PlanHash = h.updatePlanHashLocked(id, target)
		p.DroppedSettings = droppedSettings(target, h.st.Settings[id])
	} else if u.Status == UpdateAvailable {
		// Never an update without a target to name: say why up front
		// instead of a "changed since the preview" at the start.
		p.Refusals = append(p.Refusals, "its template's new version can't be built for this instance: check the template and the instance's hostnames")
	}
	p.Steps = updateSteps(u.Enabled)
	return p, nil
}

// updatePlanHashLocked names a target: the instance, its record's commit
// and the target directory's content. Caller holds mu.
func (h *Hub) updatePlanHashLocked(id string, target *templates.Template) string {
	th, _ := templates.TreeHash(target.Path)
	sum := sha256.Sum256([]byte(id + "\x00" + h.st.Revisions[id].Commit + "\x00" + th))
	return hex.EncodeToString(sum[:8])
}

// droppedSettings are the stored setting keys target no longer declares
// (the switch prunes them; the update's backup holds them).
func droppedSettings(target *templates.Template, s state.InstanceSettings) []string {
	out := []string{}
	for k := range s.Values {
		if staleKey(target, k, templates.ScopeInstance, s.Types[k]) != "" && !templates.IsAddress(k) {
			out = append(out, k)
		}
	}
	for k := range s.Person {
		if staleKey(target, k, templates.ScopePerson, s.Types[k]) != "" {
			out = append(out, k)
		}
	}
	for k := range s.Groups {
		if staleKey(target, k, templates.ScopeGroup, s.Types[k]) != "" {
			out = append(out, k)
		}
	}
	slices.Sort(out)
	return slices.Compact(out)
}

// doctorUpdatesLocked are the app-update kinds' inputs (§14.5): paused
// (failed) updates and overdue security updates. Caller holds mu.
func (h *Hub) doctorUpdatesLocked() []doctor.UpdateIn {
	var out []doctor.UpdateIn
	now := h.now()
	days := h.st.Updates.Effective().SecurityDays
	for i := range h.instances {
		u := h.updateViewLocked(h.instances[i].ID, now)
		if u == nil {
			continue
		}
		in := doctor.UpdateIn{Instance: u.Instance, Days: days}
		if u.Failed != nil {
			in.Failed, in.Archive = u.Failed.Error, u.Failed.Archive
		}
		if u.Security != nil && u.Security.Overdue {
			in.SecurityOverdue, in.Advisories = true, u.Security.Advisories
		}
		if in.Failed != "" || in.SecurityOverdue {
			out = append(out, in)
		}
	}
	return out
}
