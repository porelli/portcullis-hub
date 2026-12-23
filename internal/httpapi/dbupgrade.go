package httpapi

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hub"
)

// Database major upgrades (contract §11.7 "db_upgrade", §13.19): the
// preview (read-only, cheap) and the start (†: a fresh sign-in; the typed
// plan line; 202 with the op). Hub listener, administrators. The body has
// no field to skip the backup: an unknown field is a 400.

func (s *Server) registerDBUpgrade(mux routeMux) {
	mux.HandleFunc("GET /api/instances/{id}/db-upgrade", s.handleDBUpgradePreview)
	mux.HandleFunc("POST /api/instances/{id}/db-upgrade", s.handleDBUpgrade)
	mux.HandleFunc("POST /api/instances/{id}/db-hold/release", s.handleDBHoldRelease)
	mux.HandleFunc("GET /api/updates/db-upgrades", s.handleDBBatchPreview)
	mux.HandleFunc("POST /api/updates/db-upgrades", s.handleDBBatch)
}

// dbBatchPreviewView is GET /api/updates/db-upgrades: the batch preview
// and the fresh sign-in's client.
type dbBatchPreviewView struct {
	*hub.DBBatchPreview
	FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
}

// handleDBBatchPreview is "Upgrade all databases"' preview: every app
// with a database upgrade waiting, the batch plan hash and typed line.
func (s *Server) handleDBBatchPreview(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	writeJSON(w, dbBatchPreviewView{s.Hub.DBUpgradeBatchPreview(), s.Hub.AdminFreshAuthInfo()})
}

type dbBatchBody struct {
	PlanHash string `json:"plan_hash"`
	Typed    string `json:"typed"`
	freshBody
}

const dbBatchUsage = `{"plan_hash": "<the preview's>", "typed": "<the preview's typed line>", ` + freshUsage + `}`

// handleDBBatch starts it: administrators, a fresh sign-in, the browser
// only (no MCP tool).
func (s *Server) handleDBBatch(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	var b dbBatchBody
	if !decodeStrict(w, r, &b, dbBatchUsage) {
		return
	}
	req := hub.DBBatchRequest{PlanHash: b.PlanHash, Typed: b.Typed}
	s.rec("StartDBUpgradeBatch", req.PlanHash)
	if err := s.Hub.CheckDBUpgradeBatch(req); err != nil {
		writeErr(w, defaultStatus(err, http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	if !s.fresh(w, r, "updates.db_upgrade_batch", "databases", b.freshBody) {
		return
	}
	op, err := s.Hub.StartDBUpgradeBatch(req, requestActor(r))
	if err != nil {
		writeErr(w, defaultStatus(err, http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	writeAccepted(w, op)
}

// handleDBHoldRelease ends a database hold (a failed rollback, refused
// archived records): {"confirm": "<id>"}; administrators; no MCP tool.
func (s *Server) handleDBHoldRelease(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b dbHoldReleaseBody
	if !decodeStrict(w, r, &b, `{"confirm": "<instance-id>"}`) {
		return
	}
	s.rec("ReleaseDBHold", id)
	if err := s.Hub.ReleaseDBHold(id, b.Confirm, requestActor(r)); err != nil {
		writeErr(w, defaultStatus(err, http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	writeJSON(w, dbHoldReleased{Databases: s.Hub.InstanceDatabases(id), Released: true})
}

// dbHoldReleaseBody is POST /api/instances/{id}/db-hold/release's.
type dbHoldReleaseBody struct {
	Confirm string `json:"confirm"`
}

// dbHoldReleased is its answer: the instance's databases after the
// release (null when it declares none). The keys in the old map's
// (sorted) order.
type dbHoldReleased struct {
	Databases []hub.DatabaseView `json:"databases"`
	Released  bool               `json:"released"`
}

// dbUpgradeBody is POST /api/instances/{id}/db-upgrade's.
type dbUpgradeBody struct {
	PlanHash      string `json:"plan_hash"`
	Typed         string `json:"typed"`
	Backup        string `json:"backup,omitempty"`
	SkipDataCheck bool   `json:"skip_data_check,omitempty"`
	freshBody
}

// dbUpgradePreviewView is GET /api/instances/{id}/db-upgrade: the
// preview and the fresh sign-in's client.
type dbUpgradePreviewView struct {
	*hub.DBUpgradePreview
	FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
}

const dbUpgradeUsage = `{"plan_hash": "<the preview's>", "typed": "<the preview's typed line>", "backup": "instance"|"database" (optional), "skip_data_check": false (optional), ` + freshUsage + `}`

func (s *Server) handleDBUpgradePreview(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	p, err := s.Hub.DBUpgradePreview(id)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, dbUpgradePreviewView{p, s.Hub.AdminFreshAuthInfo()})
}

func (s *Server) handleDBUpgrade(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := instanceID(w, r)
	if !ok {
		return
	}
	var b dbUpgradeBody
	if !decodeStrict(w, r, &b, dbUpgradeUsage) {
		return
	}
	req := hub.DBUpgradeRequest{PlanHash: b.PlanHash, Typed: b.Typed, Backup: b.Backup, SkipDataCheck: b.SkipDataCheck}
	// What the start would refuse, before the fresh sign-in (read-only);
	// the start checks it all again under the instance's lock.
	if err := s.checkDBUpgrade(id, req); err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	if !s.fresh(w, r, "instance.db_upgrade", id, b.freshBody) {
		return
	}
	op, err := s.Hub.StartDBUpgrade(id, req, requestActor(r))
	if err != nil {
		writeErr(w, defaultStatus(err, http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	writeAccepted(w, op)
}

func (s *Server) checkDBUpgrade(id string, req hub.DBUpgradeRequest) error {
	s.rec("StartDBUpgrade", id, req.PlanHash, req.Backup, req.SkipDataCheck)
	return defaultStatus(s.Hub.CheckDBUpgrade(id, req), http.StatusInternalServerError)
}

// The MCP tools (contract §15.10): preview_database_upgrade (R) and
// upgrade_database (D: the browser confirmation's typed check is the plan
// line, ruling 3). upgrade_database has no backup-skip and no data-check
// skip argument (any extra argument is refused before a confirmation is
// asked), and the Hub function it calls takes none.

type dbUpgradeArgs struct {
	ID       string `json:"id" jsonschema:"the instance id"`
	PlanHash string `json:"plan_hash" jsonschema:"plan_hash from preview_database_upgrade"`
	Backup   string `json:"backup,omitempty" jsonschema:"instance (the default: the whole instance) or database (only when the preview offers it)"`
}

// registerDBUpgradeTools registers the two tools.
func (s *Server) registerDBUpgradeTools() {
	for _, t := range s.dbUpgradeTools() {
		s.registerTool(t)
	}
}

func (s *Server) dbUpgradeTools() []Tool {
	return []Tool{
		admin("preview_database_upgrade", "The database major upgrade an instance can run: per database service the data's major, the target, the helper and the backup choices, the plan_hash and the line its confirmation asks you to type, and why it can't run now (refusals). Read-only.",
			ClassRead, "GET /api/instances/{id}/db-upgrade", "", func(_ context.Context, _ directory.Actor, in idArgs) (any, error) {
				if err := instanceIDOK(in.ID); err != nil {
					return nil, err
				}
				return s.Hub.DBUpgradePreview(in.ID)
			}),
		{Name: "upgrade_database", Description: "Upgrade an instance's database to its template's major (PostgreSQL's pg_upgrade): the app stops, a backup is taken and verified (it can't be skipped), the data is upgraded, the app starts and is checked; any failure rolls back. Takes the plan_hash of preview_database_upgrade. Needs your confirmation in the browser, where you type the plan line. Runs in the background: see wait_for_op.",
			Class: ClassDestructive, Scope: ScopeAdmin, Twin: "POST /api/instances/{id}/db-upgrade", Audit: "instance.db_upgrade", In: dbUpgradeArgs{},
			Typed: func(args json.RawMessage) string {
				a, _ := decode[dbUpgradeArgs](args)
				if instanceIDOK(a.ID) != nil {
					return "upgrade_database"
				}
				p, err := s.Hub.DBUpgradePreview(a.ID)
				if err != nil || len(p.Services) == 0 {
					return "upgrade_database"
				}
				return p.Typed
			},
			Consequences: func(_ context.Context, args json.RawMessage) []string {
				a, _ := decode[dbUpgradeArgs](args)
				scope := "the whole instance"
				if a.Backup == hub.ScopeDatabase {
					scope = "its database volumes only"
				}
				return []string{"Stops " + a.ID + " (down for the whole upgrade), backs up " + scope + " and verifies the backup with a trial start, then upgrades its database data to the template's major.",
					"If anything fails, the database is put back from the untouched files or the backup and the app starts on its old database again; the backup is kept."}
			},
			Run: func(ctx context.Context, c *directory.Caller, args json.RawMessage) (any, error) {
				a, _ := decode[dbUpgradeArgs](args)
				if err := instanceIDOK(a.ID); err != nil {
					return nil, err
				}
				p, err := s.Hub.DBUpgradePreview(a.ID)
				if err != nil {
					return nil, err
				}
				// The human typed the plan line on the confirmation page;
				// the start re-checks the plan by its hash.
				req := hub.DBUpgradeRequest{PlanHash: a.PlanHash, Typed: p.Typed, Backup: a.Backup, ViaAI: true}
				if err := s.checkDBUpgrade(a.ID, req); err != nil {
					return nil, err
				}
				op, err := s.Hub.StartDBUpgrade(a.ID, req, toolActor(ctx, c))
				if err != nil {
					return nil, defaultStatus(err, http.StatusInternalServerError)
				}
				return acceptedBody(op), nil
			}},
	}
}
