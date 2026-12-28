package hub

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"os"
	"slices"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
)

const (
	// hostCareOpsEvery is how often the running operations are written
	// even when nothing changed (contract §21.5).
	hostCareOpsEvery = time.Minute
	// hostCareMaxOps is §21.5's limit on running-ops.json's ops.
	hostCareMaxOps = 256
)

// hostCarePrimary is the primary's host care files (contract §21.1).
func (h *Hub) hostCarePrimary() hostcare.Source {
	return hostcare.NewFileSource(h.cfg.HostCareDir, h.cfg.HostCareStatusFile, os.Getgid(), h.now)
}

// RunningOps is §21.5's document: every running operation record, sorted by
// key, the first 256 (more still read as running: the list isn't empty).
func (h *Hub) RunningOps() hostcare.RunningOps {
	o := hostcare.RunningOps{V: 1, WrittenAt: hostCareTime(h.now()), Ops: []hostcare.Op{}}
	h.opsMu.Lock()
	defer h.opsMu.Unlock()
	keys := make([]string, 0, len(h.ops))
	for key, r := range h.ops {
		if r.Running {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	for _, key := range keys[:min(len(keys), hostCareMaxOps)] {
		r := h.ops[key]
		o.Ops = append(o.Ops, readableOp(hostcare.Op{OpID: r.OpID, Op: r.Op, Key: key, StartedAt: hostCareTime(r.At)}, o.WrittenAt))
	}
	return o
}

// readableOp is op with every field the readers refuse (§21.5) replaced,
// never left out: one bad record would stop the whole document from being
// written (leaving an older, maybe empty one), and a skipped one would read
// as idle.
func readableOp(op hostcare.Op, now time.Time) hostcare.Op {
	for {
		var de *hostcare.DocError
		if !errors.As(hostcare.RunningOps{V: 1, WrittenAt: now, Ops: []hostcare.Op{op}}.Validate(), &de) {
			return op
		}
		switch de.ID {
		case "bad_op_id":
			op.OpID = "0000000000000000"
		case "bad_op":
			op.Op = "hub_op"
		case "bad_key":
			op.Key = "_hub"
		case "bad_time":
			op.StartedAt = now
		default:
			return op
		}
	}
}

// hostCareTime is t in §21.1's grammar: UTC, whole seconds.
func hostCareTime(t time.Time) time.Time { return t.UTC().Truncate(time.Second) }

// notifyHostCareOps says an op record changed; it never blocks.
func (h *Hub) notifyHostCareOps() {
	select {
	case h.hostcareOpsChanged <- struct{}{}:
	default:
	}
}

// RunHostCareOps writes the running operations for host care at the start,
// on every op record change and every minute (contract §21.5). While host
// care is off nothing is written or created.
func (h *Hub) RunHostCareOps(ctx context.Context) {
	t := time.NewTicker(hostCareOpsEvery)
	defer t.Stop()
	h.runHostCareOps(ctx, t.C)
}

func (h *Hub) runHostCareOps(ctx context.Context, tick <-chan time.Time) {
	src := h.hostCarePrimary()
	logged := map[string]bool{} // error classes logged since the last write
	for {
		// ErrOff is the normal state with host care off: not logged.
		switch err := src.PushRunningOps(ctx, h.RunningOps()); {
		case err == nil:
			clear(logged) // recovered: a class that returns is news again
		case !errors.Is(err, hostcare.ErrOff):
			if c := hostCareErrClass(err); !logged[c] {
				logged[c] = true
				log.Printf("host care: cannot write the running operations: %s", c)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-tick:
		case <-h.hostcareOpsChanged:
		}
	}
}

// hostCareErrClass is a write error's kind without its paths (a temporary
// file's name differs at every try).
func hostCareErrClass(err error) string {
	var le *os.LinkError
	var pe *fs.PathError
	switch {
	case errors.As(err, &le):
		return le.Op + ": " + le.Err.Error()
	case errors.As(err, &pe):
		return pe.Op + ": " + pe.Err.Error()
	}
	return err.Error()
}
