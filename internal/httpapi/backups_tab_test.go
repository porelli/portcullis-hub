package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/state"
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

// TestListBackupsInCore: GET /api/backups and GET /api/instances/{id}/backups
// carry in_core on every entry.
func TestListBackupsInCore(t *testing.T) {
	root := t.TempDir()
	e := newInstEnvAt(t, root)

	// Create an instance and back it up to get a real archive
	e.runOp(t, "POST", "/api/instances", `{"id":"test-inst","template":"grafana","label":"Test"}`)
	e.runOp(t, "POST", "/api/instances/test-inst/backups", "")

	// GET /api/backups should list the archive with in_core
	resp, b := doAs(t, e.hub, "root", "GET", "/api/backups", "")
	if resp.StatusCode != 200 {
		t.Fatalf("GET /api/backups = %d %s", resp.StatusCode, b)
	}
	var list []map[string]any
	if err := json.Unmarshal([]byte(b), &list); err != nil {
		t.Fatal(err)
	}
	if len(list) == 0 {
		t.Fatal("list is empty after creating backup")
	}
	created := list[0]["created_at"].(string)

	// No textfile directory (source none): every entry is "unknown" on both routes.
	checkInCore(t, e, "unknown")

	// Core's runs (local and offsite) ended an hour before the archive was
	// made: it isn't in core yet. (A run after the archive would need a
	// last_success in the future, which the core status refuses; InCoreOf's
	// offsite and local answers are TestBackupInCore's.)
	at, err := time.Parse(time.RFC3339Nano, created)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "project", "monitoring", "textfile")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"local", "offsite"} {
		body := fmt.Sprintf("portcullis_backup_last_success_timestamp_seconds{kind=%q} %d\nportcullis_backup_duration_seconds{kind=%q} 60\nportcullis_backup_size_bytes{kind=%q} 2048\n", kind, at.Add(-time.Hour).Unix(), kind, kind)
		if err := os.WriteFile(filepath.Join(dir, "backup_"+kind+".prom"), []byte(body), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if _, b := doAs(t, e.hub, "root", "GET", "/api/backups/core", ""); !strings.Contains(b, `"source":"textfile"`) || !strings.Contains(b, `"error":""`) {
		t.Fatalf("core = %s", b)
	}
	checkInCore(t, e, "not_yet")
}

// checkInCore: GET /api/backups and GET /api/instances/test-inst/backups
// list at least one entry, each with in_core == want.
func checkInCore(t *testing.T, e *instEnv, want string) {
	t.Helper()
	for _, p := range []string{"/api/backups", "/api/instances/test-inst/backups"} {
		resp, b := doAs(t, e.hub, "root", "GET", p, "")
		if resp.StatusCode != 200 {
			t.Fatalf("GET %s = %d %s", p, resp.StatusCode, b)
		}
		var list []map[string]any
		if err := json.Unmarshal([]byte(b), &list); err != nil {
			t.Fatal(err)
		}
		if len(list) == 0 {
			t.Fatalf("GET %s: empty list", p)
		}
		for i, en := range list {
			if got, ok := en["in_core"].(string); !ok || got != want {
				t.Errorf("GET %s entry %d in_core = %v, want %q", p, i, en["in_core"], want)
			}
		}
	}
}

// TestNavCounts: GET /api/nav-counts answers with backups and doctor counts.
func TestNavCounts(t *testing.T) {
	root := t.TempDir()
	// One worker server that is unreachable with a daily schedule: its
	// next run is skipped (skipped_schedules 1).
	e := newInstEnvOpts(t, root, instEnvOpts{seed: func(st *state.AppState) {
		if st.Servers == nil {
			st.Servers = map[string]state.Server{}
		}
		st.Servers["nas"] = state.Server{Name: "NAS", State: "unreachable", Kind: "worker", BackupSchedule: state.BackupSchedule{Mode: "daily", Hour: 3}}
	}})
	// The doctor's DNS checks read the main domain's plan from a fake
	// domains service: missing address records (1 problem), a missing CAA,
	// a DS missing at the registrar and a dangling name (3 warnings).
	secret := strings.Repeat("d", 40)
	fake, fsrv := newFakeDomainsService(t, secret)
	sf := filepath.Join(t.TempDir(), "api-secret")
	if err := os.WriteFile(sf, []byte(secret+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	fake.plans = map[string]map[string]any{"": {"name": "example.org", "checked_at": "2026-11-13T09:12:44Z", "can_write": false,
		"items": []map[string]any{
			{"set": "address", "name": "example.org", "type": "A", "want": []string{"203.0.113.7"}, "live": []string{}, "status": "missing", "severity": "problem", "fix": "manual", "steps": []string{}},
			{"set": "caa", "name": "example.org", "type": "CAA", "want": []string{`0 issue "letsencrypt.org; validationmethods=dns-01"`}, "live": []string{}, "status": "missing", "severity": "warning", "fix": "manual", "steps": []string{}},
			{"set": "address", "name": "old.example.org", "type": "CNAME", "want": []string{}, "live": []string{"gone.example.net."}, "status": "foreign", "severity": "warning", "fix": "manual", "steps": []string{}},
		},
		"caa":    map[string]any{"issuer": "letsencrypt.org", "account_uri": "", "would_issue": true},
		"dnssec": map[string]any{"state": "ds_missing", "zone": "example.org", "provider_can_sign": false, "ds": []any{}, "steps": []string{}}}}
	e.s.Hub.SetDomainsAPI(domains.New(fsrv.URL, sf))

	// Build fixture: stale core backup
	dir := filepath.Join(root, "project", "monitoring", "textfile")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	// Offsite 48h ago (stale)
	offsiteAt := time.Now().Add(-48 * time.Hour).Unix()
	offBody := fmt.Sprintf("portcullis_backup_last_success_timestamp_seconds{kind=\"offsite\"} %d\nportcullis_backup_duration_seconds{kind=\"offsite\"} 300\nportcullis_backup_size_bytes{kind=\"offsite\"} 2048\n", offsiteAt)
	if err := os.WriteFile(filepath.Join(dir, "backup_offsite.prom"), []byte(offBody), 0644); err != nil {
		t.Fatal(err)
	}

	// The doctor fails to read (users & groups not connected: Hub.Doctor's
	// 503): doctor is null with doctor_error set; backups still answers.
	resp, b := doAs(t, e.hub, "root", "GET", "/api/nav-counts", "")
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("GET /api/nav-counts = %d %s (Cache-Control %q)", resp.StatusCode, b, resp.Header.Get("Cache-Control"))
	}
	b = navBackupItems(t, b, "core_backup", "schedule_skipped:nas")
	if want := `{"backups":{"core_stale":true,"core_overdue":false,"skipped_schedules":1,"items":"checked"},"doctor":null,"doctor_error":"Users \u0026 Groups is not available.",` + navSettingsNone + `}`; strings.TrimSpace(b) != want {
		t.Errorf("doctor failing: body\n%s\nwant\n%s", b, want)
	}

	// The doctor reads: 1 unmuted problem and 3 unmuted warnings.
	e.s.Hub.SetPeople(e.s.Directory)
	resp, b = doAs(t, e.hub, "root", "GET", "/api/nav-counts", "")
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("GET /api/nav-counts = %d %s (Cache-Control %q)", resp.StatusCode, b, resp.Header.Get("Cache-Control"))
	}
	b = navBackupItems(t, b, "core_backup", "schedule_skipped:nas")
	if want := `{"backups":{"core_stale":true,"core_overdue":false,"skipped_schedules":1,"items":"checked"},"doctor":{"problems":1,"warnings":3},` + navSettingsNone + `}`; strings.TrimSpace(b) != want {
		t.Errorf("body\n%s\nwant\n%s", b, want)
	}
	// The same counts as GET /api/doctor's.
	if rep := report(t, e); rep.Counts[doctor.Problem] != 1 || rep.Counts[doctor.Warning] != 3 {
		t.Errorf("doctor counts = %v", rep.Counts)
	}

	// A muted warning no longer counts.
	rep := report(t, e)
	caa := findingOf(rep, doctor.KindDNSCAAMissing)
	if caa == nil {
		t.Fatalf("no %s finding: %+v", doctor.KindDNSCAAMissing, rep.Findings)
	}
	mustDo(t, e.hub, "root", "POST", "/api/doctor/findings/"+caa.FP+"/mute", `{"reason":"known","token":"`+caa.Token+`"}`, 204)
	_, b = doAs(t, e.hub, "root", "GET", "/api/nav-counts", "")
	if !strings.Contains(b, `"doctor":{"problems":1,"warnings":2}`) {
		t.Errorf("after a mute: %s", b)
	}

	// The core status fails to read (a .prom that is a directory): its
	// flags are unknown (false), backups_error says why; the skipped
	// schedules still count.
	if err := os.Remove(filepath.Join(dir, "backup_offsite.prom")); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(dir, "backup_offsite.prom"), 0755); err != nil {
		t.Fatal(err)
	}
	_, b = doAs(t, e.hub, "root", "GET", "/api/nav-counts", "")
	b = navBackupItems(t, b, "schedule_skipped:nas")
	if !strings.Contains(b, `"backups":{"core_stale":false,"core_overdue":false,"skipped_schedules":1,"items":"checked"}`) || !strings.Contains(b, `"backups_error":"backup_offsite.prom isn't a regular file"`) {
		t.Errorf("core failing: %s", b)
	}

	// People listener answers 404 (not 405)
	resp, _ = doAs(t, e.ppl, "root", "GET", "/api/nav-counts", "")
	if resp.StatusCode != 404 {
		t.Errorf("people GET /api/nav-counts = %d, want 404", resp.StatusCode)
	}

	// Non-admin gets 403
	resp, b = doAs(t, e.hub, "dana", "GET", "/api/nav-counts", "")
	if resp.StatusCode != 403 {
		t.Errorf("dana GET /api/nav-counts = %d %s, want 403", resp.StatusCode, b)
	}
}

// navBackupItems checks body's backups.items have keys (in order), and
// answers body with them replaced by "checked" (their times move).
func navBackupItems(t *testing.T, body string, keys ...string) string {
	t.Helper()
	i := strings.Index(body, `"items":[`)
	j := strings.Index(body, `]},"doctor"`)
	if i < 0 || j < i {
		t.Fatalf("no backups items in %s", body)
	}
	var items []hub.AttentionItem
	if err := json.Unmarshal([]byte(body[i+len(`"items":`):j+1]), &items); err != nil {
		t.Fatalf("items %s: %v", body[i:j+1], err)
	}
	var got []string
	for _, it := range items {
		got = append(got, it.Key)
	}
	if !slices.Equal(got, keys) {
		t.Errorf("backups items %v, want %v", got, keys)
	}
	return body[:i] + `"items":"checked"` + body[j+1:]
}

// navSettingsNone is nav-counts' settings with nothing to show: all 8
// tabs, each {0, "", [], []}.
const navSettingsNone = `"settings":{"tabs":{"ai":{"count":0,"tone":"","reasons":[],"items":[]},"mail":{"count":0,"tone":"","reasons":[],"items":[]},"network":{"count":0,"tone":"","reasons":[],"items":[]},"servers":{"count":0,"tone":"","reasons":[],"items":[]},"signin":{"count":0,"tone":"","reasons":[],"items":[]},"sources":{"count":0,"tone":"","reasons":[],"items":[]},"ssh":{"count":0,"tone":"","reasons":[],"items":[]},"storage":{"count":0,"tone":"","reasons":[],"items":[]}},"count":0,"tone":""}`

// TestNavCountsSettings (Plan 7.0, part of TestNavCounts' contract):
// settings carries all 8 tabs from the Hub's last known state (a domain
// not ready, a void owed); a failing source of one tab gives that tab 0
// with nothing else in the answer changed.
func TestNavCountsSettings(t *testing.T) {
	root := t.TempDir()
	e := newInstEnvOpts(t, root, instEnvOpts{seed: func(st *state.AppState) {
		st.Domains = []state.KnownDomain{{Name: "team-b.example.org", Provider: "porkbun", State: "dns_pending"}}
		st.Mail.VoidOwed = &state.MailVoid{Reason: state.MailVoidWire, Since: time.Now()}
	}})
	get := func() (map[string]json.RawMessage, hub.SettingsAttention) {
		t.Helper()
		resp, b := doAs(t, e.hub, "root", "GET", "/api/nav-counts", "")
		if resp.StatusCode != 200 {
			t.Fatalf("GET /api/nav-counts = %d %s", resp.StatusCode, b)
		}
		var body map[string]json.RawMessage
		if err := json.Unmarshal([]byte(b), &body); err != nil {
			t.Fatal(err)
		}
		if _, ok := body["settings_error"]; ok {
			t.Errorf("settings_error = %s", body["settings_error"])
		}
		var a hub.SettingsAttention
		if err := json.Unmarshal(body["settings"], &a); err != nil {
			t.Fatalf("settings = %s: %v", body["settings"], err)
		}
		if len(a.Tabs) != 8 {
			t.Errorf("settings has %d tabs, want 8: %s", len(a.Tabs), body["settings"])
		}
		for _, k := range hub.SettingsSections {
			if _, ok := a.Tabs[k]; !ok {
				t.Errorf("settings lacks %q", k)
			}
		}
		return body, a
	}
	before, a := get()
	if g := a.Tabs["network"]; g.Count != 1 || g.Tone != "warn" || !slices.Equal(g.Reasons, []string{"1 domain needs attention"}) {
		t.Errorf("network = %+v", g)
	}
	if g := a.Tabs["mail"]; g.Count != 1 || g.Tone != "warn" || !slices.Equal(g.Reasons, []string{"a void of the mail passwords is owed"}) {
		t.Errorf("mail = %+v", g)
	}
	if a.Count != 2 || a.Tone != "warn" {
		t.Errorf("settings: count %d tone %q, want 2 warn", a.Count, a.Tone)
	}

	// The network tab's source fails: that tab is 0, the rest unchanged.
	e.s.Hub.FailSettingsTabForTest("network")
	t.Cleanup(func() { e.s.Hub.FailSettingsTabForTest("") })
	after, a2 := get()
	if g := a2.Tabs["network"]; g.Count != 0 || g.Tone != "" || g.Reasons == nil || len(g.Reasons) != 0 {
		t.Errorf("failing network = %+v", g)
	}
	for _, k := range hub.SettingsSections {
		if k != "network" && !reflect.DeepEqual(a2.Tabs[k], a.Tabs[k]) {
			t.Errorf("failing network changed %s: %+v, was %+v", k, a2.Tabs[k], a.Tabs[k])
		}
	}
	if a2.Count != 1 || a2.Tone != "warn" {
		t.Errorf("failing network: count %d tone %q, want 1 warn", a2.Count, a2.Tone)
	}
	for k, v := range before {
		if k != "settings" && string(after[k]) != string(v) {
			t.Errorf("failing network changed %s: %s, was %s", k, after[k], v)
		}
	}
	if len(after) != len(before) {
		t.Errorf("keys %d, were %d", len(after), len(before))
	}
}

// TestNavCountsDoctorErrorWords: doctor_error is one of two fixed
// sentences, never the error's own text (it may name paths or hosts);
// the raw error goes to the Hub's log only.
func TestNavCountsDoctorErrorWords(t *testing.T) {
	var logged bytes.Buffer
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	for _, c := range []struct {
		err  error
		want string
		log  bool
	}{
		{hub.ErrDoctorNoPeople, "Users & Groups is not available.", false},
		{fmt.Errorf("wrapped: %w", hub.ErrDoctorNoPeople), "Users & Groups is not available.", false},
		{&hub.StatusError{Status: 503, Err: errors.New("the container engine is not verified: /srv/secret-path")}, "The doctor couldn't run right now.", true},
		{errors.New("dial tcp 10.0.0.7:443: connection refused"), "The doctor couldn't run right now.", true},
	} {
		logged.Reset()
		if g := navDoctorError(c.err); g != c.want {
			t.Errorf("%v: %q, want %q", c.err, g, c.want)
		}
		if c.log && !strings.Contains(logged.String(), c.err.Error()) {
			t.Errorf("%v: not logged (%q)", c.err, logged.String())
		}
	}
}

// TestSessionTimeZone: GET /api/session includes time_zone.
func TestSessionTimeZone(t *testing.T) {
	cases := []struct {
		name string
		tz   string
		want string
	}{
		{"valid zone", "Europe/Rome", "Europe/Rome"},
		{"empty", "", "UTC"},
		{"invalid", "Not/AZone", "UTC"},
		{"posix colon", ":Europe/Rome", "Europe/Rome"},
		{"colon path", ":/etc/localtime", "UTC"},
		{"Local", "Local", "UTC"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newInstEnvOpts(t, t.TempDir(), instEnvOpts{cfg: func(c *hub.Config) { c.TimeZone = tc.tz }})

			// Test hub listener
			resp, b := doAs(t, e.hub, "root", "GET", "/api/session", "")
			if resp.StatusCode != 200 {
				t.Fatalf("hub GET /api/session = %d %s", resp.StatusCode, b)
			}
			var hubV struct {
				TimeZone string `json:"time_zone"`
			}
			if err := json.Unmarshal([]byte(b), &hubV); err != nil {
				t.Fatal(err)
			}
			if hubV.TimeZone != tc.want {
				t.Errorf("hub time_zone = %q, want %q", hubV.TimeZone, tc.want)
			}

			// Test people listener
			resp, b = doAs(t, e.ppl, "root", "GET", "/api/session", "")
			if resp.StatusCode != 200 {
				t.Fatalf("people GET /api/session = %d %s", resp.StatusCode, b)
			}
			var pplV struct {
				TimeZone string `json:"time_zone"`
			}
			if err := json.Unmarshal([]byte(b), &pplV); err != nil {
				t.Fatal(err)
			}
			if pplV.TimeZone != tc.want {
				t.Errorf("people time_zone = %q, want %q", pplV.TimeZone, tc.want)
			}
		})
	}
}
