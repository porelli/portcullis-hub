package hostcare

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"
)

// fakeAgent is a worker agent's host care routes.
type fakeAgent struct {
	mu        sync.Mutex
	status    []byte
	statusErr error
	putErr    error
	settings  []Settings
	requests  []Request
	pushes    []RunningOps
}

func (a *fakeAgent) HostCareStatus(context.Context) ([]byte, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.status, a.statusErr
}

func (a *fakeAgent) HostCarePutSettings(_ context.Context, s Settings) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.putErr == nil {
		a.settings = append(a.settings, s)
	}
	return a.putErr
}

func (a *fakeAgent) HostCarePutRequest(_ context.Context, r Request) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.putErr == nil {
		a.requests = append(a.requests, r)
	}
	return a.putErr
}

func (a *fakeAgent) HostCarePutRunningOps(_ context.Context, o RunningOps) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.putErr == nil {
		a.pushes = append(a.pushes, o)
	}
	return a.putErr
}

func (a *fakeAgent) set(f func(*fakeAgent)) {
	a.mu.Lock()
	defer a.mu.Unlock()
	f(a)
}

// workerFixture is a WorkerSource for "nas" over a fake agent; ready says
// whether the server is ready.
type workerFixture struct {
	src   *WorkerSource
	agent *fakeAgent
	mu    sync.Mutex
	ready bool
	none  bool // ready, but the runtime has no host care routes
}

func newWorkerFixture() *workerFixture {
	f := &workerFixture{agent: &fakeAgent{}, ready: true}
	f.src = NewWorkerSource("nas", func() (AgentHostCare, bool) {
		f.mu.Lock()
		defer f.mu.Unlock()
		if !f.ready || f.none {
			return nil, f.ready
		}
		return f.agent, true
	}, func() time.Time { return fileNow })
	return f
}

func (f *workerFixture) setReady(ready bool) {
	f.mu.Lock()
	f.ready = ready
	f.mu.Unlock()
}

// workerStatus is the first status vector as nas's worker status, written
// at at, seq seq, with edit applied.
func workerStatus(t *testing.T, at time.Time, seq uint64, edit func(*Status)) []byte {
	t.Helper()
	s, err := DecodeStatus(caseBytes(t, loadVectors(t, "status")[0]))
	if err != nil {
		t.Fatal(err)
	}
	s.Carrier, s.Server, s.WrittenAt = "worker", "nas", at
	s.Settings.Seq, s.Settings.Refused = &seq, nil
	if edit != nil {
		edit(&s)
	}
	b, err := EncodeStatus(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func (f *workerFixture) view(t *testing.T) View {
	t.Helper()
	v, err := f.src.Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestWorkerSourceReadsStatus(t *testing.T) {
	f := newWorkerFixture()
	if v := f.view(t); v.State != Off || v.Status != nil || v.Server != "nas" || v.Windows == nil {
		t.Fatalf("204: %+v", v)
	}
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow, 7, nil) })
	if v := f.view(t); v.State != On || v.Status == nil || *v.Status.Settings.Seq != 7 || !f.src.PushWanted() {
		t.Fatalf("on: %+v", v)
	}
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow.Add(-StaleAfter-time.Second), 7, nil) })
	if v := f.view(t); v.State != Stale || !f.src.PushWanted() {
		t.Fatalf("stale: %+v", v)
	}
}

// TestWorkerSourceRefusesOtherWriters: a status from another carrier or
// another server, invalid JSON, or a failed call is Unreadable with a
// fixed class, never the agent's words.
func TestWorkerSourceRefusesOtherWriters(t *testing.T) {
	for name, c := range map[string]struct {
		status func(t *testing.T) []byte
		err    error
		class  string
	}{
		"primary's": {func(t *testing.T) []byte {
			b, _ := EncodeStatus(mustStatus(t, func(s *Status) {}))
			return b
		}, nil, "wrong_server"},
		"another worker's": {func(t *testing.T) []byte {
			return workerStatus(t, fileNow, 1, func(s *Status) { s.Server = "other" })
		}, nil, "wrong_server"},
		"bad json":      {func(*testing.T) []byte { return []byte("{") }, nil, "bad_json"},
		"agent failure": {func(*testing.T) []byte { return nil }, errors.New("the agent said: /secret/path"), "agent_failed"},
	} {
		f := newWorkerFixture()
		f.agent.set(func(a *fakeAgent) { a.status, a.statusErr = c.status(t), c.err })
		if v := f.view(t); v.State != Unreadable || v.Status != nil || v.Err != c.class || f.src.PushWanted() {
			t.Errorf("%s: %+v", name, v)
		}
	}
}

func mustStatus(t *testing.T, edit func(*Status)) Status {
	t.Helper()
	s, err := DecodeStatus(caseBytes(t, loadVectors(t, "status")[0]))
	if err != nil {
		t.Fatal(err)
	}
	s.WrittenAt = fileNow
	edit(&s)
	return s
}

// TestWorkerSourceOlderAgent (worker_source_older_agent): the agent's
// catch-all 404 is OlderAgent, as is a ready runtime without the routes;
// nothing is pushed to it.
func TestWorkerSourceOlderAgent(t *testing.T) {
	f := newWorkerFixture()
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow, 7, nil) })
	f.view(t)
	f.agent.set(func(a *fakeAgent) { a.status, a.statusErr = nil, fmt.Errorf("wrapped: %w", ErrOlderAgent) })
	if v := f.view(t); v.State != OlderAgent || v.Status != nil || v.Err != "" || f.src.PushWanted() {
		t.Fatalf("404: %+v", v)
	}
	// No last good view kept from before.
	f.setReady(false)
	if v := f.view(t); v.State != Unreadable || v.Status != nil {
		t.Fatalf("offline after older: %+v", v)
	}
	f.setReady(true)
	f.mu.Lock()
	f.none = true
	f.mu.Unlock()
	if v := f.view(t); v.State != OlderAgent {
		t.Fatalf("no routes: %+v", v)
	}
	if err := f.src.PushRunningOps(context.Background(), RunningOps{V: 1, WrittenAt: fileNow, Ops: []Op{}}); !errors.Is(err, ErrOlderAgent) {
		t.Fatalf("push: %v", err)
	}
	if len(f.agent.pushes) != 0 {
		t.Fatal("pushed to an older agent")
	}
	// A push answered with the catch-all stops the pushes too.
	g := newWorkerFixture()
	g.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow, 7, nil) })
	g.view(t)
	g.agent.set(func(a *fakeAgent) { a.putErr = ErrOlderAgent })
	if err := g.src.PushRunningOps(context.Background(), RunningOps{V: 1, WrittenAt: fileNow, Ops: []Op{}}); !errors.Is(err, ErrOlderAgent) || g.src.PushWanted() {
		t.Fatalf("push 404: %v, wanted %v", err, g.src.PushWanted())
	}
}

// TestWorkerSourceStatusCap (worker_source_status_cap): a status of
// exactly 64 KiB reads; 64 KiB + 1 is refused (too_large), never cut.
func TestWorkerSourceStatusCap(t *testing.T) {
	f := newWorkerFixture()
	b := workerStatus(t, fileNow, 7, nil)
	at := append(b, bytes.Repeat([]byte(" "), MaxStatus-len(b))...)
	f.agent.set(func(a *fakeAgent) { a.status = at })
	if v := f.view(t); v.State != On {
		t.Fatalf("at the cap: %+v", v)
	}
	over := append(append([]byte{}, at...), ' ')
	f.agent.set(func(a *fakeAgent) { a.status = over })
	if v := f.view(t); v.State != Unreadable || v.Err != "too_large" || v.Status != nil {
		t.Fatalf("over the cap: %+v", v)
	}
}

// TestWorkerOfflineShowsStaleLastGood (worker_offline_shows_stale_last_good):
// a worker that isn't ready shows its last good view as Stale with Err
// "server offline"; without one it is Unreadable, never On.
func TestWorkerOfflineShowsStaleLastGood(t *testing.T) {
	f := newWorkerFixture()
	f.setReady(false)
	if v := f.view(t); v.State != Unreadable || v.Err != "server offline" || v.Status != nil {
		t.Fatalf("offline, never read: %+v", v)
	}
	f.setReady(true)
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow, 7, nil) })
	if v := f.view(t); v.State != On {
		t.Fatalf("on: %+v", v)
	}
	f.setReady(false)
	v := f.view(t)
	if v.State != Stale || v.Err != "server offline" || v.Status == nil || *v.Status.Settings.Seq != 7 || f.src.PushWanted() {
		t.Fatalf("offline: %+v", v)
	}
	if err := f.src.PushRunningOps(context.Background(), RunningOps{V: 1, WrittenAt: fileNow, Ops: []Op{}}); !errors.Is(err, ErrServerOffline) {
		t.Fatalf("push while offline: %v", err)
	}
	// An unreadable read while ready keeps the last good view for later.
	f.setReady(true)
	f.agent.set(func(a *fakeAgent) { a.status = []byte("{") })
	if v := f.view(t); v.State != Unreadable {
		t.Fatalf("bad: %+v", v)
	}
	f.setReady(false)
	if v := f.view(t); v.State != Stale || v.Status == nil {
		t.Fatalf("offline after a bad read: %+v", v)
	}
	// An off read forgets it.
	f.setReady(true)
	f.agent.set(func(a *fakeAgent) { a.status = nil })
	f.view(t)
	f.setReady(false)
	if v := f.view(t); v.State != Unreadable || v.Status != nil {
		t.Fatalf("offline after off: %+v", v)
	}
}

// TestWorkerSettingsSeqFromWorkerStatus (worker_settings_seq_from_worker_status):
// a Hub without memory (restored) takes the worker's status seq, or its
// refused seq when higher; then its own pushes count.
func TestWorkerSettingsSeqFromWorkerStatus(t *testing.T) {
	f := newWorkerFixture()
	ctx := context.Background()
	if seq, _ := f.src.SettingsSeq(ctx); seq != 0 {
		t.Fatalf("no status: %d", seq)
	}
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow, 7, nil) })
	f.view(t)
	if seq, err := f.src.SettingsSeq(ctx); err != nil || seq != 7 {
		t.Fatalf("status seq: %d %v", seq, err)
	}
	refused := uint64(9)
	f.agent.set(func(a *fakeAgent) {
		a.status = workerStatus(t, fileNow, 7, func(s *Status) { s.Settings.Refused = &Refused{Seq: &refused, Why: "invalid"} })
	})
	f.view(t)
	if seq, _ := f.src.SettingsSeq(ctx); seq != 9 {
		t.Fatalf("refused seq: %d", seq)
	}
	if err := f.src.WriteSettings(ctx, testSettings(12)); err != nil {
		t.Fatal(err)
	}
	if seq, _ := f.src.SettingsSeq(ctx); seq != 12 {
		t.Fatalf("pushed seq: %d", seq)
	}
	// The push is pending until the status deals with it.
	if v := f.view(t); v.PendingSettings == nil || v.PendingSettings.Seq != 12 {
		t.Fatalf("pending: %+v", v.PendingSettings)
	}
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow, 12, nil) })
	if v := f.view(t); v.PendingSettings != nil {
		t.Fatalf("still pending: %+v", v.PendingSettings)
	}
}

func TestWorkerSourcePendingRequest(t *testing.T) {
	f := newWorkerFixture()
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow, 7, nil) })
	ctx := context.Background()
	r := testRequest()
	r.ID = "0123456789abcdef" // the vector's status names testRequest's id
	if err := f.src.WriteRequest(ctx, r); err != nil {
		t.Fatal(err)
	}
	if v := f.view(t); v.PendingRequest == nil || v.PendingRequest.ID != r.ID {
		t.Fatalf("pending: %+v", v.PendingRequest)
	}
	// The status taking it ends the pending.
	f.agent.set(func(a *fakeAgent) {
		a.status = workerStatus(t, fileNow, 7, func(s *Status) { s.Reboot.Request.ID = r.ID })
	})
	if v := f.view(t); v.PendingRequest != nil {
		t.Fatalf("still pending: %+v", v.PendingRequest)
	}
	// A refused write is not pending.
	g := newWorkerFixture()
	g.agent.set(func(a *fakeAgent) { a.status, a.putErr = workerStatus(t, fileNow, 7, nil), ErrOff })
	if err := g.src.WriteRequest(ctx, testRequest()); !errors.Is(err, ErrOff) {
		t.Fatal(err)
	}
	if v := g.view(t); v.PendingRequest != nil {
		t.Fatalf("refused but pending: %+v", v.PendingRequest)
	}
}

// TestWorkerSourceOffStopsPushesUntilLaterStatus: a 409 "off" stops the
// pushes; the same status read again doesn't restart them, a later one
// (or an off status, then an on one) does.
func TestWorkerSourceOffStopsPushesUntilLaterStatus(t *testing.T) {
	f := newWorkerFixture()
	ctx := context.Background()
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow.Add(-time.Minute), 7, nil) })
	f.view(t)
	f.agent.set(func(a *fakeAgent) { a.putErr = fmt.Errorf("409: %w", ErrOff) })
	if err := f.src.PushRunningOps(ctx, RunningOps{V: 1, WrittenAt: fileNow, Ops: []Op{}}); !errors.Is(err, ErrOff) || f.src.PushWanted() {
		t.Fatalf("409: %v", err)
	}
	f.view(t)
	if f.src.PushWanted() {
		t.Fatal("the same status restarted the pushes")
	}
	f.agent.set(func(a *fakeAgent) { a.status = workerStatus(t, fileNow, 7, nil) })
	f.view(t)
	if !f.src.PushWanted() {
		t.Fatal("a later status didn't restart them")
	}
}
