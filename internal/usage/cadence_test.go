package usage

import (
	"math"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/runtime"
)

func TestNextIntervalWatchedOrIdle(t *testing.T) {
	now := meanT0
	for name, c := range map[string]struct {
		watched time.Time
		want    time.Duration
	}{
		"never watched":          {time.Time{}, IdleInterval},
		"watched just now":       {now, Interval},
		"watched a minute ago":   {now.Add(-time.Minute), Interval},
		"just inside the window": {now.Add(-WatchWindow + time.Nanosecond), Interval},
		"at the window's end":    {now.Add(-WatchWindow), IdleInterval},
		"watched an hour ago":    {now.Add(-time.Hour), IdleInterval},
		"a watch in the future":  {now.Add(time.Minute), Interval},
	} {
		if got := NextInterval(c.watched, now); got != c.want {
			t.Errorf("%s: %s, want %s", name, got, c.want)
		}
	}
}

func TestRingsHoldAnHourAtEitherInterval(t *testing.T) {
	if time.Duration(RingSize)*Interval < HistoryWindow {
		t.Errorf("%d points at %s hold less than %s", RingSize, Interval, HistoryWindow)
	}
	if IdleInterval <= Interval || IdleInterval > WatchWindow {
		t.Errorf("idle %s, watched %s, window %s", IdleInterval, Interval, WatchWindow)
	}
	// The sweep fits its interval.
	if SweepBudget >= Interval {
		t.Errorf("budget %s ≥ interval %s", SweepBudget, Interval)
	}
}

// Rates are per second of the engine's read times, so a sample after
// a 60 s gap and one after a 15 s gap give the same figure for the same
// load.
func TestDeriveRatesAcrossAnIntervalChange(t *testing.T) {
	l := Limits{StartedAt: meanT0.Add(-time.Hour)}
	st := func(at time.Duration, cpuNS, net uint64) runtime.UnitStats {
		return runtime.UnitStats{Read: meanT0.Add(at), CPUUsageNS: &cpuNS, NetRx: &net, NetTx: &net, BlkRead: &net, BlkWrite: &net}
	}
	// Half a core and 1000 B/s throughout: 60 s idle, then 15 s watched.
	s0 := st(0, 0, 0)
	s1 := st(IdleInterval, uint64(IdleInterval.Nanoseconds()/2), 60_000)
	s2 := st(IdleInterval+Interval, uint64((IdleInterval+Interval).Nanoseconds()/2), 75_000)
	s3 := st(IdleInterval+2*Interval+IdleInterval, uint64((2*IdleInterval+2*Interval).Nanoseconds()/2), 150_000)
	for i, c := range [][2]runtime.UnitStats{{s0, s1}, {s1, s2}, {s2, s3}} {
		prev := c[0]
		d := Derive(&prev, l.StartedAt, c[1], l)
		if d.CPUCores == nil || math.Abs(*d.CPUCores-0.5) > 1e-9 {
			t.Errorf("step %d: cpu = %v", i, d.CPUCores)
		}
		for _, v := range []*float64{d.NetRxBps, d.NetTxBps, d.BlkReadBps, d.BlkWriteBps} {
			if v == nil || math.Abs(*v-1000) > 1e-9 {
				t.Errorf("step %d: rate = %v", i, v)
			}
		}
	}
}

func ptrF(p *float64) any {
	if p == nil {
		return nil
	}
	return *p
}

// pts are points at the given offsets from meanT0 with cpu and mem v.
func pts(at []time.Duration, v []float64) []Point {
	ps := make([]Point, len(at))
	for i := range at {
		c, m := v[i], int64(v[i])
		ps[i] = Point{T: meanT0.Add(at[i]), S: Sample{CPUCores: &c, MemBytes: &m}}
	}
	return ps
}

// An hour of 45 min idle (one point a minute at 1) and 15 min watched
// (four a minute at 3): the mean is the time's, 1.5, not the points'
// 2.14.
func TestMeanWeightsPointsByTheirInterval(t *testing.T) {
	var at []time.Duration
	var v []float64
	for i := 1; i <= 45; i++ {
		at, v = append(at, time.Duration(i)*IdleInterval), append(v, 1)
	}
	for i := 1; i <= 60; i++ {
		at, v = append(at, 45*IdleInterval+time.Duration(i)*Interval), append(v, 3)
	}
	m, _ := Mean(pts(at, v))
	if m.CPUCores == nil || math.Abs(*m.CPUCores-1.5) > 1e-9 {
		t.Errorf("cpu mean = %v", ptrF(m.CPUCores))
	}
	if m.MemBytes == nil || *m.MemBytes < 1 || *m.MemBytes > 2 {
		t.Errorf("mem mean = %v", m.MemBytes)
	}
	// Evenly spaced points at either interval: the plain mean.
	for _, d := range []time.Duration{Interval, IdleInterval} {
		m, _ = Mean(pts([]time.Duration{0, d, 2 * d, 3 * d}, []float64{1, 2, 3, 6}))
		if *m.CPUCores != 3 {
			t.Errorf("even at %s: %v", d, *m.CPUCores)
		}
	}
	// A long gap (the sampler down) counts as one idle interval, never
	// more: the point after it doesn't take over the mean.
	m, _ = Mean(pts([]time.Duration{0, Interval, 2 * Interval, 2*Interval + time.Hour}, []float64{1, 1, 1, 5}))
	want := (3*Interval.Seconds() + 5*IdleInterval.Seconds()) / (3*Interval.Seconds() + IdleInterval.Seconds())
	if math.Abs(*m.CPUCores-want) > 1e-9 {
		t.Errorf("after a gap: %v, want %v", *m.CPUCores, want)
	}
}

func TestMeanHostWeightsPointsByTheirInterval(t *testing.T) {
	var ps []HostPoint
	at := time.Duration(0)
	for range 45 {
		at += IdleInterval
		c, m := 1.0, int64(100)
		ps = append(ps, HostPoint{T: meanT0.Add(at), S: HostSample{CPUUsedCores: &c, MemUsedBytes: &m}})
	}
	for range 60 {
		at += Interval
		c, m := 3.0, int64(300)
		ps = append(ps, HostPoint{T: meanT0.Add(at), S: HostSample{CPUUsedCores: &c, MemUsedBytes: &m}})
	}
	m, _ := MeanHost(ps)
	if m.CPUUsedCores == nil || math.Abs(*m.CPUUsedCores-1.5) > 1e-9 || m.MemUsedBytes == nil || *m.MemUsedBytes < 145 || *m.MemUsedBytes > 155 {
		t.Errorf("host mean = %v %v", m.CPUUsedCores, m.MemUsedBytes)
	}
}

// Review fix 3: the window's first point weighs its real gap, the time
// since the ring's point just before the window, when there is one.
func TestMeanFromWeighsTheFirstPointByItsRealGap(t *testing.T) {
	r := NewRing(8)
	for i, d := range []time.Duration{-2 * IdleInterval, -IdleInterval, 0, Interval, 2 * Interval} {
		c := []float64{9, 9, 5, 1, 1}[i]
		r.Add(Point{T: meanT0.Add(d), S: Sample{CPUCores: &c}})
	}
	prev, ps := r.SinceFrom(meanT0)
	if !prev.Equal(meanT0.Add(-IdleInterval)) || len(ps) != 3 {
		t.Fatalf("SinceFrom = %s, %d points", prev, len(ps))
	}
	// 5 for 60 s, then 1 for 15 s twice.
	m, _ := MeanFrom(prev, ps)
	if want := (5*60.0 + 1*15 + 1*15) / 90; math.Abs(*m.CPUCores-want) > 1e-9 {
		t.Errorf("MeanFrom = %v, want %v", *m.CPUCores, want)
	}
	// Without prev (the ring's oldest point): the gap to the next one.
	if m, _ := Mean(ps); math.Abs(*m.CPUCores-7.0/3) > 1e-9 {
		t.Errorf("Mean = %v", *m.CPUCores)
	}
	if prev, ps := r.SinceFrom(meanT0.Add(-time.Hour)); !prev.IsZero() || len(ps) != 5 {
		t.Errorf("from before the oldest: %s, %d", prev, len(ps))
	}
	if prev, ps := r.SinceFrom(meanT0.Add(time.Hour)); !prev.IsZero() || ps != nil {
		t.Errorf("after the newest: %s, %v", prev, ps)
	}
	h := NewHostRing(4)
	h.Add(HostPoint{T: meanT0.Add(-IdleInterval)})
	h.Add(HostPoint{T: meanT0})
	if prev, ps := h.SinceFrom(meanT0); !prev.Equal(meanT0.Add(-IdleInterval)) || len(ps) != 1 {
		t.Errorf("host SinceFrom = %s, %d", prev, len(ps))
	}
}
