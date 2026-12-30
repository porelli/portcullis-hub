package hub

import (
	"bytes"
	"context"
	"errors"
	"os"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/publish"
)

// A failed publish in a policy pass never skips a later one: the gate
// file narrows while group-gate's policy file can't be written, each
// failed document is marked for the sync loop's retry, and a recovered
// sink gets both at the next tick.

// faultSink is the fixture's file sink with per-document failures.
type faultSink struct {
	publish.FileSink
	mu     sync.Mutex
	refuse map[publish.Doc]error
	tries  map[publish.Doc]int
	ok     map[publish.Doc]int
}

func (s *faultSink) fail(d publish.Doc) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.tries[d]++
	return s.refuse[d]
}

func (s *faultSink) Publish(ctx context.Context, d publish.Doc, b []byte) (string, error) {
	if err := s.fail(d); err != nil {
		return "", err
	}
	rev, err := s.FileSink.Publish(ctx, d, b)
	if err == nil {
		s.mu.Lock()
		s.ok[d]++
		s.mu.Unlock()
	}
	return rev, err
}

func (s *faultSink) Remove(ctx context.Context, d publish.Doc) error {
	if err := s.fail(d); err != nil {
		return err
	}
	return s.FileSink.Remove(ctx, d)
}

func (s *faultSink) set(d publish.Doc, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		delete(s.refuse, d)
	} else {
		s.refuse[d] = err
	}
}

func (s *faultSink) counts(d publish.Doc) (tries, ok int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.tries[d], s.ok[d]
}

// withFaultSink puts g's Hub on a faultSink (before any loop runs).
func withFaultSink(t *testing.T, g *gateFixture) *faultSink {
	t.Helper()
	fs, ok := g.h.pub.Sink.(publish.FileSink)
	if !ok {
		t.Fatalf("sink %T", g.h.pub.Sink)
	}
	s := &faultSink{FileSink: fs, refuse: map[publish.Doc]error{}, tries: map[publish.Doc]int{}, ok: map[publish.Doc]int{}}
	g.h.pub.Sink = s
	return s
}

// withPolicyRetry shortens policyRetryInterval for one test.
func withPolicyRetry(t *testing.T, d time.Duration) {
	t.Helper()
	old := policyRetryInterval
	policyRetryInterval = d
	t.Cleanup(func() { policyRetryInterval = old })
}

// withPolicyRetryMax sets policyRetryMax for one test.
func withPolicyRetryMax(t *testing.T, d time.Duration) {
	t.Helper()
	old := policyRetryMax
	policyRetryMax = d
	t.Cleanup(func() { policyRetryMax = old })
}

// withSlowResync makes the resync check never fire during the test: the
// only writes after a change are the retry's.
func withSlowResync(t *testing.T) {
	t.Helper()
	old := gateResyncInterval
	gateResyncInterval = time.Hour
	t.Cleanup(func() { gateResyncInterval = old })
}

var errSinkDown = errors.New("sink down")

func (g *gateFixture) policyBytes(t *testing.T) []byte {
	t.Helper()
	b, _ := os.ReadFile(g.h.policyPath())
	return b
}

// The fail-open case: group-gate's policy publish keeps failing and a
// member is removed in LLDAP; the gate file still narrows within one
// resync tick, the policy file is left as it was, and the policy step is
// marked for retry.
func TestPolicyPublishFailsGateStillNarrows(t *testing.T) {
	withResyncTick(t)
	g := newGateFixture(t, nil)
	s := withFaultSink(t, g)
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice", "bob"})
	})
	g.h.policyWriteMu.Lock()
	pol := g.policyBytes(t)
	s.set(publish.GroupGatePolicy, errSinkDown)
	g.people.removeMember("users_gitea", "bob")
	g.h.policyWriteMu.Unlock()
	waitFor(t, withinTicks, "bob out of gitea's population while the policy fails", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice"})
	})
	g.h.policyWriteMu.Lock()
	defer g.h.policyWriteMu.Unlock()
	if !bytes.Equal(pol, g.policyBytes(t)) {
		t.Error("the policy file changed though its publish failed")
	}
	if st := publishSteps(g.h.publishStale.Load()); st&stepPolicy == 0 || st&stepGate != 0 {
		t.Errorf("publishStale = %b, want the policy step only", st)
	}
	if g.h.gateStale.Load() {
		t.Error("gateStale set: the directory didn't fail")
	}
}

// The same with a direct WritePolicy: the error names the policy
// failure, the gate pass ran, and callers filtering errGateDirectory
// still see it.
func TestWritePolicyPolicyErrorStillWritesGate(t *testing.T) {
	g := newGateFixture(t, nil)
	s := withFaultSink(t, g)
	if err := g.h.WritePolicy(); err != nil {
		t.Fatal(err)
	}
	s.set(publish.GroupGatePolicy, errSinkDown)
	g.people.removeMember("users_gitea", "bob")
	_, gateOK := s.counts(publish.MCPGate)
	err := g.h.WritePolicy()
	if !errors.Is(err, errSinkDown) || !errors.Is(policyFailure(err), errSinkDown) {
		t.Fatalf("err = %v", err)
	}
	if _, n := s.counts(publish.MCPGate); n != gateOK+1 {
		t.Errorf("gate file publishes %d → %d, want one more", gateOK, n)
	}
	if got := g.population(t, resyncGiteaURL); !slices.Equal(got, []string{"alice"}) {
		t.Errorf("gitea population %v", got)
	}
}

// Both publishes fail: the last files stay exactly as published, both
// steps are marked, and the loop keeps retrying (with no resync check
// and no trigger, only the retry writes). Then the policy recovers: the
// next retry publishes it and the gate file, and nothing is owed.
func TestPolicyAndGatePublishFailRetryThenRecover(t *testing.T) {
	withSlowResync(t)
	withPolicyRetry(t, resyncTick)
	withPolicyRetryMax(t, resyncTick)
	g := newGateFixture(t, nil)
	s := withFaultSink(t, g)
	select { // no trigger left from the set-up
	case <-g.h.dirKick:
	default:
	}
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool {
		return slices.Equal(g.population(t, resyncGiteaURL), []string{"alice", "bob"})
	})
	g.h.policyWriteMu.Lock()
	if g.h.publishStale.Load() != 0 {
		t.Fatalf("publishStale = %b after a clean start", g.h.publishStale.Load())
	}
	pol, gate := g.policyBytes(t), g.gateBytes(t)
	s.set(publish.GroupGatePolicy, errSinkDown)
	s.set(publish.MCPGate, errSinkDown)
	g.people.removeMember("users_gitea", "bob")
	g.h.policyWriteMu.Unlock()
	// One write through the trigger, then the retries. Each pass tries
	// the policy once (the gate up to three times: the file, enabled:
	// false, the removal), so the policy count is the pass count.
	polTries, _ := s.counts(publish.GroupGatePolicy)
	gateTries, _ := s.counts(publish.MCPGate)
	g.h.TriggerDirectorySync()
	waitFor(t, 10*time.Second, "the triggered pass and three retries", func() bool {
		p, _ := s.counts(publish.GroupGatePolicy)
		q, _ := s.counts(publish.MCPGate)
		return p >= polTries+4 && q >= gateTries+4
	})
	g.h.policyWriteMu.Lock()
	if !bytes.Equal(pol, g.policyBytes(t)) || !bytes.Equal(gate, g.gateBytes(t)) {
		t.Error("a file changed though both publishes failed")
	}
	if st := publishSteps(g.h.publishStale.Load()); st&stepPolicy == 0 || st&stepGate == 0 {
		t.Errorf("publishStale = %b, want the policy and gate steps", st)
	}
	_, polOK := s.counts(publish.GroupGatePolicy)
	s.set(publish.GroupGatePolicy, nil)
	s.set(publish.MCPGate, nil)
	g.h.policyWriteMu.Unlock()
	waitFor(t, withinTicks, "both published after recovery", func() bool {
		_, p := s.counts(publish.GroupGatePolicy)
		return p > polOK && slices.Equal(g.population(t, resyncGiteaURL), []string{"alice"}) &&
			g.h.publishStale.Load() == 0
	})
	// Nothing owed: the loop stops writing.
	g.h.policyWriteMu.Lock()
	p0, _ := s.counts(publish.GroupGatePolicy)
	g.h.policyWriteMu.Unlock()
	time.Sleep(10 * resyncTick)
	if p1, _ := s.counts(publish.GroupGatePolicy); p1 != p0 {
		t.Errorf("%d policy writes after the recovery with nothing owed", p1-p0)
	}
}

// policyFailure drops only errGateDirectory from a joined error.
func TestPolicyFailure(t *testing.T) {
	other := errors.New("policy down")
	for _, c := range []struct {
		in   error
		want error
	}{
		{nil, nil},
		{errGateDirectory, nil},
		{errors.Join(nil, errGateDirectory, nil), nil},
		{other, other},
		{errors.Join(other, errGateDirectory), other},
	} {
		got := policyFailure(c.in)
		if (got == nil) != (c.want == nil) || (c.want != nil && (!errors.Is(got, c.want) || errors.Is(got, errGateDirectory))) {
			t.Errorf("policyFailure(%v) = %v, want %v", c.in, got, c.want)
		}
	}
}

// A size-capped document isn't retried every minute (persistent; the
// doctor names it), a write error is.
func TestPublishStepsMark(t *testing.T) {
	var s publishSteps
	s.mark(stepPolicy, nil)
	s.mark(stepAttrs, publish.ErrTooLarge)
	if s != 0 {
		t.Errorf("marked %b", s)
	}
	s.mark(stepPortal, errSinkDown)
	if s != stepPortal {
		t.Errorf("marked %b", s)
	}
}

// A pass run outside the sync loop (an enable, a sign-in change, the AI
// reconcile) that fails is retried by the loop too, with no trigger and
// no resync check; once the sink is back the retry publishes and stops.
func TestPolicyFailureOutsideLoopRetried(t *testing.T) {
	withSlowResync(t)
	withPolicyRetry(t, resyncTick)
	withPolicyRetryMax(t, resyncTick)
	g := newGateFixture(t, nil)
	s := withFaultSink(t, g)
	select {
	case <-g.h.dirKick:
	default:
	}
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool { return g.population(t, resyncGiteaURL) != nil })
	g.h.policyWriteMu.Lock()
	_, polOK := s.counts(publish.GroupGatePolicy)
	g.h.policyWriteMu.Unlock()
	time.Sleep(5 * resyncTick) // the loop is idle: nothing owed
	if _, n := s.counts(publish.GroupGatePolicy); n != polOK {
		t.Fatalf("the idle loop wrote the policy %d times", n-polOK)
	}
	s.set(publish.GroupGatePolicy, errSinkDown)
	if err := g.h.WritePolicy(); !errors.Is(err, errSinkDown) {
		t.Fatalf("err = %v", err)
	}
	tries, _ := s.counts(publish.GroupGatePolicy)
	waitFor(t, 10*time.Second, "the loop's retries", func() bool {
		n, _ := s.counts(publish.GroupGatePolicy)
		return n >= tries+2
	})
	s.set(publish.GroupGatePolicy, nil)
	waitFor(t, withinTicks, "the policy published by a retry", func() bool {
		_, n := s.counts(publish.GroupGatePolicy)
		return n > polOK && g.h.publishStale.Load() == 0
	})
}

// A policy over its size cap is persistent: the other documents follow,
// nothing is marked, and the loop doesn't retry it.
func TestTooLargePolicyNotRetried(t *testing.T) {
	withSlowResync(t)
	withPolicyRetry(t, resyncTick)
	g := newGateFixture(t, nil)
	s := withFaultSink(t, g)
	s.set(publish.GroupGatePolicy, publish.ErrTooLarge)
	select {
	case <-g.h.dirKick:
	default:
	}
	runDirSync(t, g.h)
	waitFor(t, 5*time.Second, "the first gate file", func() bool { return g.population(t, resyncGiteaURL) != nil })
	g.h.policyWriteMu.Lock()
	tries, _ := s.counts(publish.GroupGatePolicy)
	st := g.h.publishStale.Load()
	g.h.policyWriteMu.Unlock()
	if st != 0 {
		t.Errorf("publishStale = %b", st)
	}
	time.Sleep(10 * resyncTick)
	if n, _ := s.counts(publish.GroupGatePolicy); n != tries {
		t.Errorf("a too-large policy was retried %d times", n-tries)
	}
}

// The wait doubles while only publishes fail, up to the cap; a
// directory failure, or a pass that wasn't a retry, waits the interval.
func TestNextRetryDelay(t *testing.T) {
	i, m := policyRetryInterval, policyRetryMax
	for _, c := range []struct {
		delay time.Duration
		dir   bool
		want  time.Duration
	}{
		{0, false, i},
		{i, false, 2 * i},
		{2 * i, false, 4 * i},
		{m / 2, false, m},
		{m, false, m},
		{m, true, i},
		{0, true, i},
	} {
		if got := nextRetryDelay(c.delay, c.dir); got != c.want {
			t.Errorf("nextRetryDelay(%s, %v) = %s, want %s", c.delay, c.dir, got, c.want)
		}
	}
}
