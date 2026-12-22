package hub

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	agentrt "github.com/portcullis/hub/internal/runtime/agent"
)

// The update's pull step (pullOpImages): the target's images go through
// the runtime's streaming Pull — no fixed deadline of its own (a 1 GB
// image took longer than EnsureImage's 5-minute cap), the bytes in the
// step's detail, a Stop cancelling it, a failure the step's error.

// startUpdateAsync starts the update without waiting for it.
func (u *updOp) startUpdateAsync() string {
	u.t.Helper()
	pv, err := u.h.UpdatePreviewOf("grafana")
	if err != nil {
		u.t.Fatal(err)
	}
	a, err := u.h.StartUpdate("grafana", UpdateRequest{PlanHash: pv.PlanHash}, updAdmin)
	if err != nil {
		u.t.Fatal(err)
	}
	return a.OpID
}

func (u *updOp) setPull(fn func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error) {
	u.f.engine.mu.Lock()
	u.f.engine.pullFn = fn
	u.f.engine.mu.Unlock()
}

// waitStep polls the running op until step's detail holds want.
func (u *updOp) waitStep(step, want string) Step {
	u.t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	var s Step
	for time.Now().Before(deadline) {
		if r := u.h.LastOp("grafana"); r != nil {
			if s = stepOf(*r, step); strings.Contains(s.Detail, want) {
				return s
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	u.t.Fatalf("step %s never showed %q: %+v", step, want, s)
	return s
}

func TestUpdateOpPullStreamsWithoutDeadline(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	mid, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	u.setPull(func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
		if ref != updNewImage {
			return nil
		}
		// The op's ctx alone bounds it: no deadline of the pull's own.
		if d, ok := ctx.Deadline(); ok {
			return fmt.Errorf("pull %s: a fixed deadline (%s)", ref, time.Until(d).Round(time.Second))
		}
		first := false
		once.Do(func() { first = true })
		if !first {
			return nil
		}
		onBytes(312_000_000, 690_000_000, true)
		close(mid)
		<-release
		onBytes(690_000_000, 690_000_000, true)
		return nil
	})
	op := u.startUpdateAsync()
	select {
	case <-mid:
	case <-time.After(10 * time.Second):
		t.Fatalf("the update never pulled %s through the streaming pull (pulls %v)", updNewImage, u.f.engine.Pulls())
	}
	s := u.waitStep(StepPull, "docker.io/library/alpine:3.24.3 — 312 of 690 MB")
	if s.State != StepRunning || s.Percent == nil || *s.Percent != 45 {
		t.Fatalf("pull step mid-way: %+v", s)
	}
	close(release)
	rec := waitOp(t, u.h, "grafana", op)
	if !rec.OK || rec.Result["result"] != "ok" {
		t.Fatalf("record %+v", rec)
	}
	s = stepOf(rec, StepPull)
	if s.State != StepDone || s.Percent == nil || *s.Percent != 100 || !strings.Contains(s.Detail, "alpine:3.24.3 — done") {
		t.Fatalf("pull step: %+v", s)
	}
	if r, _, _ := u.state(); r.Images["web"] != updNewImage {
		t.Fatalf("not updated: %+v", r)
	}
}

func TestUpdateOpStopCancelsPull(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	pulling := make(chan struct{})
	pullErr := make(chan error, 1)
	u.setPull(func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
		if ref != updNewImage {
			return nil
		}
		onBytes(1_000_000, 690_000_000, true)
		close(pulling)
		<-ctx.Done() // a download only a Stop ends
		err := fmt.Errorf("pull %s: %w", ref, ctx.Err())
		pullErr <- err
		return err
	})
	op := u.startUpdateAsync()
	select {
	case <-pulling:
	case <-time.After(10 * time.Second):
		t.Fatal("the pull never started")
	}
	if _, err := u.h.StopOp("grafana", updAdmin); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-pullErr:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("pull ended with %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the Stop didn't cancel the pull")
	}
	rec := waitOp(t, u.h, "grafana", op)
	if rec.OK || rec.StoppedBy == "" {
		t.Fatalf("record %+v", rec)
	}
	if s := stepOf(rec, StepPull); s.State != StepStopped {
		t.Fatalf("pull step: %+v", s)
	}
	if s := stepOf(rec, StepBackup); s.State != StepWaiting {
		t.Fatalf("backup step: %+v", s)
	}
	r, _, f := u.state()
	if r.Images["web"] != updOldImage || f != nil || u.doc() != "v1" {
		t.Fatalf("record %+v failure %+v doc %q", r, f, u.doc())
	}
	if b, _ := u.h.ListBackups("grafana"); len(b) != 0 {
		t.Fatalf("backups %+v", b)
	}
}

func TestUpdateOpPullFailsNothingUpdated(t *testing.T) {
	u := newUpdOp(t)
	u.bump(false)
	u.setPull(func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
		if ref != updNewImage {
			return nil
		}
		onBytes(5_000_000, 690_000_000, true)
		return fmt.Errorf("pull %s: unexpected EOF", ref)
	})
	op := u.startUpdateAsync()
	rec := waitOp(t, u.h, "grafana", op)
	want := "image " + updNewImage + ": pull " + updNewImage + ": unexpected EOF — nothing was updated"
	if rec.OK || !strings.Contains(rec.Error, want) {
		t.Fatalf("record %+v, want error %q", rec, want)
	}
	if s := stepOf(rec, StepPull); s.State != StepFailed || !strings.Contains(s.Detail, "alpine:3.24.3 — failed") {
		t.Fatalf("pull step: %+v", s)
	}
	r, _, _ := u.state()
	if r.Images["web"] != updOldImage || u.doc() != "v1" {
		t.Fatalf("record %+v doc %q", r, u.doc())
	}
	if b, _ := u.h.ListBackups("grafana"); len(b) != 0 {
		t.Fatalf("backups %+v", b)
	}
}

// TestPullOpImagesOnWorker: a worker instance's update pulls its target's
// images, which no bundle names yet (the target's bundle is pushed at
// the switch's up), through the agent's preflight pull (contract §17.4):
// a plain pull or EnsureImage is refused there.
func TestPullOpImagesOnWorker(t *testing.T) {
	p := newPlacedFixture(t)
	if err := p.create(t, "plainapp", "nas"); err != nil {
		t.Fatal(err)
	}
	next := "plain:2@sha256:" + strings.Repeat("4", 64)
	rt := p.h.rtOf("plainapp")
	if !isPlaced(rt) {
		t.Fatalf("runtime %T isn't the worker's", rt)
	}
	// The agent's 403 "the image is in no bundle" (its words masked).
	refused := func(err error) bool {
		var ae *agentrt.Error
		return errors.As(err, &ae) && ae.AgentStatus == 403
	}
	if err := rt.Pull(context.Background(), next, nil); !refused(err) {
		t.Fatalf("a plain pull of the target's image: %v", err)
	}
	if err := rt.EnsureImage(context.Background(), next); !refused(err) {
		t.Fatalf("EnsureImage of the target's image: %v", err)
	}
	prog, ctx := acceptedProgress(p.fixture, "plainapp", Step{Key: StepPull})
	prog.Start(StepPull)
	before := len(p.w.Calls())
	if ref, err := p.h.pullOpImages(ctx, prog, StepPull, "plainapp", []string{next}); err != nil {
		t.Fatalf("pullOpImages: %s: %v", ref, err)
	}
	if calls := p.w.Calls()[before:]; !slices.Contains(calls, "pull "+next) {
		t.Fatalf("the worker didn't pull %s: %v", next, calls)
	}
	s := stepOf(prog.snapshot(), StepPull)
	if s.Percent == nil || *s.Percent != 100 || !strings.Contains(s.Detail, "plain:2 — done") {
		t.Fatalf("pull step: %+v", s)
	}
	// Not pinned by digest: the agent refuses it (400), the op's error.
	ref, err := p.h.pullOpImages(ctx, prog, StepPull, "plainapp", []string{"plain:latest"})
	var ae *agentrt.Error
	if ref != "plain:latest" || !errors.As(err, &ae) || ae.AgentStatus != 400 {
		t.Fatalf("an unpinned ref: %s %v", ref, err)
	}
	if s := stepOf(prog.snapshot(), StepPull); !strings.Contains(s.Detail, "plain:latest — failed") {
		t.Fatalf("pull step: %+v", s)
	}
}
