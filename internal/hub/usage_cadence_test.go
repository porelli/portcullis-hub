package hub

import (
	"context"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/usage"
)

// drainKick empties the sampler's wake-up channel (true: it held one).
func drainKick(s *usageState) bool {
	select {
	case <-s.kick:
		return true
	default:
		return false
	}
}

func TestUsageCadenceFollowsWatchers(t *testing.T) {
	e := newUsageEnv(t, "a")
	s := e.h.usage
	if got := s.cadence(); got != usage.IdleInterval {
		t.Fatalf("nobody watching: %s", got)
	}
	e.h.UsageOverview("last")
	if got := s.cadence(); got != usage.Interval {
		t.Errorf("after the usage page: %s", got)
	}
	e.clock.Add(usage.WatchWindow - time.Second)
	if got := s.cadence(); got != usage.Interval {
		t.Errorf("just inside the window: %s", got)
	}
	e.clock.Add(time.Second)
	if got := s.cadence(); got != usage.IdleInterval {
		t.Errorf("after the window: %s", got)
	}
	if _, err := e.h.UsageInstance("a"); err != nil {
		t.Fatal(err)
	}
	if got := s.cadence(); got != usage.Interval {
		t.Errorf("after an instance's Usage tab: %s", got)
	}
	// The doctor's and the metrics' reads (the snapshot) watch nothing.
	e.clock.Add(usage.WatchWindow)
	e.h.usageSnapshot()
	e.h.usageDoctorIn()
	if got := s.cadence(); got != usage.IdleInterval {
		t.Errorf("after the doctor's read: %s", got)
	}
	// interval_s is the cadence now in effect.
	if v := e.h.UsageOverview("1h"); v.IntervalS != int(usage.Interval/time.Second) {
		t.Errorf("interval_s = %d", v.IntervalS)
	}
}

// A watch after an idle stretch wakes the sampler once; later watches
// in the window don't.
func TestUsageFirstWatchWakesTheSampler(t *testing.T) {
	e := newUsageEnv(t, "a")
	s := e.h.usage
	e.h.UsageOverview("last")
	if !drainKick(s) {
		t.Fatal("the first watch didn't wake the sampler")
	}
	e.clock.Add(30 * time.Second)
	e.h.UsageOverview("last")
	if _, err := e.h.UsageInstance("a"); err != nil {
		t.Fatal(err)
	}
	if drainKick(s) {
		t.Error("a watch inside the window woke the sampler")
	}
	e.clock.Add(usage.WatchWindow)
	e.h.UsageOverview("last")
	if !drainKick(s) {
		t.Error("a watch after the window didn't wake the sampler")
	}
}

// stale: no successful sweep for the interval it was scheduled with,
// plus one watched interval (the old 2 × 15 s when watched).
func TestUsageStaleFollowsTheCadence(t *testing.T) {
	e := newUsageEnv(t, "a")
	s := e.h.usage
	e.setUnits(uunit("a1", "portcullis-a", "web", 1, "running"))
	e.stats("a1", 1e9, 1<<20)
	e.sweep()
	s.setGap(usage.IdleInterval, false)
	e.clock.Add(usage.IdleInterval + usage.Interval - time.Second)
	if v := e.h.UsageOverview("last"); v.Stale {
		t.Error("stale inside an idle interval")
	}
	e.clock.Add(time.Second)
	if v := e.h.UsageOverview("last"); !v.Stale {
		t.Error("not stale after an idle interval and 15 s")
	}
	e.sweep()
	s.setGap(usage.Interval, false)
	e.clock.Add(2*usage.Interval - time.Second)
	if v := e.h.UsageOverview("last"); v.Stale {
		t.Error("stale inside two watched intervals")
	}
	e.clock.Add(time.Second)
	if v := e.h.UsageOverview("last"); !v.Stale {
		t.Error("not stale after two watched intervals")
	}
}

// At the idle interval the rings hold 4 h; the history still shows the
// last hour.
func TestUsageHistoryIsTheLastHourAtIdle(t *testing.T) {
	e := newUsageEnv(t, "a")
	e.setUnits(uunit("a1", "portcullis-a", "web", 1, "running"))
	for i := range usage.RingSize {
		e.stats("a1", uint64(i)*30e9, 1<<20)
		e.sweep()
		e.clock.Add(usage.IdleInterval)
	}
	g, err := e.h.UsageInstance("a")
	if err != nil {
		t.Fatal(err)
	}
	want := int(usage.HistoryWindow / usage.IdleInterval)
	if n := len(g.History.T); n != want || len(g.History.CPUCores["web.1"]) != want {
		t.Errorf("history = %d times, %d points; want %d", n, len(g.History.CPUCores["web.1"]), want)
	}
	if first := g.History.T[0]; first.Before(e.clock.Now().Add(-usage.HistoryWindow)) {
		t.Errorf("history starts at %s, before the hour", first)
	}
}

// The same load gives the same figures across a switch from idle to
// watched and back: each rate is per second of the engine's read times,
// and the 1h mean is the time's, not the points'.
func TestUsageRatesAcrossACadenceChange(t *testing.T) {
	e := newUsageEnv(t, "a")
	e.setUnits(uunit("a1", "portcullis-a", "web", 1, "running"))
	cpu := uint64(0)
	step := func(d time.Duration, cores float64) {
		e.clock.Add(d)
		cpu += uint64(cores * float64(d.Nanoseconds()))
		e.rt.SetStats("a1", runtime.UnitStats{Read: e.clock.Now(), CPUUsageNS: pu(cpu), MemUsage: pu(1 << 20)})
		e.sweep()
	}
	step(0, 0)
	// 45 min idle at 1 core, then 15 min watched at 3 cores.
	for range 45 {
		step(usage.IdleInterval, 1)
		if c := e.h.UsageOverview("last").Apps[0].Totals.CPUCores; c == nil || math.Abs(*c-1) > 1e-9 {
			t.Fatalf("idle sample = %v", c)
		}
	}
	for range 60 {
		step(usage.Interval, 3)
		if c := e.h.UsageOverview("last").Apps[0].Totals.CPUCores; c == nil || math.Abs(*c-3) > 1e-9 {
			t.Fatalf("watched sample = %v", c)
		}
	}
	// Back to idle: still the rate of the minute.
	step(usage.IdleInterval, 3)
	if c := e.h.UsageOverview("last").Apps[0].Totals.CPUCores; c == nil || math.Abs(*c-3) > 1e-9 {
		t.Fatalf("idle again = %v", c)
	}
	// The hour (since minute 1): 45 idle points at 1, 60 watched and one
	// idle at 3: the time-weighted mean (the points' own would be 2.15).
	c := e.h.UsageOverview("1h").Apps[0].Totals.CPUCores
	want := (45*60*1 + 60*15*3 + 60*3) / float64(45*60+60*15+60)
	if c == nil || math.Abs(*c-want) > 1e-9 {
		t.Errorf("1h mean = %v, want about %.3f", c, want)
	}
}

// The loop: idle, it sweeps once per idle interval; a watch wakes it
// at once, and it then sweeps at the watched interval until the
// watchers leave.
func TestRunUsageSamplerAdapts(t *testing.T) {
	e := newUsageEnv(t, "a")
	s := e.h.usage
	e.setUnits(uunit("a1", "portcullis-a", "web", 1, "running"))
	e.stats("a1", 1e9, 1<<20)
	s.idleEvery = time.Hour
	lists := func() int { return usageCalls(e.rt.Calls(), "list") }
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { e.h.RunUsageSampler(ctx, 20*time.Millisecond); close(done) }()
	defer func() { cancel(); <-done }()
	waitFor := func(what string, ok func() bool) {
		t.Helper()
		for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
			if ok() {
				return
			}
		}
		t.Fatalf("timed out waiting for %s", what)
	}
	waitFor("the first sweep", func() bool { return lists() >= 1 })
	time.Sleep(150 * time.Millisecond)
	if n := lists(); n != 1 {
		t.Fatalf("idle: %d sweeps in 150 ms", n)
	}
	e.h.UsageOverview("last")
	waitFor("the woken sweep", func() bool { return lists() >= 2 })
	waitFor("watched sweeps", func() bool { return lists() >= 6 })
	e.clock.Add(usage.WatchWindow)
	time.Sleep(60 * time.Millisecond) // the sweep already waiting ends
	n := lists()
	time.Sleep(150 * time.Millisecond)
	if m := lists(); m != n {
		t.Errorf("idle again: %d more sweeps in 150 ms", m-n)
	}
}

// Review fix 1: the watchers leave mid-wait. The loop then waits out the
// idle interval, so a read in that wait isn't stale just because the
// last sweep was scheduled with the watched one.
func TestRunUsageSamplerIdleMidWaitIsNotStale(t *testing.T) {
	e := newUsageEnv(t, "a")
	s := e.h.usage
	e.setUnits(uunit("a1", "portcullis-a", "web", 1, "running"))
	e.stats("a1", 1e9, 1<<20)
	s.idleEvery = time.Hour
	e.h.UsageOverview("last") // watched: the loop starts at 20 ms
	lists := func() int { return usageCalls(e.rt.Calls(), "list") }
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { e.h.RunUsageSampler(ctx, 20*time.Millisecond); close(done) }()
	defer func() { cancel(); <-done }()
	for deadline := time.Now().Add(5 * time.Second); lists() < 2; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("no watched sweeps")
		}
	}
	// The watchers leave: 2 min 40 s pass on the sampler's clock with no
	// read and no sweep (the loop's next wake, 20 ms on, finds it idle).
	e.clock.Add(usage.WatchWindow + 40*time.Second)
	time.Sleep(150 * time.Millisecond)
	if v := e.h.UsageOverview("last"); v.Stale {
		t.Error("stale 2 min 40 s into an idle wait of an hour")
	}
}

// Review fix 2: the watch is timed on a clock with a monotonic reading
// (time.Now, not the sampler's UTC clock, which strips it), so a
// wall-clock step never pins or drops the watched cadence.
func TestUsageWatchClockIsMonotonic(t *testing.T) {
	s := newUsageState()
	if !strings.Contains(s.mono().String(), " m=") {
		t.Errorf("the watch clock has no monotonic reading: %s", s.mono())
	}
	if strings.Contains(s.now().String(), " m=") {
		t.Log("the sampler's clock keeps a monotonic reading too")
	}
}
