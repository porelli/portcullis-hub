package usage

import "time"

// The sampler's cadence (contract §11.11 "Cadence"): every Interval
// while someone watches (a usage or Live read in the last WatchWindow),
// else every IdleInterval. Rates never assume either: Derive divides by
// the engine's read times, Mean weights each point by the time it stands
// for.
const (
	IdleInterval = 60 * time.Second
	WatchWindow  = 2 * time.Minute
	// HistoryWindow is what the views show and the rings must hold:
	// RingSize points at Interval (more at IdleInterval).
	HistoryWindow = time.Hour
)

// NextInterval is the sampler's interval at now: Interval when the last
// watch (zero: never) is less than WatchWindow old, else IdleInterval.
func NextInterval(watchedAt, now time.Time) time.Duration {
	if !watchedAt.IsZero() && now.Sub(watchedAt) < WatchWindow {
		return Interval
	}
	return IdleInterval
}

// weights is the time each point stands for, in seconds: the gap since
// the point before it (the first point: since prev, the ring's point
// just before the window, when there is one; else the gap to the next
// one), at least MinInterval and at most IdleInterval (a gap longer than
// that, the sampler down or the container stopped, never lets one point
// take over a mean). Evenly spaced points weigh the same.
func weights(prev time.Time, ts []time.Time) []float64 {
	w := make([]float64, len(ts))
	for i := range ts {
		var d time.Duration
		switch {
		case i > 0:
			d = ts[i].Sub(ts[i-1])
		case !prev.IsZero() && prev.Before(ts[0]):
			d = ts[0].Sub(prev)
		case len(ts) > 1:
			d = ts[1].Sub(ts[0])
		default:
			d = Interval
		}
		w[i] = min(max(d, MinInterval), IdleInterval).Seconds()
	}
	return w
}
