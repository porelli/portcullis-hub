package hub

import (
	"log"

	"github.com/portcullis/hub/internal/doctor"
)

// The doctor's op notes: a finding about an instance, shared folder or
// domain (its subject, opNotes) with an operation running (an update, a backup, a restore, …)
// may only be the operation's passing state, so the report says so
// (Finding.OpInProgress) and counts the running operations
// (Report.OpsRunning). The notes change nothing else: the finding keeps
// its severity, token and mute.

// doctorRunningOps are the running operations, oldest first (the Live
// page's list; a test seam).
var doctorRunningOps = func(h *Hub) []LiveOp {
	running, _ := h.liveOps(h.liveNow())
	return running
}

// noteRunningOps sets r's op notes and count. Fail-safe: a lookup that
// fails leaves r exactly as it was.
func (h *Hub) noteRunningOps(r *doctor.Report) {
	defer func() {
		if v := recover(); v != nil {
			log.Printf("doctor: running operations not read, findings shown without op notes: %v", v)
		}
	}()
	running := doctorRunningOps(h)
	notes := opNotes(r.Findings, running)
	// Applied only once every note is known.
	for i, n := range notes {
		r.Findings[i].OpInProgress = n
	}
	r.OpsRunning = len(running)
}

// opNotes is each finding's note (index-aligned; nil: none) from the
// running operations, matched on the finding's subject only:
//   - a finding naming shared folders: its folders' ops (_folder.<id>)
//     only. Its instances are every app using the folder, so one app's
//     backup or update says nothing about it;
//   - else a finding judged from the cached disk scans (FromScan): none.
//     A hand-typed path has no op of its own, and its apps' ops don't
//     touch what the scan saw;
//   - else its instances' ops, then its domains' (_domain.<name>).
//
// The first match is named, the further ones counted (Others). A
// FromScan finding's note says to scan again (Rescan): it changes only
// after the next scan.
func opNotes(findings []doctor.Finding, running []LiveOp) []*doctor.OpInProgress {
	byKey := make(map[string]LiveOp, len(running))
	for _, o := range running {
		if _, ok := byKey[o.Key]; !ok {
			byKey[o.Key] = o
		}
	}
	out := make([]*doctor.OpInProgress, len(findings))
	if len(byKey) == 0 {
		return out
	}
	for i, f := range findings {
		var keys []string
		switch {
		case len(f.Folders) > 0:
			for _, id := range f.Folders {
				keys = append(keys, opKeyFolder(id))
			}
		case f.FromScan:
		default:
			keys = append(keys, f.Instances...)
			for _, d := range f.Domains {
				keys = append(keys, OpKeyDomain(d))
			}
		}
		var first *doctor.OpInProgress
		seen := map[string]bool{}
		for _, k := range keys {
			o, ok := byKey[k]
			if !ok || seen[k] {
				continue
			}
			seen[k] = true
			if first == nil {
				first = &doctor.OpInProgress{ID: o.OpID, Kind: o.Op, Key: o.Key, Instance: o.Instance, Target: o.TargetLabel, Open: o.Open, Rescan: f.FromScan}
				continue
			}
			first.Others++
		}
		out[i] = first
	}
	return out
}
