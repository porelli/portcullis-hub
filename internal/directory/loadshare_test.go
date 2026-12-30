package directory

import (
	"context"
	"errors"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/lldap"
)

// blockingDir is an LLDAP whose ListUsers waits on hold (when set) and
// counts its reads. Only the methods load and gate call are implemented.
type blockingDir struct {
	Directory
	reads   atomic.Int32
	started chan struct{} // one send per ListUsers call
	mu      sync.Mutex
	hold    map[int32]chan struct{} // read number (1-based) → release
	admins  []string
	fail    error
	panics  bool
}

func newBlockingDir() *blockingDir {
	return &blockingDir{started: make(chan struct{}, 64), hold: map[int32]chan struct{}{}, admins: []string{"root"}}
}

func (d *blockingDir) holdRead(n int32) chan struct{} {
	ch := make(chan struct{})
	d.mu.Lock()
	d.hold[n] = ch
	d.mu.Unlock()
	return ch
}

func (d *blockingDir) Available() error    { return nil }
func (d *blockingDir) ServiceUser() string { return "portcullis-hub" }

func (d *blockingDir) ListUsers(ctx context.Context) ([]lldap.User, error) {
	n := d.reads.Add(1)
	d.started <- struct{}{}
	d.mu.Lock()
	ch := d.hold[n]
	fail, panics := d.fail, d.panics
	d.mu.Unlock()
	if panics {
		panic("lldap client bug")
	}
	if ch != nil {
		select {
		case <-ch:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if fail != nil {
		return nil, fail
	}
	return []lldap.User{{ID: "root"}, {ID: "alice"}}, nil
}

func (d *blockingDir) ListGroups(ctx context.Context) ([]lldap.Group, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	g := lldap.Group{ID: 1, DisplayName: lldap.AdminGroup}
	for _, a := range d.admins {
		g.Users = append(g.Users, struct {
			ID string `json:"id"`
		}{ID: a})
	}
	return []lldap.Group{g}, nil
}

// lockedLog is a log destination safe across goroutines.
type lockedLog struct {
	mu sync.Mutex
	b  strings.Builder
}

func (l *lockedLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

func waitStarted(t *testing.T, d *blockingDir, n int) {
	t.Helper()
	for i := 0; i < n; i++ {
		select {
		case <-d.started:
		case <-time.After(5 * time.Second):
			t.Fatalf("read %d of %d never started", i+1, n)
		}
	}
}

// Callers that arrive while a read is in flight share it: one LLDAP read.
func TestLoadSharesAnInFlightRead(t *testing.T) {
	d := newBlockingDir()
	release := d.holdRead(1)
	s := &Service{LLDAP: d}

	const n = 13 // the new UI's burst of admin calls
	var wg sync.WaitGroup
	errs := make(chan error, n)
	first := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if i > 0 {
				<-first
			}
			c, err := s.CallerFor(context.Background(), "root")
			if err == nil && !c.Admin {
				err = errors.New("root is not admin")
			}
			errs <- err
		}(i)
		if i == 0 {
			waitStarted(t, d, 1)
			close(first)
		}
	}
	// Give every caller time to join the held read.
	time.Sleep(50 * time.Millisecond)
	close(release)
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	if got := d.reads.Load(); got != 1 {
		t.Fatalf("LLDAP reads = %d, want 1", got)
	}
}

// fakeClock is a settable clock for the recent read's age.
type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fakeClock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

func withClock(s *Service) *fakeClock {
	c := &fakeClock{t: time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC)}
	s.Clock = c.now
	return c
}

// A completed read is reused while it began at most 5 s ago; past that
// the next caller reads again.
func TestLoadReusesARecentRead(t *testing.T) {
	d := newBlockingDir()
	s := &Service{LLDAP: d}
	c := withClock(s)
	for i := 0; i < 3; i++ {
		if _, err := s.load(context.Background()); err != nil {
			t.Fatal(err)
		}
		c.add(time.Second)
	}
	if got := d.reads.Load(); got != 1 {
		t.Fatalf("LLDAP reads within 5 s = %d, want 1", got)
	}
	c.add(2 * time.Second) // the read began exactly 5 s ago: still reused
	if _, err := s.load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := d.reads.Load(); got != 1 {
		t.Fatalf("LLDAP reads at 5 s = %d, want 1", got)
	}
	c.add(time.Millisecond)
	if _, err := s.load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := d.reads.Load(); got != 2 {
		t.Fatalf("LLDAP reads past 5 s = %d, want 2", got)
	}
	if DefaultRecentReadMaxAge != 5*time.Second {
		t.Fatalf("DefaultRecentReadMaxAge = %s, the contract says 5 s (§15.4)", DefaultRecentReadMaxAge)
	}
}

// RecentReadMaxAge < 0: no reuse once a read has finished.
func TestLoadRecentReadOff(t *testing.T) {
	d := newBlockingDir()
	s := &Service{LLDAP: d, RecentReadMaxAge: -1}
	withClock(s)
	for i := 0; i < 3; i++ {
		if _, err := s.load(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if got := d.reads.Load(); got != 3 {
		t.Fatalf("LLDAP reads = %d, want 3", got)
	}
}

// Any Hub-side change drops the kept read at once: a mutation (here a
// demotion through the Hub's own check, then a plain call) and
// Invalidate. A just-demoted admin is never served from before it.
func TestLoadRecentReadDroppedOnHubChange(t *testing.T) {
	d := newBlockingDir()
	s := &Service{LLDAP: d}
	withClock(s)
	if c, err := s.CallerFor(context.Background(), "root"); err != nil || !c.Admin {
		t.Fatalf("root = %+v, %v", c, err)
	}
	d.mu.Lock()
	d.admins = []string{"someone-else"}
	d.mu.Unlock()
	// A mutation runs (its gate reads on its own) and ends.
	root := &Caller{User: "root", Admin: true, Perms: map[string]bool{}}
	_ = s.run(context.Background(), root, permAdmin, "user.update", "alice", nil, func() error { return nil })
	if c, err := s.CallerFor(context.Background(), "root"); err != nil || c.Admin {
		t.Fatalf("root after a mutation = %+v, %v: served the read from before it", c, err)
	}
	reads := d.reads.Load()
	if _, err := s.load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if d.reads.Load() != reads {
		t.Fatal("the read after the mutation was not reused")
	}
	s.Invalidate()
	if _, err := s.load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if d.reads.Load() != reads+1 {
		t.Fatal("Invalidate didn't drop the kept read")
	}
}

// A read in flight while a mutation begins is never kept: it may predate
// the change.
func TestLoadReadAcrossAMutationNotKept(t *testing.T) {
	d := newBlockingDir()
	release := d.holdRead(1)
	s := &Service{LLDAP: d}
	withClock(s)
	got := make(chan error, 1)
	go func() {
		_, err := s.load(context.Background())
		got <- err
	}()
	waitStarted(t, d, 1)
	s.mu.Lock()
	s.beginMutation()
	s.endMutation()
	s.mu.Unlock()
	close(release)
	if err := <-got; err != nil {
		t.Fatal(err)
	}
	if _, err := s.load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if n := d.reads.Load(); n != 2 {
		t.Fatalf("LLDAP reads = %d, want 2 (the read across the mutation kept?)", n)
	}
}

// A failed read is never kept as a success: the next caller reads again
// and gets the error again while LLDAP fails.
func TestLoadFailedReadNotKept(t *testing.T) {
	d := newBlockingDir()
	d.fail = errors.New("lldap down")
	s := &Service{LLDAP: d}
	withClock(s)
	for i := 0; i < 2; i++ {
		if _, err := s.load(context.Background()); err == nil {
			t.Fatal("a failed read answered a snapshot")
		}
	}
	d.mu.Lock()
	d.fail = nil
	d.mu.Unlock()
	if _, err := s.load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if n := d.reads.Load(); n != 3 {
		t.Fatalf("LLDAP reads = %d, want 3", n)
	}
}

// A shared read's error goes to every caller that joined it, and is not
// kept: the next caller reads again.
func TestLoadSharedErrorIsNotKept(t *testing.T) {
	d := newBlockingDir()
	d.fail = errors.New("lldap down")
	release := d.holdRead(1)
	s := &Service{LLDAP: d}
	var wg sync.WaitGroup
	errs := make(chan error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := s.load(context.Background())
			errs <- err
		}()
		if i == 0 {
			waitStarted(t, d, 1)
		}
	}
	time.Sleep(20 * time.Millisecond)
	close(release)
	wg.Wait()
	close(errs)
	for err := range errs {
		var de *Error
		if !errors.As(err, &de) || de.Status != 502 {
			t.Fatalf("err = %v, want a 502", err)
		}
	}
	d.mu.Lock()
	d.fail = nil
	d.mu.Unlock()
	if _, err := s.load(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := d.reads.Load(); got != 2 {
		t.Fatalf("LLDAP reads = %d, want 2", got)
	}
}

// A panic inside the shared read is every caller's error (502), never a
// crash of the Hub (singleflight re-panics a DoChan panic in its own
// goroutine), and the next read runs normally.
func TestLoadSharedPanicIsAnError(t *testing.T) {
	d := newBlockingDir()
	d.panics = true
	s := &Service{LLDAP: d}
	var logs lockedLog
	prev, flags := log.Writer(), log.Flags()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(prev); log.SetFlags(flags) })
	_, err := s.load(context.Background())
	var de *Error
	// The panic value is logged with its stack, never answered.
	if !errors.As(err, &de) || de.Status != 502 || strings.Contains(de.Msg, "lldap client bug") || de.Msg != "the directory couldn't be read" {
		t.Fatalf("err = %v, want the generic 502", err)
	}
	if !strings.Contains(logs.String(), "lldap client bug") || !strings.Contains(logs.String(), "goroutine") {
		t.Errorf("log = %q, want the panic and its stack", logs.String())
	}
	d.mu.Lock()
	d.panics = false
	d.mu.Unlock()
	if _, err := s.load(context.Background()); err != nil {
		t.Fatal(err)
	}
}

// A caller that gives up returns at once; the read it started still
// answers the others (it never runs on that caller's context).
func TestLoadCallerCancelDoesNotFailOthers(t *testing.T) {
	d := newBlockingDir()
	release := d.holdRead(1)
	s := &Service{LLDAP: d}
	cctx, cancel := context.WithCancel(context.Background())
	firstErr := make(chan error, 1)
	go func() {
		_, err := s.load(cctx)
		firstErr <- err
	}()
	waitStarted(t, d, 1)
	second := make(chan error, 1)
	go func() {
		_, err := s.load(context.Background())
		second <- err
	}()
	time.Sleep(20 * time.Millisecond)
	cancel()
	select {
	case err := <-firstErr:
		if err == nil {
			t.Fatal("the cancelled caller got no error")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the cancelled caller is still waiting")
	}
	close(release)
	if err := <-second; err != nil {
		t.Fatalf("the other caller failed: %v", err)
	}
	if got := d.reads.Load(); got != 1 {
		t.Fatalf("LLDAP reads = %d, want 1", got)
	}
}

// gate (inside a mutation) never joins a shared read: its snapshot is its
// own, read after the lock (a just-demoted admin is refused). And a
// caller after a mutation never joins a read that began before it.
func TestGateAndMutationsNeverShare(t *testing.T) {
	d := newBlockingDir()
	release := d.holdRead(1)
	s := &Service{LLDAP: d}

	// A plain read, in flight (it began before the demotion below).
	before := make(chan *snapshot, 1)
	go func() {
		sn, _ := s.load(context.Background())
		before <- sn
	}()
	waitStarted(t, d, 1)

	// root is demoted; the next mutation's gate must see it at once.
	d.mu.Lock()
	d.admins = []string{"someone-else"}
	d.mu.Unlock()
	root := &Caller{User: "root", Admin: true, Perms: map[string]bool{}}
	ran := false
	done := make(chan error, 1)
	go func() {
		done <- s.run(context.Background(), root, permAdmin, "user.update", "alice", nil, func() error {
			ran = true
			return nil
		})
	}()
	select {
	case err := <-done:
		var de *Error
		if !errors.As(err, &de) || de.Status != 403 || ran {
			t.Fatalf("gate err = %v (ran %v), want a 403 and nothing run", err, ran)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("gate joined the read in flight (it waits for it)")
	}

	// After that mutation, a new caller reads again: it doesn't join the
	// read that began before.
	after := make(chan error, 1)
	go func() {
		c, err := s.CallerFor(context.Background(), "root")
		if err == nil && c.Admin {
			err = errors.New("root still admin after the demotion")
		}
		after <- err
	}()
	select {
	case err := <-after:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a caller after the mutation joined the read from before it")
	}
	close(release)
	<-before
	if got := d.reads.Load(); got != 3 {
		t.Fatalf("LLDAP reads = %d, want 3 (the held one, gate's, the later caller's)", got)
	}
}

// Readers during a mutation (s.mu held by it) read on their own too.
func TestLoadDuringAMutationReadsAlone(t *testing.T) {
	d := newBlockingDir()
	s := &Service{LLDAP: d}
	root := &Caller{User: "root", Admin: true, Perms: map[string]bool{}}
	err := s.run(context.Background(), root, permAdmin, "user.update", "alice", nil, func() error {
		release := d.holdRead(d.reads.Load() + 1)
		got := make(chan error, 1)
		go func() {
			_, err := s.load(context.Background())
			got <- err
		}()
		waitStarted(t, d, 2) // gate's read, then this one
		// Inside the mutation, the closure's own read doesn't join it.
		if _, err := s.load(context.Background()); err != nil {
			return err
		}
		close(release)
		return <-got
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := d.reads.Load(); got != 3 {
		t.Fatalf("LLDAP reads = %d, want 3", got)
	}
}
