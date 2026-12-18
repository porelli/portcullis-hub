package hub

import (
	"testing"
	"time"
)

// TestUpdateNow: a running update op reports its running step (1-based
// of the total) and start times; a finished one, another op or none
// reports nothing.
func TestUpdateNow(t *testing.T) {
	at := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)
	stepAt := at.Add(time.Minute)
	h := &Hub{ops: map[string]OpRecord{
		"gr":   {Op: OpUpdate, OpID: "o1", Running: true, At: at, Steps: []Step{{Key: StepPreflight, Label: "Checking", State: StepDone}, {Key: StepPull, Label: "Downloading", State: StepRunning, StartedAt: &stepAt}, {Key: StepBackup, Label: "Backing up", State: StepWaiting}}},
		"done": {Op: OpUpdate, OpID: "o2", At: at, Steps: []Step{{Key: StepPreflight, State: StepDone}}},
		"bk":   {Op: "backup", OpID: "o3", Running: true, At: at},
	}}
	n := h.updateNow("gr")
	if n == nil || n.OpID != "o1" || n.Step != "Downloading" || n.Index != 2 || n.Total != 3 || !n.StartedAt.Equal(at) || n.StepAt == nil || !n.StepAt.Equal(stepAt) || len(n.Steps) != 3 {
		t.Fatalf("running update: %+v", n)
	}
	// The record's Stop state and actor, for the batch's inline details
	// (the panel's notes: "finishing", "past the point of no return").
	if n.Stoppable || n.Stopping || n.PointOfNoReturn || n.Actor != "" {
		t.Fatalf("stop state: %+v", n)
	}
	h.ops["pnr"] = OpRecord{Op: OpUpdate, OpID: "o4", Running: true, At: at, Actor: "root", Stoppable: false, PointOfNoReturn: true, Steps: []Step{{Key: StepFinalize, State: StepRunning}}}
	h.ops["st"] = OpRecord{Op: OpUpdate, OpID: "o5", Running: true, At: at, Stoppable: true, Steps: []Step{{Key: StepPull, State: StepRunning}}}
	if n := h.updateNow("pnr"); n == nil || !n.PointOfNoReturn || n.Stoppable || n.Actor != "root" {
		t.Fatalf("past the point of no return: %+v", n)
	}
	if n := h.updateNow("st"); n == nil || !n.Stoppable || n.PointOfNoReturn {
		t.Fatalf("stoppable: %+v", n)
	}
	for _, id := range []string{"done", "bk", "none"} {
		if n := h.updateNow(id); n != nil {
			t.Errorf("%s: %+v", id, n)
		}
	}
}
