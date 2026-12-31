package hub

import (
	"context"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/templates"
)

// MariaDB, MySQL and MongoDB in the db_upgrade op (contract §13.19,
// plans 2 and 3): each hop is the target server's own upgrade run by
// dbupgrade's mysql.sh (mongo.sh) in the hop's image (the template's for its major,
// the catalogue's for an intermediate series), as a no-network job. The
// table inventory it prints must equal the trial start's (read from the
// backup's copy): a table lost or added fails the hop. There is no
// reverse: from the first job on, a failure or Stop refills the volume
// from the verified backup (P2-R2), which rollbackDBUpgrade does when the
// journal says the data was touched.

// hostKernel is the host's kernel release (the Hub's container shares
// it on Docker and Podman; "" = unreadable). Tests replace it.
var hostKernel = func() string {
	b, err := os.ReadFile("/proc/sys/kernel/osrelease")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

// runServerJob runs the engine's script cmd (mysql.sh, mongo.sh) for
// service s in hop's image and reads its outcome: nil only for exit 0.
func (h *Hub) runServerJob(ctx context.Context, id string, s dbupgrade.ServicePlan, hop dbupgrade.Hop, owner [2]int, cmd string, check bool, onPhase func(dbupgrade.Output)) (dbupgrade.Output, error) {
	spec := dbupgrade.ServerJob(hop.Image, s.Engine, s.Volume, owner[0], owner[1], cmd, hop.From, hop.To, check, id)
	var o dbupgrade.Output
	res, err := h.rtOf(id).RunJob(ctx, spec, func(line string) {
		if o.ParseLine(line) && o.Phase != "" && onPhase != nil {
			onPhase(o)
		}
	})
	if res != nil {
		full := dbupgrade.ParseOutput(res.Output)
		if o.Result == "" || o.Inventory == "" {
			o = full
		}
	}
	if err != nil {
		return o, err
	}
	switch res.ExitCode {
	case dbupgrade.ExitOK:
		if o.Result != "ok" {
			return o, fmt.Errorf("the job ended without its result line")
		}
		return o, nil
	case dbupgrade.ExitRefused:
		return o, fmt.Errorf("refused, nothing changed: %s", jobReason(o, o.Refused, o.Error))
	case dbupgrade.ExitCommitted:
		return o, fmt.Errorf("failed after the new server started on the data (restoring the backup): %s", jobReason(o, o.Error, o.Refused))
	}
	return o, fmt.Errorf("the job ended with exit %d: %s", res.ExitCode, jobReason(o, o.Error, o.Refused))
}

// upgradeServerService runs every hop of s (one step each); the failing
// step's key is returned with the error. want is the trial's inventory;
// fcv MongoDB's featureCompatibilityVersion the trial read (lower than
// the data's major: the first hop raises it in the old image first).
func (h *Hub) upgradeServerService(ctx context.Context, id string, s dbupgrade.ServicePlan, owner [2]int, check bool, want, fcv string, p *Progress) (string, error) {
	if len(s.Hops) == 0 {
		return dbStepKey(s), fmt.Errorf("no upgrade path for %s", s.Service)
	}
	if want == "" {
		return dbHopKey(s, s.Hops[0]), fmt.Errorf("the backup's trial start of %s listed no tables to compare with", s.Service)
	}
	for i, hp := range s.Hops {
		key := dbHopKey(s, hp)
		p.Start(key)
		if i == 0 && s.Engine == templates.EngineMongo && fcv != s.From.String() {
			f, err := templates.ParseMajor(fcv)
			if err != nil || !f.Less(s.From) {
				return key, fmt.Errorf("the data's featureCompatibilityVersion is %q, not %s", fcv, s.From)
			}
			p.Percent(key, 5, "raising the featureCompatibilityVersion from "+fcv+" to "+s.From.String())
			if _, err := h.runServerJob(ctx, id, s, dbupgrade.Hop{From: s.From, To: s.From, Image: s.FromImage}, owner, dbupgrade.CmdPrepare, check, nil); err != nil {
				return key, fmt.Errorf("raising the featureCompatibilityVersion: %w", err)
			}
		}
		o, err := h.runServerJob(ctx, id, s, hp, owner, dbupgrade.CmdUpgrade, check, func(o dbupgrade.Output) {
			p.Percent(key, o.Pct, dbupgrade.ServerPhaseLabel(s.Engine, o.Phase))
		})
		if err != nil {
			return key, err
		}
		if o.Inventory != want {
			return key, fmt.Errorf("after the upgrade the tables of %s differ from the backup's (inventory %.12s, the backup's %.12s)", s.Service, o.Inventory, want)
		}
		if o.Check == "skipped" {
			p.Detail(key, "done (the server's own upgrade; the table check skipped)")
		} else {
			p.Detail(key, "done (the server's own upgrade; every table checked)")
		}
		p.Done(key)
		if err := ctx.Err(); err != nil {
			return key, err
		}
	}
	return "", nil
}

// verifyMySQLRunning checks, once the app started on the new server, that
// the service runs and its data says the target series with the finished
// journal (the version is the engine's own record: no login is needed).
func (h *Hub) verifyServerRunning(ctx context.Context, id string, s dbupgrade.ServicePlan) error {
	// The service running (it may still be coming up)…
	running := false
	for i := 0; i < 15 && !running; i++ {
		units, err := h.rtOf(id).List(ctx, runtime.Filter{Instance: id, Service: s.Service})
		if err != nil {
			return fmt.Errorf("listing %s: %w", s.Service, err)
		}
		for _, u := range units {
			if u.State == "running" {
				running = true
			}
		}
		if running {
			break
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
	if !running {
		return fmt.Errorf("%s isn't running", s.Service)
	}
	if dbupgrade.Rebuilt(s.Engine) {
		return nil // an empty index the app fills: nothing recorded to read
	}
	// …and its data's own record (it doesn't change while it runs).
	files, err := h.rtOf(id).VolumeRead(ctx, id, s.Volume, dbupgrade.ProbePathsFor(s.Engine), dbupgrade.MaxVersionFileSize)
	if err != nil {
		return fmt.Errorf("reading the data of %s: %w", s.Service, err)
	}
	pr, err := dbupgrade.ReadProbeFor(s.Engine, files)
	if err != nil {
		return fmt.Errorf("%s: %w", s.Service, err)
	}
	if dbupgrade.VersionRecorded(s.Engine) && pr.Major != s.To {
		return fmt.Errorf("the data of %s says %s %s, not %s", s.Service, dbupgrade.EngineName(s.Engine), pr.Major, s.To)
	}
	if dbupgrade.JournalStep(pr.Journal) != "done" {
		return fmt.Errorf("the upgrade journal of %s says %q, not done", s.Service, dbupgrade.JournalStep(pr.Journal))
	}
	return nil
}

// rebuildService empties a rebuilt engine's index volume (method rebuild:
// Elasticsearch's, a derived volume the backup doesn't hold) in its new
// image as the data's owner; the app rebuilds it once it runs on the new
// major. An empty volume (no owner: nothing written yet) needs no job.
func (h *Hub) rebuildService(ctx context.Context, id string, s dbupgrade.ServicePlan, owner [2]int, p *Progress) (string, error) {
	if len(s.Hops) != 1 {
		return dbStepKey(s), fmt.Errorf("no upgrade path for %s", s.Service)
	}
	key := dbHopKey(s, s.Hops[0])
	p.Start(key)
	if owner[0] == 0 {
		p.Detail(key, "the index is empty: nothing to remove")
		p.Done(key)
		return "", nil
	}
	spec := dbupgrade.RebuildJob(s.Hops[0].Image, s.Engine, s.Volume, owner[0], owner[1], id)
	res, err := h.rtOf(id).RunJob(ctx, spec, nil)
	if err != nil {
		return key, err
	}
	o := dbupgrade.ParseOutput(res.Output)
	if res.ExitCode != 0 || o.Result != "ok" {
		return key, fmt.Errorf("emptying the index failed (exit %d): %s", res.ExitCode, jobReason(o, o.Error, o.Refused))
	}
	p.Detail(key, "the index was emptied: the app rebuilds it")
	p.Done(key)
	return "", ctx.Err()
}

// emptyIndex empties a rebuilt engine's index volume in its old image
// (the rollback's: the new server may have written a format the old one
// refuses) as the index's owner uid:gid; an empty volume (owner 0:
// nothing written) needs no job, and root is never used.
func (h *Hub) emptyIndex(ctx context.Context, id string, s dbupgrade.ServicePlan, uid, gid int) error {
	if uid == 0 {
		return nil
	}
	img := s.FromImage
	if img == "" {
		return fmt.Errorf("no image of %s %s is recorded", dbupgrade.EngineName(s.Engine), s.From)
	}
	res, err := h.rtOf(id).RunJob(ctx, dbupgrade.RebuildJob(img, s.Engine, s.Volume, uid, gid, id), nil)
	if err != nil {
		return err
	}
	o := dbupgrade.ParseOutput(res.Output)
	if res.ExitCode != 0 || o.Result != "ok" {
		return fmt.Errorf("exit %d: %s", res.ExitCode, jobReason(o, o.Error, o.Refused))
	}
	return nil
}
