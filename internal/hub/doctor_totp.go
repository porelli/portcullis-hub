package hub

import (
	"context"
	"errors"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/signin"
)

// TOTPKeycloak is the Keycloak side of the authenticator-app doctor kinds
// (implemented by *keycloak.Client).
type TOTPKeycloak interface {
	OTPPolicy(ctx context.Context) (*keycloak.OTPPolicy, error)
	RealmLoginErrors(ctx context.Context, from, to time.Time) ([]keycloak.Event, bool, error)
	UsernamesByID(ctx context.Context) (map[string]string, error)
}

// totpDoctor is the wiring of the authenticator-app doctor kinds (its own
// leaf lock: read before the doctor takes mu).
type totpDoctor struct {
	mu sync.Mutex
	kc TOTPKeycloak
}

// SetTOTPKeycloak wires the authenticator-app doctor kinds' Keycloak
// reads (main: the Keycloak client; nil: the kinds never fire).
func (h *Hub) SetTOTPKeycloak(k TOTPKeycloak) {
	h.totpDoc.mu.Lock()
	defer h.totpDoc.mu.Unlock()
	h.totpDoc.kc = k
}

// totpDoctorTimeout bounds the authenticator-app inputs' Keycloak reads
// (a var: tests shorten it).
var totpDoctorTimeout = 10 * time.Second

// totpListingPause: after a Keycloak user listing timed out, the doctor
// lists none for this long (the last good listing answers, stale).
const totpListingPause = 60 * time.Second

// totpNamesCache is the doctor's Keycloak user listing (UsernamesByID,
// every user of the realm; nav-counts runs the doctor on every page load,
// 2026-12-28): concurrent runs share one listing in flight, and nothing
// is reused once it has finished, except as the stale answer below. No
// listing at all while an instance operation runs, or within
// totpListingPause of a listing that timed out: the last good listing
// answers, marked stale (none yet: the counts are unknown, as for a
// failed listing). A failed listing (not a timeout) is an error, as
// before. Its own leaf lock.
type totpNamesCache struct {
	group singleflight.Group
	mu    sync.Mutex
	good  map[string]string // the last good listing (never changed once stored)
	// timedOut: when the last listing timed out (zero: it didn't).
	timedOut time.Time
	now      func() time.Time // tests
}

func (c *totpNamesCache) clock() time.Time {
	if c.now != nil {
		return c.now()
	}
	return time.Now()
}

// anyOpRunning: some instance's lifecycle operation is running now.
func (h *Hub) anyOpRunning() bool {
	h.opsMu.Lock()
	defer h.opsMu.Unlock()
	for _, r := range h.ops {
		if r.Running {
			return true
		}
	}
	return false
}

// totpUsernames is the Keycloak id → username map for the guessing
// check (totpNamesCache). staleWhy is non-empty when it is the last good
// listing, not a fresh one.
func (h *Hub) totpUsernames(ctx context.Context, kc TOTPKeycloak) (names map[string]string, staleWhy string, err error) {
	c := &h.totpNames
	c.mu.Lock()
	good := c.good
	paused := !c.timedOut.IsZero() && c.clock().Sub(c.timedOut) < totpListingPause
	c.mu.Unlock()
	lastGood := func(why string) (map[string]string, string, error) {
		if good == nil {
			return nil, why, errors.New("no listing yet (" + why + ")")
		}
		return good, why, nil
	}
	switch {
	case paused:
		return lastGood("the last listing timed out less than a minute ago")
	case h.anyOpRunning():
		return lastGood("an instance operation is running")
	}
	ch := c.group.DoChan("names", func() (any, error) {
		lctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), totpDoctorTimeout)
		defer cancel()
		got, err := kc.UsernamesByID(lctx)
		c.mu.Lock()
		defer c.mu.Unlock()
		switch {
		case err == nil:
			c.good, c.timedOut = got, time.Time{}
		case errors.Is(err, context.DeadlineExceeded) || lctx.Err() != nil:
			c.timedOut = c.clock()
			return nil, errTOTPListingTimeout
		}
		return got, err
	})
	select {
	case r := <-ch:
		if errors.Is(r.Err, errTOTPListingTimeout) {
			return lastGood("the listing timed out")
		}
		if r.Err != nil {
			return nil, "", r.Err
		}
		return r.Val.(map[string]string), "", nil
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			// This run's deadline passed waiting for the listing: a timeout.
			c.mu.Lock()
			c.timedOut = c.clock()
			c.mu.Unlock()
		}
		return lastGood("this run's deadline came first")
	}
}

var errTOTPListingTimeout = errors.New("the Keycloak user listing timed out")

// totpPolicyDrift names each setting of p that differs from the pinned
// policy (contract §8.1 "Authenticator-app codes", core's
// KC_REALM_OTP_SETTINGS), in this order.
func totpPolicyDrift(p *keycloak.OTPPolicy) []string {
	var out []string
	add := func(bad bool, name string) {
		if (bad || slices.Contains(p.Unset, name)) && !slices.Contains(out, name) {
			out = append(out, name)
		}
	}
	add(p.Type != "totp", "otpPolicyType")
	add(p.Algorithm != "HmacSHA1", "otpPolicyAlgorithm")
	add(p.Digits != 6, "otpPolicyDigits")
	add(p.Period != 30, "otpPolicyPeriod")
	add(p.LookAhead != 1, "otpPolicyLookAheadWindow")
	add(p.CodeReusable, "otpPolicyCodeReusable")
	add(p.InitialCounter != 0, "otpPolicyInitialCounter")
	add(p.ConfigureMaxAge != 300, "CONFIGURE_TOTP max_auth_age")
	add(p.DeleteMaxAge != 300, "delete_credential max_auth_age")
	return out
}

// doctorTOTPIn gathers the authenticator-app kinds' input outside mu
// (10 s): the policy's drift, and each person's LOGIN_ERROR events with
// pc_method totp in the last 24 h, from one realm-wide read (P16) keyed by
// LLDAP username. No Keycloak, or an unreadable policy: nil (no findings,
// the cause logged). An unreadable event read or user list: the counts
// are unknown (nil, logged), the drift still judged. A read past its
// 1,000-event cap is counted anyway (review M1: each count a lower bound)
// and Capped is set.
func (h *Hub) doctorTOTPIn(ctx context.Context) *doctor.SignInTOTPIn {
	h.totpDoc.mu.Lock()
	kc := h.totpDoc.kc
	h.totpDoc.mu.Unlock()
	if kc == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, totpDoctorTimeout)
	defer cancel()
	p, err := kc.OTPPolicy(ctx)
	if err != nil || p == nil {
		log.Printf("doctor: Keycloak's OTP policy can't be read (%v): the authenticator-app checks are skipped", err)
		return nil
	}
	now := time.Now().UTC()
	in := &doctor.SignInTOTPIn{PolicyDrift: totpPolicyDrift(p), Day: now.Format("2006-01-02")}
	evs, capped, err := kc.RealmLoginErrors(ctx, now.Add(-24*time.Hour), now)
	if err != nil {
		log.Printf("doctor: the realm's sign-in errors can't be read (%v): no authenticator-code guessing check", err)
		return in
	}
	names, staleWhy, err := h.totpUsernames(ctx, kc)
	in.NamesStale = staleWhy != ""
	if err != nil {
		log.Printf("doctor: Keycloak's users can't be read (%v): no authenticator-code guessing check", err)
		return in
	}
	if in.NamesStale {
		log.Printf("doctor: Keycloak's users not listed now (%s): the guessing check uses the last listing", staleWhy)
	}
	in.Wrong, in.Capped = map[string]int{}, capped
	if capped {
		log.Printf("doctor: more than %d failed sign-ins in 24 h: the authenticator-code counts are lower bounds", 1000)
	}
	for _, e := range evs {
		if e.Type != "LOGIN_ERROR" || strings.TrimSpace(e.Details["pc_method"]) != string(signin.TOTP) {
			continue
		}
		u := strings.ToLower(names[e.UserID])
		if u == "" {
			continue // a user Keycloak no longer lists
		}
		in.Wrong[u]++
	}
	return in
}
