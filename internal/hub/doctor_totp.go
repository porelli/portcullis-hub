package hub

import (
	"context"
	"errors"
	"log"
	"regexp"
	"slices"
	"sort"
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
	// UsernameByID: one user's own lookup (an id no listing maps).
	UsernameByID(ctx context.Context, id string) (name string, found bool, err error)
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
	// goodAt: when it was listed.
	goodAt time.Time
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

// anyInstanceOpRunning: some instance's own operation (enable, update,
// backup, restore, delete, …) is running now. The Hub's reserved op keys
// ("_usage", "_doctor", "_folder.<id>", "_mail", "_ha", …: instance ids
// never start with "_") don't count.
func (h *Hub) anyInstanceOpRunning() bool {
	h.opsMu.Lock()
	defer h.opsMu.Unlock()
	for id, r := range h.ops {
		if r.Running && !strings.HasPrefix(id, "_") {
			return true
		}
	}
	return false
}

// totpUsernames is the Keycloak id → username map for the guessing
// check (totpNamesCache) and when it was listed. staleWhy is non-empty
// when it is the last good listing, not a fresh one.
func (h *Hub) totpUsernames(ctx context.Context, kc TOTPKeycloak) (names map[string]string, at time.Time, staleWhy string, err error) {
	c := &h.totpNames
	c.mu.Lock()
	good, goodAt := c.good, c.goodAt
	paused := !c.timedOut.IsZero() && c.clock().Sub(c.timedOut) < totpListingPause
	c.mu.Unlock()
	lastGood := func(why string) (map[string]string, time.Time, string, error) {
		if good == nil {
			return nil, time.Time{}, why, errors.New("no listing yet (" + why + ")")
		}
		return good, goodAt, why, nil
	}
	switch {
	case paused:
		return lastGood("the last listing timed out less than a minute ago")
	case h.anyInstanceOpRunning():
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
			c.good, c.goodAt, c.timedOut = got, c.clock(), time.Time{}
			return listing{got, c.goodAt}, nil
		case errors.Is(err, context.DeadlineExceeded) || lctx.Err() != nil:
			c.timedOut = c.clock()
			return nil, errTOTPListingTimeout
		}
		return nil, err
	})
	select {
	case r := <-ch:
		if errors.Is(r.Err, errTOTPListingTimeout) {
			return lastGood("the listing timed out")
		}
		if r.Err != nil {
			return nil, time.Time{}, "", r.Err
		}
		l := r.Val.(listing)
		return l.names, l.at, "", nil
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

// listing is one Keycloak user listing and when it was read.
type listing struct {
	names map[string]string
	at    time.Time
}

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
	names, namesAt, staleWhy, err := h.totpUsernames(ctx, kc)
	in.NamesStale, in.NamesAt = staleWhy != "", namesAt
	if err != nil {
		log.Printf("doctor: Keycloak's users can't be read (%v): no authenticator-code guessing check", err)
		return in
	}
	if in.NamesStale {
		log.Printf("doctor: Keycloak's users not listed now (%s): the guessing check uses the listing of %s", staleWhy, namesAt.UTC().Format(time.RFC3339))
	}
	in.Wrong, in.Capped = map[string]int{}, capped
	if capped {
		log.Printf("doctor: more than %d failed sign-ins in 24 h: the authenticator-code counts are lower bounds", 1000)
	}
	// An id the listing doesn't map (a person added since a stale
	// listing, review #149 M1) is named by the event's own username;
	// without one, an id at or over the threshold is looked up alone.
	unresolved := map[string]int{}
	for _, e := range evs {
		if e.Type != "LOGIN_ERROR" || strings.TrimSpace(e.Details["pc_method"]) != string(signin.TOTP) {
			continue
		}
		u := strings.ToLower(names[e.UserID])
		if u == "" {
			u = eventUsername(e)
		}
		if u == "" {
			if e.UserID != "" {
				unresolved[e.UserID]++
			}
			continue
		}
		in.Wrong[u]++
	}
	h.resolveTOTPGuessed(ctx, kc, unresolved, in.Wrong)
	return in
}

// eventUsernameRe: an event's username detail used as a name (lowercase
// LLDAP-shaped; an email or anything else is looked up instead).
var eventUsernameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)

// eventUsername is e's own username detail, lowercased, when it is
// LLDAP-shaped; else "".
func eventUsername(e keycloak.Event) string {
	u := strings.ToLower(strings.TrimSpace(e.Details["username"]))
	if !eventUsernameRe.MatchString(u) {
		return ""
	}
	return u
}

// totpLookupMax bounds the one-by-one lookups of a guessing check.
const totpLookupMax = 20

// resolveTOTPGuessed looks up, one by one, each unnamed id whose count
// would make a finding (at most totpLookupMax), and adds its count to
// wrong under that name. A user Keycloak no longer has is left out (as a
// listing would); a failed lookup is logged.
func (h *Hub) resolveTOTPGuessed(ctx context.Context, kc TOTPKeycloak, unresolved map[string]int, wrong map[string]int) {
	ids := make([]string, 0, len(unresolved))
	for id, n := range unresolved {
		if n >= doctor.TOTPGuessingThreshold {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	if len(ids) > totpLookupMax {
		log.Printf("doctor: %d unnamed accounts over the guessing threshold: only %d looked up", len(ids), totpLookupMax)
		ids = ids[:totpLookupMax]
	}
	for _, id := range ids {
		name, found, err := kc.UsernameByID(ctx, id)
		switch {
		case err != nil:
			log.Printf("doctor: Keycloak user %s can't be read (%v): its wrong authenticator codes aren't named", id, err)
		case found && name != "":
			wrong[strings.ToLower(name)] += unresolved[id]
		}
	}
}
