package hub

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"sort"
	"strconv"
	"strings"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Guarded delete (contract §11.4).

// DeleteResult is what a (completed) guarded delete reports.
type DeleteResult struct {
	// Backup is the archive the delete took (relative to <data>/backups);
	// "" when the admin chose no backup (NoBackup).
	Backup string `json:"backup"`
	// NoBackup: the admin chose to delete without a backup (§11.4,
	// DeleteOptions): the data is gone for good.
	NoBackup bool     `json:"no_backup,omitempty"`
	Warnings []string `json:"warnings,omitempty"`
}

// DeleteOptions are an admin's explicit choices for a guarded delete
// (DELETE /api/instances/{id} only; the Portcullis MCP's delete_instance
// never passes any: an AI-run delete always takes a backup).
type DeleteOptions struct {
	// NoBackup skips step 1 (§11.4): no archive is written, the data is
	// gone for good once the volumes step ran. Default false: back up.
	NoBackup bool
}

// noBackupKey marks a delete whose admin chose no backup (DeleteOptions).
type noBackupKey struct{}

func skippingBackup(ctx context.Context) bool { b, _ := ctx.Value(noBackupKey{}).(bool); return b }

// SetGroups wires the Users & Groups side of instance groups (delete,
// restore into a new id). Without it those steps are warnings.
func (h *Hub) SetGroups(g Groups) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.groups = g
}

// DeleteInstance permanently deletes instance id (default instances
// included). confirm must repeat the id (else 400). It backs the instance
// up first (reason delete) and stops if that fails, nothing removed; then
// records state "deleting" with the archive and removes, in order, the
// project and its volumes, the Keycloak access roles / flows, clients
// (only those tagged with the instance) and forward-auth callbacks, the
// access and admin groups (through the Users & Groups guardrails, as
// actor; protected, permission and shared groups are kept with a
// warning), and finally its files, ops record and state. Every step is
// idempotent: after a failure (an *OpError, the instance stays
// "deleting") the same call continues where it stopped, keeping the
// first backup. Audited as instance.delete.
func (h *Hub) DeleteInstance(id, confirm string, actor directory.Actor) (res *DeleteResult, err error) {
	return h.DeleteInstanceWith(id, confirm, actor, DeleteOptions{})
}

// DeleteInstanceWith is DeleteInstance with the admin's options (o.NoBackup:
// no backup is taken, §11.4).
func (h *Hub) DeleteInstanceWith(id, confirm string, actor directory.Actor, o DeleteOptions) (res *DeleteResult, err error) {
	res = &DeleteResult{}
	_, _, err = h.runOpSync(id, OpDelete, actor, []Step{}, func(ctx context.Context, ready func()) (map[string]string, []string, error) {
		var derr error
		res, derr = h.deleteInstance(deleteCtx(ctx, o), id, confirm, actor, ready)
		return deleteResult(res, derr)
	})
	return res, err
}

// noBackupRetryRefusal is the 409 a plain retry of a no-backup delete
// gets: the AI channel can't finish it, an administrator can.
func noBackupRetryRefusal(id string) string {
	return "the delete of " + id + " was started without a backup by an administrator and stopped part-way: only an administrator can finish it, in the Hub (the instance's Delete tab, with \"Delete without a backup\" ticked); nothing was changed"
}

// deleteCtx carries o into the delete.
func deleteCtx(ctx context.Context, o DeleteOptions) context.Context {
	if o.NoBackup {
		return context.WithValue(ctx, noBackupKey{}, true)
	}
	return ctx
}

// forgetKey marks a delete as a forget (Task 10): an orphaned instance's
// state, clients and groups go; nothing on its dead worker is touched
// (no backup, no down there, no volume removal).
type forgetKey struct{}

func forgetting(ctx context.Context) bool { b, _ := ctx.Value(forgetKey{}).(bool); return b }

// ForgetInstance forgets orphaned instance id (DELETE
// /api/instances/{id}?forget=1, typed id): state, Keycloak clients and
// groups removed, its relays down on the primary, nothing on the revoked
// worker touched. Audited instance.forget.
func (h *Hub) ForgetInstance(id, confirm string, actor directory.Actor) (res *DeleteResult, err error) {
	res = &DeleteResult{}
	h.mu.RLock()
	in, ok := h.st.Instances[id]
	h.mu.RUnlock()
	if !ok || in.State != state.InstanceOrphaned {
		err = statusErr(409, "only an orphaned instance can be forgotten (its server revoked): delete %s instead", id)
		h.auditOp(actor, "instance.forget", id, "", err)
		return res, err
	}
	_, _, err = h.runOpSync(id, OpDelete, actor, []Step{}, func(ctx context.Context, ready func()) (map[string]string, []string, error) {
		var derr error
		res, derr = h.deleteInstance(context.WithValue(ctx, forgetKey{}, true), id, confirm, actor, ready)
		return deleteResult(res, derr)
	})
	return res, err
}

// orphanedLocked: instance id is orphaned (persisted), or its server is
// revoked or gone (a forget's retry finds it deleting). Caller holds mu.
func (h *Hub) orphanedLocked(id string) bool {
	e, ok := h.st.Instances[id]
	if !ok {
		return false
	}
	if e.State == state.InstanceOrphaned {
		return true
	}
	if e.Server == "" {
		return false
	}
	s, known := h.st.Servers[e.Server]
	return !known || s.State == ServerRevoked
}

// Delete step keys (contract §11.7 "Steps per operation"): backup (not
// on a retry: the first backup is kept), stop, volumes (the point of no
// return), keycloak, groups, files.
const (
	StepBackup = "backup"
	StepFiles  = "files"
)

// The op record's Before keys of a delete besides beforeEnabled,
// beforeState and beforeRunning: the entry's backup and restore_as, and
// whether the instance had a state entry at all (a default instance may
// not).
const (
	beforeStateBackup = "state_backup"
	beforeRestoreAs   = "state_restore_as"
	beforeHadEntry    = "had_entry"
)

// deleteInstance is the guarded delete StartDelete and DeleteInstance
// run; ready is called once the request is accepted (typed id, lock
// held, instance found, actor resolved), before the delete's backup
// (StartDelete answers 202 then). A Stop accepted before the point of no
// return (the volumes step) cancels it (settleOp → undoDelete); after
// it, it runs to its end.
func (h *Hub) deleteInstance(ctx context.Context, id, confirm string, actor directory.Actor, ready func()) (res *DeleteResult, err error) {
	res = &DeleteResult{}
	defer func() {
		detail := "backup=" + res.Backup
		if res.NoBackup || (res.Backup == "" && skippingBackup(ctx)) {
			// The admin's choice is on the record (§11.4): no archive.
			detail = "backup=none no_backup=true"
		}
		if len(res.Warnings) > 0 {
			detail += fmt.Sprintf(" warnings=%d", len(res.Warnings))
		}
		action := "instance.delete"
		if forgetting(ctx) {
			action = "instance.forget"
		}
		h.auditOp(actor, action, id, detail, err)
	}()
	if confirm != id {
		return res, statusErr(400, "type the instance id (%s) to confirm the delete", id)
	}
	// The wired mail provider is never deleted (contract §19.9).
	h.mu.RLock()
	wired := h.st.Mail.Provider != nil && h.st.Mail.Provider.Instance == id
	h.mu.RUnlock()
	if wired {
		return res, statusErr(409, "%s", mailDeleteRefusal)
	}
	if h.testHookDeleteBeforeLock != nil {
		h.testHookDeleteBeforeLock(id)
	}
	unlock, err := h.lockApp(id)
	if err != nil {
		return res, h.busyErr(id, err)
	}
	defer unlock()
	// lockApp → aiLock (G35, §15.5): a mint that holds it finishes first
	// (its entry is dropped in step 6); one that waits sees the instance
	// deleting, then gone.
	defer h.lifecycleAILock(id)()
	if h.IsWiredMailProvider(id) { // again under the lock (L11)
		return res, statusErr(409, "%s", mailDeleteRefusal)
	}
	h.mu.RLock()
	tg, ok := h.targetLocked(id)
	h.mu.RUnlock()
	if !ok {
		return res, statusErr(404, "instance not found: %s", id)
	}
	// A forget re-checks, under the instance lock, that the entry is
	// still orphaned (L5): a restore elsewhere finished meanwhile must not
	// be forgotten with no backup.
	if forgetting(ctx) {
		if h.testHookForget != nil {
			h.testHookForget(id)
		}
		h.mu.RLock()
		still := h.orphanedLocked(id)
		h.mu.RUnlock()
		if !still {
			return res, statusErr(409, "%s isn't orphaned any more (its server is back or it was restored elsewhere): nothing was forgotten", id)
		}
	}
	// A delete an administrator started without a backup is finished only
	// by one who says so again (review I1): a retry that asks for the
	// default (the browser's plain retry, the MCP's delete_instance) never
	// silently completes it without one.
	if tg.entry.State == state.InstanceDeleting && tg.entry.DeleteNoBackup && !skippingBackup(ctx) && !forgetting(ctx) {
		return res, statusErr(409, "%s", noBackupRetryRefusal(id))
	}
	// A model provider pointing at it (a litellm provider's instance,
	// §15.12) would point nowhere: refused until it is deleted or
	// repointed (a delete in progress continues: nothing can point at a
	// deleting instance, checkProviderLocked refuses it).
	h.mu.RLock()
	pointing := h.providersAtInstanceLocked(id)
	h.mu.RUnlock()
	if len(pointing) > 0 && tg.entry.State != state.InstanceDeleting {
		return res, statusErr(409, "model provider %s uses instance %s: delete it or point it at another instance in Settings → AI first", strings.Join(pointing, ", "), id)
	}
	h.mu.RLock()
	groupsAPI := h.groups
	h.mu.RUnlock()
	if groupsAPI != nil {
		if err := groupsAPI.ResolveActor(context.Background(), actor); err != nil {
			return res, fmt.Errorf("the acting admin %q can't delete the instance's groups — nothing was deleted: %w", actor.User, err)
		}
	}
	// Kept copies (final review M1): a delete never forgets one silently.
	// They go first (each confirmed gone), or nothing is deleted; one on
	// a revoked or removed server is recorded and dropped (N3).
	h.mu.RLock()
	copies := keptCopies(h.st.Instances[id])
	h.mu.RUnlock()
	if len(copies) > 0 {
		if err := h.removeKeptCopies(ctx, id, copies); err != nil {
			return res, statusErr(409, "the old copies of %s couldn't be removed first, so nothing was deleted: %v (bring the server back, or use Remove the old copy…, then delete again)", id, err)
		}
	}
	p := progressFrom(ctx)
	retry := tg.entry.State == state.InstanceDeleting || forgetting(ctx)
	if skippingBackup(ctx) && forgetting(ctx) {
		return res, statusErr(400, "a forget never takes a backup: leave out backup")
	}
	switch {
	case retry:
	case skippingBackup(ctx):
		// The step still records the commit (the deleting record): a
		// Stop before the volumes step undoes it like a backed-up one.
		p.AddStep(StepBackup, "No backup (skipped as asked)")
	default:
		p.AddStep(StepBackup, "Backing up")
	}
	p.AddStep(StepStop, "Stopping the app")
	p.AddStep(StepVolumes, "Removing the data")
	p.AddStep(StepKeycloak, "Sign-in clients in Keycloak")
	p.AddStep(StepGroups, "Groups")
	p.AddStep(StepFiles, "Removing its files")
	ready()
	err = h.deleteRun(ctx, p, id, actor, tg, res)
	return res, h.settleOp(id, OpDelete, p, err)
}

// deleteRun is the accepted delete (caller holds id's lock): the backup
// and the deleting record (steps 1–2), then deleteSteps.
func (h *Hub) deleteRun(ctx context.Context, p *Progress, id string, actor directory.Actor, tg *target, res *DeleteResult) (err error) {
	// The store and env are removed part-way: redact what they hold now.
	extra, unread := h.redactionSetErr(id)
	p.Redact(extra)
	defer func() { err = hideIfUnread(withSecrets(err, extra), unread) }()
	// What a Stop puts back.
	p.Before(beforeEnabled, strconv.FormatBool(tg.enabled))
	p.Before(beforeState, tg.entry.State)
	p.Before(beforeStateBackup, tg.entry.Backup)
	p.Before(beforeRestoreAs, tg.entry.RestoreAs)
	p.Before(beforeHadEntry, strconv.FormatBool(tg.inState))
	if tg.entry.State == state.InstanceRestoring && tg.entry.RestoreAs != "" {
		res.Warnings = append(res.Warnings, fmt.Sprintf("%s was being restored from %s and never finished: the delete backup holds its half-restored data", id, tg.entry.RestoreAs))
	} else if tg.entry.State == state.InstanceRestoring {
		res.Warnings = append(res.Warnings, fmt.Sprintf("%s had an unfinished restore: the delete backup holds its half-restored data; its data from before that restore is in the pre-restore backup %s", id, tg.entry.Backup))
	}
	if forgetting(ctx) {
		// No backup (its worker is gone): deleting from here on.
		h.mu.Lock()
		e := h.st.Instances[id]
		e.State = state.InstanceDeleting
		h.st.Instances[id] = e
		h.st.SetEnabled(id, false)
		h.rebuildLocked()
		h.saveLocked()
		h.mu.Unlock()
	} else if tg.entry.State == state.InstanceDeleting {
		res.Backup = tg.entry.Backup
		res.NoBackup = tg.entry.DeleteNoBackup
	} else {
		p.Start(StepBackup)
		archive := ""
		if skippingBackup(ctx) {
			// The admin's explicit choice (§11.4): no archive; the project
			// keeps running until the stop step.
			res.NoBackup = true
		} else {
			entry, berr := h.backupCtx(ctx, id, BackupDelete, true)
			if berr != nil {
				if cerr := ctx.Err(); cerr != nil {
					return fmt.Errorf("%v: %w", berr, cerr) // the Stop's undo starts it again
				}
				return prefixOpError(OpDelete, "the backup before the delete failed — nothing was deleted: ", berr)
			}
			archive = entry.Archive
			res.Backup = archive
		}
		if h.testHookDeleteBackedUp != nil {
			h.testHookDeleteBackedUp(id)
		}
		h.mu.Lock()
		// Again under the write lock that commits deleting (fix round 1):
		// a litellm provider added while the backup ran would point at a
		// deleted instance. Refused before any state change; the instance
		// runs again as it did (the backup is kept).
		if pointing := h.providersAtInstanceLocked(id); len(pointing) > 0 {
			h.mu.Unlock()
			kept := "no backup was taken"
			if archive != "" {
				kept = "the backup " + archive + " was kept"
			}
			err := statusErr(409, "model provider %s uses instance %s: delete it or point it at another instance in Settings → AI first (%s)", strings.Join(pointing, ", "), id, kept)
			// Only a backup stopped it.
			if archive != "" && tg.enabled && tg.view != nil {
				if serr := h.startAgain(tg.view); serr != nil {
					return fmt.Errorf("%w — and starting %s again failed: %v", err, id, serr)
				}
			}
			return err
		}
		e := h.st.Instances[id]
		if e.ID == "" {
			e = state.Instance{ID: id, Template: tg.templateID}
		}
		e.State, e.Backup, e.DeleteNoBackup = state.InstanceDeleting, archive, archive == ""
		h.st.Instances[id] = e
		// Disabled with it (the backup left it stopped): nothing may
		// start it again, drift included.
		h.st.SetEnabled(id, false)
		h.rebuildLocked()
		h.refreshPublishedLocked()
		h.saveLocked()
		h.mu.Unlock()
		h.writePolicyLogged()
		if archive == "" {
			log.Printf("instance %s: deleting (no backup: the admin chose none)", id)
			p.Detail(StepBackup, "skipped: no backup taken")
		} else {
			log.Printf("instance %s: deleting (backup %s)", id, archive)
			p.Detail(StepBackup, archive)
		}
		p.Done(StepBackup)
		if err := ctx.Err(); err != nil {
			return err
		}
	}
	if err := h.deleteSteps(ctx, p, id, actor, res); err != nil {
		if isStopErr(err) && p.Stopping() {
			return err // stopped before the point of no return: undoDelete
		}
		kept := "the backup " + res.Backup + " is kept"
		if res.Backup == "" {
			kept = "no backup was taken"
		}
		err = withSecrets(fmt.Errorf("delete of %s stopped part-way (it stays \"deleting\"; delete again to continue, %s): %w", id, kept, err), extra)
		return &OpError{Record: h.opRecordOf(id, OpDelete, err, false), Err: err}
	}
	if res.Backup == "" && !forgetting(ctx) {
		log.Printf("instance %s deleted (no backup)", id)
	} else {
		log.Printf("instance %s deleted (backup %s)", id, res.Backup)
	}
	return nil
}

// deleteTargets is what a delete of an instance removes (§11.4): its
// hosts, Keycloak clients and groups, and which groups another instance
// or template shares (kept). Shared by deleteSteps and DeletePlan.
type deleteTargets struct {
	tg      *target
	snap    state.PublishedApp
	hasSnap bool
	hosts   []string
	clients []string
	groups  []string
	shared  map[string]string // group → who else uses it
	// bound are the groups the instance is bound to (§11.9): never
	// deleted, whatever their name.
	bound map[string]bool
}

// deleteTargetsLocked computes id's deleteTargets. Caller holds mu (read).
func (h *Hub) deleteTargetsLocked(id string) deleteTargets {
	var d deleteTargets
	d.tg, _ = h.targetLocked(id)
	d.snap, d.hasSnap = h.st.Published[id]
	tg, snap, hasSnap := d.tg, d.snap, d.hasSnap
	var hosts []string
	switch {
	case tg.view != nil:
		hosts = instanceHosts(tg.view)
	case len(tg.entry.Hosts) > 0:
		for _, v := range tg.entry.Hosts {
			hosts = append(hosts, v)
		}
	default:
		hosts = append(hosts, snap.Hosts...)
	}
	sort.Strings(hosts)
	var clients []string
	var groups []string
	switch {
	case tg.view != nil:
		n := tg.view.NamesFor(id)
		clients = n.Clients
		users, admins := h.instanceGroupsLocked(tg.view)
		groups = []string{users, admins}
	case hasSnap:
		clients = snap.Clients
		groups = []string{snap.AccessGroup, snap.AdminGroup}
	case tg.entry.Bound():
		// Bound to existing groups (§11.9) with no view or snapshot to
		// say which: the derived names are not its groups — none is
		// deleted.
	case id != tg.templateID:
		groups = []string{"users_" + id, "admin_" + id}
	}
	if tg.view == nil && len(clients) == 0 && id != tg.templateID {
		// The derived first client id (§11.2); further ones aren't known.
		clients = []string{id}
	}
	shared := map[string]string{}
	for _, g := range groups {
		if g != "" {
			if who := h.groupUserLocked(g, id); who != "" {
				shared[g] = who
			}
		}
	}
	bound := map[string]bool{}
	for _, g := range []string{tg.entry.UsersGroup, tg.entry.AdminsGroup} {
		if g != "" {
			bound[strings.ToLower(g)] = true
		}
	}
	d.hosts, d.clients, d.groups, d.shared, d.bound = hosts, clients, groups, shared, bound
	return d
}

// DeletePlan is what deleting instance id would do, as the lines a
// confirmation shows (§15.6, the Portcullis MCP's delete_instance):
// "Takes a backup, then permanently removes its containers, volumes,
// Keycloak client and groups users_x, admin_x", then the groups it would
// keep and why. Nothing changes. Unknown instance: 404.
func (h *Hub) DeletePlan(id string) ([]string, error) {
	h.mu.RLock()
	_, ok := h.targetLocked(id)
	if !ok {
		h.mu.RUnlock()
		return nil, statusErr(404, "instance not found: %s", id)
	}
	d := h.deleteTargetsLocked(id)
	h.mu.RUnlock()
	parts := []string{"containers", "volumes"}
	switch len(d.clients) {
	case 0:
	case 1:
		parts = append(parts, "Keycloak client")
	default:
		parts = append(parts, "Keycloak clients")
	}
	var del, kept []string
	for _, g := range d.groups {
		switch {
		case g == "":
		case d.bound[strings.ToLower(g)]:
			kept = append(kept, fmt.Sprintf("Keeps group %s: the instance is bound to it.", g))
		case g != "users_"+id && g != "admin_"+id:
			kept = append(kept, fmt.Sprintf("Keeps group %s: it isn't named users_%s / admin_%s.", g, id, id))
		case d.shared[g] != "":
			kept = append(kept, fmt.Sprintf("Keeps group %s: %s uses it too.", g, d.shared[g]))
		default:
			del = append(del, g)
		}
	}
	what := strings.Join(parts, ", ")
	if len(del) > 0 {
		group := "group"
		if len(del) > 1 {
			group = "groups"
		}
		what = strings.Join(parts, ", ") + " and " + group + " " + strings.Join(del, ", ")
	} else if len(parts) > 1 {
		what = strings.Join(parts[:len(parts)-1], ", ") + " and " + parts[len(parts)-1]
	}
	lines := []string{"Takes a backup, then permanently removes its " + what + "."}
	if d.tg.entry.State == state.InstanceDeleting {
		kept := "its backup " + d.tg.entry.Backup + " is kept"
		switch {
		case d.tg.entry.DeleteNoBackup:
			kept = "an administrator started it without a backup: only an administrator can finish it, in the Hub"
		case d.tg.entry.Backup == "":
			kept = "it has no backup"
		}
		lines[0] = "Continues an unfinished delete (" + kept + "), permanently removing its " + what + "."
	}
	return append(lines, kept...), nil
}

// deleteSteps runs steps 3–6 of §11.4 (stop, volumes, keycloak, groups,
// files) into p. Up to the volumes step a Stop (ctx cancelled) ends it
// with ctx's error; from the volumes step on it is past the point of no
// return (NoReturn) and runs to its end whatever ctx says. Caller holds
// the app lock.
func (h *Hub) deleteSteps(stopCtx context.Context, p *Progress, id string, actor directory.Actor, res *DeleteResult) error {
	ctx := context.Background()
	h.mu.RLock()
	dt := h.deleteTargetsLocked(id)
	tg, snap, hasSnap, hosts, clients, groups, shared := dt.tg, dt.snap, dt.hasSnap, dt.hosts, dt.clients, dt.groups, dt.shared
	groupsAPI := h.groups
	// Named before step 3 drops AIInstances[id] (a retry names them from
	// the template).
	aiScopes := h.aiScopeNamesLocked(tg)
	h.mu.RUnlock()
	if tg.view == nil && (!hasSnap || len(snap.Clients) == 0) {
		if id != tg.templateID {
			res.Warnings = append(res.Warnings, fmt.Sprintf("the template of %s is missing and no published snapshot lists its Keycloak clients: only the derived client id %s is deleted, others may be left behind", id, id))
		} else {
			res.Warnings = append(res.Warnings, fmt.Sprintf("the template of %s is missing and no published snapshot lists its Keycloak clients: they may be left behind", id))
		}
	}

	// 3. Project down, then its volumes.
	p.Start(StepStop)
	if forgetting(stopCtx) {
		// Only its relays, on the primary: the worker isn't touched.
		if err := h.relaysDown(ctx, id); err != nil {
			return err
		}
	} else if err := h.stopProject(tg); err != nil {
		return fmt.Errorf("compose down: %w", err)
	}
	h.mu.Lock()
	h.st.SetEnabled(id, false)
	h.rebuildLocked()
	h.saveLocked()
	h.mu.Unlock()
	p.Done(StepStop)
	if err := stopCtx.Err(); err != nil {
		return err
	}
	// The point of no return (§11.4): from the first removal on a Stop is
	// refused. A Stop accepted first left NoReturn without effect: undone.
	p.Start(StepVolumes)
	p.NoReturn()
	if h.testHookCommit != nil {
		h.testHookCommit(id, "no_return")
	}
	if err := stopCtx.Err(); err != nil {
		return err
	}
	h.mu.Lock()
	// Its per-person secrets right after the down (§11.4 step 3, F13):
	// a delete that fails later leaves no credential behind. The project
	// is down, so no hook runs (§13.16: instance delete revokes at once);
	// each active credential is audited credential.revoke_leave reason
	// deleted, actor the deleting admin.
	var gone []revocation
	for key, users := range h.st.Credentials[id] {
		for u, c := range users {
			if c.Active() {
				gone = append(gone, revocation{key: key, user: u, by: actor.User, reason: state.CredentialReasonDeleted})
			}
		}
	}
	credErr := h.forgetCredentialsLocked(id)
	h.mu.Unlock()
	// Its AI state right then too (§11.4 step 3, G56): every AI
	// credential entry (audited ai.credential.revoke reason deleted; no
	// hook — the project is down and the app's tokens go with its
	// volumes), its oauth-seen records and orphans, AIInstances[id]; the
	// gate file below drops its resources.
	aiErr := h.forgetInstanceAI(id, actor)
	h.writePolicyLogged()
	if credErr != nil {
		return fmt.Errorf("removing the per-person passwords: %w", credErr)
	}
	if aiErr != nil {
		return fmt.Errorf("removing the AI state: %w", aiErr)
	}
	sort.Slice(gone, func(i, j int) bool {
		if gone[i].key != gone[j].key {
			return gone[i].key < gone[j].key
		}
		return gone[i].user < gone[j].user
	})
	for _, r := range gone {
		h.auditOp(actor, revokeAuditAction(r.reason), id+"/"+r.key+"/"+r.user, credentialDetail(id, r.key, r.user, actor.User, r.reason), nil)
	}
	if forgetting(stopCtx) {
		res.Warnings = append(res.Warnings, "forgotten: nothing on its revoked server was touched")
	} else if h.noEngine() {
		res.Warnings = append(res.Warnings, "Docker is not available: the volumes of "+projectName(id)+" were not removed")
	} else {
		vols, err := h.projectVolumes(ctx, id)
		if err != nil {
			return fmt.Errorf("listing the volumes: %w", err)
		}
		for _, k := range sortedVolumeKeys(vols) {
			if err := h.rtOf(id).RemoveVolume(ctx, vols[k].Name); err != nil && !docker.IsNotFound(err) {
				return fmt.Errorf("removing volume %s: %w", vols[k].Name, err)
			}
		}
		// A placed instance's bundle (its env, secrets included) goes
		// from the worker too (review B2-M4).
		if server := h.serverOf(id); server != "" {
			if err := h.removeWorkerBundle(ctx, server, id); err != nil {
				return fmt.Errorf("removing the bundle on %s: %w", serverLabel(server), err)
			}
		}
	}
	p.Done(StepVolumes)
	p.Start(StepKeycloak)

	// 4. Keycloak: access role and flow, setting claims (with their LLDAP
	// attributes), clients, forward-auth callbacks.
	// Under the delivery lock: no delivery or background claims run is
	// mid-write meanwhile (lockApp → deliverLock, as composeUp; no
	// deliverLock holder ever waits for lockApp).
	dl := h.deliverLock(id)
	dl.Lock()
	// The AI page's ai_client carries no setting claims (G10).
	err := h.removeInstanceClaims(ctx, h.idp, id, withoutAIClients(tg.view, clients), h.instanceClaimAttrs(tg.view, id), res)
	dl.Unlock()
	if err != nil {
		return fmt.Errorf("setting claims: %w", err)
	}
	if h.idp == nil {
		res.Warnings = append(res.Warnings, "Keycloak is not configured: no clients, access roles or callbacks were removed")
	} else {
		var errs []error
		if tg.view != nil {
			if err := h.RemoveInstanceAccess(ctx, tg.view); err != nil {
				errs = append(errs, err)
			}
		} else {
			for _, c := range clients {
				if err := h.idp.RemoveClientAccess(ctx, c, id, hosts); err != nil {
					errs = append(errs, fmt.Errorf("client %s: %w", c, err))
				}
			}
		}
		if err := errors.Join(errs...); err != nil {
			return fmt.Errorf("Keycloak access role: %w", err)
		}
		for _, c := range clients {
			err := h.idp.DeleteClient(ctx, c, id)
			var ce *keycloak.ConflictError
			switch {
			case errors.As(err, &ce):
				res.Warnings = append(res.Warnings, fmt.Sprintf("Keycloak client %s was kept: it is not tagged as owned by %s", c, id))
			case err != nil:
				return fmt.Errorf("deleting Keycloak client %s: %w", c, err)
			}
			// An ai_client's health goes with it (Task 23).
			h.forgetAIClientHealth(c)
		}
		// Every host's callback (only extra-domain ones exist; removing
		// an absent URI changes nothing).
		if err := h.idp.UpdateForwardAuthCallbacks(ctx, nil, callbackURIs(hosts)); err != nil {
			return fmt.Errorf("Keycloak %s callbacks: %w", keycloak.ForwardAuthClient, err)
		}
	}

	// Its mcp:<id>.* scopes (§8: detached from every client first, every
	// consent naming them goes with them).
	if h.aiKeycloak() == nil {
		if len(aiScopes) > 0 {
			res.Warnings = append(res.Warnings, fmt.Sprintf("Keycloak's AI scope calls are not configured: the client scopes mcp:%s.* were not removed", id))
		}
	} else if err := h.deleteAIScopes(ctx, id, aiScopes); err != nil {
		return fmt.Errorf("Keycloak AI scopes: %w", err)
	}

	p.Done(StepKeycloak)

	// 5. Groups, through the Users & Groups guardrails.
	p.Start(StepGroups)
	for _, g := range groups {
		switch {
		case g == "":
		case dt.bound[strings.ToLower(g)]:
			// A group the instance is bound to (§11.9) is someone's on
			// purpose: never deleted, whatever its name.
			res.Warnings = append(res.Warnings, fmt.Sprintf("group %s was kept: the instance is bound to it", g))
		case g != "users_"+id && g != "admin_"+id:
			// Only the instance's own names (§11.2): a manifest group
			// with another name is someone's on purpose.
			res.Warnings = append(res.Warnings, fmt.Sprintf("group %s was kept: it isn't named users_%s / admin_%s (delete it on the Users & Groups page if nothing needs it)", g, id, id))
		case shared[g] != "":
			res.Warnings = append(res.Warnings, fmt.Sprintf("group %s was kept: %s uses it too", g, shared[g]))
		case groupsAPI == nil:
			res.Warnings = append(res.Warnings, fmt.Sprintf("group %s was kept: users & groups is not available", g))
		default:
			w, err := groupsAPI.DeleteInstanceGroup(ctx, actor, g)
			res.Warnings = append(res.Warnings, w...)
			if errors.Is(err, directory.ErrKeptUnavailable) {
				// Kept: the delete goes on, the group stays in LLDAP.
				res.Warnings = append(res.Warnings, err.Error())
				continue
			}
			if err != nil {
				return fmt.Errorf("deleting group %s: %w", g, err)
			}
		}
	}

	p.Done(StepGroups)

	// 6. Files, ops record, state; policy and portal.
	p.Start(StepFiles)
	for _, p := range []string{h.envPath(id), h.pendingEnvPath(id), h.overridePath(id), h.userOverridePath(id), h.opPath(id), h.hostsOpPath(id), h.relayEnvPath(id), h.relayComposePath(id)} {
		if err := fsutil.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("removing %s: %w", p, err)
		}
	}
	// The op history goes with the record (the delete's own final record
	// is kept there again when it ends).
	h.opsMu.Lock()
	herr := fsutil.RemoveAll(h.opHistoryDir(id))
	h.opsMu.Unlock()
	if herr != nil {
		return fmt.Errorf("removing %s: %w", h.opHistoryDir(id), herr)
	}
	// Its settings data files (<appfiles>/<id>/) and delivery record,
	// under the delivery lock, before the settings store: a run that
	// started before the delete finishes first (its record would re-create
	// <data>/settings/<id>/), and later runs see the instance busy.
	if err := h.forgetDeliveries(id); err != nil {
		return fmt.Errorf("removing the data files of %s: %w", id, err)
	}
	// The settings store (<data>/settings/<id>/: secrets); its values
	// are in the delete's backup.
	if err := h.removeSecrets(id); err != nil {
		return fmt.Errorf("removing the settings store of %s: %w", id, err)
	}
	// Accepted gap: from here until the operation's final record, a few ms,
	// host care's running operations don't list this delete. The containers
	// and volumes are gone and the instance is saved as "deleting".
	h.opsMu.Lock()
	delete(h.ops, id)
	delete(h.hostsOps, id)
	h.opsMu.Unlock()
	h.notifyHostCareOps()
	h.mu.Lock()
	h.st.SetEnabled(id, false)
	delete(h.st.Instances, id)
	h.applyConfigLocked(id, instanceConfig{})
	// Its database records and kept template version (§13.19).
	keptDropped := h.dropKeptLocked(id)
	delete(h.st.DBUpgradeFailed, id)
	// Its app-update record, mode and failure (§11.12).
	delete(h.st.Revisions, id)
	delete(h.st.UpdateModes, id)
	delete(h.st.UpdateFailed, id)
	delete(h.st.Published, id)
	// Its folder uses went with its values; its write confirmations go
	// too (contract §14.1).
	dropWriteConfirmed(h.st.Folders, id)
	delete(h.st.FolderChanged, id)
	// Its VPN wiring, statics and reach (narrowing others' via only).
	vpnDropped := h.dropVPNInstanceLocked(id)
	h.rebuildLocked()
	h.refreshPublishedLocked()
	saveErr := h.st.Save(h.statePath())
	h.mu.Unlock()
	if keptDropped {
		h.removeKeptDir(id)
	}
	if vpnDropped {
		h.vpnrt.mu.Lock()
		delete(h.vpnrt.maps, id)
		h.vpnrt.mu.Unlock()
		h.vpnChanged()
	}
	// The instance is gone from memory whatever the save did: the
	// published files narrow first (a failed save never keeps its hosts,
	// gate resources or relay token published).
	if err := h.WritePolicy(); err != nil {
		res.Warnings = append(res.Warnings, "the policy file write failed (it is retried with the next change): "+err.Error())
	}
	// Its relay token is gone: link.json drops it (review B2-M5).
	linkErr := h.publishLink()
	if saveErr != nil {
		return errors.Join(fmt.Errorf("saving state.yaml: %w", saveErr), linkErr)
	}
	if linkErr != nil {
		return linkErr
	}
	p.Done(StepFiles)
	h.TriggerReconcile()
	return nil
}

func sortedVolumeKeys(vols map[string]docker.Volume) []string {
	keys := make([]string, 0, len(vols))
	for k := range vols {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// groupUserLocked names another user of group g than instance id (""
// none): any other instance's access or admin group, any template's
// default groups (templates may share a group on purpose), published
// snapshots, and instances whose template is missing (users_<x> /
// admin_<x>). Caller must hold mu.
func (h *Hub) groupUserLocked(g, id string) string {
	same := func(x string) bool { return x != "" && strings.EqualFold(x, g) }
	for i := range h.instances {
		v := &h.instances[i]
		if v.ID == id {
			continue
		}
		if users, admins := h.instanceGroupsLocked(v); same(users) || same(admins) {
			return "instance " + v.ID
		}
	}
	for i := range h.allTemplates {
		tt := &h.allTemplates[i]
		if tt.ID == id {
			continue
		}
		if n := tt.NamesFor(tt.ID); same(n.AccessGroup) || same(n.AdminGroup) {
			return "template " + tt.ID
		}
	}
	for oid, snap := range h.st.Published {
		if oid != id && (same(snap.AccessGroup) || same(snap.AdminGroup)) {
			return "instance " + oid
		}
	}
	for oid, e := range h.st.Instances {
		if oid != id && oid != e.Template && (same("users_"+oid) || same("admin_"+oid)) {
			return "instance " + oid
		}
		// Bound (§11.9), its template missing included.
		if oid != id && (same(e.UsersGroup) || same(e.AdminsGroup)) {
			return "instance " + oid
		}
	}
	return ""
}

// removeCallbacks drops t's extra-domain sign-in callbacks (disable,
// contract §5); failures are logged (the next enable or delete retries).
func (h *Hub) removeCallbacks(t *templates.Template) error {
	if h.idp == nil || len(t.ExtraHosts) == 0 {
		return nil
	}
	if err := h.idp.UpdateForwardAuthCallbacks(context.Background(), nil, callbackURIs(t.ExtraHosts)); err != nil {
		log.Printf("Warning: instance %s: removing its %s callbacks failed (removed on delete; harmless while no other instance holds its hosts): %v", t.ID, keycloak.ForwardAuthClient, err)
		return err
	}
	return nil
}
