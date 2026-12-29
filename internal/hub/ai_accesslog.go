package hub

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/aigate"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/gatelogs"
	"github.com/portcullis/hub/internal/keycloak"
)

// The gate's access log (contract §15.8), a person's AI connections and
// Disconnect (§5.1 GET /api/me/ai, DELETE /api/me/ai/connections/{client};
// §8 "Disconnecting"; plan 4 Task 13b). The HTTP routes are Task 21's
// (httpapi/people.go, people listener only).

// AccessLogName is the gate's access log in HUB_MCP_GATE_DATA_DIR.
const AccessLogName = "access.jsonl"

// accessLogTail is how much of the end of the log is read (§15.8).
const accessLogTail = 4 << 20

// myAILines is how many of the caller's own lines MyAI returns.
const myAILines = 50

// AccessLine is one access-log line (§15.8; core's
// mcp-gate/src/accesslog/wire.rs wire form, keys in its order;
// TestAccessLogWireVectors runs its shared testdata/accesslog_wire.json).
type AccessLine struct {
	Time           time.Time `json:"time"`
	User           string    `json:"user"`
	Client         string    `json:"client"`
	Resource       string    `json:"resource"`
	Instance       string    `json:"instance"`
	Companion      string    `json:"companion"`
	Via            string    `json:"via"`
	Method         string    `json:"method"`
	Tool           string    `json:"tool"`
	ArgsSHA256     string    `json:"args_sha256"`
	Decision       string    `json:"decision"`
	UpstreamStatus int       `json:"upstream_status"`
	DurationMS     int64     `json:"duration_ms"`
	ConfirmationID string    `json:"confirmation_id,omitempty"`
	// After (§15.8, optional): "allow" only on a deny:write_timeout
	// written after its request's own allow line — the answer was cut off
	// because the client stopped reading; "" = the key is absent.
	After string `json:"after,omitempty"`
	// DecisionKind and DenyCode are the Hub's own (§15.8 "The Hub's
	// views of a line"), derived from Decision by decisionKindOf; never
	// read from the log (accessWire has neither key).
	DecisionKind string `json:"decision_kind"`
	DenyCode     string `json:"deny_code,omitempty"`
}

// Decision kinds (§15.8): what a client branches on instead of
// Decision's text. DecisionOther enables nothing.
const (
	DecisionAllow       = "allow"
	DecisionConfirm     = "confirm"
	DecisionDeny        = "deny"
	DecisionRateLimited = "rate_limited"
	DecisionOther       = "other"
)

// denyCodeRe is a deny reason as §15.8 fixes them: lowercase and _.
var denyCodeRe = regexp.MustCompile(`^[a-z_]{1,32}$`)

// decisionKindOf is a gate decision's kind and, for deny, its reason:
// allow and rate_limited themselves, confirm:<id> (id non-empty)
// confirm, deny:<reason> (^[a-z_]{1,32}$) deny with the reason; anything
// else other (fail closed).
func decisionKindOf(decision string) (kind, denyCode string) {
	switch decision {
	case DecisionAllow, DecisionRateLimited:
		return decision, ""
	}
	if id, ok := strings.CutPrefix(decision, "confirm:"); ok && id != "" {
		return DecisionConfirm, ""
	}
	if r, ok := strings.CutPrefix(decision, "deny:"); ok && denyCodeRe.MatchString(r) {
		return DecisionDeny, r
	}
	return DecisionOther, ""
}

// accessWire is the line as the gate writes it (time as RFC 3339 text).
type accessWire struct {
	Time           string `json:"time"`
	User           string `json:"user"`
	Client         string `json:"client"`
	Resource       string `json:"resource"`
	Instance       string `json:"instance"`
	Companion      string `json:"companion"`
	Via            string `json:"via"`
	Method         string `json:"method"`
	Tool           string `json:"tool"`
	ArgsSHA256     string `json:"args_sha256"`
	Decision       string `json:"decision"`
	UpstreamStatus int    `json:"upstream_status"`
	DurationMS     int64  `json:"duration_ms"`
	ConfirmationID string `json:"confirmation_id,omitempty"`
	// After: present only as "allow" on a deny:write_timeout line
	// (afterAllow); raw so that a null is refused, not read as absent.
	After json.RawMessage `json:"after,omitempty"`
}

// writeTimeoutDecision is the one decision that may carry after.
const writeTimeoutDecision = "deny:write_timeout"

// afterAllow checks a line's after key: absent, or exactly "allow" on a
// deny:write_timeout line; anything else refuses the line.
func afterAllow(raw json.RawMessage, decision string) (string, error) {
	if raw == nil {
		return "", nil
	}
	var s string
	if bytes.Equal(raw, []byte("null")) || json.Unmarshal(raw, &s) != nil || s != DecisionAllow {
		return "", errors.New(`after: only "allow"`)
	}
	if decision != writeTimeoutDecision {
		return "", errors.New("after: only on " + writeTimeoutDecision)
	}
	return s, nil
}

// parseAccessLine decodes one line as the gate's parse_line does
// (mcp-gate/src/accesslog/wire.rs, Go's ParseLine): strict (no
// unknown key, one document), time RFC 3339; the optional after only as
// afterAllow admits it.
func parseAccessLine(b []byte) (AccessLine, error) {
	var w accessWire
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&w); err != nil {
		return AccessLine{}, err
	}
	if dec.More() {
		return AccessLine{}, errors.New("trailing data")
	}
	t, err := time.Parse(time.RFC3339, w.Time)
	if err != nil {
		return AccessLine{}, err
	}
	after, err := afterAllow(w.After, w.Decision)
	if err != nil {
		return AccessLine{}, err
	}
	kind, deny := decisionKindOf(w.Decision)
	return AccessLine{Time: t.UTC(), User: w.User, Client: w.Client, Resource: w.Resource, Instance: w.Instance,
		Companion: w.Companion, Via: w.Via, Method: w.Method, Tool: w.Tool, ArgsSHA256: w.ArgsSHA256,
		Decision: w.Decision, UpstreamStatus: w.UpstreamStatus, DurationMS: w.DurationMS, ConfirmationID: w.ConfirmationID,
		After: after, DecisionKind: kind, DenyCode: deny}, nil
}

// errAccessLog is the generic answer when the log can't be read.
var errAccessLog = statusErr(http.StatusServiceUnavailable, "AI activity can't be read right now")

// AccessLog returns up to n lines of HUB_MCP_GATE_DATA_DIR/access.jsonl
// that filter accepts (nil = all), newest first. Only the last 4 MiB are
// read: a partial first line there and a torn last line (no newline yet:
// the gate is mid-write) are skipped, and so is any line that doesn't
// decode (counted in the log). No log yet = none; no data dir or an
// unreadable file = 503. incomplete: read from mcp-gate's replicas (HA),
// some lines may be missing (a replica unread, or still catching up):
// every view says so.
func (h *Hub) AccessLog(filter func(AccessLine) bool, n int) (lines []AccessLine, incomplete bool, err error) {
	if n <= 0 {
		return []AccessLine{}, false, nil
	}
	if t := h.accessTail(); t != nil {
		buf, incomplete, err := h.accessTailBytes(t)
		if err != nil {
			return nil, false, err
		}
		return accessLines(buf, filter, n), incomplete, nil
	}
	lines, err = h.accessLogFile(filter, n)
	return lines, false, err
}

// AccessLogBefore is AccessLog of the lines strictly older than before
// (zero: no bound) — GET /api/audit's older pages: up to n, newest first,
// incomplete and the errors as AccessLog's (the same newest 4 MiB).
func (h *Hub) AccessLogBefore(filter func(AccessLine) bool, n int, before time.Time) (lines []AccessLine, incomplete bool, err error) {
	if before.IsZero() {
		return h.AccessLog(filter, n)
	}
	return h.AccessLog(func(l AccessLine) bool {
		return l.Time.Before(before) && (filter == nil || filter(l))
	}, n)
}

// AccessLogUnavailable: err is AccessLog's "can't be read" (the 503 of
// errAccessLog), and why, for an administrator's view: "no gate data
// directory" when no access log is configured, else the generic answer
// (the detail is in the Hub's log).
func (h *Hub) AccessLogUnavailable(err error) (why string, ok bool) {
	if !errors.Is(err, errAccessLog) {
		return "", false
	}
	if h.accessTail() == nil && h.cfg.MCPGateDataDir == "" {
		return "no gate data directory", true
	}
	return errAccessLog.Error(), true
}

// accessLogFile is AccessLog from HUB_MCP_GATE_DATA_DIR/access.jsonl.
func (h *Hub) accessLogFile(filter func(AccessLine) bool, n int) ([]AccessLine, error) {
	out := []AccessLine{}
	if h.cfg.MCPGateDataDir == "" {
		return nil, errAccessLog
	}
	f, err := os.Open(filepath.Join(h.cfg.MCPGateDataDir, AccessLogName))
	if errors.Is(err, os.ErrNotExist) {
		return out, nil
	}
	if err != nil {
		log.Printf("ai: the access log: %v", err)
		return nil, errAccessLog
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		log.Printf("ai: the access log: %v", err)
		return nil, errAccessLog
	}
	off := int64(0)
	if st.Size() > accessLogTail {
		off = st.Size() - accessLogTail
	}
	buf, err := io.ReadAll(io.NewSectionReader(f, off, st.Size()-off))
	if err != nil {
		log.Printf("ai: the access log: %v", err)
		return nil, errAccessLog
	}
	if off > 0 {
		// The first line is a fragment unless the cut fell right after a
		// newline.
		var prev [1]byte
		if _, err := f.ReadAt(prev[:], off-1); err != nil || prev[0] != '\n' {
			i := bytes.IndexByte(buf, '\n')
			if i < 0 {
				return out, nil
			}
			buf = buf[i+1:]
		}
	}
	// A torn last line: everything after the last newline.
	if i := bytes.LastIndexByte(buf, '\n'); i >= 0 {
		buf = buf[:i+1]
	} else {
		buf = nil
	}
	return accessLines(buf, filter, n), nil
}

// AccessOlderNotLoaded: the access log is read from mcp-gate's replicas
// (HA) and a replica's first fill gave up on some older activity (a
// segment that couldn't be fetched): what is shown is the newer part.
// Permanent for that replica; not "incomplete".
func (h *Hub) AccessOlderNotLoaded() bool {
	t := h.accessTail()
	return t != nil && t.OlderNotLoaded()
}

// accessTailTimeout bounds one read of mcp-gate's replicas (HA).
const accessTailTimeout = 10 * time.Second

// accessTailBytes is the access log's tail from mcp-gate's replicas
// (HUB_GATE_LOG_SOURCES=http, contract §20.10): each replica's newest
// 4 MiB, merged by time. A replica that can't be read (or is still
// catching up) leaves the answer incomplete; when none was read and
// nothing is held the answer is the 503 of an unreadable file.
func (h *Hub) accessTailBytes(t *gatelogs.Tail) ([]byte, bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), accessTailTimeout)
	defer cancel()
	buf, err := t.Read(ctx)
	var inc *gatelogs.Incomplete
	switch {
	case err == nil:
		return buf, false, nil
	case errors.As(err, &inc) && (!inc.NoneRead() || len(buf) > 0):
		log.Printf("ai: the access log: %v (shown, marked incomplete)", err)
		return buf, true, nil
	default:
		log.Printf("ai: the access log: %v", err)
		return nil, false, errAccessLog
	}
}

// accessLines are buf's whole lines that filter accepts (nil = all),
// newest (last) first, at most n; lines that don't decode are skipped
// and counted in the log.
func accessLines(buf []byte, filter func(AccessLine) bool, n int) []AccessLine {
	out := []AccessLine{}
	lines := bytes.Split(bytes.TrimSuffix(buf, []byte("\n")), []byte("\n"))
	bad := 0
	for i := len(lines) - 1; i >= 0 && len(out) < n; i-- {
		if len(bytes.TrimSpace(lines[i])) == 0 {
			continue
		}
		l, err := parseAccessLine(lines[i])
		if err != nil {
			bad++
			continue
		}
		if filter == nil || filter(l) {
			out = append(out, l)
		}
	}
	if bad > 0 {
		log.Printf("ai: the access log: %d line(s) that don't decode skipped", bad)
	}
	return out
}

// ── connections ───────────────────────────────────────────

// AIConnector is the Keycloak side of a person's AI connections
// (keycloak.Client). The AIKeycloak wired with SetAIKeycloak provides it
// when it implements these (main's does); else MyAI / DisconnectAI
// answer 503 and the reconcile removes no connection.
type AIConnector interface {
	AIConnections(ctx context.Context, username string, clients []string) ([]keycloak.AIConnection, error)
	RevokeAIConnection(ctx context.Context, username, clientID string) error
}

func (h *Hub) aiConnector() AIConnector {
	c, _ := h.aiKeycloak().(AIConnector)
	return c
}

// revokeConnection deletes username's consent and offline sessions for
// client; a client Keycloak doesn't have (or that isn't an AI client
// there) holds no connection.
func revokeConnection(ctx context.Context, kc AIConnector, username, client string) error {
	err := kc.RevokeAIConnection(ctx, username, client)
	if errors.Is(err, keycloak.ErrClientNotFound) || errors.Is(err, keycloak.ErrNotAIClient) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("client %s: %w", client, err)
	}
	return nil
}

// MyAIConnection is one of the caller's AI connections (§5.1).
type MyAIConnection struct {
	Client      string     `json:"client"`
	Label       string     `json:"label"`
	ConsentedAt *time.Time `json:"consented_at"`
	LastUsedAt  *time.Time `json:"last_used_at"`
	ExpiresAt   *time.Time `json:"expires_at"`
}

// MyAIView is GET /api/me/ai: the caller's connections and their own last
// 50 access-log lines, newest first.
type MyAIView struct {
	Connections []MyAIConnection `json:"connections"`
	Activity    []AccessLine     `json:"activity"`
	// ActivityIncomplete: some of the activity may be missing (HA: a
	// gate replica couldn't be read, or is still being read back).
	ActivityIncomplete bool `json:"activity_incomplete"`
	// ActivityOlderNotLoaded: older activity isn't loaded (HA: a gate
	// replica's older access log couldn't be fetched; AccessOlderNotLoaded).
	ActivityOlderNotLoaded bool `json:"activity_older_not_loaded"`
}

// aiClientLabel is the Hub's name for an AI client.
func (h *Hub) aiClientLabel(id string) string {
	switch id {
	case keycloak.AIClientIDs.Claude:
		return "Claude"
	case keycloak.AIClientIDs.ClaudeCode:
		return "Claude Code"
	case keycloak.AIClientIDs.Generic:
		return "Other MCP clients"
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for i := range h.instances {
		t := &h.instances[i]
		if c := instanceAIClient(t); c != nil && c.ClientID == id {
			return instanceName(t)
		}
	}
	return id
}

// myUser is the caller's username as the people listener's identity
// gives it (X-Forwarded-User), lowercased; never an email. No name is 401;
// a name that isn't a username is 403 (a signed-in person, not a lost
// session: the UI reads an /api/ 401 as one, review #149).
func myUser(user string) (string, error) {
	u := strings.ToLower(strings.TrimSpace(user))
	if u == "" {
		return "", statusErr(http.StatusUnauthorized, "no signed-in user")
	}
	if !aigate.ValidUsername(u) {
		return "", statusErr(http.StatusForbidden, "not allowed: this account's username isn't a Portcullis username")
	}
	return u, nil
}

// MyAI is the caller's AI connections (every AI client they have a
// consent or an offline session for) and their own last 50 access-log
// lines. Only the caller's data; 503 when Keycloak or the log can't be
// read.
func (h *Hub) MyAI(ctx context.Context, user string) (*MyAIView, error) {
	u, err := myUser(user)
	if err != nil {
		return nil, err
	}
	kc := h.aiConnector()
	if kc == nil {
		return nil, statusErr(http.StatusServiceUnavailable, "AI connections can't be read right now")
	}
	conns, err := kc.AIConnections(ctx, u, h.aiClientIDs())
	if err != nil {
		log.Printf("ai: %s's AI connections: %v", u, err)
		return nil, statusErr(http.StatusServiceUnavailable, "AI connections can't be read right now")
	}
	activity, incomplete, err := h.AccessLog(func(l AccessLine) bool { return l.User == u }, myAILines)
	if err != nil {
		return nil, err
	}
	v := &MyAIView{Connections: []MyAIConnection{}, Activity: activity, ActivityIncomplete: incomplete,
		ActivityOlderNotLoaded: h.AccessOlderNotLoaded()}
	for _, c := range conns {
		v.Connections = append(v.Connections, MyAIConnection{Client: c.Client, Label: h.aiClientLabel(c.Client),
			ConsentedAt: c.Consented, LastUsedAt: c.LastUsed, ExpiresAt: c.Expires})
	}
	slices.SortFunc(v.Connections, func(a, b MyAIConnection) int { return strings.Compare(a.Client, b.Client) })
	return v, nil
}

// DisconnectAI revokes user's consent and offline sessions for the AI
// client client (§8): only one of the Hub's AI client ids (else 404);
// nothing there is fine. Audited ai.connection.revoke (target the user,
// detail the client). The whole call counts toward the people
// listener's per-caller refusal limit (§5.1 common rules, 429).
func (h *Hub) DisconnectAI(ctx context.Context, user, client string, actor directory.Actor) (err error) {
	u, err := myUser(user)
	if err != nil {
		return err
	}
	if !h.entryLimit.reserve(u, h.entryClock()) {
		return errEntryLimited
	}
	defer func() { h.entryLimit.release(u, h.entryClock(), isRefusal(err)) }()
	return h.disconnectAI(ctx, u, client, actor)
}

func (h *Hub) disconnectAI(ctx context.Context, u, client string, actor directory.Actor) error {
	if !slices.Contains(h.aiClientIDs(), client) {
		return statusErr(http.StatusNotFound, "no such AI client")
	}
	if err := actor.Check(); err != nil {
		return statusErr(http.StatusForbidden, "%v", err)
	}
	kc := h.aiConnector()
	if kc == nil {
		err := statusErr(http.StatusServiceUnavailable, "AI connections can't be changed right now")
		h.auditAI(actor, "ai.connection.revoke", u, client, err)
		return err
	}
	if err := revokeConnection(ctx, kc, u, client); err != nil {
		log.Printf("ai: disconnecting %s from %s: %v", u, client, err)
		h.auditAI(actor, "ai.connection.revoke", u, client, err)
		return statusErr(http.StatusServiceUnavailable, "AI connections can't be changed right now")
	}
	h.auditAI(actor, "ai.connection.revoke", u, client, nil)
	return nil
}
