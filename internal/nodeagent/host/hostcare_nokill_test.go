package host

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// R58 on a Kubernetes node (core #282's rule for `host disable`): a
// running host-care run is never stopped — its package step would get
// the unit's SIGTERM. `nodeagent hostcare disable` holds the host-care
// lock (no loop round starts a run), waits with a bound for a running
// round and for the hostcare unit to be idle, and refuses with nothing
// changed past the bound, on Ctrl-C and on a state it can't read. A
// hostcare call whose wait ends early leaves its unit running.

// syncBuf is a strings.Builder safe to write from the disable's goroutine.
type syncBuf struct {
	mu sync.Mutex
	b  strings.Builder
}

func (s *syncBuf) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuf) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.String()
}

func stopped(units []string) bool { return slices.Contains(units, "stop") }

func countOf(units []string, v string) int {
	n := 0
	for _, u := range units {
		if u == v {
			n++
		}
	}
	return n
}

// waitFor polls cond for at most 5 s.
func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	end := time.Now().Add(5 * time.Second)
	for !cond() {
		if time.Now().After(end) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// The happy path: the disable waits for the running unit, then turns
// host care off; the unit is never stopped.
func TestHostCareDisableWaitsForRunningRun(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.DisableWait = 5 * time.Second
	r.hc.set(func(h *fakeHC) { h.unitSeq = []string{"active", "active", "deactivating"} })
	code, out := r.disable()
	if code != 0 || !strings.Contains(out, "host care is off") || !r.gone() {
		t.Fatalf("disable: %d %q", code, out)
	}
	if strings.Count(out, "waiting for the running portcullis-nodeagent-hostcare.service to finish") != 1 || !strings.Contains(out, "never stopped") {
		t.Fatalf("the wait wasn't said once: %q", out)
	}
	if stopped(r.hc.units()) || r.hc.ran("disable") != 1 {
		t.Fatalf("units %q, calls %q", r.hc.units(), r.hc.subs())
	}
}

// Past the bound: exit 6, nothing changed (no marker, no hostcare call,
// no nodeadm call), the unit never stopped, the lock released.
func TestHostCareDisableWaitTimeoutChangesNothing(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.unitState = "active" })
	before := r.snapshot()
	start := time.Now()
	code, out := r.disable()
	if time.Since(start) < r.a.cfg.HostCare.DisableWait {
		t.Fatalf("refused before the bound: %v", time.Since(start))
	}
	if code != 6 || r.snapshot() != before || r.exists(hcDisabling) || r.hc.subs() != nil || r.nodeadm.paths() != nil {
		t.Fatalf("disable: %d %q, calls %q %v", code, out, r.hc.subs(), r.nodeadm.paths())
	}
	if !strings.Contains(out, "a host-care run is still going (portcullis-nodeagent-hostcare.service) after") || !strings.Contains(out, "nothing was changed") {
		t.Fatalf("%q", out)
	}
	if stopped(r.hc.units()) {
		t.Fatalf("a running unit was stopped: %q", r.hc.units())
	}
	rel, err := r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatalf("the lock is still held: %v", err)
	}
	rel()
}

// Ctrl-C during the wait: exit 1, nothing changed, the unit never
// stopped, the lock released.
func TestHostCareDisableInterruptedWaitChangesNothing(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.DisableWait = time.Hour
	r.hc.set(func(h *fakeHC) { h.unitState = "active" })
	before := r.snapshot()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var out syncBuf
	done := make(chan int, 1)
	go func() { done <- r.a.HostCareDisable(ctx, DisableOptions{}, &out) }()
	waitFor(t, "the wait", func() bool { return countOf(r.hc.units(), "show") >= 3 })
	cancel()
	var code int
	select {
	case code = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the disable didn't end on Ctrl-C")
	}
	if code != 1 || !strings.Contains(out.String(), "disable interrupted: nothing was changed") {
		t.Fatalf("disable: %d %q", code, out.String())
	}
	if r.snapshot() != before || r.exists(hcDisabling) || r.hc.subs() != nil || r.nodeadm.paths() != nil || stopped(r.hc.units()) {
		t.Fatalf("something changed: calls %q %v, units %q", r.hc.subs(), r.nodeadm.paths(), r.hc.units())
	}
	rel, err := r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatalf("the lock is still held: %v", err)
	}
	rel()
}

// A state that can't be read mid-wait refuses at once: exit 1, nothing
// changed, never taken for idle.
func TestHostCareDisableUnreadableDuringWait(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.DisableWait = time.Hour
	r.hc.set(func(h *fakeHC) { h.unitSeq = []string{"active", "weird"}; h.unitState = "inactive" })
	before := r.snapshot()
	code, out := r.disable()
	if code != 1 || !strings.Contains(out, "unreadable") || !strings.Contains(out, "nothing was changed") {
		t.Fatalf("disable: %d %q", code, out)
	}
	if r.snapshot() != before || r.exists(hcDisabling) || r.hc.subs() != nil || r.nodeadm.paths() != nil || stopped(r.hc.units()) {
		t.Fatalf("something changed: %q %v %q", r.hc.subs(), r.nodeadm.paths(), r.hc.units())
	}
}

// A loop round holding the lock (its run going) is waited for within the
// same bound; past it the disable refuses with nothing changed.
func TestHostCareDisableWaitsForRound(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.DisableWait = 5 * time.Second
	r.a.cfg.HostCare.LockWait = 10 * time.Millisecond // not the disable's bound
	rel, err := r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	go func() { time.Sleep(200 * time.Millisecond); rel() }()
	code, out := r.disable()
	if code != 0 || !r.gone() || !strings.Contains(out, "waiting for the running host-care round to finish") {
		t.Fatalf("disable: %d %q", code, out)
	}

	r = newHCRig(t)
	r.on()
	rel, err = r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	defer rel()
	before := r.snapshot()
	code, out = r.disable()
	if code != 6 || r.snapshot() != before || r.hc.subs() != nil || !strings.Contains(out, "nothing was changed") {
		t.Fatalf("past the bound: %d %q", code, out)
	}
	// Ctrl-C while waiting for the round: exit 1, nothing changed.
	r.a.cfg.HostCare.DisableWait = time.Hour
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	var b strings.Builder
	if code := r.a.HostCareDisable(ctx, DisableOptions{}, &b); code != 1 || !strings.Contains(b.String(), "disable interrupted: nothing was changed") || r.snapshot() != before {
		t.Fatalf("interrupted: %d %q", code, b.String())
	}
}

// The running unit is never stopped: not past CallTimeout, not when the
// service's context ends, not on a CLI's Ctrl-C (R64): the call is busy
// (exit 6) with the background line and a Warn, and its only commands are
// the state read and systemd-run — no systemctl stop or kill.
func TestHostCareUnitNeverStopped(t *testing.T) {
	r := newHCRig(t)
	onlyReadAndRun := func(rec *unitRec) bool {
		got := rec.argvs()
		return len(got) == 2 && got[0] == hcShow && strings.HasPrefix(got[1], "systemd-run ")
	}
	r.a.cfg.HostCare.CallTimeout = 50 * time.Millisecond
	rec := &unitRec{block: true}
	r.a.cfg.Run = rec
	out, code := r.a.hcCmd(context.Background(), "run")
	if code != 6 || string(out) != msgBackground+"\n" || !onlyReadAndRun(rec) {
		t.Fatalf("timeout: %d %q %q", code, out, rec.argvs())
	}
	if !strings.Contains(r.log.String(), "level=WARN") || !strings.Contains(r.log.String(), "runs on in the background") || !strings.Contains(r.log.String(), "timeout=true") {
		t.Fatalf("log %q", r.log.String())
	}
	r.a.cfg.HostCare.CallTimeout = time.Hour
	for _, c := range []struct {
		name string
		ctx  func() (context.Context, context.CancelFunc)
	}{
		{"context ended", func() (context.Context, context.CancelFunc) {
			return context.WithTimeout(context.Background(), 50*time.Millisecond)
		}},
		{"Ctrl-C", func() (context.Context, context.CancelFunc) {
			ctx, cancel := context.WithCancel(context.Background())
			time.AfterFunc(50*time.Millisecond, cancel)
			return ctx, cancel
		}},
	} {
		rec = &unitRec{block: true}
		r.a.cfg.Run = rec
		ctx, cancel := c.ctx()
		out, code := r.a.hcCmd(ctx, "run")
		cancel()
		if code != 6 || string(out) != msgBackground+"\n" || !onlyReadAndRun(rec) {
			t.Fatalf("%s: %d %q %q", c.name, code, out, rec.argvs())
		}
	}
	// The next call sees the unit still running through its ActiveState
	// (R19): busy, nothing started, nothing stopped.
	rec = &unitRec{state: "active"}
	r.a.cfg.Run = rec
	if _, code := r.a.hcCmd(context.Background(), "run"); code != 6 || !slices.Equal(rec.argvs(), []string{hcShow}) {
		t.Fatalf("next call: %d %q", code, rec.argvs())
	}
	// In time: nothing after it.
	rec = &unitRec{}
	r.a.cfg.Run = rec
	if _, code := r.a.hcCmd(context.Background(), "run"); code != 0 || len(rec.calls) != 2 {
		t.Fatalf("in time: %d %q", code, rec.argvs())
	}
}

// Ctrl-C during disable's `hostcare disable`: the unit runs on, exit 6
// (R64) with the background line, the disable-in-progress marker kept
// (incomplete: a re-run waits for the unit), a rewritten config left for
// hostcare, the binary kept, no local-off notice.
func TestHostCareDisableInterruptedCallLeavesRunning(t *testing.T) {
	r := newHCRig(t)
	r.on()
	os.Remove(r.p(hcConfig)) // step 1 rewrites it
	gate := make(chan struct{})
	defer close(gate)
	r.hc.set(func(h *fakeHC) { h.gate = map[string]chan struct{}{"disable": gate}; h.entered = make(chan string, 4) })
	ctx, cancel := context.WithCancel(context.Background())
	var out syncBuf
	done := make(chan int, 1)
	go func() { done <- r.a.HostCareDisable(ctx, DisableOptions{}, &out) }()
	<-r.hc.entered
	cancel()
	if code := <-done; code != 6 {
		t.Fatalf("exit %d %q", code, out.String())
	}
	if stopped(r.hc.units()) || !r.exists(hcDisabling) || !r.exists(hcConfig) || !r.exists(HostCareBinary) || !r.exists(HostCareDir) || strings.Contains(out.String(), "host care is off") {
		t.Fatalf("units %q marker %v config %v: %q", r.hc.units(), r.exists(hcDisabling), r.exists(hcConfig), out.String())
	}
	if !strings.Contains(out.String(), msgBackground) || r.nodeadm.count("POST /v1/hostcare/off") != 0 {
		t.Fatalf("%q %v", out.String(), r.nodeadm.paths())
	}
}

// The loop's off order and its finish of an incomplete node, whose
// `hostcare disable` goes past CallTimeout: the unit runs on, the marker
// and the binary stay, nothing is ended or sent; the next round finds the
// unit busy and changes nothing.
func TestHostCareLoopDisablePastTimeoutLeavesRunning(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.CallTimeout = 50 * time.Millisecond
	gate := make(chan struct{})
	defer close(gate)
	r.hc.set(func(h *fakeHC) { h.gate = map[string]chan struct{}{"disable": gate} })
	r.offOrder("0123456789abcdef")
	r.round()
	if stopped(r.hc.units()) || r.hc.ran("disable") != 1 || !r.exists(hcDisabling) || !r.exists(hcConfig) || !r.exists(HostCareBinary) || r.state() != HostCareIncomplete {
		t.Fatalf("units %q calls %q state %s", r.hc.units(), r.hc.subs(), r.state())
	}
	snap := r.snapshot()
	r.hc.set(func(h *fakeHC) { h.unitState = "active" })
	r.round()
	if stopped(r.hc.units()) || r.hc.ran("disable") != 1 || r.snapshot() != snap {
		t.Fatalf("next round: units %q calls %q", r.hc.units(), r.hc.subs())
	}
}

// Ctrl-C during enable's `hostcare enable` or first `hostcare run`: the
// unit runs on, nothing is removed under it (no cleanup), exit 6 (R64)
// with the background line.
func TestHostCareEnableInterruptedCallLeavesRunning(t *testing.T) {
	for _, sub := range []string{"enable", "run"} {
		r := newHCRig(t)
		r.nodeadm.set(func(f *hcNodeadm) { f.enabled = true })
		gate := make(chan struct{})
		r.hc.set(func(h *fakeHC) { h.gate = map[string]chan struct{}{sub: gate}; h.entered = make(chan string, 4) })
		ctx, cancel := context.WithCancel(context.Background())
		var out syncBuf
		done := make(chan int, 1)
		go func() { done <- r.a.HostCareEnable(ctx, EnableOptions{}, &out) }()
		waitFor(t, sub, func() bool { return r.hc.ran(sub) == 1 })
		cancel()
		code := <-done
		close(gate)
		if stopped(r.hc.units()) || !r.exists(HostCareBinary) || !r.exists(hcConfig) || !r.exists(HostCareDir) {
			t.Fatalf("%s: exit %d %q, units %q", sub, code, out.String(), r.hc.units())
		}
		if !strings.Contains(out.String(), msgBackground) || code != 6 {
			t.Fatalf("%s: exit %d %q", sub, code, out.String())
		}
	}
}

// The loop: a run past CallTimeout ends the round (no status post, no
// recorded run); the unit runs on and the next round finds it busy.
func TestHostCareLoopRunPastTimeoutLeavesRunning(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.CallTimeout = 50 * time.Millisecond
	gate := make(chan struct{})
	defer close(gate)
	r.hc.set(func(h *fakeHC) { h.gate = map[string]chan struct{}{"run": gate} })
	r.round()
	r.a.hc.mu.Lock()
	last := r.a.hc.lastRun
	r.a.hc.mu.Unlock()
	if stopped(r.hc.units()) || r.hc.ran("run") != 1 || !last.IsZero() || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("units %q, runs %d, lastRun %v, calls %v", r.hc.units(), r.hc.ran("run"), last, r.nodeadm.paths())
	}
}

// The "waiting …" lines reach the progress writer while the wait is still
// going (the CLI's stderr), never only at the end; the result goes to out.
func TestHostCareProgressBeforeWaitEnds(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.DisableWait = 10 * time.Second
	r.hc.set(func(h *fakeHC) { h.unitState = "active" })
	var prog, out syncBuf
	done := make(chan int, 1)
	go func() { done <- r.a.HostCareDisable(context.Background(), DisableOptions{Progress: &prog}, &out) }()
	waitFor(t, "the waiting line", func() bool {
		return strings.Contains(prog.String(), "waiting for the running portcullis-nodeagent-hostcare.service to finish")
	})
	select {
	case code := <-done:
		t.Fatalf("the disable ended (%d) before the line was checked", code)
	default:
	}
	r.hc.set(func(h *fakeHC) { h.unitState = "" })
	if code := <-done; code != 0 || strings.Contains(out.String(), "waiting") || !strings.Contains(out.String(), "host care is off") {
		t.Fatalf("disable: %d out %q progress %q", code, out.String(), prog.String())
	}
	// Enable's wait for a running round too.
	r = newHCRig(t)
	r.a.cfg.HostCare.LockWait = 10 * time.Second
	rel, err := r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	var eprog, eout syncBuf
	edone := make(chan int, 1)
	go func() { edone <- r.a.HostCareEnable(context.Background(), EnableOptions{Progress: &eprog}, &eout) }()
	waitFor(t, "enable's waiting line", func() bool {
		return strings.Contains(eprog.String(), "waiting for the running host-care round to finish")
	})
	select {
	case code := <-edone:
		t.Fatalf("the enable ended (%d) before the line was checked", code)
	default:
	}
	rel()
	if code := <-edone; code != 0 || strings.Contains(eout.String(), "waiting") {
		t.Fatalf("enable: %d out %q", code, eout.String())
	}
}

// A call whose ctx ended before systemd-run started runs nothing and
// doesn't claim a background run: exit 1, "interrupted: nothing was run".
// Through enable: nothing ran, so the enable cleans up (R66: the node
// reads off, not incomplete).
func TestHostCareCallInterruptedBeforeStart(t *testing.T) {
	r := newHCRig(t)
	rec := &unitRec{}
	r.a.cfg.Run = rec
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	out, code := r.a.hcCmd(ctx, "run")
	if code != 1 || string(out) != msgNothingRun+"\n" || !slices.Equal(rec.argvs(), []string{hcShow}) {
		t.Fatalf("%d %q %q", code, out, rec.argvs())
	}

	r = newHCRig(t)
	ctx, cancel = context.WithCancel(context.Background())
	defer cancel()
	shows := 0
	// The 1st read is enable's pre-check, the 2nd the `hostcare enable`
	// call's own: the Ctrl-C lands between it and systemd-run.
	r.hc.set(func(h *fakeHC) {
		h.showHook = func() {
			if shows++; shows == 2 {
				cancel()
			}
		}
	})
	var b strings.Builder
	code = r.a.HostCareEnable(ctx, EnableOptions{}, &b)
	if code != 1 || !strings.Contains(b.String(), msgNothingRun) || strings.Contains(b.String(), msgBackground) {
		t.Fatalf("enable: %d %q", code, b.String())
	}
	// R66: nothing ran, so the enable removed its own files: off.
	if r.hc.subs() != nil || stopped(r.hc.units()) || !r.gone() || r.state() != HostCareOff {
		t.Fatalf("calls %q units %q state %s", r.hc.subs(), r.hc.units(), r.state())
	}
}

// startFailRunner is a Runner whose systemd-run never starts once ctx has
// ended (as ExecRunner's Start: a *StartError); the state read answers
// inactive and cancels ctx first (the Ctrl-C lands between hcUnitCall's
// ctx check and Start).
type startFailRunner struct {
	cancel func()
	calls  []string
}

func (s *startFailRunner) Run(ctx context.Context, c Cmd) ([]byte, error) {
	s.calls = append(s.calls, c.Name+" "+strings.Join(c.Args, " "))
	if c.Name == "systemctl" {
		return []byte("inactive\n"), nil
	}
	s.cancel()
	<-ctx.Done()
	return nil, &StartError{Name: "systemd-run", Err: ctx.Err()}
}

// The ctx check / Start race: a Start that failed because ctx ended is
// nothing run (1, msgNothingRun), never a background run; a client that
// started and was killed stays background (6). ExecRunner reports a Start
// on an ended ctx as *StartError, a kill after Start as an *ExitError.
func TestHostCareStartRaceIsNothingRun(t *testing.T) {
	r := newHCRig(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	sf := &startFailRunner{cancel: cancel}
	r.a.cfg.Run = sf
	// The ctx check passes (ctx live); the runner cancels it, then Start fails.
	out, code := r.a.hcCmd(ctx, "run")
	if code != 1 || string(out) != msgNothingRun+"\n" {
		t.Fatalf("%d %q %q", code, out, sf.calls)
	}
	// The real runner: Start on an ended ctx is a *StartError, a kill
	// after Start is not.
	dead, stop := context.WithCancel(context.Background())
	stop()
	var se *StartError
	if _, err := (ExecRunner{}).Run(dead, Cmd{Name: "/bin/sh", Args: []string{"-c", "exit 0"}}); !errors.As(err, &se) {
		t.Fatalf("Start on an ended ctx: %T %v", err, err)
	}
	short, stop2 := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer stop2()
	if _, err := (ExecRunner{}).Run(short, Cmd{Name: "/bin/sh", Args: []string{"-c", "exec sleep 5"}}); errors.As(err, &se) {
		t.Fatalf("a killed client reported as never started: %v", err)
	}
}

// A Ctrl-C during enable's wait for a running round: exit 1, "enable
// interrupted: nothing was changed" (not the round's busy 6).
func TestHostCareEnableInterruptedLockWait(t *testing.T) {
	r := newHCRig(t)
	r.a.cfg.HostCare.LockWait = 10 * time.Second
	rel, err := r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	defer rel()
	snap := r.snapshot()
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	var b strings.Builder
	code := r.a.HostCareEnable(ctx, EnableOptions{}, &b)
	if code != 1 || !strings.Contains(b.String(), msgEnableInterrupted) || strings.Contains(b.String(), msgRoundRunning) || r.snapshot() != snap || r.nodeadm.paths() != nil {
		t.Fatalf("%d %q %v", code, b.String(), r.nodeadm.paths())
	}
}

// Enable's pre-check is hcDisable's three-way switch: an unreadable unit
// state fails with nothing changed and nothing installed (no nodeadm
// call); busy is 6; inactive and failed go on.
func TestHostCareEnableUnitStateSwitch(t *testing.T) {
	for _, st := range []string{"weird", "active"} {
		r := newHCRig(t)
		r.hc.set(func(h *fakeHC) { h.unitState = st })
		snap := r.snapshot()
		code, out := r.enable(EnableOptions{})
		want := map[string]int{"weird": 1, "active": 6}[st]
		if code != want || r.snapshot() != snap || r.nodeadm.paths() != nil || r.hc.subs() != nil || r.exists(HostCareBinary) {
			t.Fatalf("%s: %d %q %v", st, code, out, r.nodeadm.paths())
		}
		if st == "weird" && !strings.Contains(out, "unreadable: nothing was changed") {
			t.Fatalf("%s: %q", st, out)
		}
	}
	r := newHCRig(t)
	r.hc.set(func(h *fakeHC) { h.unitState = "failed" })
	if code, out := r.enable(EnableOptions{}); code != 0 || r.hc.ran("enable") != 1 {
		t.Fatalf("failed: %d %q", code, out)
	}
}

// A Ctrl-C during a hung `systemctl show` in disable's wait takes effect
// at once (not after the read's 2 min cap): exit 1, interrupted, nothing
// changed.
func TestHostCareDisableInterruptDuringHungShow(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.DisableWait = time.Hour
	r.hc.set(func(h *fakeHC) { h.unitSeq = []string{"active"}; h.showHang = true })
	before := r.snapshot()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var out syncBuf
	done := make(chan int, 1)
	go func() { done <- r.a.HostCareDisable(ctx, DisableOptions{}, &out) }()
	waitFor(t, "the hung read", func() bool { return countOf(r.hc.units(), "show") >= 2 })
	time.Sleep(20 * time.Millisecond)
	cancel()
	select {
	case code := <-done:
		if code != 1 || !strings.Contains(out.String(), msgDisableInterrupted) || strings.Contains(out.String(), "unreadable") {
			t.Fatalf("disable: %d %q", code, out.String())
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the Ctrl-C waited for the hung systemctl")
	}
	if r.snapshot() != before || r.exists(hcDisabling) || r.hc.subs() != nil || stopped(r.hc.units()) {
		t.Fatalf("something changed: %q %q", r.hc.subs(), r.hc.units())
	}
}

// While a disable waits for the unit it holds the host-care lock: a loop
// round that comes meanwhile (a run due) starts no `hostcare run`.
func TestHostCareRoundDuringDisableWaitStartsNoRun(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.DisableWait = 5 * time.Second
	seq := make([]string, 30)
	for i := range seq {
		seq[i] = "active"
	}
	r.hc.set(func(h *fakeHC) { h.unitSeq = seq })
	var out syncBuf
	done := make(chan int, 1)
	go func() { done <- r.a.HostCareDisable(context.Background(), DisableOptions{}, &out) }()
	waitFor(t, "the wait", func() bool { return countOf(r.hc.units(), "show") >= 2 })
	r.round()
	// The round bailed at hcLock: no nodeadm contact at all (a round that
	// got the lock GETs /v1/hostcare first), so the "no run" isn't just
	// the unit's busy 6.
	if r.hc.ran("run") != 0 || r.nodeadm.paths() != nil {
		t.Fatalf("a round got past the lock during the wait: %q %v", r.hc.subs(), r.nodeadm.paths())
	}
	if code := <-done; code != 0 || r.hc.ran("run") != 0 || stopped(r.hc.units()) {
		t.Fatalf("disable: %d %q, calls %q", code, out.String(), r.hc.subs())
	}
}

// Post-boot whose `hostcare post-boot` ends in the background (past
// CallTimeout): the window isn't ended (no {"on":false}), nothing is
// stopped.
func TestHostCarePostBootBackgroundKeepsWindow(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.a.cfg.HostCare.CallTimeout = 50 * time.Millisecond
	gate := make(chan struct{})
	defer close(gate)
	r.hc.set(func(h *fakeHC) { h.lastResult = "pending"; h.gate = map[string]chan struct{}{"post-boot": gate} })
	r.a.PostBoot(context.Background())
	if r.hc.ran("post-boot --health ok") != 1 || r.nodeadm.count("POST /v1/hostcare/maintenance") != 0 || stopped(r.hc.units()) {
		t.Fatalf("calls %q %v units %q", r.hc.subs(), r.nodeadm.paths(), r.hc.units())
	}
	if !strings.Contains(r.log.String(), "runs on in the background") {
		t.Fatalf("log %q", r.log.String())
	}
}
