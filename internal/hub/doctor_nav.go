package hub

import (
	"context"
	"net/http"
	"strconv"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/portcullis/hub/internal/doctor"
)

// ErrDoctorNoPeople is the doctor's refusal without Users & Groups (503).
var ErrDoctorNoPeople = statusErr(http.StatusServiceUnavailable, "users & groups is not available")

// navDoctorTTL is how long the navigation's doctor counts reuse a run.
const navDoctorTTL = 10 * time.Second

// navDoctorCache keeps the last Doctor run for GET /api/nav-counts (the
// sidebar polls it): reused for navDoctorTTL, one run at a time shared by
// every caller (single-flight per generation), dropped by
// invalidateNavDoctor. An error is never kept. GET /api/doctor never
// reads it.
type navDoctorCache struct {
	group singleflight.Group
	mu    sync.Mutex
	// gen counts invalidations: a run started before one is never kept,
	// and callers after it never join it.
	gen    uint64
	rep    *doctor.Report
	repGen uint64
	at     time.Time
	// run / now replace Hub.Doctor and the clock (tests).
	run func(ctx context.Context) (*doctor.Report, error)
	now func() time.Time
}

// invalidateNavDoctor makes the next DoctorCounts run the doctor again
// (a mute, an unmute, an AI dismiss, an operation's end, a scan's end).
func (h *Hub) invalidateNavDoctor() {
	c := &h.navDoctor
	c.mu.Lock()
	c.gen++
	c.rep = nil
	c.mu.Unlock()
}

// DoctorCounts is the doctor's unmuted problems and warnings for the
// navigation, from a run of the last 10 s (navDoctorCache). ctx ends
// only this caller's wait: a shared run goes on for the others.
func (h *Hub) DoctorCounts(ctx context.Context) (problems, warnings int, err error) {
	c := &h.navDoctor
	c.mu.Lock()
	now, run := c.now, c.run
	if now == nil {
		now = time.Now
	}
	if run == nil {
		run = h.Doctor
	}
	if c.rep != nil && c.repGen == c.gen && now().Sub(c.at) < navDoctorTTL {
		rep := c.rep
		c.mu.Unlock()
		return rep.Counts[doctor.Problem], rep.Counts[doctor.Warning], nil
	}
	gen := c.gen
	c.mu.Unlock()
	ch := c.group.DoChan(strconv.FormatUint(gen, 10), func() (any, error) {
		rep, err := run(context.WithoutCancel(ctx))
		if err != nil {
			return nil, err
		}
		if rep == nil {
			return nil, statusErr(http.StatusInternalServerError, "the doctor returned no report")
		}
		c.mu.Lock()
		if gen == c.gen {
			c.rep, c.repGen, c.at = rep, gen, now()
		}
		c.mu.Unlock()
		return rep, nil
	})
	select {
	case res := <-ch:
		if res.Err != nil {
			return 0, 0, res.Err
		}
		rep := res.Val.(*doctor.Report)
		return rep.Counts[doctor.Problem], rep.Counts[doctor.Warning], nil
	case <-ctx.Done():
		return 0, 0, ctx.Err()
	}
}
