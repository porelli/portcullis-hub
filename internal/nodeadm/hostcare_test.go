package nodeadm

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
)

// hcServer answers every request with status and body, and records the
// method, path and body of each.
func hcServer(t *testing.T, status int, body string) (*Client, *[]string) {
	t.Helper()
	var got []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = append(got, r.Method+" "+r.URL.RequestURI()+" "+string(b))
		w.WriteHeader(status)
		io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)
	return &Client{BaseURL: srv.URL, HTTP: srv.Client()}, &got
}

const hcAnswerDoc = `{"v":1,"settings":{"v":1,"seq":7,"mode":"C","window":{"days":["sun"],"start":"03:00","minutes":120},"grace_days":14,"updates":"security","written_at":"2026-12-28T10:00:00Z","actor":"alice"},` +
	`"nodes":[{"node":"n1","enabled":true,"reported_at":"2026-12-28T11:59:00Z","status":{"any":"thing"},"zone":"Europe/Rome","last_off":null},` +
	`{"node":"n2","enabled":false,"reported_at":null,"status":null,"zone":null,"last_off":{"actor":"alice","at":"2026-12-27T12:00:00Z"}}],` +
	`"windows":[{"node":"n1","on_at":"2026-12-26T03:00:00Z","off_at":"2026-12-26T03:20:00Z","why":"window"},{"node":"n2","on_at":"2026-12-27T03:00:00Z","off_at":null,"why":"request"}]}`

// The GET answer decodes strictly; the node's raw report is kept as sent.
func TestHostCareGet(t *testing.T) {
	cl, got := hcServer(t, 200, hcAnswerDoc)
	a, err := cl.HostCare(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if (*got)[0] != "GET /v1/hostcare " {
		t.Fatalf("request %q", (*got)[0])
	}
	if a.Settings == nil || a.Settings.Seq != 7 || len(a.Nodes) != 2 || len(a.Windows) != 2 {
		t.Fatalf("answer %+v", a)
	}
	n1, n2 := a.Nodes[0], a.Nodes[1]
	if n1.Node != "n1" || !n1.Enabled || string(n1.Status) != `{"any":"thing"}` || *n1.Zone != "Europe/Rome" || n1.LastOff != nil ||
		!n1.ReportedAt.Equal(time.Date(2026, 12, 28, 11, 59, 0, 0, time.UTC)) {
		t.Fatalf("n1 %+v", n1)
	}
	if n2.Enabled || n2.Status != nil || n2.Zone != nil || n2.ReportedAt != nil || n2.LastOff.Actor != "alice" {
		t.Fatalf("n2 %+v", n2)
	}
	if w := a.Windows[1]; w.Node != "n2" || w.OffAt != nil || w.Why != "request" || w.OnAt == nil {
		t.Fatalf("window %+v", w)
	}
	cl, _ = hcServer(t, 200, strings.Replace(hcAnswerDoc, `"settings":{"v":1,"seq":7,`, `"settings":null,"x":{"v":1,"seq":7,`, 1))
	if _, err := cl.HostCare(context.Background()); err == nil {
		t.Fatal("an unknown key decoded")
	}
	for name, doc := range map[string]string{
		"null settings": strings.Replace(hcAnswerDoc, hcAnswerDoc[strings.Index(hcAnswerDoc, `{"v":1,"seq"`):strings.Index(hcAnswerDoc, `,"nodes"`)], `null`, 1),
	} {
		cl, _ := hcServer(t, 200, doc)
		if a, err := cl.HostCare(context.Background()); err != nil || a.Settings != nil {
			t.Errorf("%s: %+v %v", name, a.Settings, err)
		}
	}
	for name, doc := range map[string]string{
		"version 2":       strings.Replace(hcAnswerDoc, `{"v":1,"settings"`, `{"v":2,"settings"`, 1),
		"bad settings":    strings.Replace(hcAnswerDoc, `"mode":"C"`, `"mode":"D"`, 1),
		"bad why":         strings.Replace(hcAnswerDoc, `"why":"window"`, `"why":"admin"`, 1),
		"bad zone":        strings.Replace(hcAnswerDoc, `"Europe/Rome"`, `"Europe Rome"`, 1),
		"bad actor":       strings.Replace(hcAnswerDoc, `{"actor":"alice"`, `{"actor":"Alice <x>"`, 1),
		"missing windows": strings.Replace(hcAnswerDoc, `,"windows":[`, `,"w":[`, 1),
		"null nodes":      `{"v":1,"settings":null,"nodes":null,"windows":[]}`,
		"duplicate node":  `{"v":1,"settings":null,"nodes":[{"node":"n1","enabled":false,"reported_at":null,"status":null,"zone":null,"last_off":null},{"node":"n1","enabled":false,"reported_at":null,"status":null,"zone":null,"last_off":null}],"windows":[]}`,
	} {
		cl, _ := hcServer(t, 200, doc)
		if _, err := cl.HostCare(context.Background()); err == nil {
			t.Errorf("%s: decoded", name)
		}
	}
}

func TestHostCareWrites(t *testing.T) {
	now := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	set := hostcare.Settings{V: 1, Seq: 8, Mode: "A", Window: hostcare.Window{Days: []string{"sun"}, Start: "03:00", Minutes: 120},
		GraceDays: 14, Updates: "all", WrittenAt: now, Actor: "cli:pc"}
	req := hostcare.Request{V: 1, ID: "0123456789abcdef", Kind: "reboot_now", At: now, Actor: "alice"}
	ops := hostcare.RunningOps{V: 1, WrittenAt: now, Ops: []hostcare.Op{{OpID: "0123456789abcdef", Op: "backup", Key: "grafana", StartedAt: now}}}
	cl, got := hcServer(t, 204, "")
	ctx := context.Background()
	for _, err := range []error{
		cl.PutHostCareSettings(ctx, set), cl.HostCareOff(ctx, "n2", "alice"), cl.HostCareOff(ctx, "*", "cli:pc"),
		cl.HostCareRequest(ctx, "n2", req), cl.PutRunningOps(ctx, ops), cl.PutRunningOps(ctx, hostcare.RunningOps{V: 1, WrittenAt: now}),
	} {
		if err != nil {
			t.Fatal(err)
		}
	}
	want := []string{
		`PUT /v1/hostcare {"settings":{"v":1,"seq":8,"mode":"A","window":{"days":["sun"],"start":"03:00","minutes":120},"grace_days":14,"updates":"all","written_at":"2026-12-28T12:00:00Z","actor":"cli:pc"}}`,
		`POST /v1/hostcare/off {"node":"n2","actor":"alice"}`,
		`POST /v1/hostcare/off {"node":"*","actor":"cli:pc"}`,
		`POST /v1/hostcare/requests {"node":"n2","request":{"v":1,"id":"0123456789abcdef","kind":"reboot_now","at":"2026-12-28T12:00:00Z","actor":"alice"}}`,
		`PUT /v1/hostcare/running-ops {"v":1,"written_at":"2026-12-28T12:00:00Z","ops":[{"op_id":"0123456789abcdef","op":"backup","key":"grafana","started_at":"2026-12-28T12:00:00Z"}]}`,
		`PUT /v1/hostcare/running-ops {"v":1,"written_at":"2026-12-28T12:00:00Z","ops":[]}`,
	}
	if strings.Join(*got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("requests:\n%s\nwant:\n%s", strings.Join(*got, "\n"), strings.Join(want, "\n"))
	}
	// A document the readers refuse never leaves the Hub.
	*got = nil
	bad := set
	bad.Mode = "D"
	if err := cl.PutHostCareSettings(ctx, bad); err == nil || len(*got) != 0 {
		t.Fatalf("bad settings: %v %v", err, *got)
	}
}

// nodeadm's refusals of the host-care routes carry the sentinel the host
// care source branches on, and nodeadm's own text.
func TestHostCareRefusals(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)
	req := hostcare.Request{V: 1, ID: "0123456789abcdef", Kind: "reboot_now", At: now, Actor: "alice"}
	set := hostcare.Settings{V: 1, Seq: 8, Mode: "A", Window: hostcare.Window{Days: []string{"sun"}, Start: "03:00", Minutes: 120},
		GraceDays: 14, Updates: "all", WrittenAt: now, Actor: "alice"}
	for name, c := range map[string]struct {
		status int
		body   string
		call   func(*Client) error
		want   error
	}{
		"off":     {409, `{"error":"host care is off for n2","kind":"hostcare_off"}`, func(c *Client) error { return c.HostCareRequest(ctx, "n2", req) }, hostcare.ErrOff},
		"unknown": {404, `{"error":"unknown node n9","kind":"unknown_node"}`, func(c *Client) error { return c.HostCareOff(ctx, "n9", "alice") }, hostcare.ErrUnknownNode},
		"seq":     {409, `{"error":"settings: seq 8 is not newer than the stored seq 9","kind":"seq_not_newer"}`, func(c *Client) error { return c.PutHostCareSettings(ctx, set) }, hostcare.ErrSeqNotNewer},
	} {
		cl, _ := hcServer(t, c.status, c.body)
		err := c.call(cl)
		var ae *APIError
		if !errors.Is(err, c.want) || !errors.As(err, &ae) || ae.Status != c.status || !strings.Contains(err.Error(), ae.Text) {
			t.Errorf("%s: %v", name, err)
		}
	}
	cl, _ := hcServer(t, 400, `{"error":"bad actor","kind":"bad_actor"}`)
	if err := cl.HostCareOff(ctx, "n2", "x"); errors.Is(err, hostcare.ErrOff) || errors.Is(err, hostcare.ErrUnknownNode) || !IsKind(err, "bad_actor") {
		t.Errorf("other: %v", err)
	}
}
