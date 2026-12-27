package httpapi

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/gatelogs"
	"github.com/portcullis/hub/internal/hub"
)

// auditPageBase is the fixtures' first audit entry's time.
var auditPageBase = time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)

// seedAuditPage empties e's audit log and writes n entries, entry i at
// base+2i s with target "t<i>", every third (i%3 == 0) via AI.
func seedAuditPage(t *testing.T, e *mcpEnv, n int) {
	t.Helper()
	if err := os.Truncate(e.s.Directory.Audit.Path, 0); err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	for i := range n {
		en := directory.AuditEntry{Time: auditPageBase.Add(time.Duration(2*i) * time.Second), Actor: "root",
			Action: "group.add_member", Target: fmt.Sprintf("t%d", i), Result: "ok"}
		if i%3 == 0 {
			en.Via, en.Client = directory.ViaAI, mcpClient
		}
		if err := e.s.Directory.Audit.Append(en); err != nil {
			t.Fatal(err)
		}
	}
}

// auditAccessLines are n access-log lines, line i at base+(2i+1) s with
// tool "a<i>", oldest first.
func auditAccessLines(n int) []string {
	var out []string
	for i := range n {
		b, _ := json.Marshal(map[string]any{"time": auditPageBase.Add(time.Duration(2*i+1) * time.Second).Format(time.RFC3339),
			"user": "alice", "client": mcpClient, "resource": aiappResource, "instance": "aiapp", "companion": "tok",
			"via": "aggregate", "method": "tools/call", "tool": fmt.Sprintf("a%d", i), "args_sha256": strings.Repeat("a", 64),
			"decision": "allow", "upstream_status": 200, "duration_ms": 3})
		out = append(out, string(b))
	}
	return out
}

func writeAuditAccess(t *testing.T, gate string, lines []string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(gate, hub.AccessLogName), []byte(strings.Join(lines, "\n")+"\n"), 0o640); err != nil {
		t.Fatal(err)
	}
}

// incompleteAccessTail is an access log read from two mcp-gate replicas,
// the first serving lines, the second down: every read is incomplete.
func incompleteAccessTail(t *testing.T, lines []string) *gatelogs.Tail {
	t.Helper()
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Portcullis-Next", "c1")
		w.Header().Set("X-Portcullis-Truncated", "false")
		if r.URL.Query().Get("cursor") == "" {
			for _, l := range lines {
				w.Write([]byte(l + "\n"))
			}
		}
	}))
	t.Cleanup(up.Close)
	down := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Error(w, "busy", 503) }))
	t.Cleanup(down.Close)
	ports := map[string]string{"10.0.0.1": up.Listener.Addr().String(), "10.0.0.2": down.Listener.Addr().String()}
	client := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, network, a string) (net.Conn, error) {
		h, _, _ := net.SplitHostPort(a)
		return (&net.Dialer{}).DialContext(ctx, network, ports[h])
	}}}
	return &gatelogs.Tail{R: gatelogs.Replicas{Service: "mcp-gate", Port: gatelogs.MCPGatePort, Client: client,
		Lister: func(context.Context) ([]gatelogs.Replica, error) {
			return []gatelogs.Replica{{Name: "mcp-gate-0", Addr: "10.0.0.1"}, {Name: "mcp-gate-1", Addr: "10.0.0.2"}}, nil
		}}, Now: func() time.Time { return auditPageBase.Add(time.Hour) }}
}

// auditPageResp is GET /api/audit's answer as the test reads it.
type auditPageResp struct {
	Items []struct {
		Source string                `json:"source"`
		Time   time.Time             `json:"time"`
		Entry  *directory.AuditEntry `json:"entry"`
		Line   *hub.AccessLine       `json:"line"`
	} `json:"items"`
	Next       *string `json:"next"`
	Incomplete *bool   `json:"incomplete"`
	Access     *struct {
		State string `json:"state"`
		Why   string `json:"why"`
	} `json:"access"`
}

func getAuditPage(t *testing.T, e *mcpEnv, query string) auditPageResp {
	t.Helper()
	r, body := doAs(t, e.hub, "root", "GET", "/api/audit"+query, "")
	if r.StatusCode != 200 {
		t.Fatalf("GET /api/audit%s = %d %s", query, r.StatusCode, body)
	}
	if cc := r.Header.Get("Cache-Control"); cc != "no-store" {
		t.Errorf("Cache-Control = %q", cc)
	}
	var p auditPageResp
	if err := json.Unmarshal([]byte(body), &p); err != nil {
		t.Fatalf("%s: %v", body, err)
	}
	if p.Items == nil || p.Incomplete == nil {
		t.Fatalf("items or incomplete missing: %s", body)
	}
	return p
}

// allAuditPages follows next from the first page until it is absent:
// every item, in order, and the pages' sizes.
func allAuditPages(t *testing.T, e *mcpEnv, filter string) (items []string, sizes []int, last auditPageResp) {
	t.Helper()
	q := "?filter=" + filter
	for range 100 {
		p := getAuditPage(t, e, q)
		sizes = append(sizes, len(p.Items))
		var prev time.Time
		for i, it := range p.Items {
			if i > 0 && it.Time.After(prev) {
				t.Errorf("%s: not newest first at %d", q, i)
			}
			prev = it.Time
			switch {
			case it.Source == "audit" && it.Entry != nil && it.Line == nil:
				items = append(items, it.Entry.Target)
			case it.Source == "access" && it.Line != nil && it.Entry == nil:
				items = append(items, it.Line.Tool)
			default:
				t.Fatalf("item %+v", it)
			}
		}
		if p.Next == nil {
			return items, sizes, p
		}
		q = "?filter=" + filter + "&before=" + *p.Next
	}
	t.Fatal("next never absent")
	return
}

// TestAuditPage (contract §15.11 GET /api/audit): one page of at most
// 100 audit entries (and, with access, 100 access lines) merged newest
// first; next followed until absent covers every item exactly once, in
// order; filter ai only via AI; the access log's incomplete marker in the
// body; no gate data directory = 200 with the via-AI entries and access
// unavailable; a bad filter or cursor 400; admins only; Hub listener only.
func TestAuditPage(t *testing.T) {
	gate := t.TempDir()
	e := newMCPEnvOpts(t, mcpEnvOpts{cfg: func(c *hub.Config) { c.MCPGateDataDir = gate }})
	// 117 via AI: the access pages end inside the access lines once (the
	// audit list sets the cut) and inside the entries once (the lines do).
	const total = 350
	seedAuditPage(t, e, total)
	writeAuditAccess(t, gate, auditAccessLines(150))

	// all: 100, 100, 100, 50 — t349 down to t0, each once.
	got, sizes, last := allAuditPages(t, e, "all")
	if fmt.Sprint(sizes) != "[100 100 100 50]" {
		t.Errorf("all: pages %v", sizes)
	}
	var want []string
	for i := total - 1; i >= 0; i-- {
		want = append(want, fmt.Sprintf("t%d", i))
	}
	if strings.Join(got, " ") != strings.Join(want, " ") {
		t.Errorf("all = %v", got)
	}
	if last.Access != nil || *last.Incomplete {
		t.Errorf("all: access %+v incomplete %v", last.Access, *last.Incomplete)
	}
	// ai: only via AI (every third: 117 of them), 100 and 17.
	got, sizes, last = allAuditPages(t, e, "ai")
	want = nil
	for i := total - 1; i >= 0; i-- {
		if i%3 == 0 {
			want = append(want, fmt.Sprintf("t%d", i))
		}
	}
	if fmt.Sprint(sizes) != "[100 17]" || strings.Join(got, " ") != strings.Join(want, " ") || last.Access != nil {
		t.Errorf("ai: pages %v = %v", sizes, got)
	}
	p := getAuditPage(t, e, "?filter=ai")
	for _, it := range p.Items {
		if it.Source != "audit" || it.Entry == nil || it.Entry.Via != directory.ViaAI {
			t.Errorf("ai item %+v", it)
		}
	}
	// access: the via-AI entries and the access lines, merged by time
	// across pages (each page ends where both lists are still whole).
	// 300 lines: page 1's cut is the lines' oldest (a200, 401 s), so the
	// entries older than it wait; 150: the entries' oldest is.
	for _, nLines := range []int{300, 150} {
		writeAuditAccess(t, gate, auditAccessLines(nLines))
		got, sizes, _ = allAuditPages(t, e, "access")
		want = nil
		for s := 2*(total-1) + 1; s >= 0; s-- {
			switch {
			case s%2 == 0 && (s/2)%3 == 0:
				want = append(want, fmt.Sprintf("t%d", s/2))
			case s%2 == 1 && s/2 < nLines:
				want = append(want, fmt.Sprintf("a%d", s/2))
			}
		}
		if strings.Join(got, " ") != strings.Join(want, " ") {
			t.Errorf("%d lines: access = %v (pages %v), want %v", nLines, got, sizes, want)
		}
		if p := getAuditPage(t, e, "?filter=access"); nLines == 300 && (countSource(p, "access") != 100 || countSource(p, "audit") != 50) {
			// t348 … t201 (402 s and newer).
			t.Errorf("300 lines: page 1 = %d entries, %d lines, want 50 and 100", countSource(p, "audit"), countSource(p, "access"))
		}
	}
	p = getAuditPage(t, e, "?filter=access")
	if p.Access == nil || p.Access.State != "ok" || p.Access.Why != "" || *p.Incomplete {
		t.Errorf("access: %+v incomplete %v", p.Access, *p.Incomplete)
	}
	// Page 1 read 100 of each: the entries' oldest (t51, 102 s) is the
	// cut, so a50 (101 s) waits for page 2.
	if a, n := countSource(p, "audit"), countSource(p, "access"); a != 100 || n != 99 || p.Next == nil {
		t.Errorf("access page 1: %d entries, %d access lines, want 100 and 99", a, n)
	}
	// Page 2: the rest of both (t48…t0, a50…a0), nothing older.
	p = getAuditPage(t, e, "?filter=access&before="+*p.Next)
	if a, n := countSource(p, "audit"), countSource(p, "access"); a != 17 || n != 51 || p.Next != nil {
		t.Errorf("access page 2: %d entries, %d access lines (next %v), want 17 and 51", a, n, p.Next)
	}

	// Bad filters and cursors: 400.
	for _, q := range []string{"", "?filter=", "?filter=AI", "?filter=everything", "?via=ai",
		"?filter=all&before=", "?filter=all&before=!!", "?filter=all&before=" + b64("1"), "?filter=all&before=" + b64("1.2.3"),
		"?filter=all&before=" + b64("-1.0"), "?filter=all&before=" + b64("1.-5"), "?filter=all&before=" + b64("x.0"),
		"?filter=all&before=" + b64("+1.0"), "?filter=all&before=" + b64("01.0"), "?filter=all&before=" + b64("1.0") + "="} {
		mustDo(t, e.hub, "root", "GET", "/api/audit"+q, "", 400)
	}
	// A cursor past the file is its end.
	if p := getAuditPage(t, e, "?filter=all&before="+b64("99999999.0")); len(p.Items) != 100 || p.Items[0].Entry.Target != "t349" {
		t.Errorf("cursor past the end: %d items", len(p.Items))
	}
	checkAuditAdminOnly(t, e.instEnv, "/api/audit?filter=all")
	if r, _ := doAs(t, e.ppl, "root", "GET", "/api/audit?filter=all", ""); r.StatusCode != 404 {
		t.Errorf("people listener = %d, want 404", r.StatusCode)
	}

	// No gate data directory: 200, the via-AI entries, access unavailable.
	e2 := newMCPEnvOpts(t, mcpEnvOpts{cfg: func(c *hub.Config) { c.MCPGateDataDir = "" }})
	seedAuditPage(t, e2, 10)
	p = getAuditPage(t, e2, "?filter=access")
	if p.Access == nil || p.Access.State != "unavailable" || p.Access.Why != "no gate data directory" || p.Next != nil {
		t.Errorf("unavailable: %+v next %v", p.Access, p.Next)
	}
	if len(p.Items) != 4 || countSource(p, "audit") != 4 || p.Items[0].Entry.Target != "t9" {
		t.Errorf("unavailable items = %+v", p.Items)
	}

	// Read from mcp-gate's replicas, one down: incomplete in the body.
	e3 := newMCPEnvOpts(t, mcpEnvOpts{cfg: func(c *hub.Config) {
		c.MCPGateDataDir = ""
		c.GateLogs = &hub.GateLogSources{Access: incompleteAccessTail(t, auditAccessLines(5))}
	}})
	seedAuditPage(t, e3, 6)
	p = getAuditPage(t, e3, "?filter=access")
	if !*p.Incomplete || p.Access == nil || p.Access.State != "ok" || countSource(p, "access") != 5 || countSource(p, "audit") != 2 {
		t.Errorf("incomplete: %+v incomplete %v, %d items", p.Access, *p.Incomplete, len(p.Items))
	}
	if p = getAuditPage(t, e3, "?filter=all"); *p.Incomplete {
		t.Error("filter all marked incomplete")
	}
}

// walkItem is one item of a page walk: its name (an entry's target, a
// line's tool) and time.
type walkItem struct {
	name string
	at   time.Time
}

// walkAuditPages follows next from the first page of filter until it is
// absent, calling turn(i) before page i: every item and the pages' sizes.
func walkAuditPages(t *testing.T, e *mcpEnv, filter string, turn func(i int)) (items []walkItem, sizes []int) {
	t.Helper()
	q := "?filter=" + filter
	for i := range 100 {
		turn(i)
		p := getAuditPage(t, e, q)
		sizes = append(sizes, len(p.Items))
		for _, it := range p.Items {
			if it.Entry != nil {
				items = append(items, walkItem{it.Entry.Target, it.Time})
			} else {
				items = append(items, walkItem{it.Line.Tool, it.Time})
			}
		}
		if p.Next == nil {
			return items, sizes
		}
		q = "?filter=" + filter + "&before=" + *p.Next
	}
	t.Fatal("next never absent")
	return
}

// wantAuditItems: got is want (newest first, each once).
func wantAuditItems(t *testing.T, what string, got, want []walkItem, sizes []int) {
	t.Helper()
	name := func(items []walkItem) string {
		var s []string
		for _, it := range items {
			s = append(s, it.name)
		}
		return strings.Join(s, " ")
	}
	if name(got) != name(want) {
		t.Errorf("%s: pages %v = %v\nwant %v", what, sizes, name(got), name(want))
	}
}

// newestFirst sorts items newest first.
func newestFirst(items []walkItem) []walkItem {
	slices.SortStableFunc(items, func(a, b walkItem) int { return b.at.Compare(a.at) })
	return items
}

// writeAuditRaw replaces e's audit log with entries (one JSON line each).
func writeAuditRaw(t *testing.T, e *mcpEnv, entries []directory.AuditEntry) {
	t.Helper()
	var b []byte
	for _, en := range entries {
		j, err := json.Marshal(en)
		if err != nil {
			t.Fatal(err)
		}
		b = append(append(b, j...), '\n')
	}
	if err := os.WriteFile(e.s.Directory.Audit.Path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

// aiEntry is a via-AI audit entry named target at base+s seconds.
func aiEntry(target string, s int) directory.AuditEntry {
	return directory.AuditEntry{Time: auditPageBase.Add(time.Duration(s) * time.Second), Actor: "root",
		Action: "group.add_member", Target: target, Result: "ok", Via: directory.ViaAI, Client: mcpClient}
}

// accessItems are auditAccessLines(n)'s items (a<i> at 2i+1 s) for
// which keep says true.
func accessItems(n int, keep func(s int) bool) []walkItem {
	var out []walkItem
	for i := range n {
		if s := 2*i + 1; keep(s) {
			out = append(out, walkItem{fmt.Sprintf("a%d", i), auditPageBase.Add(time.Duration(s) * time.Second)})
		}
	}
	return out
}

// TestAuditPageCut (contract §15.11): the access pages stay in order
// when the audit part of a page ends for another reason than a full
// list — the 8 MiB scan reading no via-AI entry (the cut is the oldest
// line read), the audit running out before the access lines (cursor
// audit offset 0), and an access log that can't be read for some pages
// (the access bound is still the page's audit cut).
func TestAuditPageCut(t *testing.T) {
	gate := t.TempDir()
	e := newMCPEnvOpts(t, mcpEnvOpts{cfg: func(c *hub.Config) { c.MCPGateDataDir = gate }})
	always := func(int) {}

	// 10 via-AI entries at 200–218 s, then over 8 MiB of other entries
	// (400 s): page 1's scan reads none of the via-AI ones.
	var entries []directory.AuditEntry
	var want []walkItem
	for k := range 10 {
		en := aiEntry(fmt.Sprintf("ai%d", k), 200+2*k)
		entries = append(entries, en)
		want = append(want, walkItem{en.Target, en.Time})
	}
	pad := strings.Repeat("x", 1000)
	for range (directory.AuditScan + 1<<20) / 1100 {
		entries = append(entries, directory.AuditEntry{Time: auditPageBase.Add(400 * time.Second), Actor: "root",
			Action: "group.rule", Target: "f", Detail: pad, Result: "ok"})
	}
	writeAuditRaw(t, e, entries)
	if st, err := os.Stat(e.s.Directory.Audit.Path); err != nil || st.Size() <= directory.AuditScan {
		t.Fatalf("audit log %v %v, want over 8 MiB", st, err)
	}
	writeAuditAccess(t, gate, auditAccessLines(150))
	for _, filter := range []string{"access", "ai"} {
		got, sizes := walkAuditPages(t, e, filter, always)
		w := slices.Clone(want)
		if filter == "access" {
			w = append(w, accessItems(150, func(int) bool { return true })...)
		}
		wantAuditItems(t, "8 MiB without via AI, "+filter, got, newestFirst(w), sizes)
		if sizes[0] != 0 || len(sizes) < 2 {
			t.Errorf("%s: pages %v, want an empty first page with next", filter, sizes)
		}
	}

	// The same 10, then one entry longer than the scan: page 1 parses no
	// audit line (its time unknown), so every access line waits.
	writeAuditRaw(t, e, append(slices.Clone(entries[:10]), directory.AuditEntry{Time: auditPageBase.Add(400 * time.Second),
		Actor: "root", Action: "group.rule", Target: "f", Detail: strings.Repeat("x", directory.AuditScan+1<<20), Result: "ok"}))
	got, sizes := walkAuditPages(t, e, "access", always)
	wantAuditItems(t, "one line over 8 MiB", got, newestFirst(append(slices.Clone(want), accessItems(150, func(int) bool { return true })...)), sizes)
	if sizes[0] != 0 {
		t.Errorf("one line over 8 MiB: pages %v, want an empty first page", sizes)
	}

	// The audit runs out first: 10 via-AI entries (1000–1018 s), 250
	// older lines: 110, 100, 50, each once, in order.
	entries = nil
	want = nil
	for k := range 10 {
		en := aiEntry(fmt.Sprintf("ai%d", k), 1000+2*k)
		entries = append(entries, en)
		want = append(want, walkItem{en.Target, en.Time})
	}
	writeAuditRaw(t, e, entries)
	writeAuditAccess(t, gate, auditAccessLines(250))
	got, sizes = walkAuditPages(t, e, "access", always)
	wantAuditItems(t, "audit first", got, newestFirst(append(want, accessItems(250, func(int) bool { return true })...)), sizes)
	if fmt.Sprint(sizes) != "[110 100 50]" {
		t.Errorf("audit first: pages %v, want [110 100 50]", sizes)
	}

	// The access log can't be read for some pages (access.jsonl a
	// directory), then can again.
	logPath := filepath.Join(gate, hub.AccessLogName)
	readable := func(ok bool, lines []string) {
		if err := os.RemoveAll(logPath); err != nil {
			t.Fatal(err)
		}
		if !ok {
			if err := os.Mkdir(logPath, 0o700); err != nil {
				t.Fatal(err)
			}
			return
		}
		writeAuditAccess(t, gate, lines)
	}
	// seedAuditPage's via-AI entries: t<i> at 2i s, i%3 == 0.
	seeded := func(n int) []walkItem {
		var out []walkItem
		for i := 0; i < n; i += 3 {
			out = append(out, walkItem{fmt.Sprintf("t%d", i), auditPageBase.Add(time.Duration(2*i) * time.Second)})
		}
		return out
	}
	// Page 1 unreadable (t348 … t51, the oldest at 102 s), then readable:
	// the lines older than 102 s follow, merged.
	seedAuditPage(t, e, 350)
	lines := auditAccessLines(150)
	got, sizes = walkAuditPages(t, e, "access", func(i int) { readable(i > 0, lines) })
	w := append(seeded(350), accessItems(150, func(s int) bool { return s < 102 })...)
	wantAuditItems(t, "unreadable page 1", got, newestFirst(w), sizes)
	// Readable, unreadable, readable: page 2's bound is its audit cut
	// (no line was older than page 1's), so every item shows once.
	seedAuditPage(t, e, 1000)
	lines = auditAccessLines(300)
	got, sizes = walkAuditPages(t, e, "access", func(i int) { readable(i != 1, lines) })
	w = append(seeded(1000), accessItems(300, func(int) bool { return true })...)
	wantAuditItems(t, "unreadable page 2", got, newestFirst(w), sizes)
	// Unreadable until the audit is exhausted: no next, no lines.
	seedAuditPage(t, e, 10)
	got, sizes = walkAuditPages(t, e, "access", func(i int) { readable(false, nil) })
	wantAuditItems(t, "unreadable", got, newestFirst(seeded(10)), sizes)
}

func countSource(p auditPageResp, src string) int {
	n := 0
	for _, it := range p.Items {
		if it.Source == src {
			n++
		}
	}
	return n
}

func b64(s string) string { return base64.RawURLEncoding.EncodeToString([]byte(s)) }

// TestDirectoryAuditUnchanged: GET /api/directory/audit answers byte for
// byte as before GET /api/audit was added (the MCP audit tool and the
// person and group history read it): no query, ?via=ai and
// ?via=ai&include=access, headers included (X-Portcullis-Incomplete from replicas).
func TestDirectoryAuditUnchanged(t *testing.T) {
	gate := t.TempDir()
	e := newMCPEnvOpts(t, mcpEnvOpts{cfg: func(c *hub.Config) { c.MCPGateDataDir = gate }})
	seedAuditPage(t, e, 4)
	writeAuditAccess(t, gate, auditAccessLines(3))
	e2 := newMCPEnvOpts(t, mcpEnvOpts{cfg: func(c *hub.Config) {
		c.MCPGateDataDir = ""
		c.GateLogs = &hub.GateLogSources{Access: incompleteAccessTail(t, auditAccessLines(3))}
	}})
	seedAuditPage(t, e2, 4)
	for _, c := range []struct {
		e          *mcpEnv
		q          string
		incomplete string
		body       string
	}{
		{e, "", "", auditGoldenAll},
		{e, "?via=ai", "", auditGoldenAI},
		{e, "?via=ai&include=access", "", auditGoldenAccess},
		{e2, "?via=ai&include=access", "access", auditGoldenAccess},
	} {
		r, body := doAs(t, c.e.hub, "root", "GET", "/api/directory/audit"+c.q, "")
		if r.StatusCode != 200 || body != c.body {
			t.Errorf("%s = %d\n%s\nwant\n%s", c.q, r.StatusCode, body, c.body)
		}
		if got := r.Header.Get("X-Portcullis-Incomplete"); got != c.incomplete {
			t.Errorf("%s: X-Portcullis-Incomplete = %q, want %q", c.q, got, c.incomplete)
		}
		if r.Header.Get("Cache-Control") != "no-store" || r.Header.Get("Content-Type") != "application/json" {
			t.Errorf("%s: headers %v", c.q, r.Header)
		}
	}
}

// The answers before GET /api/audit (captured from the unchanged route), plus the
// parsed HistoryEntry fields (kind, group) that Plan 9b puts beside the old ones;
// each access line also carries the Hub's decision_kind since UI plan 9f (an
// added key, §15.8).
const (
	auditGoldenAll = `[{"time":"2026-12-01T10:00:06Z","actor":"root","action":"group.add_member","target":"t3","result":"ok","via":"ai","client":"portcullis-ai-claude","kind":"group.add_member","group":"t3"},{"time":"2026-12-01T10:00:04Z","actor":"root","action":"group.add_member","target":"t2","result":"ok","kind":"group.add_member","group":"t2"},{"time":"2026-12-01T10:00:02Z","actor":"root","action":"group.add_member","target":"t1","result":"ok","kind":"group.add_member","group":"t1"},{"time":"2026-12-01T10:00:00Z","actor":"root","action":"group.add_member","target":"t0","result":"ok","via":"ai","client":"portcullis-ai-claude","kind":"group.add_member","group":"t0"}]` + "\n"
	auditGoldenAI  = `[{"time":"2026-12-01T10:00:06Z","actor":"root","action":"group.add_member","target":"t3","result":"ok","via":"ai","client":"portcullis-ai-claude","kind":"group.add_member","group":"t3"},{"time":"2026-12-01T10:00:00Z","actor":"root","action":"group.add_member","target":"t0","result":"ok","via":"ai","client":"portcullis-ai-claude","kind":"group.add_member","group":"t0"}]` + "\n"
	// The access lines' args_sha256 is 64 "a"s.
	auditGoldenAccess = `[{"source":"audit","time":"2026-12-01T10:00:06Z","entry":{"time":"2026-12-01T10:00:06Z","actor":"root","action":"group.add_member","target":"t3","result":"ok","via":"ai","client":"portcullis-ai-claude"}},` +
		`{"source":"access","time":"2026-12-01T10:00:05Z","line":{"time":"2026-12-01T10:00:05Z","user":"alice","client":"portcullis-ai-claude","resource":"https://aiapp.example.org/mcp","instance":"aiapp","companion":"tok","via":"aggregate","method":"tools/call","tool":"a2","args_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","decision":"allow","upstream_status":200,"duration_ms":3,"decision_kind":"allow"}},` +
		`{"source":"access","time":"2026-12-01T10:00:03Z","line":{"time":"2026-12-01T10:00:03Z","user":"alice","client":"portcullis-ai-claude","resource":"https://aiapp.example.org/mcp","instance":"aiapp","companion":"tok","via":"aggregate","method":"tools/call","tool":"a1","args_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","decision":"allow","upstream_status":200,"duration_ms":3,"decision_kind":"allow"}},` +
		`{"source":"access","time":"2026-12-01T10:00:01Z","line":{"time":"2026-12-01T10:00:01Z","user":"alice","client":"portcullis-ai-claude","resource":"https://aiapp.example.org/mcp","instance":"aiapp","companion":"tok","via":"aggregate","method":"tools/call","tool":"a0","args_sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","decision":"allow","upstream_status":200,"duration_ms":3,"decision_kind":"allow"}},` +
		`{"source":"audit","time":"2026-12-01T10:00:00Z","entry":{"time":"2026-12-01T10:00:00Z","actor":"root","action":"group.add_member","target":"t0","result":"ok","via":"ai","client":"portcullis-ai-claude"}}]` + "\n"
)
