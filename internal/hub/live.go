package hub

import (
	"context"
	"errors"
	"fmt"
	"log"
	"maps"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/signinhistory"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
	"github.com/portcullis/hub/internal/uiroute"
)

// The Live page (contract §11.13): what is happening now, from sources
// the Hub already reads — Keycloak's gateway sessions, per-client session
// counts and the last hour's sign-ins, group-gate's opened log, the usage
// sampler's network figures, the op records, the running impersonations,
// the VPN status and the AI access log. Each section carries its own
// error: a source that can't be read is never shown as empty.

// The Live page's windows and bounds.
const (
	// LiveActiveWindow: a gateway session used within it is "active now"
	// (oauth2-proxy refreshes at most once a minute of use; user ruling
	// 2026-12-18: 5 minutes, no setting).
	LiveActiveWindow = 5 * time.Minute
	// LiveOpenedWindow: the apps opened within it.
	LiveOpenedWindow = 15 * time.Minute
	// LiveSignInWindow: the sign-ins (and failed ops) listed.
	LiveSignInWindow = time.Hour
	// LiveAIWindow: the AI clients counted as active.
	LiveAIWindow = 15 * time.Minute
	// LiveCacheTTL: how long one shared read of Keycloak, the opened log
	// and the access log is reused (however many admins poll).
	LiveCacheTTL = 15 * time.Second
	// liveSignInsMax: the sign-ins listed (newest first).
	liveSignInsMax = 50
	// liveLoginRead: the LOGIN / LOGIN_ERROR events read to find them
	// (single-sign-on LOGINs into apps aren't listed and are paged past).
	liveLoginRead = 500
	// liveOpenedPerApp: the people listed per app.
	liveOpenedPerApp = 20
	// liveNamesMax: the user ids one read resolves; liveNamesCache the
	// cache's size before it is dropped; liveNamesTTL how long a cached
	// name (or a confirmed missing account) is reused, so a rename or a
	// deletion shows within it.
	liveNamesMax   = 100
	liveNamesCache = 4096
	liveNamesTTL   = 10 * time.Minute
	// liveAIRead: the access-log lines one read counts (more: a lower
	// bound, ai_incomplete).
	liveAIRead = 10000
	// liveReadWait bounds one shared read.
	liveReadWait = 20 * time.Second
	// LiveQuietBps: an app moving less (in + out, bytes/s) and opened by
	// nobody, with no native sign-in session, is "quiet".
	LiveQuietBps = 1024
)

// LiveKeycloak is what the Live page reads from Keycloak (main:
// *keycloak.Client).
type LiveKeycloak interface {
	ClientUserSessions(ctx context.Context, clientID string, max int) ([]keycloak.UserSession, bool, error)
	ClientSessionStats(ctx context.Context) ([]keycloak.ClientSessionStat, error)
	RealmLoginEvents(ctx context.Context, from, to time.Time, max int) ([]keycloak.Event, bool, error)
	RealmLoginErrors(ctx context.Context, from, to time.Time) ([]keycloak.Event, bool, error)
	RealmImpersonateEvents(ctx context.Context, from, to time.Time) ([]keycloak.Event, bool, error)
	UsernameByID(ctx context.Context, id string) (string, bool, error)
}

// LiveView is GET /api/live.
type LiveView struct {
	GeneratedAt    time.Time           `json:"generated_at"`
	People         LivePeople          `json:"people"`
	Impersonations []LiveImpersonation `json:"impersonations"`
	Apps           LiveApps            `json:"apps"`
	Ops            []LiveOp            `json:"ops"`
	FailedOps      []LiveOp            `json:"failed_ops"`
	SignIns        LiveSignIns         `json:"signins"`
	Extras         LiveExtras          `json:"extras"`
}

// LivePeople are the gateway sessions, one row per person (and one per
// administrator signed in as them). Total is Keycloak's count of the
// gateway's sessions (-1: unknown); Truncated: more than were read.
type LivePeople struct {
	Rows      []LivePerson `json:"rows"`
	Sessions  int          `json:"sessions"`
	Total     int          `json:"total"`
	Truncated bool         `json:"truncated"`
	Error     string       `json:"error,omitempty"`
	// MarksError: the impersonation starts couldn't be read, so no
	// session could be matched; every running impersonation marks its
	// person's rows instead (impersonated_by).
	MarksError string `json:"marks_error,omitempty"`
	// MarksPartial: more impersonation starts happened in the hour than
	// were read, so some sessions may not be matched (their person's rows
	// are marked through impersonated_by instead).
	MarksPartial bool `json:"marks_partial"`
}

// LivePerson is a person's gateway sessions. By: these sessions were
// started by that administrator signing in as the person (matched by the
// IMPERSONATE event's session). ImpersonatedBy: an administrator is
// signed in as the person but no session could be matched to it.
type LivePerson struct {
	User           string    `json:"user"`
	By             string    `json:"by"`
	ImpersonatedBy string    `json:"impersonated_by"`
	Sessions       int       `json:"sessions"`
	Started        time.Time `json:"started"`
	LastAccess     time.Time `json:"last_access"`
	Active         bool      `json:"active"`
}

// LiveImpersonation is a running impersonation.
type LiveImpersonation struct {
	ID      string    `json:"id"`
	Admin   string    `json:"admin"`
	Person  string    `json:"person"`
	Reason  string    `json:"reason"`
	Started time.Time `json:"started"`
	Until   time.Time `json:"until"`
}

// LiveApps are the enabled instances. Each source's failure is its own:
// OpenedError (the opened log), NetError (the usage sampler), OIDCError
// (Keycloak's session counts). Incomplete: a group-gate replica's opened
// log couldn't be read. Partial: the opened log is longer than one
// read's limit (a day file, or the replicas' byte budget), so the
// window's earliest opens may be missing.
type LiveApps struct {
	Rows        []LiveApp `json:"rows"`
	OpenedError string    `json:"opened_error,omitempty"`
	NetError    string    `json:"net_error,omitempty"`
	OIDCError   string    `json:"oidc_error,omitempty"`
	Incomplete  bool      `json:"incomplete"`
	Partial     bool      `json:"partial"`
}

// LiveApp is one enabled instance: who opened it in the last 15 minutes,
// its network in and out now (nil: not measured, NetWhy the reason) and
// its native sign-in sessions (nil: unknown).
type LiveApp struct {
	Instance    string       `json:"instance"`
	Name        string       `json:"name"`
	Opened      []LiveOpened `json:"opened"`
	NetRxBps    *float64     `json:"net_rx_bps"`
	NetTxBps    *float64     `json:"net_tx_bps"`
	NetPartial  bool         `json:"net_partial"`
	OIDCActive  *int         `json:"oidc_active"`
	OIDCOffline *int         `json:"oidc_offline"`
	Quiet       bool         `json:"quiet"`
}

// LiveOpened is a person's latest open of an app in the window (By: an
// administrator signed in as them opened it).
type LiveOpened struct {
	User string    `json:"user"`
	At   time.Time `json:"at"`
	By   string    `json:"by"`
}

// LiveOp is an operation record: running (Ops) or failed within the
// hour (FailedOps). Instance: the instance id of an instance's record.
// Step / Index / Total: its current step (1-based) of Total. At: when a
// running one started, when a failed one ended (the record's at).
type LiveOp struct {
	Key       string    `json:"key"`
	Instance  string    `json:"instance,omitempty"`
	Name      string    `json:"name,omitempty"`
	Op        string    `json:"op"`
	OpID      string    `json:"op_id"`
	Step      string    `json:"step"`
	Index     int       `json:"index"`
	Total     int       `json:"total"`
	At        time.Time `json:"at"`
	Actor     string    `json:"actor"`
	Stoppable bool      `json:"stoppable"`
	Stopping  bool      `json:"stopping"`
	Error     string    `json:"error,omitempty"`
	// TargetLabel: what it acts on, in words (an instance's name, "the
	// update batch", "shared folder <name>", "server <id>", …);
	// TargetKind: LiveTarget*; ActorLabel: Actor, else who started it
	// ("the maintenance window", "the doctor", "schedule"); Open: where it
	// lives in the Hub, a new-UI route labelled "Open" (liveOpLink; nil
	// for an instance's op — its progress panel opens — and an unknown
	// key).
	TargetLabel string        `json:"target_label"`
	TargetKind  string        `json:"target_kind"`
	ActorLabel  string        `json:"actor_label"`
	Open        *uiroute.Link `json:"open,omitempty"`
}

// A Live op's target kinds (LiveOp.TargetKind).
const (
	LiveTargetInstance = "instance"
	LiveTargetUpdates  = "updates"
	LiveTargetDoctor   = "doctor"
	LiveTargetMail     = "mail"
	LiveTargetUsage    = "usage"
	LiveTargetFolder   = "folder"
	LiveTargetServer   = "server"
	LiveTargetDomain   = "domain"
	LiveTargetOther    = "other"
)

// liveOpTarget is key's target words and kind (web/live.js's opTarget;
// a folder by its name, folders: the Hub's, nil = none known). name: an
// instance's display name ("" = its id).
func liveOpTarget(key, name string, folders map[string]state.Folder) (label, kind string) {
	switch {
	case templates.ValidID(key):
		if name == "" {
			name = key
		}
		return name, LiveTargetInstance
	case key == opKeyUpdates:
		return "the update batch", LiveTargetUpdates
	case key == opKeyDoctor:
		return "the doctor\u2019s scan", LiveTargetDoctor
	case key == opKeyMail:
		return "the mail provider", LiveTargetMail
	case key == opKeyUsage:
		return "storage", LiveTargetUsage
	case strings.HasPrefix(key, "_folder."):
		id := strings.TrimPrefix(key, "_folder.")
		if f, ok := folders[id]; ok && f.Name != "" {
			id = f.Name
		}
		return "shared folder " + id, LiveTargetFolder
	case strings.HasPrefix(key, serverOpPrefix):
		return "server " + strings.TrimPrefix(key, serverOpPrefix), LiveTargetServer
	case strings.HasPrefix(key, "_domain."):
		return "domain " + strings.TrimPrefix(key, "_domain."), LiveTargetDomain
	}
	return key, LiveTargetOther
}

// liveOpActor is who started the op (web/live.js's opActor).
func liveOpActor(key, actor string) string {
	switch {
	case actor != "":
		return actor
	case key == opKeyUpdates:
		return "the maintenance window"
	case key == opKeyDoctor:
		return "the doctor"
	}
	return "schedule"
}

// LiveSignIns are the last hour's sign-ins. Failures counts every
// LOGIN_ERROR of the hour (FailuresIncomplete: at least that many);
// UnknownFailures those for an account Keycloak doesn't know (their typed
// name is never shown); FailedIPs groups every failure by IP (user
// ruling 2026-12-18: IPs for failures only, never for a sign-in).
type LiveSignIns struct {
	Events             []LiveSignIn `json:"events"`
	Truncated          bool         `json:"truncated"`
	Failures           int          `json:"failures"`
	FailuresIncomplete bool         `json:"failures_incomplete"`
	UnknownFailures    int          `json:"unknown_failures"`
	FailedIPs          []LiveIP     `json:"failed_ips"`
	Error              string       `json:"error,omitempty"`
	FailuresError      string       `json:"failures_error,omitempty"`
}

// LiveSignIn is one sign-in, failure or impersonation start. User "" with
// Removed: Keycloak answered that it has no such account (404); with
// Unresolved: the name couldn't be looked up this time (a Keycloak
// error, the read's time limit, or past liveNamesMax lookups). The
// event's typed name is never shown in its place.
type LiveSignIn struct {
	At         time.Time `json:"at"`
	User       string    `json:"user"`
	Removed    bool      `json:"removed,omitempty"`
	Unresolved bool      `json:"unresolved,omitempty"`
	Kind       string    `json:"kind"`
	Methods    []string  `json:"methods"`
	Error      string    `json:"error"`
	By         string    `json:"by"`
}

// LiveIP is one IP's failed sign-ins in the hour.
type LiveIP struct {
	IP    string `json:"ip"`
	Count int    `json:"count"`
}

// LiveExtras are counts shown when their source exists (nil: none).
// AIIncomplete: AIActive is a lower bound (an mcp-gate replica couldn't
// be read, or more than liveAIRead requests were in the window).
type LiveExtras struct {
	VPNOnline    *int   `json:"vpn_online"`
	VPNError     string `json:"vpn_error,omitempty"`
	AIActive     *int   `json:"ai_active"`
	AIIncomplete bool   `json:"ai_incomplete"`
	AIError      string `json:"ai_error,omitempty"`
}

// liveName is a resolved Keycloak user id: its username, or removed (a
// confirmed 404), as of at.
type liveName struct {
	name    string
	removed bool
	at      time.Time
}

// liveState is the shared read's cache.
type liveState struct {
	mu    sync.Mutex
	kc    LiveKeycloak
	read  *liveRead
	reads singleflight.Group
	names map[string]liveName // Keycloak user id → username
	now   func() time.Time    // tests
}

// SetLiveKeycloak wires the Keycloak reads (nil: the Keycloak sections
// answer that Keycloak isn't configured).
func (h *Hub) SetLiveKeycloak(k LiveKeycloak) {
	h.live.mu.Lock()
	defer h.live.mu.Unlock()
	h.live.kc = k
	h.live.read = nil
}

func (h *Hub) liveNow() time.Time {
	h.live.mu.Lock()
	f := h.live.now
	h.live.mu.Unlock()
	if f != nil {
		return f().UTC()
	}
	return time.Now().UTC()
}

// liveRead is one shared read of the slow sources.
type liveRead struct {
	at time.Time

	sessions     []keycloak.UserSession
	sessionsMore bool
	sessionsErr  error

	stats    []keycloak.ClientSessionStat
	statsErr error

	logins     []keycloak.Event
	loginsMore bool
	loginsErr  error

	failures    []keycloak.Event
	failuresInc bool
	failuresErr error

	imps     []keycloak.Event
	impsMore bool
	impsErr  error

	names map[string]liveName // user id → name; absent = unresolved

	opened     []signinhistory.Opened
	openedInc  bool // a replica couldn't be read
	openedPart bool // past a read limit: the earliest may be missing
	openedErr  error
	openedOff  bool

	aiActive int
	aiInc    bool
	aiErr    error
	aiOff    bool
}

// errLiveNoKeycloak: the Keycloak reads aren't wired.
var errLiveNoKeycloak = errors.New("Keycloak isn't configured")

// liveShared is the cached read (younger than LiveCacheTTL), else a new
// one shared by every concurrent caller.
func (h *Hub) liveShared(ctx context.Context) (*liveRead, error) {
	now := h.liveNow()
	h.live.mu.Lock()
	if r := h.live.read; r != nil && now.Sub(r.at) < LiveCacheTTL && !now.Before(r.at) {
		h.live.mu.Unlock()
		return r, nil
	}
	h.live.mu.Unlock()
	ch := h.live.reads.DoChan("live", func() (v any, err error) {
		// singleflight re-panics in its own goroutine, out of net/http's
		// recover.
		defer func() {
			if p := recover(); p != nil {
				log.Printf("live: the shared read panicked: %v", p)
				v, err = nil, fmt.Errorf("the live read failed: %v", p)
			}
		}()
		// A read that ended while this caller queued is fresh enough.
		h.live.mu.Lock()
		if r := h.live.read; r != nil && now.Sub(r.at) < LiveCacheTTL && !now.Before(r.at) {
			h.live.mu.Unlock()
			return r, nil
		}
		h.live.mu.Unlock()
		r := h.liveReadOnce(ctx, now)
		h.live.mu.Lock()
		h.live.read = r
		h.live.mu.Unlock()
		return r, nil
	})
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return nil, res.Err
		}
		return res.Val.(*liveRead), nil
	}
}

// liveReadOnce reads every slow source once (it outlives one caller's
// cancel: another may wait on it; never liveReadWait).
func (h *Hub) liveReadOnce(ctx context.Context, now time.Time) *liveRead {
	c, cancel := context.WithTimeout(context.WithoutCancel(ctx), liveReadWait)
	defer cancel()
	r := &liveRead{at: now}
	h.live.mu.Lock()
	kc := h.live.kc
	h.live.mu.Unlock()
	var wg sync.WaitGroup
	if kc == nil {
		r.sessionsErr, r.statsErr, r.loginsErr, r.failuresErr, r.impsErr = errLiveNoKeycloak, errLiveNoKeycloak, errLiveNoKeycloak, errLiveNoKeycloak, errLiveNoKeycloak
	} else {
		hour := now.Add(-LiveSignInWindow)
		to := now.Add(time.Millisecond)
		wg.Add(5)
		go func() {
			defer wg.Done()
			r.sessions, r.sessionsMore, r.sessionsErr = kc.ClientUserSessions(c, keycloak.ForwardAuthClient, keycloak.UserSessionsMax)
		}()
		go func() { defer wg.Done(); r.stats, r.statsErr = kc.ClientSessionStats(c) }()
		go func() {
			defer wg.Done()
			r.logins, r.loginsMore, r.loginsErr = kc.RealmLoginEvents(c, hour, to, liveLoginRead)
		}()
		go func() { defer wg.Done(); r.failures, r.failuresInc, r.failuresErr = kc.RealmLoginErrors(c, hour, to) }()
		go func() {
			defer wg.Done()
			// An impersonation lasts at most 30 minutes: the hour covers
			// every running one's start.
			r.imps, r.impsMore, r.impsErr = kc.RealmImpersonateEvents(c, hour, to)
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		if !h.openedLogOn() {
			r.openedOff = true
			return
		}
		lines, bad, err := h.openedLog().Since(c, now.Add(-LiveOpenedWindow))
		if bad > 0 {
			log.Printf("live: %d opened-log line(s) skipped (unparsable)", bad)
		}
		var p *signinhistory.Partial
		var inc *signinhistory.Incomplete
		switch {
		case err == nil:
		case errors.As(err, &p):
			r.openedPart = true
		case errors.As(err, &inc):
			r.openedInc = true
			r.openedPart = inc.OverBudget
		default:
			r.openedErr = err
			lines = nil
		}
		r.opened = lines
	}()
	wg.Add(1)
	go func() {
		defer wg.Done()
		r.aiActive, r.aiInc, r.aiOff, r.aiErr = h.liveAIActive(now)
	}()
	wg.Wait()
	if kc != nil {
		r.names = h.liveNames(c, kc, r, now)
	}
	return r
}

// liveAIActive counts the AI clients (person, client) with a request in
// the last 15 minutes, from the access log's newest 4 MiB. incomplete:
// a lower bound (read from mcp-gate's replicas and one missed, or
// liveAIRead lines matched and more may have); off: no access log is
// configured.
func (h *Hub) liveAIActive(now time.Time) (n int, incomplete, off bool, err error) {
	if h.accessTail() == nil && h.cfg.MCPGateDataDir == "" {
		return 0, false, true, nil
	}
	since := now.Add(-LiveAIWindow)
	lines, inc, err := h.AccessLog(func(l AccessLine) bool { return !l.Time.Before(since) }, liveAIRead)
	if err != nil {
		return 0, false, false, err
	}
	seen := map[[2]string]bool{}
	for _, l := range lines {
		seen[[2]string{l.User, l.Client}] = true
	}
	return len(seen), inc || len(lines) >= liveAIRead, false, nil
}

// liveNames resolves the user ids of r's events: the sessions' own names
// first, then the cache (entries younger than liveNamesTTL), then
// Keycloak (at most liveNamesMax lookups a read). Only a confirmed 404 is
// removed; a lookup that fails, runs out of time or isn't made leaves the
// id out (unresolved), shown as such — never as the event's typed name.
func (h *Hub) liveNames(ctx context.Context, kc LiveKeycloak, r *liveRead, now time.Time) map[string]liveName {
	h.live.mu.Lock()
	if h.live.names == nil || len(h.live.names) > liveNamesCache {
		h.live.names = map[string]liveName{}
	}
	for id, n := range h.live.names {
		if age := now.Sub(n.at); age >= liveNamesTTL || age < 0 {
			delete(h.live.names, id)
		}
	}
	for _, s := range r.sessions {
		if s.UserID != "" && s.Username != "" {
			h.live.names[s.UserID] = liveName{name: s.Username, at: now}
		}
	}
	out := map[string]liveName{}
	var want []string
	for _, evs := range [][]keycloak.Event{r.logins, r.imps} {
		for _, ev := range evs {
			if ev.UserID == "" {
				continue
			}
			if n, ok := h.live.names[ev.UserID]; ok {
				out[ev.UserID] = n
			} else if !slices.Contains(want, ev.UserID) {
				want = append(want, ev.UserID)
			}
		}
	}
	h.live.mu.Unlock()
	for i, id := range want {
		if i == liveNamesMax || ctx.Err() != nil {
			break
		}
		name, found, err := kc.UsernameByID(ctx, id)
		if err != nil {
			continue
		}
		n := liveName{name: name, removed: !found, at: now}
		if found && name == "" {
			continue
		}
		out[id] = n
		h.live.mu.Lock()
		h.live.names[id] = n
		h.live.mu.Unlock()
	}
	return out
}

// liveInst is an installed instance as the page needs it.
type liveInst struct {
	id, name string
	enabled  bool
	hosts    []string
	clients  []string
}

// liveInstances are the enabled instances.
func (h *Hub) liveInstances() []liveInst {
	var out []liveInst
	for _, in := range h.liveInstalled() {
		if in.enabled {
			out = append(out, in)
		}
	}
	return out
}

// liveInstalled is every installed instance (the Apps page's: listed),
// sorted by id.
func (h *Hub) liveInstalled() []liveInst {
	h.mu.RLock()
	defer h.mu.RUnlock()
	var out []liveInst
	for i := range h.instances {
		t := &h.instances[i]
		if !h.installedLocked(t) {
			continue
		}
		in := liveInst{id: t.ID, name: instanceName(t), enabled: t.Enabled}
		for _, host := range t.Hosts {
			if host != "" {
				in.hosts = append(in.hosts, strings.ToLower(host))
			}
		}
		in.clients = append(in.clients, t.NamesFor(t.ID).Clients...)
		if e, ok := h.st.Instances[t.ID]; ok {
			for _, c := range e.KeycloakClients {
				if !slices.Contains(in.clients, c) {
					in.clients = append(in.clients, c)
				}
			}
		}
		out = append(out, in)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].id < out[j].id })
	return out
}

// Live is GET /api/live: every section, each with its own error.
func (h *Hub) Live(ctx context.Context) (*LiveView, error) {
	r, err := h.liveShared(ctx)
	if err != nil {
		return nil, err
	}
	now := h.liveNow()
	v := &LiveView{GeneratedAt: now}
	running := h.Impersonations().Running
	v.Impersonations = []LiveImpersonation{}
	for _, im := range running {
		v.Impersonations = append(v.Impersonations, LiveImpersonation{ID: im.ID, Admin: im.Admin, Person: im.Person, Reason: im.Reason, Started: im.Started, Until: im.Until})
	}
	v.People = livePeople(r, running, now)
	v.Apps = h.liveApps(r)
	v.Ops, v.FailedOps = h.liveOps(now)
	v.SignIns = liveSignIns(r)
	v.Extras = h.liveExtras(r, now)
	return v, nil
}

// livePeople groups the gateway sessions per (person, impersonating
// administrator): a session whose id an IMPERSONATE event names is the
// administrator's as the person, never the person's alone.
func livePeople(r *liveRead, running []ImpersonationView, now time.Time) LivePeople {
	p := LivePeople{Rows: []LivePerson{}, Total: -1}
	if r.sessionsErr != nil {
		p.Error = r.sessionsErr.Error()
		return p
	}
	impBySession := map[string]string{}
	if r.impsErr != nil {
		p.MarksError = r.impsErr.Error()
	} else {
		p.MarksPartial = r.impsMore
		for _, ev := range r.imps {
			if admin := signinhistory.ActOf(ev); ev.SessionID != "" && admin != "" {
				impBySession[ev.SessionID] = admin
			}
		}
	}
	type key struct{ user, by string }
	rows := map[key]*LivePerson{}
	matched := map[key]bool{}
	for _, s := range r.sessions {
		user := signinhistory.Clean(s.Username, 128)
		if user == "" {
			continue
		}
		k := key{user, impBySession[s.ID]}
		row := rows[k]
		if row == nil {
			row = &LivePerson{User: user, By: k.by}
			rows[k] = row
		}
		row.Sessions++
		p.Sessions++
		if row.Started.IsZero() || (!s.Start.IsZero() && s.Start.Before(row.Started)) {
			row.Started = s.Start
		}
		if s.LastAccess.After(row.LastAccess) {
			row.LastAccess = s.LastAccess
		}
		if k.by != "" {
			matched[k] = true
		}
	}
	// A running impersonation no session was matched to marks every row
	// of its person.
	for _, im := range running {
		if matched[key{im.Person, im.Admin}] {
			continue
		}
		for k, row := range rows {
			if k.user == im.Person && k.by == "" {
				row.ImpersonatedBy = im.Admin
			}
		}
	}
	for _, row := range rows {
		row.Active = !row.LastAccess.IsZero() && now.Sub(row.LastAccess) < LiveActiveWindow
		p.Rows = append(p.Rows, *row)
	}
	sort.Slice(p.Rows, func(i, j int) bool {
		a, b := p.Rows[i], p.Rows[j]
		if a.Active != b.Active {
			return a.Active
		}
		if !a.LastAccess.Equal(b.LastAccess) {
			return a.LastAccess.After(b.LastAccess)
		}
		if a.User != b.User {
			return a.User < b.User
		}
		return a.By < b.By
	})
	p.Truncated = r.sessionsMore
	if r.statsErr == nil {
		p.Total = 0
		for _, st := range r.stats {
			if st.ClientID == keycloak.ForwardAuthClient {
				p.Total = st.Active
			}
		}
		if p.Total < p.Sessions {
			p.Total = p.Sessions
		}
	} else if !p.Truncated {
		p.Total = p.Sessions
	}
	return p
}

// liveApps is every enabled instance with its opens, network and native
// sessions.
func (h *Hub) liveApps(r *liveRead) LiveApps {
	a := LiveApps{Rows: []LiveApp{}}
	insts := h.liveInstances()
	byHost := map[string]int{}
	for i, in := range insts {
		for _, host := range in.hosts {
			byHost[host] = i
		}
	}
	opened := make([][]LiveOpened, len(insts))
	switch {
	case r.openedOff:
		a.OpenedError = "the opened log isn't configured"
	case r.openedErr != nil:
		a.OpenedError = r.openedErr.Error()
	default:
		a.Incomplete, a.Partial = r.openedInc, r.openedPart
		type key struct{ user, by string }
		seen := make([]map[key]bool, len(insts))
		// Newest first: each person's (and administrator's) latest open.
		for _, ln := range r.opened {
			i, ok := byHost[ln.Host]
			if !ok {
				continue
			}
			if seen[i] == nil {
				seen[i] = map[key]bool{}
			}
			k := key{ln.User, ln.By}
			if seen[i][k] || len(opened[i]) >= liveOpenedPerApp {
				continue
			}
			seen[i][k] = true
			opened[i] = append(opened[i], LiveOpened{User: ln.User, At: ln.Time, By: ln.By})
		}
	}
	u := h.UsageOverview(UsageWindowLast)
	net := map[string]UsageGroup{}
	switch {
	case u.SampledAt == nil:
		a.NetError = "the usage sampler has no sample yet"
	case u.Stale:
		a.NetError = "the usage sampler's last sample is stale"
	default:
		for _, g := range u.Apps {
			net[g.Instance] = g
		}
	}
	oidc := map[string]keycloak.ClientSessionStat{}
	if r.statsErr != nil {
		a.OIDCError = r.statsErr.Error()
	} else {
		for _, st := range r.stats {
			oidc[st.ClientID] = st
		}
	}
	for i, in := range insts {
		row := LiveApp{Instance: in.id, Name: in.name, Opened: opened[i]}
		if row.Opened == nil {
			row.Opened = []LiveOpened{}
		}
		if g, ok := net[in.id]; ok {
			row.NetRxBps, row.NetTxBps, row.NetPartial = g.Totals.NetRxBps, g.Totals.NetTxBps, g.Partial
		}
		if r.statsErr == nil && len(in.clients) > 0 {
			act, off := 0, 0
			for _, c := range in.clients {
				act += oidc[c].Active
				off += oidc[c].Offline
			}
			row.OIDCActive, row.OIDCOffline = &act, &off
		}
		bps := 0.0
		if row.NetRxBps != nil {
			bps += *row.NetRxBps
		}
		if row.NetTxBps != nil {
			bps += *row.NetTxBps
		}
		row.Quiet = len(row.Opened) == 0 && bps < LiveQuietBps && (row.OIDCActive == nil || *row.OIDCActive == 0) && (row.OIDCOffline == nil || *row.OIDCOffline == 0)
		a.Rows = append(a.Rows, row)
	}
	return a
}

// liveOpLink is where a record's operation lives in the Hub, as a new-UI
// route labelled "Open" (nil for an instance's: its progress panel opens;
// and for an unknown key).
func liveOpLink(key string) *uiroute.Link {
	open := func(route string, params map[string]string) *uiroute.Link {
		return &uiroute.Link{Route: route, Params: params, Label: "Open"}
	}
	settings := func(section string) *uiroute.Link {
		return open("/settings/", map[string]string{"section": section})
	}
	switch {
	case templates.ValidID(key):
		return nil
	case key == opKeyUpdates:
		return open("/updates/", nil)
	case key == opKeyDoctor:
		return open("/doctor/", nil)
	case key == opKeyMail:
		return settings("mail")
	case key == opKeyUsage:
		return open("/usage/", map[string]string{"view": "storage"})
	case strings.HasPrefix(key, "_folder."):
		return settings("storage")
	case strings.HasPrefix(key, serverOpPrefix):
		return settings("servers")
	case strings.HasPrefix(key, "_domain."):
		return settings("network")
	}
	return nil
}

// liveOps are every running record (oldest first) and those that failed
// within the hour (newest first): Failed — a stopped one is no failure —
// and, for an instance's record, only while the instance is installed
// (a deleted instance's leftover record is not listed).
func (h *Hub) liveOps(now time.Time) (running, failed []LiveOp) {
	names := map[string]string{}
	for _, in := range h.liveInstalled() {
		names[in.id] = in.name
	}
	h.opsMu.Lock()
	recs := make(map[string]OpRecord, len(h.ops))
	for k, r := range h.ops {
		recs[k] = r
	}
	h.opsMu.Unlock()
	h.mu.RLock()
	folders := maps.Clone(h.st.Folders)
	h.mu.RUnlock()
	running, failed = []LiveOp{}, []LiveOp{}
	for k, r := range recs {
		_, installed := names[k]
		gone := templates.ValidID(k) && !installed
		failedRecently := r.Failed() && !r.At.IsZero() && now.Sub(r.At) < LiveSignInWindow && !gone
		if !r.Running && !failedRecently {
			continue
		}
		o := LiveOp{Key: k, Op: r.Op, OpID: r.OpID, At: r.At, Actor: r.Actor, Stoppable: r.Stoppable && r.Running, Stopping: r.Stopping, Open: liveOpLink(k), Total: len(r.Steps)}
		if templates.ValidID(k) {
			o.Instance = k
			o.Name = names[k]
		}
		o.TargetLabel, o.TargetKind = liveOpTarget(k, o.Name, folders)
		o.ActorLabel = liveOpActor(k, r.Actor)
		o.Index, o.Step = currentStep(r.Steps)
		if r.Running {
			running = append(running, o)
			continue
		}
		o.Error = r.Error
		failed = append(failed, o)
	}
	sort.Slice(running, func(i, j int) bool {
		if !running[i].At.Equal(running[j].At) {
			return running[i].At.Before(running[j].At)
		}
		return running[i].Key < running[j].Key
	})
	sort.Slice(failed, func(i, j int) bool {
		if !failed[i].At.Equal(failed[j].At) {
			return failed[i].At.After(failed[j].At)
		}
		return failed[i].Key < failed[j].Key
	})
	return running, failed
}

// currentStep is the running step (else the first waiting one, else the
// last), 1-based, and its label; 0 and "" with no steps.
func currentStep(steps []Step) (int, string) {
	for _, want := range []string{"running", "failed", "waiting"} {
		for i, s := range steps {
			if s.State == want {
				return i + 1, s.Label
			}
		}
	}
	if n := len(steps); n > 0 {
		return n, steps[n-1].Label
	}
	return 0, ""
}

// liveSignIns are the newest sign-ins, failures and impersonation starts
// of the hour, with the failures counted and grouped by IP. A failure for
// an account Keycloak doesn't know is only counted.
func liveSignIns(r *liveRead) LiveSignIns {
	s := LiveSignIns{Events: []LiveSignIn{}, FailedIPs: []LiveIP{}}
	if r.failuresErr != nil {
		s.FailuresError = r.failuresErr.Error()
	} else {
		s.Failures, s.FailuresIncomplete = len(r.failures), r.failuresInc
		ips := map[string]int{}
		for _, ev := range r.failures {
			if ev.UserID == "" {
				s.UnknownFailures++
			}
			if ip := signinhistory.IP(ev.IP); ip != "" {
				ips[ip]++
			}
		}
		for ip, n := range ips {
			s.FailedIPs = append(s.FailedIPs, LiveIP{IP: ip, Count: n})
		}
		sort.Slice(s.FailedIPs, func(i, j int) bool {
			if s.FailedIPs[i].Count != s.FailedIPs[j].Count {
				return s.FailedIPs[i].Count > s.FailedIPs[j].Count
			}
			return s.FailedIPs[i].IP < s.FailedIPs[j].IP
		})
	}
	if r.loginsErr != nil {
		s.Error = r.loginsErr.Error()
		return s
	}
	// name: the user's name, else removed (a confirmed 404) or
	// unresolved; never the event's typed name.
	name := func(in *LiveSignIn, id string) {
		n, ok := r.names[id]
		switch {
		case !ok:
			in.Unresolved = true
		case n.removed:
			in.Removed = true
		default:
			if in.User = signinhistory.Clean(n.name, 128); in.User == "" {
				in.Unresolved = true
			}
		}
	}
	var evs []LiveSignIn
	for _, ev := range r.logins {
		if ev.UserID == "" {
			continue // an unknown account: counted above, its typed name never shown
		}
		e, ok := signinhistory.FromEvent(ev, nil)
		if !ok {
			continue // single sign-on into an app: not a sign-in
		}
		in := LiveSignIn{At: e.Time, Kind: string(e.Kind), Methods: liveMethods(e), Error: e.Reason, By: signinhistory.ActOf(ev)}
		name(&in, ev.UserID)
		evs = append(evs, in)
	}
	if r.impsErr == nil {
		for _, ev := range r.imps {
			if ev.UserID == "" {
				continue
			}
			in := LiveSignIn{At: ev.Time.UTC(), Kind: string(signinhistory.KindImpersonation), Methods: []string{}, By: signinhistory.ActOf(ev)}
			name(&in, ev.UserID)
			evs = append(evs, in)
		}
	}
	sort.SliceStable(evs, func(i, j int) bool { return evs[i].At.After(evs[j].At) })
	s.Truncated = r.loginsMore || (r.impsErr == nil && r.impsMore) || len(evs) > liveSignInsMax
	if len(evs) > liveSignInsMax {
		evs = evs[:liveSignInsMax]
	}
	if evs != nil {
		s.Events = evs
	}
	return s
}

func liveMethods(e signinhistory.Entry) []string {
	out := make([]string, 0, len(e.Methods))
	for _, m := range e.Methods {
		out = append(out, string(m))
	}
	return out
}

// liveExtras: the VPN devices online (built-in VPN, a handshake within
// vpnOnlineWindow) and the AI clients active in 15 minutes, each when its
// source exists.
func (h *Hub) liveExtras(r *liveRead, now time.Time) LiveExtras {
	var x LiveExtras
	if h.vpnStatusOn() {
		st, err := h.wgStatus()
		if err != nil {
			x.VPNError = err.Error()
		} else if st.People != nil {
			n := 0
			for _, at := range st.Handshakes() {
				if now.Sub(at) < vpnOnlineWindow {
					n++
				}
			}
			x.VPNOnline = &n
		}
	}
	switch {
	case r.aiOff:
	case r.aiErr != nil:
		x.AIError = r.aiErr.Error()
	default:
		n := r.aiActive
		x.AIActive, x.AIIncomplete = &n, r.aiInc
	}
	return x
}
