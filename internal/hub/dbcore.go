package hub

import (
	"context"
	"fmt"
	"strings"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/templates"
)

// Core's PostgreSQL (contract §13.19 "Core databases", design 2026-12-08
// §4.1, ruling 6: one implementation): `./portcullis db upgrade` runs the
// same pinned helper as the app op, through the running Hub — `hub db
// core-postgres <cmd>` in the Hub container over the host control socket
// (POST /host/db/core-postgres). The CLI does the orchestration that is
// core's own (Keycloak stopped, the dump and its trial restore, the stop,
// the start, the Keycloak check, the rollback from the dump); the Hub reads
// the data and runs the job with the app op's isolation. Docker and
// Podman on the primary only (Kubernetes: CloudNativePG's own upgrade).

// CorePGVolumeKey is core's Postgres data volume (compose key).
const CorePGVolumeKey = "postgres_data"

// CorePGRequest is one call.
type CorePGRequest struct {
	Cmd      string // status | upgrade | reverse | finalize
	From, To int
	// Check: pg_amcheck before and after (the default; the CLI's
	// --no-data-check turns it off).
	Check bool
}

// CorePGVolume is the core project's Postgres volume's engine name.
func CorePGVolume() string { return coreProject + "_" + CorePGVolumeKey }

// CorePostgres runs req against core's Postgres volume, every output line
// to onLine; the answer is the job's exit code ("status": 0, its lines
// PCU status …). Refused (an error, nothing run) on Kubernetes, without an
// engine, for a volume that isn't core's, a hop without a pinned helper,
// root-owned data, a status the command can't run from.
func (h *Hub) CorePostgres(ctx context.Context, req CorePGRequest, actor directory.Actor, onLine func(string)) (code int, err error) {
	detail := fmt.Sprintf("cmd=%s from=%d to=%d", req.Cmd, req.From, req.To)
	defer func() {
		if req.Cmd != "status" {
			d := detail
			if err == nil {
				d += fmt.Sprintf(" exit=%d", code)
			}
			h.auditOp(actor, "core.db_upgrade", "postgres", d, err)
		}
	}()
	if h.kubeOn() {
		return 0, statusErr(409, "on Kubernetes core's PostgreSQL is upgraded by CloudNativePG: ./portcullis db upgrade runs it")
	}
	if h.noEngine() {
		return 0, statusErr(503, "the container engine is not available")
	}
	switch req.Cmd {
	case "status", dbupgrade.CmdUpgrade, dbupgrade.CmdReverse, dbupgrade.CmdFinalize:
	default:
		return 0, statusErr(400, "cmd must be status, upgrade, reverse or finalize")
	}
	vol := CorePGVolume()
	vi, err := h.rt.InspectVolume(ctx, vol)
	if err != nil {
		if docker.IsNotFound(err) {
			return 0, statusErr(404, "core's PostgreSQL volume %s doesn't exist", vol)
		}
		return 0, statusErr(503, "volume %s: %v", vol, err)
	}
	if vi.Labels[docker.LabelProject] != coreProject || vi.Labels[docker.LabelVolume] != CorePGVolumeKey {
		return 0, statusErr(409, "volume %s isn't core's PostgreSQL volume (its compose labels)", vol)
	}
	files, err := h.rt.VolumeRead(ctx, "", vol, dbupgrade.ProbePaths(), dbupgrade.MaxVersionFileSize)
	if err != nil {
		return 0, statusErr(503, "reading %s: %v", vol, err)
	}
	pr, err := dbupgrade.ReadProbe(files)
	if err != nil {
		return 0, statusErr(409, "the data of core's PostgreSQL isn't readable: %v", err)
	}
	step := dbupgrade.JournalStep(pr.Journal)
	if req.Cmd == "status" {
		onLine(fmt.Sprintf("PCU status major=%s layout=%s owner=%d:%d journal=%s", pr.Major, firstNonEmpty(pr.Layout, "none"), pr.UID, pr.GID, firstNonEmpty(step, "none")))
		return 0, nil
	}
	from, to := templates.PG(req.From), templates.PG(req.To)
	helper, ok := dbupgrade.Helper(templates.EnginePostgres, from, to)
	if !ok || !docker.DigestRef(helper) {
		return 0, statusErr(409, "no pinned upgrade helper for PostgreSQL %d → %d", req.From, req.To)
	}
	if pr.UID == 0 {
		return 0, statusErr(409, "the data of core's PostgreSQL is owned by root (or missing): the upgrade never runs as root")
	}
	switch req.Cmd {
	case dbupgrade.CmdUpgrade:
		if pr.Journal != "" {
			return 0, statusErr(409, "an earlier upgrade stopped part-way (step %s): ./portcullis db upgrade --resume undoes it", step)
		}
		if pr.Major != from {
			return 0, statusErr(409, "the data is PostgreSQL %s, not %d", pr.Major, req.From)
		}
	}
	// reverse and finalize: the helper reads its own journal (nothing to
	// do without one).
	if err := h.rt.EnsureImage(ctx, helper); err != nil {
		return 0, statusErr(503, "image %s: %v", helper, err)
	}
	spec := dbupgrade.PGJob(helper, vol, pr.UID, pr.GID, req.Cmd, from, to, req.Check, "core")
	var o dbupgrade.Output
	res, err := h.rt.RunJob(ctx, spec, func(l string) {
		o.ParseLine(l)
		onLine(h.redactCoreLine(l))
	})
	if o.Reindexed != "" {
		// The audit names the indexes the helper rebuilt on the old cluster
		// (a stale "deduplication is safe" metapage, contract §13.19).
		detail += reindexedAudit([]string{"postgres:" + o.Reindexed})
	}
	if err != nil {
		return 0, statusErr(503, "the job: %v", err)
	}
	return res.ExitCode, nil
}

// redactCoreLine clips a job line (the helper prints no secret; the clip
// bounds what the CLI shows).
func (h *Hub) redactCoreLine(l string) string {
	l = strings.TrimRight(l, "\r")
	return clip(l, 2000)
}
