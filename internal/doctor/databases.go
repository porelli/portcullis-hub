package doctor

import (
	"fmt"
	"sort"

	"github.com/portcullis/hub/internal/templates"
)

// Database kinds (contract §14.5 "Databases", §13.19): judged on every
// instance's declared database services (Inputs.Databases).
const (
	KindDBUpgradePending = "db_upgrade_pending" // warn: older data, the app runs pinned on its old server
	KindDBUpgradeKept    = "db_upgrade_kept"    // warn: older data, the instance keeps its previous template version
	KindDBUpgradeHeld    = "db_upgrade_held"    // problem: every start is refused until it is upgraded or restored
	KindDBUpgradeFailed  = "db_upgrade_failed"  // problem: an upgrade's rollback failed: restore its backup
	// warn: a pending server runs its recorded image, the catalogue having
	// no current image of its major in its flavour: no security updates
	KindDBPatchesStopped = "db_patches_stopped"
)

// DatabaseKinds are the five kinds, in contract order.
var DatabaseKinds = []string{KindDBUpgradePending, KindDBUpgradeKept, KindDBUpgradeHeld, KindDBUpgradeFailed, KindDBPatchesStopped}

// DatabaseIn is one instance's database service as the Hub judged it:
// Kind is the kind it fires ("" = none), Reason the Hub's fixed text.
type DatabaseIn struct {
	Instance, Service, Engine string
	From, To                  templates.Major
	Kind                      string
	Reason                    string
	// PatchesStopped: a pending service pinned to its recorded image
	// (db_patches_stopped, beside its db_upgrade_pending).
	PatchesStopped bool
}

// DBUpgradeStep is the one step of the warn kinds.
const DBUpgradeStep = "Open the instance's page: its Database card shows the upgrade (it stops the app, takes and verifies a backup, and rolls back on any failure)"

func init() {
	for _, k := range DatabaseKinds {
		Register(dbCheck{kind: k})
	}
}

type dbCheck struct{ kind string }

func (c dbCheck) Kind() string { return c.kind }

func (c dbCheck) Run(in *Inputs) []Finding {
	var out []Finding
	dbs := append([]DatabaseIn(nil), in.Databases...)
	sort.Slice(dbs, func(i, j int) bool {
		if dbs[i].Instance != dbs[j].Instance {
			return dbs[i].Instance < dbs[j].Instance
		}
		return dbs[i].Service < dbs[j].Service
	})
	for _, d := range dbs {
		if c.kind == KindDBPatchesStopped {
			if !d.PatchesStopped {
				continue
			}
			out = append(out, Finding{Kind: c.kind, Class: FixExplain, Instances: []string{d.Instance}, Severity: Warning,
				FP: Fingerprint(c.kind, d.Instance, d.Service), Inputs: Digest([]string{d.Service, d.Engine, fmt.Sprint(d.From)}),
				Title: fmt.Sprintf("%s: security updates stopped for %s %s: upgrade recommended", d.Instance, d.Engine, d.From),
				Why:   fmt.Sprintf("%s runs pinned on the image that last ran its data: the Hub has no newer patch release of %s %s in that image's flavour, so it gets no security updates until its database is upgraded", d.Service, d.Engine, d.From),
				Steps: []string{DBUpgradeStep}})
			continue
		}
		if d.Kind != c.kind {
			continue
		}
		f := Finding{Kind: c.kind, Class: FixExplain, Instances: []string{d.Instance},
			FP: Fingerprint(c.kind, d.Instance, d.Service), Inputs: Digest([]string{d.Service, d.Engine, fmt.Sprint(d.From), fmt.Sprint(d.To), d.Reason}), Why: d.Reason}
		switch c.kind {
		case KindDBUpgradePending:
			f.Severity, f.Title, f.Steps = Warning, fmt.Sprintf("%s: database upgrade available (%s %s → %s)", d.Instance, d.Engine, d.From, d.To), []string{DBUpgradeStep}
		case KindDBUpgradeKept:
			f.Severity, f.Title, f.Steps = Warning, fmt.Sprintf("%s: kept on its previous template version until its database is upgraded (%s %s → %s)", d.Instance, d.Engine, d.From, d.To), []string{DBUpgradeStep}
		case KindDBUpgradeHeld:
			f.Severity, f.Title, f.Steps = Problem, d.Instance+": it won't start until its database is upgraded or a backup restored", []string{DBUpgradeStep}
		case KindDBUpgradeFailed:
			f.Severity, f.Title, f.Steps = Problem, d.Instance+": a database upgrade's rollback failed", []string{"Restore the backup the reason names (the instance's Backups), then start it"}
		}
		out = append(out, f)
	}
	return out
}
