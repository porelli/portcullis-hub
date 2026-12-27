package hub

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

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
