package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	agentrt "github.com/portcullis/hub/internal/runtime/agent"
	"github.com/portcullis/hub/internal/templates"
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
	if want := []ImagePull{{Ref: "docker.io/library/alpine:3.24.3", State: ImagePulling, Done: 312_000_000, Total: 690_000_000, Sized: true}}; !slices.Equal(s.Images, want) {
		t.Fatalf("pull step's images mid-way: %+v, want %+v", s.Images, want)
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
	if len(s.Images) != 1 || s.Images[0] != (ImagePull{Ref: "docker.io/library/alpine:3.24.3", State: ImageDone, Done: 690_000_000, Total: 690_000_000, Sized: true}) {
		t.Fatalf("pull step's images at the end: %+v", s.Images)
	}
	if r, _, _ := u.state(); r.Images["web"] != updNewImage {
		t.Fatalf("not updated: %+v", r)
	}
}

// waitPullStep polls id's written record (LastOp: redacted) until its
// pull step's detail is want.
func waitPullStep(t *testing.T, h *Hub, id, want string) Step {
	t.Helper()
	var s Step
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if r := h.LastOp(id); r != nil {
			if s = stepOf(*r, StepPull); s.Detail == want {
				return s
			}
		}
	}
	t.Fatalf("the pull step never showed %q: %+v", want, s)
	return s
}

// TestUpdateOpPullStructuredImages: the written pull step lists its
// images as entries — the detail's names, their state and bytes — next
// to the unchanged detail: one pulling (sized), one done, one waiting.
func TestUpdateOpPullStructuredImages(t *testing.T) {
	f := progressFixture(t)
	a, b, c := "a.example/app:1@sha256:"+strings.Repeat("a", 64), "b.example/db:2", "c.example/cache:3"
	release := make(chan struct{})
	f.engine.pullFn = func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
		switch ref {
		case a:
			onBytes(312_000_000, 690_000_000, true)
		case b:
			onBytes(50_000_000, 50_000_000, true)
			return nil
		}
		select { // c waits without a byte reported
		case <-release:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	prog, ctx := pullProgress(t, f, "grafana")
	done := make(chan error, 1)
	go func() {
		_, err := f.h.pullOpImages(ctx, prog, StepPull, "grafana", []string{a, b, c})
		done <- err
	}()
	s := waitPullStep(t, f.h, "grafana", "a.example/app:1 — 312 of 690 MB; b.example/db:2 — done; c.example/cache:3 — waiting")
	close(release)
	want := []ImagePull{
		{Ref: "a.example/app:1", State: ImagePulling, Done: 312_000_000, Total: 690_000_000, Sized: true},
		{Ref: "b.example/db:2", State: ImageDone, Done: 50_000_000, Total: 50_000_000, Sized: true},
		{Ref: "c.example/cache:3", State: ImageWaiting, Done: 0, Total: 0, Sized: false},
	}
	if !slices.Equal(s.Images, want) {
		t.Fatalf("images %+v, want %+v", s.Images, want)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	// The JSON: every field present, also the zero ones.
	raw, err := json.Marshal(s.Images[2])
	if err != nil || string(raw) != `{"ref":"c.example/cache:3","state":"waiting","done":0,"total":0,"sized":false}` {
		t.Fatalf("an image's JSON: %s %v", raw, err)
	}
}

// TestUpdateOpPullStructuredImagesRedacted: an image ref carrying one of
// the instance's secrets (a registry credential in the path) never
// reaches the written record in clear, in its entry as in the detail.
func TestUpdateOpPullStructuredImagesRedacted(t *testing.T) {
	f := progressFixture(t)
	const secret = "reg-pass-7d3f91c2"
	writeFile(t, f.h.envPath("grafana"), "GF_SECURITY_ADMIN_PASSWORD="+secret+"\n")
	ref := "registry.example/" + secret + "/app:1"
	f.engine.pullFn = func(ctx context.Context, r string, onBytes func(done, total int64, sized bool)) error {
		onBytes(1_000_000, 2_000_000, true)
		return nil
	}
	prog, ctx := pullProgress(t, f, "grafana")
	if _, err := f.h.pullOpImages(ctx, prog, StepPull, "grafana", []string{ref}); err != nil {
		t.Fatal(err)
	}
	prog.Done(StepPull)
	raw, err := os.ReadFile(f.h.opPath("grafana"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), secret) {
		t.Fatalf("the secret in the record: %s", raw)
	}
	s := stepOf(opFile(t, f.h, "grafana"), StepPull)
	if len(s.Images) != 1 || s.Images[0].State != ImageDone || !strings.HasPrefix(s.Images[0].Ref, "registry.example/") || !strings.Contains(s.Detail, s.Images[0].Ref+" — done") {
		t.Fatalf("pull step %+v", s)
	}
}

// TestUpdateOpPullFailedImagesStructured: after a failure the entries say
// which image failed and which the failure cancelled.
func TestUpdateOpPullFailedImagesStructured(t *testing.T) {
	f := progressFixture(t)
	f.engine.pullFn = func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
		if ref == "small:1" {
			return fmt.Errorf("pull %s: manifest unknown", ref)
		}
		onBytes(1_000_000, 1_150_000_000, true)
		<-ctx.Done()
		return fmt.Errorf("pull %s: %w", ref, ctx.Err())
	}
	prog, ctx := pullProgress(t, f, "grafana")
	if ref, err := f.h.pullOpImages(ctx, prog, StepPull, "grafana", []string{"big:1", "small:1"}); ref != "small:1" || err == nil {
		t.Fatalf("pullOpImages = %q %v", ref, err)
	}
	s := waitPullStep(t, f.h, "grafana", "big:1 — cancelled; small:1 — failed")
	if len(s.Images) != 2 || s.Images[0].Ref != "big:1" || s.Images[0].State != ImageCancelled || s.Images[0].Done != 1_000_000 ||
		s.Images[1] != (ImagePull{Ref: "small:1", State: ImageFailed}) {
		t.Fatalf("images %+v", s.Images)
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
	prog, ctx := pullProgress(t, p.fixture, "plainapp")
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
	// Not pinned by digest: refused by the Hub before any pull (409, the
	// placement rule's words), the worker sent nothing.
	before = len(p.w.Calls())
	ref, err := p.h.pullOpImages(ctx, prog, StepPull, "plainapp", []string{next, "plain:latest"})
	if ref != "" || errStatus(err) != 409 || !strings.Contains(err.Error(), "image plain:latest isn't pinned by digest: templates must pin images to run on a worker") {
		t.Fatalf("an unpinned ref: %q %v", ref, err)
	}
	if calls := p.w.Calls()[before:]; len(calls) != 0 {
		t.Fatalf("the worker was sent %v", calls)
	}
	// A worker's failure: its words in the log only, the error a category.
	failing := "plain:3@sha256:" + strings.Repeat("5", 64)
	p.w.eng.Lock()
	p.w.eng.ErrOn = map[string]error{"pull " + failing: errors.New("registry said: token s3cr3t-words refused")}
	p.w.eng.Unlock()
	var logBuf strings.Builder
	log.SetOutput(&logBuf)
	ref, err = p.h.pullOpImages(ctx, prog, StepPull, "plainapp", []string{failing})
	log.SetOutput(os.Stderr)
	if ref != failing || err == nil || err.Error() != "pulling it on NAS failed (pull failed)" {
		t.Fatalf("a worker's failure: %q %v", ref, err)
	}
	if s := stepOf(prog.snapshot(), StepPull); strings.Contains(s.Detail, "s3cr3t") || !strings.Contains(s.Detail, "plain:3 — failed") {
		t.Fatalf("pull step: %+v", s)
	}
	if !strings.Contains(logBuf.String(), "pulling "+failing+" on nas failed") {
		t.Fatalf("log: %s", logBuf.String())
	}
}

// TestPullOpImagesWorkerOneAtATime: a worker update's images are
// preflight-pulled one at a time and a 429 (the agent's 8 slots, its
// 8-pull burst then one every 2 s — placement's pre-pull already spent
// one) is waited out with its Retry-After, the image "waiting for the
// worker" meanwhile: 9 refs all pulled, where pulling them at once was
// refused.
func TestPullOpImagesWorkerOneAtATime(t *testing.T) {
	p := newPlacedFixture(t)
	if err := p.create(t, "plainapp", "nas"); err != nil {
		t.Fatal(err)
	}
	var refs []string
	for i := range 9 {
		refs = append(refs, fmt.Sprintf("plain:%d@sha256:%064x", i+10, i+10))
	}
	prog, ctx := pullProgress(t, p.fixture, "plainapp")
	var mu sync.Mutex
	var waits []time.Duration
	sawWaiting := false
	p.h.sleep = func(ctx context.Context, d time.Duration) error {
		mu.Lock()
		waits = append(waits, d)
		if strings.Contains(stepOf(prog.snapshot(), StepPull).Detail, "— waiting for the worker") {
			sawWaiting = true
		}
		mu.Unlock()
		return realSleep(ctx, min(d, 100*time.Millisecond))
	}
	before := len(p.w.Calls())
	if ref, err := p.h.pullOpImages(ctx, prog, StepPull, "plainapp", refs); err != nil {
		t.Fatalf("pullOpImages: %s: %v", ref, err)
	}
	calls := p.w.Calls()[before:]
	for _, ref := range refs {
		if !slices.Contains(calls, "pull "+ref) {
			t.Errorf("%s not pulled: %v", ref, calls)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if len(waits) == 0 || waits[0] < time.Second || !sawWaiting {
		t.Fatalf("no 429 waited out with its Retry-After: waits %v, waiting shown %v", waits, sawWaiting)
	}
	if s := stepOf(prog.snapshot(), StepPull); s.Percent == nil || *s.Percent != 100 || strings.Contains(s.Detail, "waiting") {
		t.Fatalf("pull step: %+v", s)
	}
}

// TestPullOpImagesFirstFailureCancelsOthers: on the primary, a small
// image failing at once cancels a large pull still running (not after
// it finished); the error is the real failure, not the cancel, and the
// op's ctx is left alone.
func TestPullOpImagesFirstFailureCancelsOthers(t *testing.T) {
	f := progressFixture(t)
	small, big := "small:1", "big:1"
	cancelled := make(chan error, 1)
	f.engine.pullFn = func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
		if ref == small {
			return fmt.Errorf("pull %s: manifest unknown", ref)
		}
		onBytes(1_000_000, 1_150_000_000, true)
		select {
		case <-ctx.Done():
			cancelled <- ctx.Err()
			return fmt.Errorf("pull %s: %w", ref, ctx.Err())
		case <-time.After(30 * time.Second):
			cancelled <- nil
			return nil
		}
	}
	prog, ctx := pullProgress(t, f, "grafana")
	start := time.Now()
	ref, err := f.h.pullOpImages(ctx, prog, StepPull, "grafana", []string{big, small})
	if d := time.Since(start); d > 5*time.Second {
		t.Fatalf("took %s: the big pull ran on", d)
	}
	if ref != small || err == nil || err.Error() != "pull small:1: manifest unknown" {
		t.Fatalf("pullOpImages = %q %v", ref, err)
	}
	if cerr := <-cancelled; !errors.Is(cerr, context.Canceled) {
		t.Fatalf("the big pull ended with %v", cerr)
	}
	if ctx.Err() != nil {
		t.Fatal("the op's ctx was cancelled")
	}
	s := stepOf(prog.snapshot(), StepPull)
	if !strings.Contains(s.Detail, "big:1 — cancelled") || !strings.Contains(s.Detail, "small:1 — failed") {
		t.Fatalf("pull step: %+v", s)
	}
}

// TestPullOpImagesFailedNeverFull: with one image done and another
// failed the step's percent stays below 100.
func TestPullOpImagesFailedNeverFull(t *testing.T) {
	f := progressFixture(t)
	doneA := make(chan struct{})
	f.engine.pullFn = func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
		if ref == "a:1" {
			onBytes(100_000_000, 100_000_000, true)
			close(doneA)
			return nil
		}
		<-doneA
		return fmt.Errorf("pull %s: denied", ref)
	}
	prog, ctx := pullProgress(t, f, "grafana")
	if ref, err := f.h.pullOpImages(ctx, prog, StepPull, "grafana", []string{"a:1", "b:1"}); ref != "b:1" || err == nil {
		t.Fatalf("pullOpImages = %q %v", ref, err)
	}
	s := stepOf(prog.snapshot(), StepPull)
	if s.Percent == nil || *s.Percent != 99 || !strings.Contains(s.Detail, "a:1 — done; b:1 — failed") {
		t.Fatalf("pull step: %+v", s)
	}
}

// The DB upgrade's pull: no fixed deadline, and a Stop mid-way stops it
// with nothing changed.
func TestDBUpgradePullStreamsAndStops(t *testing.T) {
	d := newDBOpFixture(t, nil)
	pulling := make(chan struct{})
	var once sync.Once
	d.engine.mu.Lock()
	d.engine.pullFn = func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
		if ref != pg18Img {
			return nil
		}
		if dl, ok := ctx.Deadline(); ok {
			return fmt.Errorf("pull %s: a fixed deadline (%s)", ref, time.Until(dl).Round(time.Second))
		}
		onBytes(312_000_000, 690_000_000, true)
		once.Do(func() { close(pulling) })
		<-ctx.Done()
		return fmt.Errorf("pull %s: %w", ref, ctx.Err())
	}
	d.engine.mu.Unlock()
	pv, _ := d.h.DBUpgradePreview("vik")
	a, err := d.h.StartDBUpgrade("vik", DBUpgradeRequest{PlanHash: pv.PlanHash, Typed: pv.Typed}, dbAdmin)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-pulling:
	case <-time.After(10 * time.Second):
		t.Fatalf("no streaming pull of %s (pulls %v)", pg18Img, d.engine.Pulls())
	}
	deadline := time.Now().Add(10 * time.Second)
	for {
		if r := d.h.LastOp("vik"); r != nil && strings.Contains(stepOf(*r, StepPull).Detail, imageLabel(pg18Img)+" — 312 of 690 MB") {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("no progress in the pull step: %+v", d.h.LastOp("vik"))
		}
		time.Sleep(5 * time.Millisecond)
	}
	if _, err := d.h.StopOp("vik", dbAdmin); err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, d.h, "vik", a.OpID)
	if rec.OK || rec.StoppedBy == "" || stepOf(rec, StepPull).State != StepStopped {
		t.Fatalf("record %+v", rec)
	}
	if bs, _ := d.h.ListBackups("vik"); len(bs) != 0 || d.record().Major != templates.PG(17) {
		t.Fatalf("changed: backups %+v record %+v", bs, d.record())
	}
}

// pullProgress is a started pull step's reporter on id, closed when the
// test ends (no throttled write after its temp dirs are gone).
func pullProgress(t *testing.T, f *fixture, id string) (*Progress, context.Context) {
	prog, ctx := acceptedProgress(f, id, Step{Key: StepPull})
	prog.Start(StepPull)
	t.Cleanup(func() {
		prog.mu.Lock()
		prog.closed = true
		prog.mu.Unlock()
	})
	return prog, ctx
}

// busyWorker is a worker that answers every preflight pull 429 (Retry-After
// 2 s): saturated, or hostile.
type busyWorker struct {
	*realWorker
	mu    sync.Mutex
	pulls int
}

func (b *busyWorker) PreflightPullProgress(ctx context.Context, ref string, _ func(int64, int64, bool)) error {
	b.mu.Lock()
	b.pulls++
	b.mu.Unlock()
	return &agentrt.Error{Status: 429, AgentStatus: 429, Msg: "too many preflight pulls", RetryAfter: 2 * time.Second}
}

func newBusyWorker(t *testing.T) (*placedFixture, *busyWorker, string) {
	t.Helper()
	p := newPlacedFixture(t)
	if err := p.create(t, "plainapp", "nas"); err != nil {
		t.Fatal(err)
	}
	b := &busyWorker{realWorker: p.w}
	p.h.setServer("nas", &serverRT{Name: "NAS", State: ServerReady, RT: b})
	return p, b, "plain:2@sha256:" + strings.Repeat("4", 64)
}

// TestPullOpImagesWorkerBusyBudget: a worker answering 429 forever is
// waited on for workerBusyBudget at most (summed over the op's images),
// then the pull fails as rate limited — never "waiting" forever.
func TestPullOpImagesWorkerBusyBudget(t *testing.T) {
	p, b, next := newBusyWorker(t)
	var waited time.Duration
	p.h.sleep = func(ctx context.Context, d time.Duration) error {
		waited += d // a fake clock: no real wait
		return ctx.Err()
	}
	prog, ctx := pullProgress(t, p.fixture, "plainapp")
	other := "plain:3@sha256:" + strings.Repeat("5", 64)
	ref, err := p.h.pullOpImages(ctx, prog, StepPull, "plainapp", []string{next, other})
	if ref != next || err == nil || err.Error() != "pulling it on NAS failed (rate limited)" {
		t.Fatalf("pullOpImages = %q %v", ref, err)
	}
	if waited > workerBusyBudget || waited < workerBusyBudget-2*time.Second {
		t.Fatalf("waited %s, budget %s", waited, workerBusyBudget)
	}
	b.mu.Lock()
	n := b.pulls
	b.mu.Unlock()
	if want := int(workerBusyBudget/(2*time.Second)) + 1; n != want {
		t.Fatalf("%d pulls, want %d", n, want)
	}
	if s := stepOf(prog.snapshot(), StepPull); !strings.Contains(s.Detail, "plain:2 — failed") || !strings.Contains(s.Detail, "plain:3 — cancelled") {
		t.Fatalf("pull step: %+v", s)
	}
}

// TestPullOpImagesOnWorkerBackoff: while a worker's 429 is waited out
// the image's entry is backoff (the detail's "waiting for the worker").
func TestPullOpImagesOnWorkerBackoff(t *testing.T) {
	p, _, next := newBusyWorker(t)
	prog, ctx := pullProgress(t, p.fixture, "plainapp")
	var seen []ImagePull
	p.h.sleep = func(ctx context.Context, d time.Duration) error {
		if seen == nil {
			s := stepOf(prog.snapshot(), StepPull)
			seen = s.Images
			if !strings.Contains(s.Detail, "plain:2 — waiting for the worker") {
				t.Errorf("detail while waiting: %q", s.Detail)
			}
		}
		return errors.New("enough waiting")
	}
	if _, err := p.h.pullOpImages(ctx, prog, StepPull, "plainapp", []string{next}); err == nil {
		t.Fatal("the pull succeeded")
	}
	if len(seen) != 1 || seen[0].Ref != "plain:2" || seen[0].State != ImageBackoff {
		t.Fatalf("images while waiting: %+v", seen)
	}
	if s := stepOf(prog.snapshot(), StepPull); len(s.Images) != 1 || s.Images[0].State != ImageFailed {
		t.Fatalf("images after: %+v", s.Images)
	}
}

// TestPullOpImagesWorkerBusyStop: a Stop during the wait on a worker's
// 429 ends the op at once, stopped.
func TestPullOpImagesWorkerBusyStop(t *testing.T) {
	p, _, next := newBusyWorker(t)
	sleeping := make(chan struct{})
	var once sync.Once
	p.h.sleep = func(ctx context.Context, d time.Duration) error {
		once.Do(func() { close(sleeping) })
		<-ctx.Done() // only the Stop ends this wait
		return ctx.Err()
	}
	var opErr error
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, _, opErr = p.h.runOpSync("plainapp", OpUpdate, updAdmin, []Step{{Key: StepPull}}, func(ctx context.Context, ready func()) (map[string]string, []string, error) {
			ready()
			pr := progressFrom(ctx)
			pr.Start(StepPull)
			if _, err := p.h.pullOpImages(ctx, pr, StepPull, "plainapp", []string{next}); err != nil {
				if ctx.Err() != nil {
					return nil, nil, p.h.settleOp("plainapp", OpUpdate, pr, ctx.Err())
				}
				return nil, nil, err
			}
			return nil, nil, nil
		})
	}()
	select {
	case <-sleeping:
	case <-time.After(10 * time.Second):
		t.Fatal("never waited on the worker")
	}
	// The record is written throttled: polled.
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		r := p.h.LastOp("plainapp")
		if r != nil && strings.Contains(stepOf(*r, StepPull).Detail, "plain:2 — waiting for the worker") {
			break
		}
		if time.Now().After(deadline) {
			p.h.cancelOp("plainapp", updAdmin)
			<-done
			t.Fatalf("pull step while waiting: %+v", r)
		}
	}
	if err := p.h.cancelOp("plainapp", updAdmin); err != nil {
		t.Fatal(err)
	}
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the Stop didn't end the wait")
	}
	if !isStopErr(opErr) {
		t.Fatalf("op = %v, want a stop error", opErr)
	}
	r := opFile(t, p.h, "plainapp")
	if r.Running || r.OK || r.StoppedBy == "" || stepOf(r, StepPull).State != StepStopped {
		t.Fatalf("record %+v", r)
	}
}

// A retry asking for no wait still waits a second each time, so the
// budget ends it (never a spin); a retry without a budget is refused.
func TestPullWithProgressRetryBounds(t *testing.T) {
	busy := errors.New("busy")
	tries := 0
	var waited time.Duration
	o := pullOpts{failed: "failed", retryBudget: time.Minute,
		retry: func(error) (time.Duration, bool) { return 0, true },
		sleep: func(ctx context.Context, d time.Duration) error { waited += d; return ctx.Err() }}
	errs, first := pullWithProgress(context.Background(), []string{"a:1"}, func(context.Context, string, func(int64, int64, bool)) error {
		tries++
		return busy
	}, o, func(int, string, []ImagePull) {})
	if first != 0 || !errors.Is(errs[0], busy) || waited != time.Minute || tries != 61 {
		t.Fatalf("first %d errs %v waited %s tries %d", first, errs, waited, tries)
	}
	defer func() {
		if recover() == nil {
			t.Fatal("a retry without a budget was accepted")
		}
	}()
	o.retryBudget = 0
	pullWithProgress(context.Background(), []string{"a:1"}, func(context.Context, string, func(int64, int64, bool)) error { return busy }, o, func(int, string, []ImagePull) {})
}
