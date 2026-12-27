package hub

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/portcullis/hub/internal/gatelogs"
)

// TestAccessLogBefore (GET /api/audit's paging): the lines strictly
// older than before (zero: AccessLog's), newest first, at most n, the
// filter applied; incomplete carried from mcp-gate's replicas; the 503
// when nothing can be read, which AccessLogUnavailable names.
func TestAccessLogBefore(t *testing.T) {
	a := newInstAIFixture(t, nil)
	var lines []string
	for i := 0; i < 130; i++ {
		u := "alice"
		if i%2 == 1 {
			u = "bob"
		}
		lines = append(lines, accessLine(u, i))
	}
	writeAccessLog(t, a, lines, "")
	want, _, _ := a.h.AccessLog(nil, 50)
	if got, inc, err := a.h.AccessLogBefore(nil, 50, time.Time{}); err != nil || inc || !reflect.DeepEqual(got, want) {
		t.Fatalf("before zero = %d lines %v %v, want AccessLog's", len(got), inc, err)
	}
	all, _, _ := a.h.AccessLog(nil, 1000)
	// all[29] is t100: strictly older starts at t99.
	got, _, err := a.h.AccessLogBefore(nil, 10, all[29].Time)
	if err != nil || len(got) != 10 || got[0].Tool != "t99" || got[9].Tool != "t90" {
		t.Fatalf("before t100 = %+v %v", got, err)
	}
	got, _, _ = a.h.AccessLogBefore(func(l AccessLine) bool { return l.User == "alice" }, 3, all[29].Time)
	if len(got) != 3 || got[0].Tool != "t98" || got[2].Tool != "t94" {
		t.Errorf("alice before t100 = %+v", got)
	}
	if got, _, _ := a.h.AccessLogBefore(nil, 10, all[129].Time); len(got) != 0 {
		t.Errorf("before the oldest = %+v", got)
	}
	// No data directory: errAccessLog, named.
	dir := a.h.cfg.MCPGateDataDir
	a.h.cfg.MCPGateDataDir = ""
	_, _, err = a.h.AccessLogBefore(nil, 10, time.Time{})
	if why, ok := a.h.AccessLogUnavailable(err); !ok || why != "no gate data directory" {
		t.Errorf("no data dir = %v: %q %v", err, why, ok)
	}
	if _, ok := a.h.AccessLogUnavailable(errors.New("other")); ok {
		t.Error("another error read as the access log's")
	}
	if _, ok := a.h.AccessLogUnavailable(nil); ok {
		t.Error("no error read as the access log's")
	}
	a.h.cfg.MCPGateDataDir = dir

	// Replicas: one down = incomplete, carried; none read = unavailable.
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Portcullis-Next", "c1")
		w.Header().Set("X-Portcullis-Truncated", "false")
		if r.URL.Query().Get("cursor") == "" {
			for _, l := range lines {
				w.Write([]byte(l + "\n"))
			}
		}
	}))
	defer up.Close()
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "busy", 503) }))
	defer down.Close()
	tail := func(addrs map[string]string) *gatelogs.Tail {
		tr := &http.Transport{DialContext: func(ctx context.Context, network, ad string) (net.Conn, error) {
			h, _, _ := net.SplitHostPort(ad)
			return (&net.Dialer{}).DialContext(ctx, network, addrs[h])
		}}
		return &gatelogs.Tail{R: gatelogs.Replicas{Service: "mcp-gate", Port: gatelogs.MCPGatePort, Client: &http.Client{Transport: tr},
			Lister: func(context.Context) ([]gatelogs.Replica, error) {
				return []gatelogs.Replica{{Name: "mcp-gate-0", Addr: "10.0.0.1"}, {Name: "mcp-gate-1", Addr: "10.0.0.2"}}, nil
			}}, Now: func() time.Time { return time.Date(2026, 11, 5, 11, 0, 0, 0, time.UTC) }}
	}
	a.h.cfg.MCPGateDataDir = ""
	a.h.cfg.GateLogs = &GateLogSources{Access: tail(map[string]string{"10.0.0.1": up.Listener.Addr().String(), "10.0.0.2": down.Listener.Addr().String()})}
	got, inc, err := a.h.AccessLogBefore(nil, 10, all[29].Time)
	if err != nil || !inc || len(got) != 10 || got[0].Tool != "t99" {
		t.Errorf("one replica down = %d lines, incomplete %v, %v", len(got), inc, err)
	}
	a.h.cfg.GateLogs = &GateLogSources{Access: tail(map[string]string{"10.0.0.1": down.Listener.Addr().String(), "10.0.0.2": down.Listener.Addr().String()})}
	_, _, err = a.h.AccessLogBefore(nil, 10, time.Time{})
	if why, ok := a.h.AccessLogUnavailable(err); !ok || why != errAccessLog.Error() {
		t.Errorf("none readable = %v: %q %v", err, why, ok)
	}
}

// TestDecisionKindOf (§15.8 "The Hub's views of a line", UI plan 9f
// Task 1): each gate decision's kind and deny code, failing closed to
// other; parseAccessLine sets both and keeps decision byte for byte; a
// log line that itself carries decision_kind or deny_code is refused
// (the wire format is unchanged).
func TestDecisionKindOf(t *testing.T) {
	for _, c := range []struct{ decision, kind, deny string }{
		{"allow", "allow", ""},
		{"rate_limited", "rate_limited", ""},
		{"confirm:7Q2M-KDWX", "confirm", ""},
		{"confirm:", "other", ""},
		{"deny:read_only", "deny", "read_only"},
		{"deny:scope", "deny", "scope"},
		{"deny:" + strings.Repeat("a", 32), "deny", strings.Repeat("a", 32)},
		{"deny:" + strings.Repeat("a", 33), "other", ""},
		{"deny:", "other", ""},
		{"deny:Bad Reason", "other", ""},
		{"deny:<b>", "other", ""},
		{"deny", "other", ""},
		{"", "other", ""},
		{"quarantine", "other", ""},
		{"Allow", "other", ""},
		{"RATE_LIMITED", "other", ""},
		{" allow", "other", ""},
	} {
		if k, d := decisionKindOf(c.decision); k != c.kind || d != c.deny {
			t.Errorf("decisionKindOf(%q) = (%q, %q), want (%q, %q)", c.decision, k, d, c.kind, c.deny)
		}
		line := strings.Replace(accessLine("alice", 1), `"decision":"allow"`, `"decision":`+strconv.Quote(c.decision), 1)
		l, err := parseAccessLine([]byte(line))
		if err != nil {
			t.Fatalf("%q: %v", c.decision, err)
		}
		if l.Decision != c.decision || l.DecisionKind != c.kind || l.DenyCode != c.deny {
			t.Errorf("parseAccessLine(%q) = decision %q kind %q deny %q", c.decision, l.Decision, l.DecisionKind, l.DenyCode)
		}
	}
	for _, extra := range []string{`,"decision_kind":"allow"`, `,"deny_code":"scope"`} {
		line := strings.TrimSuffix(accessLine("alice", 1), "}") + extra + "}"
		if _, err := parseAccessLine([]byte(line)); err == nil {
			t.Errorf("a log line with %s was accepted", extra)
		}
	}
}

// wireBytes is a vector's bytes: text, or hex when they aren't UTF-8.
type wireBytes struct {
	Text *string `json:"text"`
	Hex  *string `json:"hex"`
}

func (b wireBytes) bytes(t *testing.T) []byte {
	t.Helper()
	switch {
	case b.Text != nil && b.Hex == nil:
		return []byte(*b.Text)
	case b.Hex != nil && b.Text == nil:
		out, err := hex.DecodeString(*b.Hex)
		if err != nil {
			t.Fatalf("vector hex: %v", err)
		}
		return out
	}
	t.Fatalf("vector bytes: exactly one of text and hex")
	return nil
}

// wireTime is a vector's time: unix seconds, nanoseconds, zone offset.
type wireTime struct {
	Unix   int64 `json:"unix"`
	Nsec   int   `json:"nsec"`
	Offset int   `json:"offset"`
}

// wireLine is a vector's line (the gate's Line; a null time is the log's
// clock in an encode case, the zero time in a parse case).
type wireLine struct {
	Time           *wireTime `json:"time"`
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
	ConfirmationID string    `json:"confirmation_id"`
}

// wireClean is the gate's field rule for a written line (core
// mcp-gate/src/accesslog/wire.rs `clean`): every secret replaced by
// [redacted], then clipped to 512 bytes, never inside a rune.
func wireClean(s string, secrets []string) string {
	for _, sec := range secrets {
		if sec != "" {
			s = strings.ReplaceAll(s, sec, "[redacted]")
		}
	}
	if len(s) <= 512 {
		return s
	}
	s = s[:512]
	for len(s) > 0 && !utf8.ValidString(s) {
		s = s[:len(s)-1]
	}
	return s
}

// TestAccessLogWireVectors: the Hub reads the gate's access log as the
// gate does, over the shared wire vectors (testdata/accesslog_wire.json,
// a byte copy of core's mcp-gate/tests/vectors/shared/accesslog_wire.json,
// compared by core's CI): parseAccessLine accepts exactly the inputs the
// gate's parser accepts and reads back the same line; every line the gate
// encodes is read, none dropped by accessLines, newest first, with its
// decision byte for byte and its kind.
func TestAccessLogWireVectors(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "accesslog_wire.json"))
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		About  string `json:"about"`
		Encode []struct {
			Line    wireLine `json:"line"`
			Secrets []string `json:"secrets"`
			NowNS   int64    `json:"now_ns"`
			Wire    string   `json:"wire"`
		} `json:"encode"`
		Parse []struct {
			Input wireBytes `json:"input"`
			OK    bool      `json:"ok"`
			Line  *wireLine `json:"line"`
		} `json:"parse"`
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		t.Fatalf("accesslog_wire.json: %v", err)
	}
	if len(v.Encode) == 0 || len(v.Parse) == 0 {
		t.Fatalf("accesslog_wire.json: %d encode, %d parse cases", len(v.Encode), len(v.Parse))
	}
	for i, c := range v.Parse {
		in := c.Input.bytes(t)
		l, err := parseAccessLine(in)
		if (err == nil) != c.OK {
			t.Errorf("parse[%d] %q: ok %v, the gate's %v (%v)", i, in, err == nil, c.OK, err)
			continue
		}
		if !c.OK {
			continue
		}
		if c.Line == nil {
			t.Fatalf("parse[%d]: an accepted case without its line", i)
		}
		w := *c.Line
		_, off := l.Time.Zone()
		if w.Time == nil {
			// The vector's null time is Go's zero time (0001-01-01T00:00:00Z).
			if !l.Time.IsZero() {
				t.Errorf("parse[%d] %q: time %v, the gate's zero time", i, in, l.Time)
			}
			w.Time = &wireTime{Unix: l.Time.Unix(), Nsec: l.Time.Nanosecond(), Offset: off}
		}
		got := AccessLine{Time: l.Time, User: l.User, Client: l.Client, Resource: l.Resource, Instance: l.Instance,
			Companion: l.Companion, Via: l.Via, Method: l.Method, Tool: l.Tool, ArgsSHA256: l.ArgsSHA256,
			Decision: l.Decision, UpstreamStatus: l.UpstreamStatus, DurationMS: l.DurationMS, ConfirmationID: l.ConfirmationID}
		want := AccessLine{Time: l.Time, User: w.User, Client: w.Client, Resource: w.Resource, Instance: w.Instance,
			Companion: w.Companion, Via: w.Via, Method: w.Method, Tool: w.Tool, ArgsSHA256: w.ArgsSHA256,
			Decision: w.Decision, UpstreamStatus: w.UpstreamStatus, DurationMS: w.DurationMS, ConfirmationID: w.ConfirmationID}
		if l.Time.Unix() != w.Time.Unix || l.Time.Nanosecond() != w.Time.Nsec || off != w.Time.Offset || got != want {
			t.Errorf("parse[%d] %q:\n got %+v (time %d.%09d %+d)\nwant %+v (time %d.%09d %+d)", i, in,
				got, l.Time.Unix(), l.Time.Nanosecond(), off, want, w.Time.Unix, w.Time.Nsec, w.Time.Offset)
		}
		if k, d := decisionKindOf(l.Decision); l.DecisionKind != k || l.DenyCode != d {
			t.Errorf("parse[%d]: kind %q deny %q, want %q %q", i, l.DecisionKind, l.DenyCode, k, d)
		}
	}
	var buf []byte
	var decisions []string
	for i, c := range v.Encode {
		if !strings.HasSuffix(c.Wire, "\n") || strings.Count(c.Wire, "\n") != 1 {
			t.Fatalf("encode[%d]: the wire isn't one line", i)
		}
		l, err := parseAccessLine([]byte(strings.TrimSuffix(c.Wire, "\n")))
		if err != nil {
			t.Errorf("encode[%d]: the Hub can't read the gate's line: %v\n%s", i, err, c.Wire)
			continue
		}
		// What the Hub must read back: the vector's line as the gate
		// writes it (the file's "about"): each string with the secrets
		// redacted, then clipped to 512 bytes on a rune boundary; the time
		// (null = now_ns) in UTC, whole seconds.
		w := c.Line
		at := time.Unix(0, c.NowNS)
		if w.Time != nil {
			at = time.Unix(w.Time.Unix, int64(w.Time.Nsec))
		}
		clean := func(s string) string { return wireClean(s, c.Secrets) }
		want := AccessLine{Time: at.UTC().Truncate(time.Second), User: clean(w.User), Client: clean(w.Client),
			Resource: clean(w.Resource), Instance: clean(w.Instance), Companion: clean(w.Companion), Via: clean(w.Via),
			Method: clean(w.Method), Tool: clean(w.Tool), ArgsSHA256: clean(w.ArgsSHA256), Decision: clean(w.Decision),
			UpstreamStatus: w.UpstreamStatus, DurationMS: w.DurationMS, ConfirmationID: clean(w.ConfirmationID)}
		want.DecisionKind, want.DenyCode = decisionKindOf(want.Decision)
		if !l.Time.Equal(want.Time) {
			t.Errorf("encode[%d]: time %v, want %v", i, l.Time, want.Time)
		}
		l.Time, want.Time = time.Time{}, time.Time{}
		if l != want {
			t.Errorf("encode[%d]:\n got %+v\nwant %+v", i, l, want)
		}
		buf = append(buf, c.Wire...)
		decisions = append(decisions, l.Decision)
	}
	got := accessLines(buf, nil, len(decisions)+1)
	if len(got) != len(decisions) {
		t.Fatalf("accessLines read %d of the gate's %d lines", len(got), len(decisions))
	}
	for i, l := range got {
		if want := decisions[len(decisions)-1-i]; l.Decision != want {
			t.Errorf("accessLines[%d] decision %q, want %q (newest first)", i, l.Decision, want)
		}
	}
}

// TestAccessLogGateDenyCodes: every deny reason the gate writes (core's
// mcp-gate/src, PORTING.md), including the Rust gate's new ones
// (cursor, write_timeout, result_budget, tools_cache), is a refusal with
// its code: the line is read, never dropped or turned into "other".
func TestAccessLogGateDenyCodes(t *testing.T) {
	codes := []string{"bad_arguments", "body_timeout", "busy", "client", "client_gone", "confirm_unavailable",
		"cursor", "declined", "elicitation", "hub_unavailable", "input", "internal", "method", "mint_pending",
		"never", "not_confirmable", "off", "pending", "population", "protocol", "refused", "result_budget",
		"roots", "sampling", "session", "timeout", "token", "too_large", "too_long", "too_many_inputs",
		"tools_cache", "unavailable", "unknown", "unloggable", "upstream", "url_elicitation", "write_timeout"}
	var lines []string
	for i, c := range codes {
		lines = append(lines, strings.Replace(accessLine("alice", i), `"decision":"allow"`, `"decision":"deny:`+c+`"`, 1))
	}
	got := accessLines([]byte(strings.Join(lines, "\n")+"\n"), nil, len(codes)+1)
	if len(got) != len(codes) {
		t.Fatalf("read %d of %d lines", len(got), len(codes))
	}
	for i, l := range got {
		c := codes[len(codes)-1-i]
		if l.Decision != "deny:"+c || l.DecisionKind != DecisionDeny || l.DenyCode != c {
			t.Errorf("deny:%s read as decision %q kind %q code %q", c, l.Decision, l.DecisionKind, l.DenyCode)
		}
	}
}

// TestAccessLogAfter (§15.8 after, main's ruling): the optional key
// after is read only as "allow" on a deny:write_timeout line, and
// surfaced as After; on any other decision, with any other value (null,
// "", another word, a number) the line is refused like any line with an
// invalid key; without it the line reads as before (After ""). Hub-local
// cases: the shared wire vectors gain the key with the gate's side.
func TestAccessLogAfter(t *testing.T) {
	line := func(decision, extra string) []byte {
		l := strings.Replace(accessLine("alice", 1), `"decision":"allow"`, `"decision":`+strconv.Quote(decision), 1)
		return []byte(strings.TrimSuffix(l, "}") + extra + "}")
	}
	for _, c := range []struct {
		decision, extra string
		ok              bool
		after           string
	}{
		{"deny:write_timeout", `,"after":"allow"`, true, "allow"},
		{"deny:write_timeout", `,"after":"\u0061llow"`, true, "allow"},
		{"deny:write_timeout", ``, true, ""},
		{"allow", ``, true, ""},
		{"deny:timeout", ``, true, ""},
		{"allow", `,"after":"allow"`, false, ""},
		{"deny:timeout", `,"after":"allow"`, false, ""},
		{"deny:write_timeout_x", `,"after":"allow"`, false, ""},
		{"confirm:7Q2M-KDWX", `,"after":"allow"`, false, ""},
		{"rate_limited", `,"after":"allow"`, false, ""},
		{"deny:write_timeout", `,"after":"deny"`, false, ""},
		{"deny:write_timeout", `,"after":"Allow"`, false, ""},
		{"deny:write_timeout", `,"after":""`, false, ""},
		{"deny:write_timeout", `,"after":null`, false, ""},
		{"deny:write_timeout", `,"after":1`, false, ""},
		{"deny:write_timeout", `,"after":["allow"]`, false, ""},
	} {
		l, err := parseAccessLine(line(c.decision, c.extra))
		if (err == nil) != c.ok {
			t.Errorf("%s%s: ok %v (%v), want %v", c.decision, c.extra, err == nil, err, c.ok)
			continue
		}
		if c.ok && (l.After != c.after || l.Decision != c.decision) {
			t.Errorf("%s%s: after %q decision %q, want %q", c.decision, c.extra, l.After, l.Decision, c.after)
		}
	}
	// Surfaced to the API: "after":"allow" in the line's JSON, absent
	// without it.
	l, _ := parseAccessLine(line("deny:write_timeout", `,"after":"allow"`))
	if b, _ := json.Marshal(l); !strings.Contains(string(b), `"after":"allow"`) {
		t.Errorf("the line's JSON lacks after: %s", b)
	}
	l, _ = parseAccessLine(line("deny:write_timeout", ``))
	if b, _ := json.Marshal(l); strings.Contains(string(b), `"after"`) {
		t.Errorf("a line without after has it in its JSON: %s", b)
	}
	// Through the reader: a refused line is skipped, the others kept.
	got := accessLines([]byte(string(line("deny:write_timeout", `,"after":"allow"`))+"\n"+
		string(line("allow", `,"after":"allow"`))+"\n"), nil, 10)
	if len(got) != 1 || got[0].After != "allow" {
		t.Errorf("accessLines = %+v", got)
	}
}

// TestAccessLogWriteTimeoutLines (the Rust gate's deny:write_timeout,
// core mcp-gate/PORTING.md B2), the lines as the gate writes them:
//   - a request whose answer couldn't be written has its own line (here
//     allow), then, once the 60 s write stall is over, an extra
//     deny:write_timeout built from the request's stored info (core
//     mcp-gate/src/server.rs `line`): user, client, resource, instance,
//     companion, tool and args_sha256 as in the own line, but
//     upstream_status 0 (only the Portcullis route stores a status) and
//     no confirmation_id. Both are read, each as
//     written: the allow stays an allow, the timeout is a refusal, and the
//     Live page's count of active AI clients (person, client) counts the
//     request once;
//   - a call cut before it left the gate has only deny:write_timeout,
//     without instance, companion or upstream status: it is read, shown as
//     the person's (MyAI), and matches no instance's activity;
//   - a call forwarded and then cut, its answer never back, has only
//     deny:write_timeout with its instance, companion and the response
//     head's status (core mcp-gate/src/bridge/forward.rs
//     write_timeout_after: here 200, a head came; 0 when none did): it is
//     that instance's activity.
func TestAccessLogWriteTimeoutLines(t *testing.T) {
	a := newInstAIFixture(t, nil)
	line := func(at, tool, instance, companion, decision string, status, ms int) string {
		return fmt.Sprintf(`{"time":"2026-11-05T%sZ","user":"alice","client":"portcullis-ai-claude","resource":"https://aiapp.example.com/mcp","instance":%q,"companion":%q,"via":"direct","method":"tools/call","tool":%q,"args_sha256":"%064d","decision":%q,"upstream_status":%d,"duration_ms":%d}`,
			at, instance, companion, tool, 0, decision, status, ms)
	}
	writeAccessLog(t, a, []string{
		accessLine("bob", 0), // 10:00:00
		line("10:00:01", "t1", "aiapp", "tok", "allow", 200, 1),
		line("10:00:30", "t3", "", "", "deny:write_timeout", 0, 60001),
		line("10:01:01", "t1", "aiapp", "tok", "deny:write_timeout", 0, 60012),
		line("10:01:40", "t4", "aiapp", "tok", "deny:write_timeout", 200, 60005),
	}, "")

	got, _, err := a.h.AccessLog(nil, 10)
	if err != nil || len(got) != 5 {
		t.Fatalf("AccessLog = %d lines %v", len(got), err)
	}
	if l := got[3]; l.Tool != "t1" || l.Decision != "allow" || l.DecisionKind != DecisionAllow || l.UpstreamStatus != 200 {
		t.Errorf("the request's own line = %+v, want its allow as written", l)
	}
	if l := got[1]; l.Tool != "t1" || l.Decision != "deny:write_timeout" || l.DecisionKind != DecisionDeny ||
		l.DenyCode != "write_timeout" || l.Instance != "aiapp" || l.Companion != "tok" || l.UpstreamStatus != 0 ||
		l.DurationMS != 60012 || l.Time.Sub(got[3].Time) < 60*time.Second {
		t.Errorf("the extra line = %+v, want deny:write_timeout as written, ≥ 60 s after the allow", l)
	}
	if l := got[2]; l.Tool != "t3" || l.DecisionKind != DecisionDeny || l.DenyCode != "write_timeout" ||
		l.Instance != "" || l.Companion != "" || l.UpstreamStatus != 0 {
		t.Errorf("the never-sent call's line = %+v", l)
	}
	if l := got[0]; l.Tool != "t4" || l.DecisionKind != DecisionDeny || l.DenyCode != "write_timeout" ||
		l.Instance != "aiapp" || l.Companion != "tok" || l.UpstreamStatus != 200 {
		t.Errorf("the forwarded-then-cut call's line = %+v", l)
	}

	// An instance's activity (aiActivity's filter): the forwarded-then-cut
	// call is aiapp's; the never-sent one never reached aiapp.
	inst, _, _ := a.h.AccessLog(func(l AccessLine) bool { return l.Instance == "aiapp" }, 10)
	if len(inst) != 4 || inst[0].Tool != "t4" || inst[1].Tool != "t1" || inst[1].Decision != "deny:write_timeout" ||
		inst[2].Decision != "allow" || inst[3].User != "bob" {
		t.Errorf("aiapp's activity = %+v", inst)
	}
	// The person's own activity: every one of alice's lines.
	v, err := a.h.MyAI(context.Background(), "alice")
	if err != nil || len(v.Activity) != 4 || v.Activity[0].Tool != "t4" || v.Activity[1].Tool != "t1" ||
		v.Activity[2].Tool != "t3" || v.Activity[3].Tool != "t1" {
		t.Fatalf("MyAI(alice) = %+v %v", v, err)
	}
	// Live: alice's and bob's client, the two lines of one request once.
	n, inc, off, err := a.h.liveAIActive(time.Date(2026, 11, 5, 10, 5, 0, 0, time.UTC))
	if err != nil || n != 2 || inc || off {
		t.Errorf("liveAIActive = %d incomplete %v off %v %v, want 2", n, inc, off, err)
	}
}
