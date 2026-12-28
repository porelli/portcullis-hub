package hub

import (
	"log"

	"github.com/portcullis/hub/internal/doctor"
)

// The doctor's op notes: a finding about an instance, shared folder or
// domain with an operation running (an update, a backup, a restore, …)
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
// running operations: the first of its instances with an op, else of its
// folders, else of its domains.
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
		keys := make([]string, 0, len(f.Instances)+len(f.Folders)+len(f.Domains))
		keys = append(keys, f.Instances...)
		for _, id := range f.Folders {
			keys = append(keys, opKeyFolder(id))
		}
		for _, d := range f.Domains {
			keys = append(keys, OpKeyDomain(d))
		}
		for _, k := range keys {
			if o, ok := byKey[k]; ok {
				out[i] = &doctor.OpInProgress{ID: o.OpID, Kind: o.Op, Key: o.Key, Instance: o.Instance, Target: o.TargetLabel, Open: o.Open}
				break
			}
		}
	}
	return out
}
