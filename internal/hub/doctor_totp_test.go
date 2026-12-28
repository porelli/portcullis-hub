package hub

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/keycloak"
)

type fakeTOTPKC struct {
	policy     *keycloak.OTPPolicy
	policyErr  error
	events     []keycloak.Event
	incomplete bool
	eventsErr  error
	block      bool // RealmLoginErrors waits for the deadline
	names      map[string]string
	namesErr   error
	from, to   time.Time

	mu         sync.Mutex
	namesCalls int
	namesGate  chan struct{}     // non-nil: UsernamesByID waits for it (or ctx)
	namesHang  bool              // UsernamesByID waits for its deadline
	started    chan struct{}     // non-nil: one send per UsernamesByID call
	byID       map[string]string // UsernameByID's answers
	lookups    []string          // UsernameByID's ids, in order
	lookupErr  map[string]error  // UsernameByID fails for these ids
}

func (f *fakeTOTPKC) OTPPolicy(context.Context) (*keycloak.OTPPolicy, error) {
	return f.policy, f.policyErr
}
func (f *fakeTOTPKC) RealmLoginErrors(ctx context.Context, from, to time.Time) ([]keycloak.Event, bool, error) {
	f.mu.Lock()
	f.from, f.to = from, to
	f.mu.Unlock()
	if f.block {
		<-ctx.Done()
		return nil, false, ctx.Err()
	}
	return f.events, f.incomplete, f.eventsErr
}
func (f *fakeTOTPKC) UsernamesByID(ctx context.Context) (map[string]string, error) {
	f.mu.Lock()
	f.namesCalls++
	gate, hang, started, names, err := f.namesGate, f.namesHang, f.started, f.names, f.namesErr
	f.mu.Unlock()
	if started != nil {
		started <- struct{}{}
	}
	if hang {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	if gate != nil {
		select {
		case <-gate:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return names, err
}

// UsernameByID answers from byID (a user's own lookup), counting calls.
func (f *fakeTOTPKC) UsernameByID(_ context.Context, id string) (string, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lookups = append(f.lookups, id)
	if err := f.lookupErr[id]; err != nil {
		return "", false, err
	}
	n, ok := f.byID[id]
	return n, ok, nil
}

func (f *fakeTOTPKC) calls() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.namesCalls
}

func totpEv(uid string) keycloak.Event {
	return keycloak.Event{Type: "LOGIN_ERROR", UserID: uid, Error: "invalid_user_credentials", Details: map[string]string{"pc_method": "totp"}}
}

// Concurrent doctor runs (nav-counts on every page load) share one
// Keycloak user listing; once it has finished, the next run lists again.
func TestDoctorTOTPUserListingShared(t *testing.T) {
	f := newFixture(t)
	gate := make(chan struct{})
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{"u1": "alice"},
		events: []keycloak.Event{totpEv("u1")}, namesGate: gate, started: make(chan struct{}, 16)}
	f.h.SetTOTPKeycloak(kc)
	const n = 6
	var wg sync.WaitGroup
	ins := make(chan *doctor.SignInTOTPIn, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ins <- f.h.doctorTOTPIn(context.Background())
		}()
	}
	<-kc.started
	time.Sleep(50 * time.Millisecond) // the others join the listing in flight
	close(gate)
	wg.Wait()
	close(ins)
	for in := range ins {
		if in == nil || in.Wrong["alice"] != 1 || in.NamesStale {
			t.Fatalf("input = %+v", in)
		}
	}
	if c := kc.calls(); c != 1 {
		t.Fatalf("listings = %d, want 1", c)
	}
	f.h.doctorTOTPIn(context.Background())
	if c := kc.calls(); c != 2 {
		t.Fatalf("listings after the shared one = %d, want 2 (no reuse)", c)
	}
}

// While an instance operation runs, the doctor lists no Keycloak users:
// the last good listing, marked stale, still judges the fresh events, so
// no finding of the last good run is hidden.
func TestDoctorTOTPNoListingWhileAnOpRuns(t *testing.T) {
	f := newFixture(t)
	evs := make([]keycloak.Event, doctor.TOTPGuessingThreshold)
	for i := range evs {
		evs[i] = totpEv("u1")
	}
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{"u1": "alice"}, events: evs}
	f.h.SetTOTPKeycloak(kc)

	// No good listing yet and an op runs: nothing listed, counts unknown.
	setOpRunning(f.h, "nextcloud", true)
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || in.Wrong != nil || !in.NamesStale {
		t.Fatalf("no last good listing: %+v", in)
	}
	if c := kc.calls(); c != 0 {
		t.Fatalf("listed %d times while an op runs", c)
	}

	setOpRunning(f.h, "nextcloud", false)
	good := f.h.doctorTOTPIn(context.Background())
	if good == nil || good.Wrong["alice"] != doctor.TOTPGuessingThreshold || good.NamesStale {
		t.Fatalf("good run: %+v", good)
	}
	goodFindings := doctor.Run(&doctor.Inputs{SignInTOTP: good}, nil)

	setOpRunning(f.h, "nextcloud", true)
	kc.mu.Lock()
	kc.names = map[string]string{} // would hide alice if it were listed
	kc.mu.Unlock()
	stale := f.h.doctorTOTPIn(context.Background())
	if c := kc.calls(); c != 1 {
		t.Fatalf("listings = %d, want 1 (none while the op runs)", c)
	}
	if stale == nil || !stale.NamesStale || stale.Wrong["alice"] != doctor.TOTPGuessingThreshold {
		t.Fatalf("stale run: %+v", stale)
	}
	staleFindings := doctor.Run(&doctor.Inputs{SignInTOTP: stale}, nil)
	if !hasAllFindings(staleFindings, goodFindings, doctor.KindSignInTOTPGuessing) {
		t.Fatalf("the stale run hid a finding: good %+v, stale %+v", goodFindings.Findings, staleFindings.Findings)
	}
}

// A listing that timed out: no listing for 60 s (the last good one,
// stale), then the doctor lists again.
func TestDoctorTOTPNoListingAfterATimeout(t *testing.T) {
	f := newFixture(t)
	defer func(d time.Duration) { totpDoctorTimeout = d }(totpDoctorTimeout)
	totpDoctorTimeout = 50 * time.Millisecond
	now := time.Date(2026, 12, 28, 10, 0, 0, 0, time.UTC)
	f.h.totpNames.now = func() time.Time { return now }
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{"u1": "alice"}, events: []keycloak.Event{totpEv("u1")}}
	f.h.SetTOTPKeycloak(kc)
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || in.Wrong["alice"] != 1 {
		t.Fatalf("good: %+v", in)
	}
	kc.mu.Lock()
	kc.namesHang = true
	kc.mu.Unlock()
	// This run's listing times out: the last good one answers, stale.
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || !in.NamesStale || in.Wrong["alice"] != 1 {
		t.Fatalf("timed out: %+v", in)
	}
	if c := kc.calls(); c != 2 {
		t.Fatalf("listings = %d, want 2", c)
	}
	// The run may have stopped waiting first: let the listing itself end
	// (joining it) before the clock moves.
	f.h.totpNames.group.Do("names", func() (any, error) { return nil, nil })
	now = now.Add(59 * time.Second)
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || !in.NamesStale || in.Wrong["alice"] != 1 {
		t.Fatalf("within 60 s: %+v", in)
	}
	if c := kc.calls(); c != 2 {
		t.Fatalf("listed again within 60 s of the timeout (%d)", c)
	}
	kc.mu.Lock()
	kc.namesHang = false
	kc.mu.Unlock()
	now = now.Add(2 * time.Second)
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || in.NamesStale || in.Wrong["alice"] != 1 {
		t.Fatalf("after 60 s: %+v", in)
	}
	if c := kc.calls(); c != 3 {
		t.Fatalf("listings = %d, want 3", c)
	}
}

// guessing is n totp LOGIN_ERROR events for Keycloak id uid, each naming
// username (the event's own detail; "" = none).
func guessing(uid, username string, n int) []keycloak.Event {
	evs := make([]keycloak.Event, n)
	for i := range evs {
		evs[i] = totpEv(uid)
		if username != "" {
			evs[i].Details["username"] = username
		}
	}
	return evs
}

func guessingFindings(in *doctor.SignInTOTPIn) []doctor.Finding {
	var out []doctor.Finding
	for _, f := range doctor.Run(&doctor.Inputs{SignInTOTP: in}, nil).Findings {
		if f.Kind == doctor.KindSignInTOTPGuessing {
			out = append(out, f)
		}
	}
	return out
}

// Review M1 (#149): a person created after the last good listing, whose
// codes are guessed while an op runs (no listing), still gets the
// finding: an unmapped id at the threshold is looked up on its own (the
// event's typed username is never used).
func TestDoctorTOTPStaleListingKeepsNewUsers(t *testing.T) {
	f := newFixture(t)
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{"u1": "alice"}, byID: map[string]string{"u2": "Bob"}}
	f.h.SetTOTPKeycloak(kc)
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || in.NamesStale {
		t.Fatalf("good listing: %+v", in)
	}
	// bob is created after it; an op runs; his codes are guessed.
	setOpRunning(f.h, "nextcloud", true)
	kc.mu.Lock()
	kc.events = guessing("u2", "", doctor.TOTPGuessingThreshold)
	kc.mu.Unlock()
	in := f.h.doctorTOTPIn(context.Background())
	if in == nil || !in.NamesStale || in.Wrong["bob"] != doctor.TOTPGuessingThreshold {
		t.Fatalf("stale run: %+v", in)
	}
	fs := guessingFindings(in)
	if len(fs) != 1 || fs[0].Persons[0] != "bob" {
		t.Fatalf("findings = %+v", fs)
	}
	// The finding says its names are from an older listing.
	if !strings.Contains(fs[0].Why, "User names are from Keycloak's listing of") {
		t.Errorf("why = %q", fs[0].Why)
	}
	if c := kc.calls(); c != 1 {
		t.Errorf("listings = %d, want 1 (none while the op runs)", c)
	}
}

// An unmapped id without a username detail, at or over the threshold, is
// looked up on its own; under the threshold, it is not.
func TestDoctorTOTPUnmappedIDLookedUp(t *testing.T) {
	f := newFixture(t)
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{"u1": "alice"}, byID: map[string]string{"u3": "carol"}}
	f.h.SetTOTPKeycloak(kc)
	f.h.doctorTOTPIn(context.Background()) // the good listing
	setOpRunning(f.h, "nextcloud", true)
	kc.mu.Lock()
	kc.events = append(guessing("u3", "", doctor.TOTPGuessingThreshold), guessing("u4", "", doctor.TOTPGuessingThreshold-1)...)
	kc.mu.Unlock()
	in := f.h.doctorTOTPIn(context.Background())
	if in == nil || in.Wrong["carol"] != doctor.TOTPGuessingThreshold || len(guessingFindings(in)) != 1 {
		t.Fatalf("input = %+v", in)
	}
	kc.mu.Lock()
	lookups := slices.Clone(kc.lookups)
	kc.mu.Unlock()
	if !slices.Equal(lookups, []string{"u3"}) {
		t.Errorf("lookups = %v, want [u3] (u4 is under the threshold)", lookups)
	}
}

// Security review (#149): the username an attacker types into the sign-in
// (an event's Details["username"]) never names a finding: it can't pin
// the guessing on someone else, nor split one person's failures across
// invented names to stay under the threshold.
func TestDoctorTOTPTypedUsernameIgnored(t *testing.T) {
	f := newFixture(t)
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{"u1": "alice"}, byID: map[string]string{"u2": "bob"}}
	f.h.SetTOTPKeycloak(kc)
	f.h.doctorTOTPIn(context.Background()) // the good listing
	setOpRunning(f.h, "nextcloud", true)
	// Mapped alice, typed as "carol"; unmapped bob, typed as many names.
	evs := guessing("u1", "carol", doctor.TOTPGuessingThreshold)
	for i := 0; i < doctor.TOTPGuessingThreshold; i++ {
		e := totpEv("u2")
		e.Details["username"] = fmt.Sprintf("decoy%d", i)
		evs = append(evs, e)
	}
	// An event without a user id is ignored, whatever it names.
	noID := guessing("", "alice", doctor.TOTPGuessingThreshold)
	kc.mu.Lock()
	kc.events = append(evs, noID...)
	kc.mu.Unlock()
	in := f.h.doctorTOTPIn(context.Background())
	if in == nil || in.Wrong["alice"] != doctor.TOTPGuessingThreshold || in.Wrong["bob"] != doctor.TOTPGuessingThreshold || len(in.Wrong) != 2 {
		t.Fatalf("wrong = %+v", in)
	}
	var persons []string
	for _, f := range guessingFindings(in) {
		persons = append(persons, f.Persons...)
	}
	slices.Sort(persons)
	if !slices.Equal(persons, []string{"alice", "bob"}) {
		t.Fatalf("findings name %v, want [alice bob]", persons)
	}
}

// A failed lookup never drops the finding: it is named by the Keycloak
// user id, marked unresolved. A user Keycloak no longer has (404) is left
// out, as a listing would.
func TestDoctorTOTPLookupFailureKeepsFinding(t *testing.T) {
	f := newFixture(t)
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{"u1": "alice"},
		lookupErr: map[string]error{"u5": errors.New("keycloak: HTTP 503")}}
	f.h.SetTOTPKeycloak(kc)
	f.h.doctorTOTPIn(context.Background())
	setOpRunning(f.h, "nextcloud", true)
	kc.mu.Lock()
	kc.events = append(guessing("u5", "alice", doctor.TOTPGuessingThreshold), guessing("u6", "", doctor.TOTPGuessingThreshold)...)
	kc.mu.Unlock()
	in := f.h.doctorTOTPIn(context.Background())
	if in == nil || in.WrongUnresolved["u5"] != doctor.TOTPGuessingThreshold || len(in.WrongUnresolved) != 1 || len(in.Wrong) != 0 {
		t.Fatalf("input = %+v", in)
	}
	fs := guessingFindings(in)
	if len(fs) != 1 || len(fs[0].Persons) != 0 || !strings.Contains(fs[0].Title, "u5") || !strings.Contains(fs[0].Title, "unresolved") {
		t.Fatalf("findings = %+v", fs)
	}
}

// Over the per-run cap: the first totpLookupMax ids are looked up, the
// rest are kept by id, marked not looked up (never dropped).
func TestDoctorTOTPLookupCapKeepsTheRest(t *testing.T) {
	f := newFixture(t)
	byID := map[string]string{}
	var evs []keycloak.Event
	for i := 0; i <= totpLookupMax; i++ {
		id := fmt.Sprintf("u%02d", i)
		byID[id] = fmt.Sprintf("p%02d", i)
		evs = append(evs, guessing(id, "", doctor.TOTPGuessingThreshold)...)
	}
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{}, byID: byID}
	f.h.SetTOTPKeycloak(kc)
	f.h.doctorTOTPIn(context.Background())
	kc.mu.Lock()
	kc.events = evs
	kc.mu.Unlock()
	in := f.h.doctorTOTPIn(context.Background())
	last := fmt.Sprintf("u%02d", totpLookupMax)
	if in == nil || len(in.Wrong) != totpLookupMax || in.WrongUnresolved[last] != doctor.TOTPGuessingThreshold || !in.NotLookedUp[last] || len(in.NotLookedUp) != 1 {
		t.Fatalf("input: wrong %d, unresolved %v, not looked up %v", len(in.Wrong), in.WrongUnresolved, in.NotLookedUp)
	}
	var capped *doctor.Finding
	fs := guessingFindings(in)
	for i := range fs {
		if strings.Contains(fs[i].Title, last) {
			capped = &fs[i]
		}
	}
	if len(fs) != totpLookupMax+1 || capped == nil || !strings.Contains(capped.Why, "not looked up (over 20 in one run)") {
		t.Fatalf("findings %d, capped %+v", len(fs), capped)
	}
}

// Only instance lifecycle ops pause the listing: the usage measurer, the
// doctor's scan, a folder apply or the mail restart don't.
func TestDoctorTOTPListingPausedByInstanceOpsOnly(t *testing.T) {
	f := newFixture(t)
	kc := &fakeTOTPKC{policy: pinnedPolicy(), names: map[string]string{"u1": "alice"}}
	f.h.SetTOTPKeycloak(kc)
	for _, key := range []string{"_usage", opKeyDoctor, "_folder.f1", opKeyMail} {
		setOpRunning(f.h, key, true)
	}
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || in.NamesStale || kc.calls() != 1 {
		t.Fatalf("non-instance ops paused the listing: %+v (listings %d)", in, kc.calls())
	}
	setOpRunning(f.h, "nextcloud", true)
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || !in.NamesStale || kc.calls() != 1 {
		t.Fatalf("an instance op didn't pause it: %+v (listings %d)", in, kc.calls())
	}
}

func setOpRunning(h *Hub, id string, running bool) {
	h.opsMu.Lock()
	defer h.opsMu.Unlock()
	if h.ops == nil {
		h.ops = map[string]OpRecord{}
	}
	h.ops[id] = OpRecord{Op: "update", OpID: "op1", Running: running}
}

// hasAllFindings: every finding of kind in want is in got.
func hasAllFindings(got, want doctor.Report, kind string) bool {
	have := map[string]bool{}
	for _, f := range got.Findings {
		have[f.FP] = true
	}
	n := 0
	for _, f := range want.Findings {
		if f.Kind != kind {
			continue
		}
		n++
		if !have[f.FP] {
			return false
		}
	}
	return n > 0
}

func pinnedPolicy() *keycloak.OTPPolicy {
	return &keycloak.OTPPolicy{Type: "totp", Algorithm: "HmacSHA1", Digits: 6, Period: 30, LookAhead: 1, InitialCounter: 0, CodeReusable: false, ConfigureMaxAge: 300, DeleteMaxAge: 300}
}

// TestTOTPPolicyDrift: the pinned values (Global Constraints) give no
// drift; each differing one is named.
func TestTOTPPolicyDrift(t *testing.T) {
	if d := totpPolicyDrift(pinnedPolicy()); len(d) != 0 {
		t.Errorf("pinned: %v", d)
	}
	p := pinnedPolicy()
	p.Digits, p.CodeReusable, p.DeleteMaxAge, p.Algorithm = 8, true, 0, "HmacSHA256"
	want := []string{"otpPolicyAlgorithm", "otpPolicyDigits", "otpPolicyCodeReusable", "delete_credential max_auth_age"}
	if d := totpPolicyDrift(p); !slices.Equal(d, want) {
		t.Errorf("drift = %v, want %v", d, want)
	}
	// An absent setting is drift (review T7-L1), named once.
	q := pinnedPolicy()
	q.Unset = []string{"otpPolicyCodeReusable", "otpPolicyInitialCounter"}
	if d := totpPolicyDrift(q); !slices.Equal(d, []string{"otpPolicyCodeReusable", "otpPolicyInitialCounter"}) {
		t.Errorf("unset drift = %v", d)
	}
}

// TestDoctorTOTPInputs (T12, P16): the policy's drift; the realm's
// wrong-code counts per username over the last 24 h (pc_method totp
// only); an unreadable event read leaves the counts unknown (logged);
// an unreadable policy, or no Keycloak, no input at all.
func TestDoctorTOTPInputs(t *testing.T) {
	f := newFixture(t)
	if in := f.h.doctorTOTPIn(context.Background()); in != nil {
		t.Errorf("no Keycloak: %+v", in)
	}
	p := pinnedPolicy()
	p.Digits = 8
	ev := func(uid, method string) keycloak.Event {
		return keycloak.Event{Type: "LOGIN_ERROR", UserID: uid, Error: "invalid_user_credentials", Details: map[string]string{"pc_method": method}}
	}
	kc := &fakeTOTPKC{policy: p, names: map[string]string{"u1": "Alice", "u2": "bob"},
		events: []keycloak.Event{ev("u1", "totp"), ev("u1", "totp"), ev("u1", "password"), ev("u2", "totp"), ev("u9", "totp")}}
	f.h.SetTOTPKeycloak(kc)
	in := f.h.doctorTOTPIn(context.Background())
	if in == nil || !slices.Equal(in.PolicyDrift, []string{"otpPolicyDigits"}) || in.Wrong["alice"] != 2 || in.Wrong["bob"] != 1 || len(in.Wrong) != 2 {
		t.Fatalf("input = %+v", in)
	}
	if d := kc.to.Sub(kc.from); d != 24*time.Hour || in.Day != kc.to.UTC().Format("2006-01-02") {
		t.Errorf("window %v, day %s", d, in.Day)
	}
	logs := captureLog(t)
	// Over the cap (review M1): counted anyway, capped said.
	kc.incomplete = true
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || !in.Capped || in.Wrong["alice"] != 2 {
		t.Errorf("capped: %+v", in)
	}
	kc.incomplete = false
	kc.eventsErr = errors.New("keycloak: events: HTTP 500")
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || in.Wrong != nil || in.Capped || len(in.PolicyDrift) != 1 {
		t.Errorf("events unreadable: %+v", in)
	}
	if !strings.Contains(logs.String(), "HTTP 500") {
		t.Errorf("log = %q", logs.String())
	}
	// The user list unreadable (review L3): counts unknown, drift kept.
	kc.eventsErr = nil
	kc.namesErr = errors.New("keycloak: users: HTTP 503")
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || in.Wrong != nil || len(in.PolicyDrift) != 1 {
		t.Errorf("users unreadable: %+v", in)
	}
	if !strings.Contains(logs.String(), "HTTP 503") {
		t.Errorf("log = %q", logs.String())
	}
	// A read that never answers ends at the deadline (review L3).
	kc.namesErr = nil
	kc.block = true
	defer func(d time.Duration) { totpDoctorTimeout = d }(totpDoctorTimeout)
	totpDoctorTimeout = 50 * time.Millisecond
	start := time.Now()
	if in := f.h.doctorTOTPIn(context.Background()); in == nil || in.Wrong != nil || time.Since(start) > 5*time.Second {
		t.Errorf("deadline: %+v after %v", in, time.Since(start))
	}
	kc.block = false
	kc.policyErr = errors.New("keycloak down")
	if in := f.h.doctorTOTPIn(context.Background()); in != nil {
		t.Errorf("policy unreadable: %+v", in)
	}
}
