package httpapi

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// TestBackupsTabRoutes: GET /api/backups/core and /api/backups/schedules
// are admin only, no-store on every answer (refusals too), absent from
// the people listener, and answer the documented shapes.
func TestBackupsTabRoutes(t *testing.T) {
	root := t.TempDir()
	e := newInstEnvAt(t, root)
	mustDo(t, e.hub, "root", "PUT", "/api/directory/permissions/invite", `{"group":"helpers"}`, 200)
	paths := []string{"/api/backups/core", "/api/backups/schedules"}
	for _, p := range paths {
		for _, user := range []string{"dana", "nobody", ""} {
			resp, b := doAs(t, e.hub, user, "GET", p, "")
			if resp.StatusCode != 403 || resp.Header.Get("Cache-Control") != "no-store" {
				t.Errorf("%q %s = %d %q (Cache-Control %q), want 403 no-store", user, p, resp.StatusCode, b, resp.Header.Get("Cache-Control"))
			}
		}
		if resp, _ := doAs(t, e.ppl, "root", "GET", p, ""); resp.StatusCode != 404 && resp.StatusCode != 405 {
			t.Errorf("people %s = %d, want 404", p, resp.StatusCode)
		}
	}

	// No textfile directory: source none, every key present.
	resp, b := doAs(t, e.hub, "root", "GET", "/api/backups/core", "")
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("core = %d %s", resp.StatusCode, b)
	}
	var v map[string]json.RawMessage
	if err := json.Unmarshal([]byte(b), &v); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"source", "local", "offsite", "destination", "config_reported", "next_run", "config_at", "error"} {
		if _, ok := v[k]; !ok {
			t.Errorf("no %s in %s", k, b)
		}
	}
	if string(v["source"]) != `"none"` || string(v["local"]) != "null" || string(v["destination"]) != "null" || string(v["error"]) != `""` {
		t.Errorf("no directory: %s", b)
	}

	// Core's files: the values.
	dir := filepath.Join(root, "project", "monitoring", "textfile")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	at := time.Now().Add(-time.Hour).Unix()
	body := fmt.Sprintf("portcullis_backup_last_success_timestamp_seconds{kind=\"local\"} %d\nportcullis_backup_duration_seconds{kind=\"local\"} 12\nportcullis_backup_size_bytes{kind=\"local\"} 2048\n", at)
	if err := os.WriteFile(filepath.Join(dir, "backup_local.prom"), []byte(body), 0644); err != nil {
		t.Fatal(err)
	}
	_, b = doAs(t, e.hub, "root", "GET", "/api/backups/core", "")
	var st struct {
		Source string `json:"source"`
		Local  *struct {
			LastSuccess time.Time `json:"last_success"`
			DurationS   *float64  `json:"duration_s"`
			Size        *int64    `json:"size"`
		} `json:"local"`
		Offsite        json.RawMessage `json:"offsite"`
		ConfigReported bool            `json:"config_reported"`
		Error          string          `json:"error"`
	}
	if err := json.Unmarshal([]byte(b), &st); err != nil {
		t.Fatal(err)
	}
	if st.Source != "textfile" || st.Local == nil || st.Local.LastSuccess.Unix() != at || *st.Local.DurationS != 12 || *st.Local.Size != 2048 || string(st.Offsite) != "null" || st.ConfigReported || st.Error != "" {
		t.Errorf("core = %s", b)
	}

	// Schedules: the primary, off by default, no next run.
	resp, b = doAs(t, e.hub, "root", "GET", "/api/backups/schedules", "")
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" || !strings.Contains(b, `"server":"primary"`) || !strings.Contains(b, `"schedule":{"mode":"off","hour":0,"weekday":0}`) || !strings.Contains(b, `"next_run":null`) {
		t.Errorf("schedules = %d %s", resp.StatusCode, b)
	}
}

// TestBackupsTabTools: the read twins are class R admin tools on their
// routes, and answer like them.
func TestBackupsTabTools(t *testing.T) {
	e := newToolEnv(t, nil, nil)
	want := map[string]string{"core_backup_status": "GET /api/backups/core", "backup_schedules": "GET /api/backups/schedules"}
	found := 0
	for _, tl := range e.s.tools(ScopeAdmin) {
		if twin, ok := want[tl.Name]; ok {
			found++
			if tl.Class != ClassRead || tl.Twin != twin {
				t.Errorf("%s: class %s twin %s", tl.Name, tl.Class, tl.Twin)
			}
		}
	}
	if found != len(want) {
		t.Errorf("found %d of %d tools", found, len(want))
	}
	if txt, isErr, _ := e.tool(t, "core_backup_status", map[string]any{}); isErr || !strings.Contains(txt, `"source"`) {
		t.Errorf("core_backup_status: %v %s", isErr, txt)
	}
	if txt, isErr, _ := e.tool(t, "backup_schedules", map[string]any{}); isErr || !strings.Contains(txt, `"primary"`) {
		t.Errorf("backup_schedules: %v %s", isErr, txt)
	}
}
