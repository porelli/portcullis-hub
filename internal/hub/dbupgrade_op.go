package hub

import (
	"archive/tar"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/runtime/kube"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// The database upgrade operation (contract §11.7 "db_upgrade", §13.19;
// design 2026-12-08 §3): preflight → pull → backup (cold, the app stops
// and stays down; never skipped) → verify-backup (every member's sha256,
// every inner tar walked, the old major started on a scratch copy) →
// upgrade:<svc>:<a>-<b> (the helper job) → start → healthy → verify (the
// engine's version, the db_upgraded hooks) → finalize (the commit: the
// old cluster removed, the records and the kept version updated).
//
// A failure or a Stop from the backup on rolls back: before the job's
// commit point the helper reverses its journal (the old cluster is as it
// was); after it, every upgraded service's volume is refilled from the
// backup. Then the old records (and the kept version) come back and the
// app starts on its old server. A rollback that fails holds the instance
// (db_upgrade_failed) and names the backup to restore by hand. The
// backup is never deleted by the op. A marker <data>/dbupgrade/<id>.json
// makes a Hub crash mid-way recoverable (RecoverDBUpgrades).

// OpDBUpgrade is the operation; BackupDBUpgrade its backup's reason
// (never pruned).
const (
	OpDBUpgrade     = "db_upgrade"
	BackupDBUpgrade = "db_upgrade"
)

// Step keys (contract §11.7 "Steps per operation").
const (
	StepPreflight    = "preflight"
	StepPull         = "pull"
	StepVerifyBackup = "verify-backup"
	StepUpgradeAt    = "upgrade:"
	StepDBVerify     = "verify"
	StepFinalize     = "finalize"
	UndoReverse      = UndoPrefix + "reverse"
	UndoRestoreDB    = UndoPrefix + "restore"
	UndoStartOld     = UndoPrefix + "start"
)

// Backup scopes (§11.5 MANIFEST.json "scope").
const (
	ScopeInstance = "instance"
	ScopeDatabase = "database"
)

// DBUpgradePreview is GET /api/instances/{id}/db-upgrade.
type DBUpgradePreview struct {
	Instance string                  `json:"instance"`
	Services []dbupgrade.ServicePlan `json:"services"`
	PlanHash string                  `json:"plan_hash"`
	// Typed is the line to type to confirm (ruling 3).
	Typed        string   `json:"typed"`
	BackupScopes []string `json:"backup_scopes"`
	// DataCheckSkippable: the database volumes are big enough (P1-R7).
	DataCheckSkippable bool   `json:"data_check_skippable"`
	DatabaseBytes      *int64 `json:"database_bytes"`
	// Refusals: why it can't run now (empty = it can).
	Refusals []string `json:"refusals"`
	Steps    []Step   `json:"steps"`
}

// DBUpgradeRequest is the start's body (POST, and the MCP tool's without
// SkipDataCheck). There is no field to skip the backup.
type DBUpgradeRequest struct {
	PlanHash      string
	Typed         string
	Backup        string // ScopeInstance (default) | ScopeDatabase
	SkipDataCheck bool
	// ViaAI: the MCP's start (never skips the data check).
	ViaAI bool
}

// workerDBUpgradeRefusal: an instance placed on a worker server isn't
// upgraded there (plan 4 part C): the job would run through the worker's
// agent, whose API re-checks every container the Hub asks for against the
// instance's bundle and admits no upgrade job (a job's image, script and
// mount aren't part of a bundle; letting the Hub name them would widen
// what a stolen Hub certificate can run on a worker). Moving the instance
// keeps its data.
const workerDBUpgradeRefusal = "database upgrades run on the primary server (Docker, Podman or Kubernetes), not on a worker: move the instance to the primary (Servers → the instance → Move), upgrade it there, then move it back"

// dbPlanLocked is id's upgrade plan, the view the instance has now and
// the refusals (no view: unknown, or not installed — installedViewLocked).
// Caller holds mu, not opsMu.
func (h *Hub) dbPlanLocked(id string) (dbupgrade.Plan, *templates.Template, []string) {
	var refusals []string
	view := h.installedViewLocked(id)
	if view == nil {
		return dbupgrade.Plan{Instance: id}, nil, []string{"instance not found (or its template is missing)"}
	}
	target := h.dbTargetLocked(id)
	if target == nil {
		target = view
	}
	plan := dbupgrade.Plan{Instance: id, Template: target.TemplateID, Commit: templateCommit(target.Path)}
	images := templates.ServiceImages(target.ReadCompose())
	vols := h.volumeNamesFor(target, id)
	for _, s := range h.dbServicesLocked(target) {
		if s.Verdict.Status != dbupgrade.StatusPending && s.Verdict.Status != dbupgrade.StatusKeep {
			if s.Verdict.Status == dbupgrade.StatusNoPath || s.Verdict.Status == dbupgrade.StatusNewer {
				refusals = append(refusals, s.Verdict.Reason)
			}
			continue
		}
		from := s.Data.DataPath
		if from == "" {
			from = templates.EngineDataPath(s.Decl.Engine, s.Data.Major)
		}
		sp := dbupgrade.ServicePlan{
			Service: s.Decl.Service, Engine: s.Decl.Engine, From: s.Data.Major, To: s.Decl.Major,
			Volume: vols[s.Decl.Volume], VolumeKey: s.Decl.Volume, FromImage: s.Data.Image, ToImage: images[s.Decl.Service],
			FromPath: from, ToPath: s.Decl.DataPath, DatabaseOnlyBackup: s.Decl.DatabaseOnlyBackup,
		}
		hops := dbupgrade.Hops(&s.Decl, s.Data.Major, sp.ToImage)
		if s.Decl.Engine == templates.EnginePostgres {
			if len(hops) == 1 {
				sp.Helper = hops[0].Image
			}
		} else {
			sp.Hops = hops
			if len(hops) == 0 {
				refusals = append(refusals, fmt.Sprintf("no upgrade path for %s %s → %s (an intermediate series has no catalogue image)", dbupgrade.EngineName(sp.Engine), sp.From, sp.To))
			}
		}
		plan.Services = append(plan.Services, sp)
	}
	plan.Sort()
	if len(plan.Services) == 0 && len(refusals) == 0 {
		refusals = append(refusals, "no database of "+id+" needs an upgrade")
	}
	if h.serverOf(id) != "" {
		refusals = append(refusals, workerDBUpgradeRefusal)
	}
	if h.st.DBUpgradeFailed[id] != "" {
		refusals = append(refusals, h.st.DBUpgradeFailed[id])
	}
	if e := h.st.Instances[id]; e.State == state.InstanceDeleting || e.State == state.InstanceRestoring || e.State == state.InstanceMoving {
		refusals = append(refusals, "instance "+id+" is "+e.State)
	}
	for _, sp := range plan.Services {
		for _, hp := range sp.Hops {
			if r := dbupgrade.HostRefusal(sp.Engine, hp.To, hostKernel()); r != "" {
				refusals = append(refusals, fmt.Sprintf("%s can't be upgraded to %s %s here: %s", sp.Service, dbupgrade.EngineName(sp.Engine), hp.To, r))
			}
		}
		if !docker.DigestRef(sp.ToImage) {
			refusals = append(refusals, fmt.Sprintf("%s's new image %q is not pinned by digest", sp.Service, sp.ToImage))
		}
		if sp.Engine != templates.EnginePostgres {
			// The trial start runs the old server's image on the copy (a
			// rebuilt index has neither copy nor trial).
			if !dbupgrade.Rebuilt(sp.Engine) && !docker.DigestRef(sp.FromImage) {
				refusals = append(refusals, fmt.Sprintf("%s's old server image isn't known by digest (it is recorded at its next start): the backup's trial start needs it", sp.Service))
			}
			for _, hp := range sp.Hops {
				if !docker.DigestRef(hp.Image) {
					refusals = append(refusals, fmt.Sprintf("no pinned image for %s %s", dbupgrade.EngineName(sp.Engine), hp.To))
				}
			}
			continue
		}
		if !docker.DigestRef(sp.Helper) {
			refusals = append(refusals, fmt.Sprintf("no pinned upgrade helper for %s %s → %s", dbupgrade.EngineName(sp.Engine), sp.From, sp.To))
		}
		if sp.ToPath != templates.PGDataVersioned {
			refusals = append(refusals, fmt.Sprintf("%s's new data path must be %s", sp.Service, templates.PGDataVersioned))
		}
	}
	return plan, view, refusals
}

// dbPlanSteps are the op's planned steps.
func dbPlanSteps(plan dbupgrade.Plan) []Step {
	steps := []Step{
		{Key: StepPreflight, Label: "Checking that the upgrade can work"},
		{Key: StepPull, Label: "Downloading the images"},
		{Key: StepBackup, Label: "Stopping the app and backing it up"},
		{Key: StepVerifyBackup, Label: "Verifying the backup (checksums and a trial start)"},
	}
	for _, s := range plan.Services {
		if len(s.Hops) == 0 {
			steps = append(steps, Step{Key: dbStepKey(s), Label: fmt.Sprintf("Upgrading %s: %s %s → %s", s.Service, dbupgrade.EngineName(s.Engine), s.From, s.To)})
			continue
		}
		for _, hp := range s.Hops {
			steps = append(steps, Step{Key: dbHopKey(s, hp), Label: fmt.Sprintf("Upgrading %s: %s %s → %s", s.Service, dbupgrade.EngineName(s.Engine), hp.From, hp.To)})
		}
	}
	return append(steps,
		Step{Key: StepStart, Label: "Starting the app on the new database"},
		Step{Key: StepHealthy, Label: "Waiting for the app to be healthy"},
		Step{Key: StepDBVerify, Label: "Verifying the database and the app"},
		Step{Key: StepFinalize, Label: "Finishing (removing the old database files)"},
	)
}

func dbStepKey(s dbupgrade.ServicePlan) string {
	return fmt.Sprintf("%s%s:%s-%s", StepUpgradeAt, s.Service, s.From, s.To)
}

// dbHopKey is one hop's step (the engines other than PostgreSQL).
func dbHopKey(s dbupgrade.ServicePlan, hp dbupgrade.Hop) string {
	return fmt.Sprintf("%s%s:%s-%s", StepUpgradeAt, s.Service, hp.From, hp.To)
}

// databaseBytes is the measured size of the plan's volumes (nil: one is
// unmeasured).
func (h *Hub) databaseBytes(plan dbupgrade.Plan) *int64 {
	sf := h.storageSnapshot()
	var total int64
	for _, s := range plan.Services {
		e, ok := sf.Entries["volume:"+s.Volume]
		if !ok || e.AllocBytes == nil || e.Partial {
			return nil
		}
		total += *e.AllocBytes
	}
	return &total
}

// DBUpgradePreview is the plan and preflight preview (read-only, cheap).
func (h *Hub) DBUpgradePreview(id string) (*DBUpgradePreview, error) {
	h.mu.RLock()
	plan, view, refusals := h.dbPlanLocked(id)
	h.mu.RUnlock()
	if view == nil {
		return nil, statusErr(404, "instance not found: %s", id)
	}
	if h.appBusy(id) {
		refusals = append(refusals, "another operation on "+id+" is in progress")
	}
	p := &DBUpgradePreview{Instance: id, Services: plan.Services, PlanHash: plan.Hash(), Typed: plan.Typed(), BackupScopes: []string{ScopeInstance}, Refusals: refusals, Steps: dbPlanSteps(plan)}
	if p.Services == nil {
		p.Services = []dbupgrade.ServicePlan{}
	}
	if p.Refusals == nil {
		p.Refusals = []string{}
	}
	if plan.DatabaseOnlyAllowed() {
		p.BackupScopes = append(p.BackupScopes, ScopeDatabase)
	}
	p.DatabaseBytes = h.databaseBytes(plan)
	p.DataCheckSkippable = p.DatabaseBytes != nil && *p.DatabaseBytes >= dbupgrade.MinSkipDataCheck
	return p, nil
}

// dbMarker is <data>/dbupgrade/<id>.json: what a rollback or a recovery
// needs once the app was stopped.
type dbMarker struct {
	OpID     string                       `json:"op_id"`
	Archive  string                       `json:"archive"`
	Plan     dbupgrade.Plan               `json:"plan"`
	Owners   map[string][2]int            `json:"owners"` // service → uid, gid
	Prior    map[string]state.DataVersion `json:"prior"`
	Kept     *state.KeptTemplate          `json:"kept,omitempty"`
	Running  bool                         `json:"running"`
	Step     string                       `json:"step"` // stopped | finalizing
	Upgraded map[string]bool              `json:"upgraded,omitempty"`
	// Superusers: each service's bootstrap superuser (the job said).
	Superusers map[string]string `json:"superusers,omitempty"`
	// Inventory: the MySQL family's table inventory of each service, as
	// the trial start read it from the backup (the upgrade must end with
	// the same).
	Inventory map[string]string `json:"inventory,omitempty"`
	// FCV: MongoDB's featureCompatibilityVersion of each service, as the
	// trial start read it (lower than the data's major: the first hop
	// raises it first).
	FCV map[string]string `json:"fcv,omitempty"`
	// Reindexed: each PostgreSQL service's indexes the helper rebuilt on
	// the old cluster before the upgrade (a stale "deduplication is safe"
	// metapage, contract §13.19): kept by a reverse, undone by a restore.
	Reindexed map[string]string `json:"reindexed,omitempty"`
}

func (h *Hub) dbMarkerDir() string { return filepath.Join(h.cfg.DataDir, "dbupgrade") }

func (h *Hub) dbMarkerPath(id string) string { return filepath.Join(h.dbMarkerDir(), id+".json") }

func (h *Hub) writeDBMarker(id string, m *dbMarker) error {
	if err := fsutil.MkdirAll(h.dbMarkerDir(), 0700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	return fsutil.WriteFileAtomic(h.dbMarkerPath(id), append(b, '\n'), 0600)
}

func (h *Hub) readDBMarker(id string) (*dbMarker, error) {
	b, err := os.ReadFile(h.dbMarkerPath(id))
	if err != nil {
		return nil, err
	}
	var m dbMarker
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	return &m, nil
}

func (h *Hub) removeDBMarker(id string) {
	if err := fsutil.Remove(h.dbMarkerPath(id)); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("instance %s: removing its database upgrade marker: %v", id, err)
	}
}

// CheckDBUpgrade answers the refusals a start would answer before
// anything runs (read-only: the route checks it before its fresh
// sign-in, the start again under the instance's lock).
func (h *Hub) CheckDBUpgrade(id string, req DBUpgradeRequest) error {
	h.mu.RLock()
	plan, view, refusals := h.dbPlanLocked(id)
	h.mu.RUnlock()
	if view == nil {
		return statusErr(404, "instance not found: %s", id)
	}
	return h.checkDBRequest(plan, refusals, req, id)
}

func (h *Hub) checkDBRequest(plan dbupgrade.Plan, refusals []string, req DBUpgradeRequest, id string) error {
	switch {
	case req.PlanHash != plan.Hash():
		return statusErr(409, "the plan changed since the preview: preview it again")
	case strings.TrimSpace(req.Typed) != plan.Typed():
		return statusErr(400, "type exactly %q to confirm", plan.Typed())
	case len(refusals) > 0:
		return statusErr(409, "%s", strings.Join(refusals, "; "))
	}
	switch req.Backup {
	case "", ScopeInstance:
	case ScopeDatabase:
		if !plan.DatabaseOnlyAllowed() {
			return statusErr(400, "a database-only backup isn't offered for %s (its template backs up the whole instance)", id)
		}
	default:
		return statusErr(400, "backup must be %q or %q", ScopeInstance, ScopeDatabase)
	}
	if req.SkipDataCheck {
		if req.ViaAI {
			return statusErr(400, "the data check can't be skipped from the AI")
		}
		if b := h.databaseBytes(plan); b == nil || *b < dbupgrade.MinSkipDataCheck {
			return statusErr(400, "the data check can be skipped only for databases of %d GiB or more", dbupgrade.MinSkipDataCheck>>30)
		}
	}
	return nil
}

// StartDBUpgrade starts the op (202): admins only (the callers check),
// the request's plan hash and typed line must match the plan now.
func (h *Hub) StartDBUpgrade(id string, req DBUpgradeRequest, actor directory.Actor) (*AsyncOp, error) {
	if err := h.CheckDBUpgrade(id, req); err != nil {
		return nil, err
	}
	h.mu.RLock()
	plan, _, _ := h.dbPlanLocked(id)
	h.mu.RUnlock()
	return h.startAsync(id, OpDBUpgrade, actor, dbPlanSteps(plan), func(ctx context.Context, ready func()) (map[string]string, []string, error) {
		res, warnings, err := h.runDBUpgrade(ctx, id, req, actor, ready)
		return res, warnings, err
	})
}

// runDBUpgrade is the op (its lock held from the preflight on).
func (h *Hub) runDBUpgrade(ctx context.Context, id string, req DBUpgradeRequest, actor directory.Actor, ready func()) (result map[string]string, warnings []string, err error) {
	detail := ""
	defer func() {
		h.auditOp(actor, "instance.db_upgrade", id, detail, err)
	}()
	unlock, err := h.lockApp(id)
	if err != nil {
		return nil, nil, h.busyErr(id, err)
	}
	defer unlock()
	defer h.lifecycleAILock(id)()
	if err := h.pending(id); err != nil {
		return nil, nil, err
	}
	h.mu.RLock()
	plan, view, refusals := h.dbPlanLocked(id)
	h.mu.RUnlock()
	if view == nil {
		return nil, nil, statusErr(404, "instance not found: %s", id)
	}
	detail = dbAuditDetail(plan, "", req)
	if err := h.checkDBRequest(plan, refusals, req, id); err != nil {
		return nil, nil, err
	}
	if h.noEngine() {
		return nil, nil, statusErr(503, "Docker is not available: cannot upgrade %s", id)
	}
	scope := req.Backup
	if scope == "" {
		scope = ScopeInstance
	}
	p := progressFrom(ctx)
	ready()
	p.Start(StepPreflight)
	// The data as it is now: its owner (the job's user) and no journal.
	owners := map[string][2]int{}
	for _, s := range plan.Services {
		files, err := h.rtOf(id).VolumeRead(ctx, id, s.Volume, dbupgrade.ProbePathsFor(s.Engine), dbupgrade.MaxVersionFileSize)
		if err != nil {
			return nil, nil, statusErr(503, "can't read the data of %s: %v", s.Service, err)
		}
		pr, err := dbupgrade.ReadProbeFor(s.Engine, files)
		switch {
		case err != nil:
			return nil, nil, statusErr(409, "the data of %s isn't readable as %s data: %v", s.Service, dbupgrade.EngineName(s.Engine), err)
		case pr.Journal != "":
			return nil, nil, statusErr(409, "an earlier upgrade of %s stopped part-way (step %s): it is undone at the next start of the Hub, or by Stop on its record", s.Service, dbupgrade.JournalStep(pr.Journal))
		case dbupgrade.VersionRecorded(s.Engine) && pr.Major != s.From:
			return nil, nil, statusErr(409, "the data of %s is %s %s, not %s: preview it again", s.Service, dbupgrade.EngineName(s.Engine), pr.Major, s.From)
		case pr.UID == 0 && (!dbupgrade.Rebuilt(s.Engine) || pr.Layout == "present"):
			return nil, nil, statusErr(409, "the data of %s is owned by root: the upgrade never runs as root", s.Service)
		}
		owners[s.Service] = [2]int{pr.UID, pr.GID}
	}
	p.Done(StepPreflight)
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}

	p.Start(StepPull)
	refs := []string{}
	for _, s := range plan.Services {
		if s.Helper != "" {
			refs = append(refs, s.Helper)
		}
		for _, hp := range s.Hops {
			refs = append(refs, hp.Image)
		}
		refs = append(refs, s.ToImage)
		if s.FromImage != "" {
			refs = append(refs, s.FromImage)
		}
	}
	slices.Sort(refs)
	refs = slices.Compact(refs)
	// Bounded by the op alone (no fixed deadline; a Stop cancels it), the
	// bytes in the step's detail.
	if ref, err := h.pullOpImages(ctx, p, StepPull, id, refs); err != nil {
		if cerr := ctx.Err(); cerr != nil {
			return nil, nil, cerr
		}
		if ref == "" {
			return nil, nil, err // refused before any pull
		}
		return nil, nil, statusErr(503, "image %s: %v", ref, err)
	}
	p.Done(StepPull)
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}

	// The backup: the app stops here and stays down.
	running, err := h.projectRunning(ctx, id)
	if err != nil {
		return nil, nil, statusErr(503, "cannot check whether %s runs: %v", id, err)
	}
	p.Before(beforeRunning, strconv.FormatBool(running))
	p.Start(StepBackup)
	var only map[string]bool
	if scope == ScopeDatabase {
		only = map[string]bool{}
		for _, s := range plan.Services {
			only[s.VolumeKey] = true
		}
	}
	entry, err := h.backupCtxScoped(ctx, id, BackupDBUpgrade, true, only)
	if err != nil {
		if cerr := ctx.Err(); cerr != nil {
			h.dbStartAgain(id, running)
			return nil, nil, fmt.Errorf("%v: %w", err, cerr)
		}
		if running {
			p.Start(StepStart)
			if serr := h.dbStartAgain(id, true); serr != nil {
				return nil, nil, fmt.Errorf("the backup failed — nothing was upgraded: %v — and starting %s again failed: %v", err, id, serr)
			}
		}
		return nil, nil, fmt.Errorf("the backup failed — nothing was upgraded: %w", err)
	}
	p.Detail(StepBackup, entry.Archive)
	p.Before("archive", entry.Archive)
	p.Done(StepBackup)
	h.mu.RLock()
	m := &dbMarker{OpID: p.snapshot().OpID, Archive: entry.Archive, Plan: plan, Owners: owners, Prior: map[string]state.DataVersion{}, Running: running, Step: "stopped"}
	for _, s := range plan.Services {
		m.Prior[s.Service] = h.st.DataVersions[id][s.Service]
	}
	if k, ok := h.st.KeptTemplates[id]; ok {
		m.Kept = &k
	}
	h.mu.RUnlock()
	if err := h.writeDBMarker(id, m); err != nil {
		h.dbStartAgain(id, running)
		return nil, nil, statusErr(500, "recording the upgrade failed — nothing was upgraded: %v", err)
	}
	detail = dbAuditDetail(plan, entry.Archive, req)
	var reindexed []string // service:<the helper's reindexed= list>
	// From here on, any failure or Stop rolls back (marker-driven).
	fail := func(step string, cause error) (map[string]string, []string, error) {
		if isStopErr(cause) || ctx.Err() != nil {
			return nil, nil, h.settleOp(id, OpDBUpgrade, p, ctx.Err())
		}
		p.Fail(step, cause)
		if rerr := h.rollbackDBUpgrade(id, p, "the upgrade failed at "+step); rerr != nil {
			err := fmt.Errorf("%s: %v — and the rollback failed: %v (restore backup %s)", step, cause, rerr, entry.Archive)
			return nil, nil, &OpError{Record: h.opRecordOf(id, OpDBUpgrade, err, false), Err: err}
		}
		err := fmt.Errorf("%s: %v — rolled back: the database is as it was, backup %s kept", step, cause, entry.Archive)
		p.RolledBack()
		return map[string]string{"archive": entry.Archive, "result": "rolled_back"}, nil, &OpError{Record: h.opRecordOf(id, OpDBUpgrade, err, true), Err: err}
	}

	p.Start(StepVerifyBackup)
	inv, fcvs, err := h.verifyDBBackup(ctx, id, entry.Archive, plan, owners, p)
	if err != nil {
		return fail(StepVerifyBackup, err)
	}
	if len(inv) > 0 {
		m.Inventory, m.FCV = inv, fcvs
		_ = h.writeDBMarker(id, m)
	}
	p.Detail(StepVerifyBackup, "verified: sha256 + trial start")
	p.Done(StepVerifyBackup)
	if err := ctx.Err(); err != nil {
		return fail(StepVerifyBackup, err)
	}

	for _, s := range plan.Services {
		if m.Upgraded == nil {
			m.Upgraded, m.Superusers = map[string]bool{}, map[string]string{}
		}
		if dbupgrade.Rebuilt(s.Engine) {
			if key, err := h.rebuildService(ctx, id, s, owners[s.Service], p); err != nil {
				return fail(key, err)
			}
			m.Upgraded[s.Service] = true
			_ = h.writeDBMarker(id, m)
			continue
		}
		if s.Engine != templates.EnginePostgres {
			if key, err := h.upgradeServerService(ctx, id, s, owners[s.Service], !req.SkipDataCheck, m.Inventory[s.Service], m.FCV[s.Service], p); err != nil {
				return fail(key, err)
			}
			m.Upgraded[s.Service] = true
			_ = h.writeDBMarker(id, m)
			continue
		}
		key := dbStepKey(s)
		p.Start(key)
		o, err := h.runPGJob(ctx, id, s, owners[s.Service], dbupgrade.CmdUpgrade, !req.SkipDataCheck, func(o dbupgrade.Output) {
			p.Percent(key, o.Pct, dbupgrade.PhaseLabel(o.Phase))
		})
		o.Reindexed = oneLineText(o.Reindexed)
		if o.Reindexed != "" {
			// Recorded whatever the outcome: a reverse keeps the rebuilt
			// indexes (the table data is the same).
			if m.Reindexed == nil {
				m.Reindexed = map[string]string{}
			}
			m.Reindexed[s.Service] = o.Reindexed
			_ = h.writeDBMarker(id, m)
			reindexed = append(reindexed, s.Service+":"+o.Reindexed)
			detail = dbAuditDetail(plan, entry.Archive, req) + reindexedAudit(reindexed)
			log.Printf("instance %s: %s: rebuilt indexes with a stale deduplication flag before the upgrade: %q", id, s.Service, o.Reindexed)
		}
		if err != nil {
			if o.Reindexed != "" {
				err = fmt.Errorf("%w (before it, the indexes with a stale deduplication flag were rebuilt on the old cluster: %s)", err, clipRunes(o.Reindexed, 200))
			}
			return fail(key, err)
		}
		switch {
		case o.Reindexed != "":
			p.Detail(key, fmt.Sprintf("done (%s); rebuilt first, on the old cluster (a stale deduplication flag, PostgreSQL's 2026-11 minor releases): %s", firstNonEmpty(o.Method, "upgraded"), clipRunes(o.Reindexed, 300)))
		case o.Method != "":
			p.Detail(key, "done ("+o.Method+")")
		}
		p.Done(key)
		m.Upgraded[s.Service] = true
		m.Superusers[s.Service] = o.Superuser
		_ = h.writeDBMarker(id, m)
		if err := ctx.Err(); err != nil {
			return fail(key, err)
		}
	}
	if req.SkipDataCheck {
		p.Warn("the data check was skipped, as asked")
		warnings = append(warnings, "the data check was skipped, as asked")
	}

	// The new records: the instance runs its target version from here.
	h.mu.Lock()
	for _, s := range plan.Services {
		h.recordDataVersionLocked(id, s.Service, state.DataVersion{Engine: s.Engine, Major: s.To, Image: s.ToImage, DataPath: s.ToPath, Source: state.DataOp})
	}
	if h.dropKeptLocked(id) {
		h.rebuildLocked()
		h.refreshPublishedLocked()
		h.saveLocked()
	}
	h.mu.Unlock()
	// What it runs from here (§11.12).
	h.rerecord(id)

	if running {
		p.Start(StepStart)
		h.dbOwners.Store(id, struct{}{})
		h.mu.RLock()
		live := h.findLocked(id)
		var lv templates.Template
		if live != nil {
			lv = *live
		}
		h.mu.RUnlock()
		var uerr error
		if live == nil {
			uerr = errors.New("its template version doesn't load")
		} else {
			uerr = h.composeUp(ctx, &lv)
		}
		h.dbOwners.Delete(id)
		if uerr != nil {
			return fail(StepStart, uerr)
		}
		p.Done(StepStart)
		if !p.Has(StepHealthy) || stepState(p.snapshot(), StepHealthy) != StepDone {
			p.Done(StepHealthy)
		}
		p.Start(StepDBVerify)
		if err := h.verifyDBUpgrade(ctx, id, plan, m); err != nil {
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
	_ = h.writeDBMarker(id, m)
	warnings = append(warnings, h.finalizeDBUpgrade(id, m)...)
	p.Done(StepFinalize)
	detail = dbAuditDetail(plan, entry.Archive, req) + reindexedAudit(reindexed) + " result=ok"
	log.Printf("instance %s: database upgrade done (%s), backup %s", id, plan.Typed(), entry.Archive)
	return map[string]string{"archive": entry.Archive, "result": "ok"}, warnings, nil
}

// reindexedAudit is the audit detail's part for the indexes the helper
// rebuilt (" reindexed=<service>:<db>.<schema>.<index>,…;…"), "" for none.
func reindexedAudit(rs []string) string {
	if len(rs) == 0 {
		return ""
	}
	return " reindexed=" + strings.ReplaceAll(clipRunes(oneLineText(strings.Join(rs, ";")), 600), " ", "_")
}

// dbAuditDetail is the audit entry's detail (contract §11.7 "Audit").
func dbAuditDetail(plan dbupgrade.Plan, archive string, req DBUpgradeRequest) string {
	var parts []string
	for _, s := range plan.Services {
		part := fmt.Sprintf("service=%s engine=%s from=%s to=%s method=%s", s.Service, s.Engine, s.From, s.To, templates.EngineMethod(s.Engine))
		if len(s.Hops) > 1 {
			path := s.From.String()
			for _, hp := range s.Hops {
				path += ">" + hp.To.String()
			}
			part += " path=" + path
		}
		parts = append(parts, part)
	}
	d := strings.Join(parts, " ")
	if archive != "" {
		d += " backup=" + archive + " verified=trial"
	}
	scope := req.Backup
	if scope == "" {
		scope = ScopeInstance
	}
	d += " scope=" + scope
	if req.SkipDataCheck {
		d += " data_check=skipped"
	}
	if req.ViaAI {
		d += " via=ai"
	}
	return d
}

// runPGJob runs the helper's cmd for service s and reads its outcome:
// nil only for exit 0.
func (h *Hub) runPGJob(ctx context.Context, id string, s dbupgrade.ServicePlan, owner [2]int, cmd string, amcheck bool, onPhase func(dbupgrade.Output)) (dbupgrade.Output, error) {
	spec := dbupgrade.PGJob(s.Helper, s.Volume, owner[0], owner[1], cmd, s.From, s.To, amcheck, id)
	var o dbupgrade.Output
	res, err := h.rtOf(id).RunJob(ctx, spec, func(line string) {
		if o.ParseLine(line) && o.Phase != "" && onPhase != nil {
			onPhase(o)
		}
	})
	if res != nil {
		full := dbupgrade.ParseOutput(res.Output)
		if o.Result == "" {
			o = full
		}
	}
	if err != nil {
		return o, err
	}
	switch res.ExitCode {
	case dbupgrade.ExitOK:
		return o, nil
	case dbupgrade.ExitRefused:
		return o, fmt.Errorf("refused, nothing changed: %s", jobReason(o, o.Refused, o.Error))
	case dbupgrade.ExitReversed:
		return o, fmt.Errorf("failed and reversed (the old cluster is as it was): %s", jobReason(o, o.Error))
	case dbupgrade.ExitCommitted:
		return o, fmt.Errorf("failed after the new cluster started (restoring the backup): %s", jobReason(o, o.Error, o.Refused))
	}
	return o, fmt.Errorf("the job ended with exit %d: %s", res.ExitCode, jobReason(o, o.Error, o.Refused))
}

// jobReason is a failed job's reason for the op's error and step: the
// first of its said ones (error=, refused=) — else, a job that said none,
// the phase it stopped in and its last line of output, so the reason is
// never only in output nobody sees (contract §13.19). One line, clipped.
func jobReason(o dbupgrade.Output, said ...string) string {
	r := firstNonEmpty(said...)
	if r == "" {
		r = "the job gave no reason"
		if o.Phase != "" {
			r += " (it stopped at: " + dbupgrade.PhaseLabel(o.Phase) + ")"
		}
		if o.Last != "" {
			r += "; its last output: " + clipRunes(o.Last, 200)
		}
	}
	return clipRunes(oneLineText(r), 400)
}

// oneLineText is s as one printable line: invalid UTF-8 and control
// characters (a terminal escape, a CR) replaced, runs of spaces as one.
func oneLineText(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, strings.ToValidUTF8(s, "?"))
	return strings.Join(strings.Fields(s), " ")
}

func firstNonEmpty(xs ...string) string {
	for _, x := range xs {
		if x != "" {
			return x
		}
	}
	return ""
}

// dbStartAgain starts id again if it ran (the old records in force).
func (h *Hub) dbStartAgain(id string, running bool) error {
	if !running {
		return nil
	}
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

// verifyDBBackup re-reads the archive (every member's sha256 against
// MANIFEST.json, every inner volume tar walked to its end) and starts the
// old major on a scratch copy of each database volume (contract §11.7
// "verify-backup", ruling 5).
func (h *Hub) verifyDBBackup(ctx context.Context, id, archive string, plan dbupgrade.Plan, owners map[string][2]int, p *Progress) (map[string]string, map[string]string, error) {
	keep := map[string]bool{}
	for _, s := range plan.Services {
		if !dbupgrade.Rebuilt(s.Engine) { // a derived index isn't in backups
			keep[s.VolumeKey] = true
		}
	}
	dir, tars, err := h.stageDBVolumes(ctx, archive, keep, func(done, total int64) {
		p.Percent(StepVerifyBackup, pctOf(done, total)/2, mib(done)+" of "+mib(total)+" checked")
	})
	if dir != "" {
		defer fsutil.RemoveAll(dir)
	}
	if err != nil {
		return nil, nil, err
	}
	inv, fcvs := map[string]string{}, map[string]string{}
	for i, s := range plan.Services {
		if dbupgrade.Rebuilt(s.Engine) {
			continue
		}
		tarPath, ok := tars[s.VolumeKey]
		if !ok {
			return nil, nil, fmt.Errorf("the backup has no volume %s", s.VolumeKey)
		}
		p.Percent(StepVerifyBackup, 50+50*i/len(plan.Services), "trial start of "+s.Service)
		o, err := h.trialStart(ctx, id, s, owners[s.Service], tarPath)
		if err != nil {
			return nil, nil, fmt.Errorf("the trial start of %s on a copy of the backup failed: %w", s.Service, err)
		}
		if s.Engine != templates.EnginePostgres {
			if o.Inventory == "" {
				return nil, nil, fmt.Errorf("the trial start of %s didn't list its tables", s.Service)
			}
			inv[s.Service] = o.Inventory
		}
		if s.Engine == templates.EngineMongo {
			if o.FCV == "" {
				return nil, nil, fmt.Errorf("the trial start of %s didn't read its featureCompatibilityVersion", s.Service)
			}
			fcvs[s.Service] = o.FCV
		}
	}
	return inv, fcvs, nil
}

// stageDBVolumes reads archive once: every member's sha256 checked, every
// volume tar walked, and the inner tars of keep's volume keys copied into
// a staging directory (returned; the caller removes it).
func (h *Hub) stageDBVolumes(ctx context.Context, archive string, keep map[string]bool, report func(done, total int64)) (string, map[string]string, error) {
	mm := archiveRe.FindStringSubmatch(archive)
	if mm == nil {
		return "", nil, statusErr(400, "archive %q", archive)
	}
	p := filepath.Join(h.backupsDir(), filepath.FromSlash(archive))
	fi, err := os.Lstat(p)
	if err != nil || !fi.Mode().IsRegular() {
		return "", nil, fmt.Errorf("archive %s is missing", archive)
	}
	var need int64
	f, err := os.Open(p)
	if err != nil {
		return "", nil, err
	}
	defer f.Close()
	tr := tar.NewReader(&ctxReader{ctx: ctx, r: f, count: func(n int64) {
		if report != nil {
			report(n, fi.Size())
		}
	}})
	man, _, err := nextManifest(tr)
	if err != nil {
		return "", nil, fmt.Errorf("archive %s: %v", archive, err)
	}
	for k := range keep {
		if _, ok := man.Volumes[k]; !ok {
			return "", nil, fmt.Errorf("archive %s has no volume %s", archive, k)
		}
		need += fi.Size() / int64(max(1, len(man.Volumes)))
	}
	if err := needFree(h.backupsDir(), need, "the backup's verification"); err != nil {
		return "", nil, err
	}
	root := filepath.Join(h.backupsDir(), ".staging")
	if err := fsutil.MkdirAll(root, 0700); err != nil {
		return "", nil, err
	}
	dir, err := fsutil.MkdirTemp(root, "dbupgrade-")
	if err != nil {
		return "", nil, err
	}
	out := map[string]string{}
	seen := map[string]bool{}
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return dir, nil, fmt.Errorf("archive %s is corrupt: %w", archive, err)
		}
		want, listed := man.Files[hdr.Name]
		if !listed || seen[hdr.Name] || hdr.Typeflag != tar.TypeReg {
			return dir, nil, fmt.Errorf("archive %s: member %q isn't listed once as a file", archive, hdr.Name)
		}
		seen[hdr.Name] = true
		hash := sha256.New()
		var w io.Writer = hash
		var keepFile *fsutil.File
		key, isVol := strings.CutPrefix(hdr.Name, "volumes/")
		key = strings.TrimSuffix(key, ".tar")
		if isVol && keep[key] {
			dst := filepath.Join(dir, fmt.Sprintf("v%d.tar", len(out)))
			keepFile, err = fsutil.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
			if err != nil {
				return dir, nil, err
			}
			w = io.MultiWriter(hash, keepFile)
			out[key] = dst
		}
		if isVol {
			// Walked to the end as it is hashed.
			pr, pw := io.Pipe()
			walked := make(chan error, 1)
			go func() {
				itr := tar.NewReader(pr)
				for {
					_, err := itr.Next()
					if err == io.EOF {
						walked <- nil
						_, _ = io.Copy(io.Discard, pr)
						return
					}
					if err != nil {
						walked <- err
						_, _ = io.Copy(io.Discard, pr)
						return
					}
					if _, err := io.Copy(io.Discard, itr); err != nil {
						walked <- err
						_, _ = io.Copy(io.Discard, pr)
						return
					}
				}
			}()
			_, err = io.Copy(io.MultiWriter(w, pw), tr)
			pw.CloseWithError(err)
			werr := <-walked
			if err == nil && werr != nil {
				err = fmt.Errorf("volume %s's tar: %w", key, werr)
			}
		} else {
			_, err = io.Copy(w, tr)
		}
		if keepFile != nil {
			if cerr := keepFile.Close(); err == nil {
				err = cerr
			}
		}
		if err != nil {
			return dir, nil, fmt.Errorf("archive %s, member %s: %w", archive, hdr.Name, err)
		}
		if got := hex.EncodeToString(hash.Sum(nil)); got != want {
			return dir, nil, fmt.Errorf("archive %s: checksum mismatch for %s", archive, hdr.Name)
		}
	}
	for name := range man.Files {
		if !seen[name] {
			return dir, nil, fmt.Errorf("archive %s: member %s is missing", archive, name)
		}
	}
	for k, pth := range out {
		if err := checkVolumeArchive(pth); err != nil {
			return dir, nil, fmt.Errorf("archive %s, volume %s: %w", archive, k, err)
		}
	}
	return dir, out, nil
}

// trialStart fills a scratch volume from the staged tar and runs the
// helper's trial (the old major starts on the copy and answers); the
// scratch volume is always removed.
func (h *Hub) trialStart(ctx context.Context, id string, s dbupgrade.ServicePlan, owner [2]int, tarPath string) (dbupgrade.Output, error) {
	var rb [6]byte
	_, _ = rand.Read(rb[:])
	name := "portcullis-dbtrial-" + id + "-" + hex.EncodeToString(rb[:])
	rt := h.rtOf(id)
	vol := docker.Volume{Name: name, Driver: "local", Labels: map[string]string{docker.LabelHelper: dbupgrade.JobLabelPrefix + id}}
	if h.kubeOn() {
		// Kubernetes (plan 4 part C): one of the instance's own PVCs
		// (<instance>--dbtrial-<hex>, its compose labels), owned like the
		// data (the provisioner sets the owner), sized for the copy.
		key := "dbtrial-" + hex.EncodeToString(rb[:])
		name = kube.PVCName(id, key)
		vol = composeVolume(id, key, name)
		size := int64(256 << 20)
		if fi, err := os.Stat(tarPath); err == nil {
			size += fi.Size() + fi.Size()/4
		}
		vol.Options = map[string]string{kube.AnnotationUID: strconv.Itoa(owner[0]), kube.AnnotationGID: strconv.Itoa(owner[1]),
			kube.AnnotationMode: "0700", kube.OptionSize: strconv.FormatInt(size, 10)}
	}
	if err := rt.CreateVolume(ctx, vol); err != nil {
		return dbupgrade.Output{}, fmt.Errorf("creating the scratch volume: %w", err)
	}
	defer func() {
		if err := rt.RemoveVolume(context.WithoutCancel(ctx), name); err != nil && !docker.IsNotFound(err) {
			log.Printf("instance %s: removing scratch volume %s: %v", id, name, err)
		}
	}()
	f, err := os.Open(tarPath)
	if err != nil {
		return dbupgrade.Output{}, err
	}
	defer f.Close()
	if err := rt.VolumeIn(ctx, id, name, helperMount, &ctxReader{ctx: ctx, r: f}); err != nil {
		return dbupgrade.Output{}, fmt.Errorf("filling the scratch volume: %w", err)
	}
	trial := s
	trial.Volume = name
	if s.Engine != templates.EnginePostgres {
		return h.runServerJob(ctx, id, trial, dbupgrade.Hop{From: s.From, To: s.From, Image: s.FromImage}, owner, dbupgrade.CmdTrial, false, nil)
	}
	return h.runPGJob(ctx, id, trial, owner, dbupgrade.CmdTrial, false, nil)
}

// verifyDBUpgrade checks the running engine's version (and that it
// answers), then runs the db_upgraded hooks (contract §11.7 "verify").
func (h *Hub) verifyDBUpgrade(ctx context.Context, id string, plan dbupgrade.Plan, m *dbMarker) error {
	h.mu.RLock()
	v := h.findLocked(id)
	var t templates.Template
	if v != nil {
		t = *v
	}
	h.mu.RUnlock()
	if v == nil {
		return errors.New("its template can't be resolved")
	}
	for _, s := range plan.Services {
		if s.Engine != templates.EnginePostgres {
			if err := h.verifyServerRunning(ctx, id, s); err != nil {
				return err
			}
			continue
		}
		units, err := h.rtOf(id).List(ctx, runtime.Filter{Instance: id, Service: s.Service})
		if err != nil {
			return fmt.Errorf("listing %s: %w", s.Service, err)
		}
		var cid string
		for _, u := range units {
			if u.State == "running" {
				cid = u.ID
			}
		}
		if cid == "" {
			return fmt.Errorf("%s isn't running", s.Service)
		}
		su := m.Superusers[s.Service]
		if su == "" || strings.ContainsAny(su, "\x00\n") {
			return fmt.Errorf("%s: the upgrade didn't name its superuser", s.Service)
		}
		var res *runtime.ExecResult
		for i := 0; i < 15; i++ {
			res, err = h.rtOf(id).Exec(ctx, cid, runtime.ExecInput{Cmd: []string{"psql", "-X", "-A", "-t", "-h", "/var/run/postgresql", "-U", su, "-d", "postgres", "-c", "select current_setting('server_version_num')::int / 10000"}, User: strconv.Itoa(m.Owners[s.Service][0]), Timeout: 30 * time.Second})
			if err == nil && res.ExitCode == 0 {
				break
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(2 * time.Second):
			}
		}
		if err != nil {
			return fmt.Errorf("%s: %w", s.Service, err)
		}
		if res.ExitCode != 0 {
			return fmt.Errorf("%s doesn't answer: %s", s.Service, clip(strings.TrimSpace(string(res.Output)), 300))
		}
		if got := strings.TrimSpace(string(res.Output)); got != s.To.String() {
			return fmt.Errorf("%s runs %s %s, not %s", s.Service, dbupgrade.EngineName(s.Engine), got, s.To)
		}
	}
	// The template's checks (when: [db_upgraded]): every one must pass.
	for _, hk := range t.Manifest.Hooks {
		if !slices.Contains(hk.When, templates.HookDBUpgraded) {
			continue
		}
		u := h.runHook(ctx, &t, hk, settings.HookInput{})
		if u.Error != "" {
			return fmt.Errorf("hook %s: %s", hk.Name, u.Error)
		}
		if u.Skipped != "" {
			return fmt.Errorf("hook %s didn't run: %s", hk.Name, u.Skipped)
		}
	}
	return nil
}

// finalizeDBUpgrade removes the old clusters (the helper's finalize, a
// failure is a warning: the old files stay), the kept snapshot and the
// marker; clears a failed mark.
func (h *Hub) finalizeDBUpgrade(id string, m *dbMarker) []string {
	var warnings []string
	ctx := context.Background()
	for _, s := range m.Plan.Services {
		if dbupgrade.Rebuilt(s.Engine) {
			continue // no journal: the index is rebuilt by the app
		}
		if s.Engine != templates.EnginePostgres {
			if len(s.Hops) == 0 {
				continue
			}
			last := s.Hops[len(s.Hops)-1]
			if _, err := h.runServerJob(ctx, id, s, last, m.Owners[s.Service], dbupgrade.CmdFinalize, false, nil); err != nil {
				warnings = append(warnings, fmt.Sprintf("removing the upgrade journal of %s failed (its next start refuses until it is gone): %v", s.Service, err))
			}
			continue
		}
		if _, err := h.runPGJob(ctx, id, s, m.Owners[s.Service], dbupgrade.CmdFinalize, false, nil); err != nil {
			warnings = append(warnings, fmt.Sprintf("removing the old %s %s files of %s failed (they stay in its volume): %v", dbupgrade.EngineName(s.Engine), s.From, s.Service, err))
		}
	}
	if m.Kept != nil {
		h.removeKeptDir(id)
	}
	h.mu.Lock()
	delete(h.st.DBUpgradeFailed, id)
	h.saveLocked()
	h.mu.Unlock()
	h.removeDBMarker(id)
	return warnings
}

// rollbackDBUpgrade puts the instance back as before its upgrade, from
// its marker (failure, Stop and recovery): the helper's reverse where the
// journal allows it, else the volume refilled from the backup; the old
// records and kept version; the app started again if it ran. On failure
// the instance is held (db_upgrade_failed).
func (h *Hub) rollbackDBUpgrade(id string, p *Progress, why string) error {
	m, err := h.readDBMarker(id)
	if err != nil {
		return fmt.Errorf("its marker: %w", err)
	}
	ctx := context.Background()
	held := func(cause error) error {
		h.mu.Lock()
		h.st.DBUpgradeFailed[id] = fmt.Sprintf("the rollback of the database upgrade failed (%v): restore backup %s (Backups), then start it", cause, m.Archive)
		h.saveLocked()
		h.mu.Unlock()
		return cause
	}
	// A project the op may have started is taken down first.
	h.dbOwners.Store(id, struct{}{})
	defer h.dbOwners.Delete(id)
	if err := h.rtOf(id).DownByName(ctx, projectName(id)); err != nil {
		return held(fmt.Errorf("taking %s down: %w", id, err))
	}
	var restore []dbupgrade.ServicePlan
	p.AddStep(UndoReverse, "Undoing the upgrade of the data")
	p.Start(UndoReverse)
	for _, s := range m.Plan.Services {
		files, err := h.rtOf(id).VolumeRead(ctx, id, s.Volume, dbupgrade.ProbePathsFor(s.Engine), dbupgrade.MaxVersionFileSize)
		if err != nil {
			return held(fmt.Errorf("reading %s: %w", s.Service, err))
		}
		pr, perr := dbupgrade.ReadProbeFor(s.Engine, files)
		switch {
		case perr == nil && pr.Journal == "" && (pr.Major == s.From || !dbupgrade.VersionRecorded(s.Engine)):
			continue // untouched, or reversed
		case perr == nil && dbupgrade.Reversible(s.Engine, pr.Journal):
			if _, err := h.runPGJob(ctx, id, s, m.Owners[s.Service], dbupgrade.CmdReverse, false, nil); err == nil {
				continue
			}
		}
		restore = append(restore, s)
	}
	p.Done(UndoReverse)
	if len(restore) > 0 {
		p.AddStep(UndoRestoreDB, "Restoring the database from the backup")
		p.Start(UndoRestoreDB)
		keep := map[string]bool{}
		for _, s := range restore {
			keep[s.VolumeKey] = true
		}
		dir, tars, err := h.stageDBVolumes(ctx, m.Archive, keep, nil)
		if dir != "" {
			defer fsutil.RemoveAll(dir)
		}
		if err != nil {
			p.Fail(UndoRestoreDB, err)
			return held(fmt.Errorf("reading backup %s: %w", m.Archive, err))
		}
		vols, err := h.projectVolumes(ctx, id)
		if err != nil {
			return held(err)
		}
		for _, s := range restore {
			v, ok := vols[s.VolumeKey]
			if !ok {
				v = composeVolume(id, s.VolumeKey, s.Volume)
			}
			if _, err := h.fillVolume(ctx, id, v, ok, tars[s.VolumeKey]); err != nil {
				p.Fail(UndoRestoreDB, err)
				return held(fmt.Errorf("restoring %s: %w", s.Service, err))
			}
		}
		p.Done(UndoRestoreDB)
	}
	// The old records and kept version.
	h.mu.Lock()
	for svc, v := range m.Prior {
		if v.Major.IsZero() {
			delete(h.st.DataVersions[id], svc)
			continue
		}
		if h.st.DataVersions[id] == nil {
			h.st.DataVersions[id] = map[string]state.DataVersion{}
		}
		h.st.DataVersions[id][svc] = v
	}
	keptBack := false
	if m.Kept != nil {
		if _, ok := h.st.KeptTemplates[id]; !ok {
			h.st.KeptTemplates[id] = *m.Kept
			keptBack = true
		}
	}
	h.saveLocked()
	h.mu.Unlock()
	if keptBack {
		h.Discover()
	}
	h.rerecord(id)
	if m.Running {
		p.AddStep(UndoStartOld, "Starting the app on its old database")
		p.Start(UndoStartOld)
		h.dbOwners.Delete(id)
		if err := h.dbStartAgain(id, true); err != nil {
			p.Fail(UndoStartOld, err)
			h.removeDBMarker(id)
			return fmt.Errorf("the database is back as it was, but starting %s failed: %w", id, err)
		}
		p.Done(UndoStartOld)
	}
	h.removeDBMarker(id)
	log.Printf("instance %s: database upgrade rolled back (%s); backup %s kept", id, why, m.Archive)
	return nil
}

// undoDBUpgrade is the Stop's undo (undoerFor): the marker-driven
// rollback; nothing to undo before the backup stopped the app (the
// backup's partial archive is removed by the backup itself).
func (h *Hub) undoDBUpgrade(id string, p *Progress) error {
	if _, err := os.Stat(h.dbMarkerPath(id)); errors.Is(err, os.ErrNotExist) {
		rec := p.snapshot()
		if rec.Before[beforeRunning] == "true" && rec.Before[beforeStopped] == "true" {
			return h.dbStartAgain(id, true)
		}
		return nil
	}
	return h.rollbackDBUpgrade(id, p, "stopped")
}

// RecoverDBUpgrades finishes or rolls back, in the background once the
// engine is verified, the upgrades a Hub stop interrupted (their markers;
// Init calls it).
func (h *Hub) RecoverDBUpgrades() {
	ents, err := os.ReadDir(h.dbMarkerDir())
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
				log.Printf("instance %s: interrupted database upgrade not recovered now (%v): the next start does it", id, h.cfg.Guard.Err())
				return
			}
			unlock, err := h.lockApp(id)
			if err != nil {
				log.Printf("instance %s: interrupted database upgrade not recovered now (%v): the next start does it", id, err)
				return
			}
			defer unlock()
			defer h.lifecycleAILock(id)()
			m, err := h.readDBMarker(id)
			if err != nil {
				log.Printf("instance %s: unreadable database upgrade marker: %v (left for an administrator)", id, err)
				return
			}
			if m.Step == "finalizing" {
				for _, w := range h.finalizeDBUpgrade(id, m) {
					log.Printf("instance %s: %s", id, w)
				}
				log.Printf("instance %s: finished its interrupted database upgrade", id)
				return
			}
			if err := h.rollbackDBUpgrade(id, nil, "the Hub stopped mid-way"); err != nil {
				log.Printf("instance %s: rolling back its interrupted database upgrade failed: %v", id, err)
			}
		})
	}
}
