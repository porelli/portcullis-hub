package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/gatelogs"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/signinhistory"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// errIncompleteReplica: one of two group-gate replicas unread.
var errIncompleteReplica = &gatelogs.Incomplete{Service: "group-gate", Listed: 2, Unread: []string{"group-gate-1"}}

// liveT is the Live tests' clock.
var liveT = time.Date(2026, 12, 18, 14, 30, 0, 0, time.UTC)

// fakeLiveKC is a LiveKeycloak whose answers and failures tests set; it
// counts every call.
type fakeLiveKC struct {
	mu                                                    sync.Mutex
	sessions                                              []keycloak.UserSession
	more                                                  bool
	stats                                                 []keycloak.ClientSessionStat
	logins, failures, imps                                []keycloak.Event
	impsMore                                              bool
	names                                                 map[string]string
	nameErrs                                              map[string]error
	sessErr, statsErr, loginErr, failErr, impErr, nameErr error
	calls                                                 atomic.Int64
	nameCalls                                             atomic.Int64
}

func (k *fakeLiveKC) ClientUserSessions(_ context.Context, clientID string, _ int) ([]keycloak.UserSession, bool, error) {
	k.calls.Add(1)
	k.mu.Lock()
	defer k.mu.Unlock()
	if clientID != keycloak.ForwardAuthClient {
		return nil, false, errors.New("wrong client " + clientID)
	}
	return k.sessions, k.more, k.sessErr
}

func (k *fakeLiveKC) ClientSessionStats(context.Context) ([]keycloak.ClientSessionStat, error) {
	k.calls.Add(1)
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.stats, k.statsErr
}

func (k *fakeLiveKC) RealmLoginEvents(_ context.Context, _, _ time.Time, _ int) ([]keycloak.Event, bool, error) {
	k.calls.Add(1)
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.logins, false, k.loginErr
}

func (k *fakeLiveKC) RealmLoginErrors(_ context.Context, _, _ time.Time) ([]keycloak.Event, bool, error) {
	k.calls.Add(1)
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.failures, false, k.failErr
}

func (k *fakeLiveKC) RealmImpersonateEvents(_ context.Context, _, _ time.Time) ([]keycloak.Event, bool, error) {
	k.calls.Add(1)
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.imps, k.impsMore, k.impErr
}

func (k *fakeLiveKC) UsernameByID(_ context.Context, id string) (string, bool, error) {
	k.nameCalls.Add(1)
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.nameErr != nil {
		return "", false, k.nameErr
	}
	if err := k.nameErrs[id]; err != nil {
		return "", false, err
	}
	n, ok := k.names[id]
	return n, ok, nil
}

type liveFixture struct {
	f   *fixture
	kc  *fakeLiveKC
	dir string
	now time.Time
}

// newLiveFixture: grafana enabled, a running impersonation of carol by
// root, the opened log under a temp group_gate_data, the clocks at liveT.
func newLiveFixture(t *testing.T) *liveFixture {
	t.Helper()
	lf := &liveFixture{kc: &fakeLiveKC{names: map[string]string{}}, now: liveT}
	lf.f = newInstanceFixtureCfg(t, func(st *state.AppState) {
		st.SetEnabled("grafana", true)
		st.Impersonations = []state.Impersonation{{ID: strings.Repeat("ab", 16), Admin: "root", Target: "carol", Reason: "fixing <b>her</b> settings",
			Started: liveT.Add(-10 * time.Minute), Until: liveT.Add(20 * time.Minute)}}
	}, nil, nil, func(root string, c *Config) {
		lf.dir = filepath.Join(root, "gg")
		c.GroupGateDataDir = lf.dir
	})
	if err := os.MkdirAll(filepath.Join(lf.dir, signinhistory.OpenedDirName), 0o755); err != nil {
		t.Fatal(err)
	}
	h := lf.f.h
	h.history.mu.Lock()
	h.history.now = func() time.Time { return lf.now }
	h.history.mu.Unlock()
	h.live.now = func() time.Time { return lf.now }
	h.SetLiveKeycloak(lf.kc)
	return lf
}

func (lf *liveFixture) opened(t *testing.T, at time.Time, user, session, host, act string) {
	t.Helper()
	p := filepath.Join(lf.dir, signinhistory.OpenedDirName, at.UTC().Format("2006-01-02")+".jsonl")
	b, _ := json.Marshal(map[string]any{"time": at.UTC().Format(time.RFC3339), "user": user, "session": session, "host": host,
		"app": "Grafana", "methods": []string{"passkey_synced"}, "ip": "198.51.100.4", "ua": "Firefox", "act": act})
	f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o640)
	if err != nil {
		t.Fatal(err)
	}
	f.Write(append(b, '\n'))
	f.Close()
}

// grafanaHost is the enabled grafana instance's first host.
func (lf *liveFixture) grafanaHost(t *testing.T) string {
	t.Helper()
	for _, in := range lf.f.h.liveInstances() {
		if in.id == "grafana" && len(in.hosts) > 0 {
			return in.hosts[0]
		}
	}
	t.Fatal("grafana isn't enabled with a host")
	return ""
}

func (lf *liveFixture) live(t *testing.T) *LiveView {
	t.Helper()
	v, err := lf.f.h.Live(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// TestLiveHappyPath (contract §11.13): every section from its source —
// the sessions per person (active within 5 minutes, active first), the
// impersonated session marked by its IMPERSONATE event's session, the
// apps' opens and native sessions, the sign-ins with names resolved from
// user ids, the failures counted and grouped by IP.
func TestLiveHappyPath(t *testing.T) {
	lf := newLiveFixture(t)
	host := lf.grafanaHost(t)
	lf.kc.sessions = []keycloak.UserSession{
		{ID: "s-a1", UserID: "u-alice", Username: "alice", Start: liveT.Add(-3 * time.Hour), LastAccess: liveT.Add(-time.Minute)},
		{ID: "s-a2", UserID: "u-alice", Username: "alice", Start: liveT.Add(-time.Hour), LastAccess: liveT.Add(-30 * time.Minute)},
		{ID: "s-b", UserID: "u-bob", Username: "bob", Start: liveT.Add(-2 * time.Hour), LastAccess: liveT.Add(-25 * time.Minute)},
		{ID: "s-imp", UserID: "u-carol", Username: "carol", Start: liveT.Add(-10 * time.Minute), LastAccess: liveT.Add(-2 * time.Minute)},
		{ID: "s-c", UserID: "u-carol", Username: "carol", Start: liveT.Add(-4 * time.Hour), LastAccess: liveT.Add(-3 * time.Hour)},
	}
	// grafana's recorded Keycloak clients (contract §11: what the Hub
	// registered) map the native sessions to it.
	h := lf.f.h
	h.mu.Lock()
	e := h.st.Instances["grafana"]
	e.KeycloakClients = []string{"grafana-a", "grafana-b"}
	h.st.Instances["grafana"] = e
	h.mu.Unlock()
	lf.kc.stats = []keycloak.ClientSessionStat{{ClientID: keycloak.ForwardAuthClient, Active: 5}, {ClientID: "grafana-a", Active: 2, Offline: 1}, {ClientID: "grafana-b", Active: 1}, {ClientID: "other", Active: 9}}
	lf.kc.imps = []keycloak.Event{{Time: liveT.Add(-10 * time.Minute), Type: "IMPERSONATE", UserID: "u-carol", SessionID: "s-imp",
		Details: map[string]string{"pc_imp": strings.Repeat("ab", 16), "pc_act": "root"}}}
	lf.kc.logins = []keycloak.Event{
		{Time: liveT.Add(-5 * time.Minute), Type: "LOGIN", UserID: "u-alice", IP: "203.0.113.1", Details: map[string]string{"pc_kind": "sign_in", "pc_methods": "security_key", "username": "Alice@typed"}},
		{Time: liveT.Add(-6 * time.Minute), Type: "LOGIN", UserID: "u-alice", ClientID: "grafana", Details: map[string]string{"pc_kind": "sso"}},
		{Time: liveT.Add(-7 * time.Minute), Type: "LOGIN_ERROR", UserID: "u-dave", Error: "invalid_user_credentials", IP: "203.0.113.7", Details: map[string]string{"pc_method": "password"}},
		{Time: liveT.Add(-8 * time.Minute), Type: "LOGIN_ERROR", Error: "user_not_found", IP: "203.0.113.7", Details: map[string]string{"username": "<script>hunter2"}},
	}
	lf.kc.failures = []keycloak.Event{lf.kc.logins[2], lf.kc.logins[3],
		{Time: liveT.Add(-9 * time.Minute), Type: "LOGIN_ERROR", Error: "user_not_found", IP: "198.51.100.9", Details: map[string]string{"username": "admin' OR 1=1"}}}
	lf.kc.names = map[string]string{"u-dave": "dave"}
	lf.opened(t, liveT.Add(-4*time.Minute), "alice", "s-a1", host, "")
	lf.opened(t, liveT.Add(-3*time.Minute), "carol", "s-imp", host, "root")
	lf.opened(t, liveT.Add(-40*time.Minute), "bob", "s-b", host, "") // outside 15 min

	v := lf.live(t)
	b, _ := json.Marshal(v)
	for _, leak := range []string{"hunter2", "OR 1=1", "Alice@typed", "203.0.113.1", "198.51.100.4", "Firefox", "s-a1", "s-imp"} {
		if strings.Contains(string(b), leak) {
			t.Errorf("the view leaks %q: %s", leak, b)
		}
	}
	p := v.People
	if p.Error != "" || p.Sessions != 5 || p.Total != 5 || p.Truncated || len(p.Rows) != 4 {
		t.Fatalf("people = %+v", p)
	}
	// Active first, then the latest activity first.
	if r := p.Rows[1]; r.User != "carol" || r.By != "root" || !r.Active || r.Sessions != 1 {
		t.Errorf("second row = %+v (want carol as root, active)", r)
	}
	if r := p.Rows[0]; r.User != "alice" || r.By != "" || !r.Active || r.Sessions != 2 || !r.Started.Equal(liveT.Add(-3*time.Hour)) || !r.LastAccess.Equal(liveT.Add(-time.Minute)) {
		t.Errorf("alice = %+v", r)
	}
	if r := p.Rows[2]; r.User != "bob" || r.Active {
		t.Errorf("bob = %+v (idle 25 min)", r)
	}
	if r := p.Rows[3]; r.User != "carol" || r.By != "" || r.ImpersonatedBy != "" {
		t.Errorf("carol's own = %+v (the impersonated session was matched: no fallback mark)", r)
	}
	if len(v.Impersonations) != 1 || v.Impersonations[0].Admin != "root" || v.Impersonations[0].Person != "carol" {
		t.Errorf("impersonations = %+v", v.Impersonations)
	}
	var g *LiveApp
	for i := range v.Apps.Rows {
		if v.Apps.Rows[i].Instance == "grafana" {
			g = &v.Apps.Rows[i]
		}
	}
	if g == nil {
		t.Fatalf("no grafana row: %+v", v.Apps)
	}
	if len(g.Opened) != 2 || g.Opened[0].User != "carol" || g.Opened[0].By != "root" || g.Opened[1].User != "alice" || g.Quiet {
		t.Errorf("grafana opened = %+v", g)
	}
	if g.OIDCActive == nil || *g.OIDCActive != 3 || g.OIDCOffline == nil || *g.OIDCOffline != 1 {
		t.Errorf("grafana native sessions = %v %v", g.OIDCActive, g.OIDCOffline)
	}
	if v.Apps.OpenedError != "" || v.Apps.OIDCError != "" || v.Apps.NetError == "" {
		t.Errorf("apps errors = %+v (no usage sample: net_error)", v.Apps)
	}
	s := v.SignIns
	if s.Error != "" || s.Failures != 3 || s.UnknownFailures != 2 {
		t.Errorf("sign-ins = %+v", s)
	}
	if len(s.FailedIPs) != 2 || s.FailedIPs[0] != (LiveIP{IP: "203.0.113.7", Count: 2}) || s.FailedIPs[1] != (LiveIP{IP: "198.51.100.9", Count: 1}) {
		t.Errorf("failed IPs = %+v", s.FailedIPs)
	}
	// alice's sign-in, dave's failure and root's start as carol; the
	// single sign-on into grafana and the unknown account's failure are
	// not listed.
	if len(s.Events) != 3 {
		t.Fatalf("events = %+v", s.Events)
	}
	if e := s.Events[0]; e.User != "alice" || e.Kind != "sign_in" || len(e.Methods) != 1 || e.Methods[0] != "security_key" {
		t.Errorf("alice's = %+v", e)
	}
	if e := s.Events[1]; e.User != "dave" || e.Kind != "failed" || e.Error != "wrong password" {
		t.Errorf("dave's = %+v", e)
	}
	if e := s.Events[2]; e.User != "carol" || e.Kind != "impersonation" || e.By != "root" {
		t.Errorf("the start = %+v", e)
	}
}

// TestLiveFallbackMark: with no session matched to a running
// impersonation (or the impersonation starts unreadable), every row of
// the person says who is signed in as them — never the person alone.
func TestLiveFallbackMark(t *testing.T) {
	lf := newLiveFixture(t)
	lf.kc.sessions = []keycloak.UserSession{{ID: "s-x", UserID: "u-carol", Username: "carol", Start: liveT.Add(-5 * time.Minute), LastAccess: liveT.Add(-time.Minute)}}
	v := lf.live(t)
	if len(v.People.Rows) != 1 || v.People.Rows[0].ImpersonatedBy != "root" || v.People.Rows[0].By != "" {
		t.Errorf("no match = %+v", v.People)
	}
	lf.kc.impErr = errors.New("events down")
	lf.kc.imps = []keycloak.Event{{Type: "IMPERSONATE", UserID: "u-carol", SessionID: "s-x", Details: map[string]string{"pc_act": "root"}}}
	lf.now = lf.now.Add(LiveCacheTTL)
	v = lf.live(t)
	if v.People.MarksError == "" || v.People.Rows[0].ImpersonatedBy != "root" {
		t.Errorf("starts unreadable = %+v", v.People)
	}
}

// TestLiveSourcesFailAlone: each failing source sets only its own error
// (never an empty list), the others' data stays.
func TestLiveSourcesFailAlone(t *testing.T) {
	lf := newLiveFixture(t)
	host := lf.grafanaHost(t)
	lf.opened(t, liveT.Add(-time.Minute), "alice", "s1", host, "")
	lf.kc.sessErr = errors.New("sessions: HTTP 500")
	lf.kc.failures = []keycloak.Event{{Type: "LOGIN_ERROR", UserID: "u-1", IP: "203.0.113.5"}}
	v := lf.live(t)
	if v.People.Error == "" || len(v.People.Rows) != 0 {
		t.Errorf("people = %+v", v.People)
	}
	if v.SignIns.Error != "" || v.SignIns.Failures != 1 || v.Apps.OpenedError != "" {
		t.Errorf("the others failed too: %+v %+v", v.SignIns, v.Apps)
	}
	lf.kc.sessErr = nil
	lf.kc.loginErr = errors.New("events: HTTP 503")
	lf.kc.statsErr = errors.New("stats: HTTP 500")
	lf.now = lf.now.Add(LiveCacheTTL)
	v = lf.live(t)
	if v.SignIns.Error == "" || v.SignIns.Failures != 1 || v.People.Error != "" || v.Apps.OIDCError == "" || v.People.Total != 0 {
		t.Errorf("events and stats down = %+v %+v %+v", v.SignIns, v.People, v.Apps)
	}
	for _, a := range v.Apps.Rows {
		if a.OIDCActive != nil {
			t.Errorf("%s: a native count from failing stats: %v", a.Instance, *a.OIDCActive)
		}
	}
	// The opened log unreadable: its error, never "nobody opened it".
	if err := os.RemoveAll(lf.dir); err != nil {
		t.Fatal(err)
	}
	lf.now = lf.now.Add(LiveCacheTTL)
	v = lf.live(t)
	if v.Apps.OpenedError == "" || v.SignIns.Failures != 1 {
		t.Errorf("opened log gone = %+v", v.Apps)
	}
	// No Keycloak wired: every Keycloak section says so.
	lf.f.h.SetLiveKeycloak(nil)
	v = lf.live(t)
	if v.People.Error == "" || v.SignIns.Error == "" || v.SignIns.FailuresError == "" || v.Apps.OIDCError == "" {
		t.Errorf("no Keycloak = %+v %+v", v.People, v.SignIns)
	}
}

// TestLiveUnknownNamesNeverShown: an unknown account's failure is only
// counted (its typed username never in the view); an id Keycloak no
// longer has is "removed", and a lookup that fails is never replaced by
// the event's typed name.
func TestLiveUnknownNamesNeverShown(t *testing.T) {
	lf := newLiveFixture(t)
	lf.kc.logins = []keycloak.Event{
		{Time: liveT.Add(-time.Minute), Type: "LOGIN_ERROR", Error: "user_not_found", Details: map[string]string{"username": "p@ssw0rd-typed"}},
		{Time: liveT.Add(-2 * time.Minute), Type: "LOGIN", UserID: "u-gone", Details: map[string]string{"pc_kind": "sign_in", "username": "gone-typed"}},
	}
	lf.kc.failures = lf.kc.logins[:1]
	v := lf.live(t)
	b, _ := json.Marshal(v)
	if strings.Contains(string(b), "typed") {
		t.Errorf("a typed name leaked: %s", b)
	}
	if v.SignIns.UnknownFailures != 1 || len(v.SignIns.Events) != 1 || !v.SignIns.Events[0].Removed || v.SignIns.Events[0].User != "" {
		t.Errorf("sign-ins = %+v", v.SignIns)
	}
	lf.kc.nameErr = errors.New("down")
	lf.now = lf.now.Add(LiveCacheTTL)
	v = lf.live(t)
	if b, _ := json.Marshal(v); strings.Contains(string(b), "typed") {
		t.Errorf("a failed lookup leaked a typed name: %s", b)
	}
}

// TestLiveNamesUnresolved: a lookup that fails, or one past liveNamesMax,
// is "unresolved" (name unavailable), never "removed" (only a confirmed
// 404 is) and never the typed name; the next read resolves it.
func TestLiveNamesUnresolved(t *testing.T) {
	lf := newLiveFixture(t)
	// u-000 … u-101 newest last, so the two past liveNamesMax lookups
	// (u-100, u-101) and u-flaky are among the newest shown.
	n := liveNamesMax + 2
	var logins []keycloak.Event
	for i := range n {
		id := fmt.Sprintf("u-%03d", i)
		logins = append(logins, keycloak.Event{Time: liveT.Add(-time.Duration(n-i+1) * time.Second), Type: "LOGIN", UserID: id,
			Details: map[string]string{"pc_kind": "sign_in", "username": fmt.Sprintf("typed-%d", i)}})
		lf.kc.names[id] = fmt.Sprintf("person%03d", i)
	}
	logins = append(logins, keycloak.Event{Time: liveT.Add(-500 * time.Millisecond), Type: "LOGIN", UserID: "u-flaky", Details: map[string]string{"pc_kind": "sign_in", "username": "typed-flaky"}})
	lf.kc.names["u-flaky"] = "flaky"
	lf.kc.nameErrs = map[string]error{"u-flaky": errors.New("keycloak: HTTP 503")}
	lf.kc.logins = logins
	v := lf.live(t)
	if b, _ := json.Marshal(v); strings.Contains(string(b), "typed") {
		t.Errorf("a typed name leaked: %s", b)
	}
	unresolved, removed, named := 0, 0, 0
	for _, e := range v.SignIns.Events {
		switch {
		case e.Removed:
			removed++
		case e.Unresolved:
			unresolved++
			if e.User != "" {
				t.Errorf("unresolved with a user: %+v", e)
			}
		default:
			named++
		}
	}
	// u-flaky, u-101 and u-100: unresolved; the rest shown named.
	if removed != 0 || unresolved != 3 || named != len(v.SignIns.Events)-3 {
		t.Errorf("removed %d, unresolved %d, named %d (of %d shown)", removed, unresolved, named, len(v.SignIns.Events))
	}
	if r := mustLiveRead(t, lf); r.names["u-flaky"] != (liveName{}) {
		t.Errorf("a failed lookup was kept: %+v", r.names["u-flaky"])
	}
	// The next read (past the shared cache) resolves it once Keycloak
	// answers.
	lf.kc.mu.Lock()
	lf.kc.nameErrs = nil
	lf.kc.mu.Unlock()
	lf.now = lf.now.Add(LiveCacheTTL)
	v = lf.live(t)
	if e := v.SignIns.Events[0]; e.User != "flaky" || e.Unresolved || e.Removed {
		t.Errorf("u-flaky once Keycloak answers = %+v", e)
	}
}

// TestLiveNamesTTL: a cached name is reused within liveNamesTTL and read
// again past it, so a rename (or a deletion) shows.
func TestLiveNamesTTL(t *testing.T) {
	lf := newLiveFixture(t)
	lf.kc.logins = []keycloak.Event{{Time: liveT.Add(-time.Minute), Type: "LOGIN", UserID: "u-dave", Details: map[string]string{"pc_kind": "sign_in"}}}
	lf.kc.names["u-dave"] = "dave"
	user := func() LiveSignIn {
		t.Helper()
		v := lf.live(t)
		if len(v.SignIns.Events) != 1 {
			t.Fatalf("sign-ins = %+v", v.SignIns.Events)
		}
		return v.SignIns.Events[0]
	}
	if e := user(); e.User != "dave" {
		t.Fatalf("first = %+v", e)
	}
	lf.kc.mu.Lock()
	lf.kc.names["u-dave"] = "david"
	lf.kc.mu.Unlock()
	calls := lf.kc.nameCalls.Load()
	lf.now = lf.now.Add(LiveCacheTTL)
	if e := user(); e.User != "dave" || lf.kc.nameCalls.Load() != calls {
		t.Errorf("within the TTL: %+v, %d lookups", e, lf.kc.nameCalls.Load()-calls)
	}
	lf.now = lf.now.Add(liveNamesTTL)
	if e := user(); e.User != "david" {
		t.Errorf("past the TTL: %+v, want the new name", e)
	}
	lf.kc.mu.Lock()
	delete(lf.kc.names, "u-dave")
	lf.kc.mu.Unlock()
	lf.now = lf.now.Add(liveNamesTTL)
	if e := user(); !e.Removed || e.User != "" {
		t.Errorf("deleted, past the TTL: %+v, want removed", e)
	}
}

// mustLiveRead is the cached shared read.
func mustLiveRead(t *testing.T, lf *liveFixture) *liveRead {
	t.Helper()
	lf.f.h.live.mu.Lock()
	defer lf.f.h.live.mu.Unlock()
	if lf.f.h.live.read == nil {
		t.Fatal("no shared read")
	}
	return lf.f.h.live.read
}

// TestLiveImpersonationsPartial: more impersonation starts than were read
// says so (marks_partial, the sign-ins truncated); an unmatched running
// impersonation still marks its person.
func TestLiveImpersonationsPartial(t *testing.T) {
	lf := newLiveFixture(t)
	lf.kc.sessions = []keycloak.UserSession{{ID: "s-c", UserID: "u-carol", Username: "carol", Start: liveT.Add(-time.Hour), LastAccess: liveT.Add(-time.Minute)}}
	lf.kc.impsMore = true
	v := lf.live(t)
	if !v.People.MarksPartial || v.People.MarksError != "" || !v.SignIns.Truncated {
		t.Errorf("people = %+v, sign-ins truncated %v", v.People, v.SignIns.Truncated)
	}
	if len(v.People.Rows) != 1 || v.People.Rows[0].ImpersonatedBy != "root" {
		t.Errorf("rows = %+v, want carol marked by root", v.People.Rows)
	}
}

// TestLiveAIIncomplete: the AI count from mcp-gate's replicas with one
// unread is a lower bound (ai_incomplete), and so is one at the line cap.
func TestLiveAIIncomplete(t *testing.T) {
	lf := newLiveFixture(t)
	h := lf.f.h
	h.cfg.MCPGateDataDir = t.TempDir()
	write := func(n int) {
		t.Helper()
		var b strings.Builder
		for i := range n {
			fmt.Fprintf(&b, `{"time":%q,"user":"u%d","client":"c","tool":"t","decision":"allow"}`+"\n", liveT.Add(-time.Minute).Format(time.RFC3339Nano), i%3)
		}
		if err := os.WriteFile(filepath.Join(h.cfg.MCPGateDataDir, AccessLogName), []byte(b.String()), 0o640); err != nil {
			t.Fatal(err)
		}
	}
	write(5)
	v := lf.live(t)
	if v.Extras.AIActive == nil || *v.Extras.AIActive != 3 || v.Extras.AIIncomplete {
		t.Fatalf("extras = %+v", v.Extras)
	}
	write(liveAIRead + 1)
	lf.now = lf.now.Add(LiveCacheTTL)
	if v := lf.live(t); v.Extras.AIActive == nil || !v.Extras.AIIncomplete {
		t.Errorf("at the cap: %+v, want ai_incomplete", v.Extras)
	}
}

// TestLiveCache: two calls within 15 s make one Keycloak round; past it a
// new one; concurrent callers share one.
func TestLiveCache(t *testing.T) {
	lf := newLiveFixture(t)
	lf.live(t)
	first := lf.kc.calls.Load()
	if first != 5 {
		t.Fatalf("one read = %d Keycloak calls, want 5", first)
	}
	lf.now = lf.now.Add(LiveCacheTTL - time.Second)
	lf.live(t)
	if n := lf.kc.calls.Load(); n != first {
		t.Errorf("within 15 s: %d calls, want %d", n, first)
	}
	lf.now = lf.now.Add(2 * time.Second)
	var wg sync.WaitGroup
	for range 8 {
		wg.Add(1)
		go func() { defer wg.Done(); lf.live(t) }()
	}
	wg.Wait()
	if n := lf.kc.calls.Load(); n != 2*first {
		t.Errorf("past 15 s, 8 callers: %d calls, want %d", n, 2*first)
	}
}

// TestLiveOps: every running record (the reserved keys with their links,
// an instance's with none: its progress panel), the current step, and the
// failures of the last hour only.
func TestLiveOps(t *testing.T) {
	lf := newLiveFixture(t)
	h := lf.f.h
	steps := []Step{{Key: "a", Label: "Pull", State: "done"}, {Key: "b", Label: "Start", State: "running"}, {Key: "c", Label: "Check", State: "waiting"}}
	h.opsMu.Lock()
	h.ops["grafana"] = OpRecord{Op: "enable", OpID: "op1", Running: true, At: liveT.Add(-time.Minute), Actor: "root", Steps: steps, Stoppable: true}
	h.ops[opKeyUpdates] = OpRecord{Op: "update_batch", OpID: "op2", Running: true, At: liveT.Add(-2 * time.Minute)}
	h.ops[opKeyDoctor] = OpRecord{Op: "doctor_scan", Running: true, At: liveT.Add(-3 * time.Minute)}
	h.ops[opKeyFolder("media")] = OpRecord{Op: OpFolderAssign, Running: true, At: liveT.Add(-4 * time.Minute)}
	h.ops[opKeyDomain("example.net")] = OpRecord{Op: "dns_fix", Running: true, At: liveT.Add(-5 * time.Minute)}
	h.ops[serverOpPrefix+"w1"] = OpRecord{Op: "enrol", Running: true, At: liveT.Add(-6 * time.Minute)}
	h.ops[opKeyMail] = OpRecord{Op: "restart", Running: true, At: liveT.Add(-7 * time.Minute)}
	h.ops[opKeyUsage] = OpRecord{Op: "usage_measure", Running: true, At: liveT.Add(-8 * time.Minute)}
	h.ops["chat"] = OpRecord{Op: "backup", OpID: "op3", At: liveT.Add(-10 * time.Minute), Error: "disk full", Steps: []Step{{Label: "Archive", State: "failed"}}}
	h.ops["relay"] = OpRecord{Op: "backup", At: liveT.Add(-2 * time.Hour), Error: "old"}
	h.ops["disks"] = OpRecord{Op: "restart", OK: true, At: liveT.Add(-time.Minute)}
	// Stopped (Stop accepted, undone: no error) is no failure.
	stopped := liveT.Add(-3 * time.Minute)
	h.ops[serverOpPrefix+"w2"] = OpRecord{Op: "enrol", At: stopped, StoppedAt: &stopped, StoppedBy: "root"}
	// A deleted instance's leftover failed record: no instance any more.
	h.ops["grafana-gone"] = OpRecord{Op: "backup", At: liveT.Add(-5 * time.Minute), Error: "it was deleted"}
	h.opsMu.Unlock()
	h.mu.RLock()
	absent := h.findLocked("grafana-gone") == nil
	h.mu.RUnlock()
	if !templates.ValidID("grafana-gone") || !absent {
		t.Fatal("grafana-gone must be a valid, absent instance id")
	}
	v := lf.live(t)
	want := map[string]string{"grafana": "", opKeyUpdates: "/updates/", opKeyDoctor: "/doctor/", "_folder.media": "/settings/?section=storage",
		"_domain.example.net": "/settings/?section=network", "_server.w1": "/settings/?section=servers", opKeyMail: "/settings/?section=mail", opKeyUsage: "/usage/?view=storage"}
	if len(v.Ops) != len(want) {
		t.Fatalf("ops = %+v", v.Ops)
	}
	for _, o := range v.Ops {
		got := ""
		if o.Open != nil {
			got = o.Open.URL("/")
		}
		if l, ok := want[o.Key]; !ok || l != got {
			t.Errorf("%s: open %q, want %q", o.Key, got, l)
		}
	}
	if o := v.Ops[len(v.Ops)-1]; o.Key != "grafana" || o.Instance != "grafana" || o.Index != 2 || o.Total != 3 || o.Step != "Start" || !o.Stoppable || o.Actor != "root" || o.Name == "" {
		t.Errorf("grafana's = %+v (newest last)", o)
	}
	if len(v.FailedOps) != 1 || v.FailedOps[0].Key != "chat" || v.FailedOps[0].Error != "disk full" || v.FailedOps[0].Step != "Archive" ||
		!v.FailedOps[0].At.Equal(liveT.Add(-10*time.Minute)) {
		t.Errorf("failed = %+v (not the stopped one, not the deleted instance's)", v.FailedOps)
	}
}

// TestLiveOpLabels: each op says what it acts on (a folder by its name),
// who started it (or which schedule) and where it opens in the new UI
// (an instance's: nowhere, its progress panel).
func TestLiveOpLabels(t *testing.T) {
	lf := newLiveFixture(t)
	h := lf.f.h
	h.mu.Lock()
	if h.st.Folders == nil {
		h.st.Folders = map[string]state.Folder{}
	}
	h.st.Folders["media"] = state.Folder{Name: "Family photos", Path: "/srv/media"}
	h.mu.Unlock()
	at := liveT.Add(-time.Minute)
	h.opsMu.Lock()
	h.ops["grafana"] = OpRecord{Op: "enable", Running: true, At: at, Actor: "root"}
	h.ops[opKeyUpdates] = OpRecord{Op: "update_batch", Running: true, At: at}
	h.ops[opKeyDoctor] = OpRecord{Op: "doctor_scan", Running: true, At: at}
	h.ops[opKeyMail] = OpRecord{Op: "restart", Running: true, At: at, Actor: "ann"}
	h.ops[opKeyUsage] = OpRecord{Op: "usage_measure", Running: true, At: at}
	h.ops[opKeyFolder("media")] = OpRecord{Op: OpFolderAssign, Running: true, At: at}
	h.ops[opKeyFolder("gone")] = OpRecord{Op: OpFolderAssign, Running: true, At: at}
	h.ops[serverOpPrefix+"nas-2"] = OpRecord{Op: "enrol", Running: true, At: at}
	h.ops[opKeyDomain("example.org")] = OpRecord{Op: "dns_fix", Running: true, At: at}
	h.ops[opKeyHA] = OpRecord{Op: "ha", Running: true, At: at}
	h.opsMu.Unlock()
	type want struct {
		label, kind, actor string
		open               string // route?k=v as JSON, "" none
	}
	wants := map[string]want{
		"grafana":             {"", "instance", "root", ""},
		opKeyUpdates:          {"the update batch", "updates", "the maintenance window", `{"route":"/updates/","label":"Open"}`},
		opKeyDoctor:           {"the doctor\u2019s scan", "doctor", "the doctor", `{"route":"/doctor/","label":"Open"}`},
		opKeyMail:             {"the mail provider", "mail", "ann", `{"route":"/settings/","params":{"section":"mail"},"label":"Open"}`},
		opKeyUsage:            {"storage", "usage", "schedule", `{"route":"/usage/","params":{"view":"storage"},"label":"Open"}`},
		"_folder.media":       {"shared folder Family photos", "folder", "schedule", `{"route":"/settings/","params":{"section":"storage"},"label":"Open"}`},
		"_folder.gone":        {"shared folder gone", "folder", "schedule", `{"route":"/settings/","params":{"section":"storage"},"label":"Open"}`},
		"_server.nas-2":       {"server nas-2", "server", "schedule", `{"route":"/settings/","params":{"section":"servers"},"label":"Open"}`},
		"_domain.example.org": {"domain example.org", "domain", "schedule", `{"route":"/settings/","params":{"section":"network"},"label":"Open"}`},
		opKeyHA:               {opKeyHA, "other", "schedule", ""},
	}
	v := lf.live(t)
	if len(v.Ops) != len(wants) {
		t.Fatalf("ops = %+v", v.Ops)
	}
	for _, o := range v.Ops {
		w, ok := wants[o.Key]
		if !ok {
			t.Errorf("unexpected op %s", o.Key)
			continue
		}
		if o.Key == "grafana" {
			w.label = o.Name
			if o.Name == "" {
				t.Error("grafana has no name")
			}
		}
		open := ""
		if o.Open != nil {
			b, _ := json.Marshal(o.Open)
			open = string(b)
		}
		if o.TargetLabel != w.label || o.TargetKind != w.kind || o.ActorLabel != w.actor || open != w.open {
			t.Errorf("%s: label %q kind %q actor %q open %s, want %+v", o.Key, o.TargetLabel, o.TargetKind, o.ActorLabel, open, w)
		}
	}
	b, _ := json.Marshal(v.Ops[0])
	for _, k := range []string{`"target_label":`, `"target_kind":`, `"actor_label":`} {
		if !strings.Contains(string(b), k) {
			t.Errorf("JSON lacks %s: %s", k, b)
		}
	}
}

// TestLiveIncomplete: from group-gate's replicas, one that couldn't be
// read marks the apps incomplete, with the others' opens.
func TestLiveIncomplete(t *testing.T) {
	lf := newLiveFixture(t)
	host := lf.grafanaHost(t)
	lf.opened(t, liveT.Add(-time.Minute), "alice", "s1", host, "")
	lf.f.h.cfg.GateLogs = &GateLogSources{Opened: fileSource{dir: lf.dir, err: errIncompleteReplica}}
	v := lf.live(t)
	if !v.Apps.Incomplete || v.Apps.Partial || v.Apps.OpenedError != "" {
		t.Errorf("apps = %+v", v.Apps)
	}
	// The replicas' byte budget spent (every replica read): partial, not a
	// replica unread.
	lf.f.h.cfg.GateLogs = &GateLogSources{Opened: fileSource{dir: lf.dir, err: &gatelogs.Incomplete{Service: "group-gate", Listed: 2, OverBudget: true, Why: "budget"}}}
	lf.now = lf.now.Add(LiveCacheTTL)
	if v := lf.live(t); v.Apps.Incomplete || !v.Apps.Partial {
		t.Errorf("over budget: incomplete %v partial %v, want partial only", v.Apps.Incomplete, v.Apps.Partial)
	}
	// Both: each said.
	lf.f.h.cfg.GateLogs = &GateLogSources{Opened: fileSource{dir: lf.dir, err: &gatelogs.Incomplete{Service: "group-gate", Listed: 2, Unread: []string{"group-gate-1"}, OverBudget: true}}}
	lf.now = lf.now.Add(LiveCacheTTL)
	if v := lf.live(t); !v.Apps.Incomplete || !v.Apps.Partial {
		t.Errorf("both: incomplete %v partial %v", v.Apps.Incomplete, v.Apps.Partial)
	}
	lf.f.h.cfg.GateLogs = &GateLogSources{Opened: fileSource{dir: lf.dir, err: errIncompleteReplica}}
	lf.now = lf.now.Add(LiveCacheTTL)
	v = lf.live(t)
	found := false
	for _, a := range v.Apps.Rows {
		found = found || a.Instance == "grafana" && len(a.Opened) == 1
	}
	if !found {
		t.Errorf("the read replica's opens are gone: %+v", v.Apps.Rows)
	}
}
