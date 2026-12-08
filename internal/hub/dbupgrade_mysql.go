package hub

import (
	"context"
	"fmt"
	"time"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/runtime"
)

// MariaDB and MySQL in the db_upgrade op (contract §13.19 "MariaDB and
// MySQL", plan 2): each hop is the target server's own upgrade run by
// dbupgrade's mysql.sh in the hop's image (the template's for its major,
// the catalogue's for an intermediate series), as a no-network job. The
// table inventory it prints must equal the trial start's (read from the
// backup's copy): a table lost or added fails the hop. There is no
// reverse: from the first job on, a failure or Stop refills the volume
// from the verified backup (P2-R2), which rollbackDBUpgrade does when the
// journal says the data was touched.

// runMySQLJob runs mysql.sh's cmd for service s in hop's image and reads
// its outcome: nil only for exit 0.
func (h *Hub) runMySQLJob(ctx context.Context, id string, s dbupgrade.ServicePlan, hop dbupgrade.Hop, owner [2]int, cmd string, check bool, onPhase func(dbupgrade.Output)) (dbupgrade.Output, error) {
	spec := dbupgrade.MySQLJob(hop.Image, s.Engine, s.Volume, owner[0], owner[1], cmd, hop.From, hop.To, check, id)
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
		return o, fmt.Errorf("refused, nothing changed: %s", clip(firstNonEmpty(o.Refused, o.Error, "see the job output"), 400))
	case dbupgrade.ExitCommitted:
		return o, fmt.Errorf("failed after the new server started on the data (restoring the backup): %s", clip(firstNonEmpty(o.Error, o.Refused, "see the job output"), 400))
	}
	return o, fmt.Errorf("the job ended with exit %d: %s", res.ExitCode, clip(firstNonEmpty(o.Error, o.Refused, "see the job output"), 400))
}

// upgradeMySQLService runs every hop of s (one step each); the failing
// step's key is returned with the error. want is the trial's inventory.
func (h *Hub) upgradeMySQLService(ctx context.Context, id string, s dbupgrade.ServicePlan, owner [2]int, check bool, want string, p *Progress) (string, error) {
	if len(s.Hops) == 0 {
		return dbStepKey(s), fmt.Errorf("no upgrade path for %s", s.Service)
	}
	if want == "" {
		return dbHopKey(s, s.Hops[0]), fmt.Errorf("the backup's trial start of %s listed no tables to compare with", s.Service)
	}
	for _, hp := range s.Hops {
		key := dbHopKey(s, hp)
		p.Start(key)
		o, err := h.runMySQLJob(ctx, id, s, hp, owner, dbupgrade.CmdUpgrade, check, func(o dbupgrade.Output) {
			p.Percent(key, o.Pct, dbupgrade.MySQLPhaseLabel(s.Engine, o.Phase))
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
func (h *Hub) verifyMySQLRunning(ctx context.Context, id string, s dbupgrade.ServicePlan) error {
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
	// …and its data's own record (it doesn't change while it runs).
	files, err := h.rtOf(id).VolumeRead(ctx, id, s.Volume, dbupgrade.ProbePathsFor(s.Engine), dbupgrade.MaxVersionFileSize)
	if err != nil {
		return fmt.Errorf("reading the data of %s: %w", s.Service, err)
	}
	pr, err := dbupgrade.ReadProbeFor(s.Engine, files)
	if err != nil {
		return fmt.Errorf("%s: %w", s.Service, err)
	}
	if pr.Major != s.To {
		return fmt.Errorf("the data of %s says %s %s, not %s", s.Service, dbupgrade.EngineName(s.Engine), pr.Major, s.To)
	}
	if dbupgrade.JournalStep(pr.Journal) != "done" {
		return fmt.Errorf("the upgrade journal of %s says %q, not done", s.Service, dbupgrade.JournalStep(pr.Journal))
	}
	return nil
}
