package hub

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/doctor"
)

// TestNavCountsDoctorCached: the navigation's doctor counts reuse a run
// of the last 10 s, concurrent callers share one run, a mute or an
// unmute forces a recount, and an error is never kept.
func TestNavCountsDoctorCached(t *testing.T) {
	f, _, _ := doctorFixture(t)
	setStored(f, "jellyfin", "tv", "/srv/media")
	writeFile(t, f.h.userOverridePath("jellyfin"), "services:\n  jellyfin:\n    volumes:\n      - /srv/media:/extra:ro\n")
	enableQuiet(f, "jellyfin")
	h := f.h
	ctx := context.Background()
	var runs atomic.Int64
	var fail atomic.Bool
	var gate chan struct{}
	var gateMu sync.Mutex
	now := time.Date(2026, 12, 23, 10, 0, 0, 0, time.UTC)
	var nowMu sync.Mutex
	h.navDoctor.now = func() time.Time { nowMu.Lock(); defer nowMu.Unlock(); return now }
	advance := func(d time.Duration) { nowMu.Lock(); now = now.Add(d); nowMu.Unlock() }
	h.navDoctor.run = func(ctx context.Context) (*doctor.Report, error) {
		runs.Add(1)
		gateMu.Lock()
		g := gate
		gateMu.Unlock()
		if g != nil {
			<-g
		}
		if fail.Load() {
			return nil, errors.New("boom")
		}
		return h.Doctor(ctx)
	}
	p1, w1, err := h.DoctorCounts(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if w1 == 0 {
		t.Fatalf("no warning to mute: %d problems, %d warnings", p1, w1)
	}
	advance(9 * time.Second)
	if p, w, err := h.DoctorCounts(ctx); err != nil || p != p1 || w != w1 || runs.Load() != 1 {
		t.Errorf("within the TTL: %d %d %v, runs %d (want 1)", p, w, err, runs.Load())
	}
	advance(2 * time.Second)
	if _, _, err := h.DoctorCounts(ctx); err != nil || runs.Load() != 2 {
		t.Errorf("past the TTL: %v, runs %d (want 2)", err, runs.Load())
	}

	// A mute between two calls: the next one counts again.
	r, err := h.Doctor(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var fp, token string
	for _, fd := range r.Findings {
		if fd.Kind == "custom_override_mount" {
			fp, token = fd.FP, fd.Token
		}
	}
	if err := h.MuteFinding(ctx, fp, "known", directory.Human("root"), token); err != nil {
		t.Fatal(err)
	}
	if _, w, err := h.DoctorCounts(ctx); err != nil || w != w1-1 || runs.Load() != 3 {
		t.Errorf("after a mute: %d warnings (want %d), %v, runs %d (want 3)", w, w1-1, err, runs.Load())
	}
	if err := h.UnmuteFinding(fp, directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	if _, w, err := h.DoctorCounts(ctx); err != nil || w != w1 || runs.Load() != 4 {
		t.Errorf("after an unmute: %d warnings, %v, runs %d (want 4)", w, err, runs.Load())
	}
	// Any operation's end (a fix's, a scan's) and a scan's end recount.
	h.invalidateNavDoctor()
	if _, _, err := h.DoctorCounts(ctx); err != nil || runs.Load() != 5 {
		t.Errorf("after an invalidation: runs %d (want 5)", runs.Load())
	}

	// Concurrent callers share one run.
	h.invalidateNavDoctor()
	g := make(chan struct{})
	gateMu.Lock()
	gate = g
	gateMu.Unlock()
	var wg sync.WaitGroup
	errs := make(chan error, 5)
	for range 5 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, err := h.DoctorCounts(ctx)
			errs <- err
		}()
	}
	deadline := time.Now().Add(5 * time.Second)
	for runs.Load() < 6 && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)
	close(g)
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Error(err)
		}
	}
	gateMu.Lock()
	gate = nil
	gateMu.Unlock()
	if runs.Load() != 6 {
		t.Errorf("5 concurrent callers: runs %d (want 6)", runs.Load())
	}

	// An error: returned, never kept; the next call runs again.
	h.invalidateNavDoctor()
	fail.Store(true)
	if _, _, err := h.DoctorCounts(ctx); err == nil || runs.Load() != 7 {
		t.Errorf("failing: %v, runs %d (want 7)", err, runs.Load())
	}
	if _, _, err := h.DoctorCounts(ctx); err == nil || runs.Load() != 8 {
		t.Errorf("failing again: %v, runs %d (want 8: no cached error)", err, runs.Load())
	}
	fail.Store(false)
	if _, _, err := h.DoctorCounts(ctx); err != nil || runs.Load() != 9 {
		t.Errorf("recovered: %v, runs %d (want 9)", err, runs.Load())
	}
	if _, _, err := h.DoctorCounts(ctx); err != nil || runs.Load() != 9 {
		t.Errorf("cached again: %v, runs %d (want 9)", err, runs.Load())
	}
	// A cancelled caller gets its context's error; the run goes on for
	// the others.
	h.invalidateNavDoctor()
	cctx, cancel := context.WithCancel(ctx)
	cancel()
	if _, _, err := h.DoctorCounts(cctx); err == nil {
		t.Error("a cancelled caller got counts")
	}
}

// TestNavDoctorNoPeopleSentinel: the doctor without Users & Groups is
// ErrDoctorNoPeople (a 503), so the navigation can word it safely.
func TestNavDoctorNoPeopleSentinel(t *testing.T) {
	f, _, _ := doctorFixture(t)
	f.h.mu.Lock()
	f.h.people = nil
	f.h.mu.Unlock()
	_, _, err := f.h.DoctorCounts(context.Background())
	if !errors.Is(err, ErrDoctorNoPeople) || statusOf(err) != 503 {
		t.Errorf("err = %v", err)
	}
}
