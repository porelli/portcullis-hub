package httpapi

import (
	"strings"
	"testing"
)

// The database-upgrade API routes (moved from webui_dbupgrade_test.go at
// the cutover: they never read web/).

// TestDBUpgradeRoutes: administrators only, never on the people listener;
// the body is strict (no field skips the backup: 400); what the start
// refuses is answered before the fresh sign-in; a valid plan without a
// fresh sign-in is refused (403).
func TestDBUpgradeRoutes(t *testing.T) {
	e := newToolEnv(t, nil, nil)
	// Never installed: unknown (§11.12 "Installed instances only").
	if code, b := e.do(t, "root", "GET", "/api/instances/secretapp/db-upgrade", ""); code != 404 {
		t.Fatalf("preview of a never-installed app: %d %s", code, b)
	}
	if err := e.s.Hub.Enable("secretapp"); err != nil {
		t.Fatal(err)
	}
	if code, b := e.do(t, "root", "GET", "/api/instances/secretapp/db-upgrade", ""); code != 200 || !strings.Contains(b, `"plan_hash"`) || !strings.Contains(b, "no database of secretapp needs an upgrade") || !strings.Contains(b, `"fresh_auth"`) {
		t.Fatalf("preview: %d %s", code, b)
	}
	for _, user := range []string{"alice", "nobody", ""} {
		if code, _ := e.do(t, user, "GET", "/api/instances/secretapp/db-upgrade", ""); code != 403 {
			t.Errorf("%q preview: %d", user, code)
		}
		if code, _ := e.do(t, user, "POST", "/api/instances/secretapp/db-upgrade", `{"plan_hash":"x"}`); code != 403 {
			t.Errorf("%q start: %d", user, code)
		}
	}
	if resp, _ := doAs(t, e.ppl, "root", "GET", "/api/instances/secretapp/db-upgrade", ""); resp.StatusCode != 404 {
		t.Errorf("people listener: %d", resp.StatusCode)
	}
	if code, b := e.do(t, "root", "GET", "/api/instances/nosuch/db-upgrade", ""); code != 404 {
		t.Errorf("unknown: %d %s", code, b)
	}
	for _, body := range []string{`{"plan_hash":"x","skip_backup":true}`, `{"plan_hash":"x","backup":false}`, `{"plan_hash":"x","no_backup":true}`} {
		if code, b := e.do(t, "root", "POST", "/api/instances/secretapp/db-upgrade", body); code != 400 {
			t.Errorf("%s: %d %s", body, code, b)
		}
	}
	if code, b := e.do(t, "root", "POST", "/api/instances/secretapp/db-upgrade", `{"plan_hash":"x"}`); code != 409 || !strings.Contains(b, "the plan changed") {
		t.Errorf("stale plan: %d %s", code, b)
	}
}

// TestDBHoldReleaseRoute: administrators only, typed id, 409 when not held.
func TestDBHoldReleaseRoute(t *testing.T) {
	e := newToolEnv(t, nil, nil)
	if code, _ := e.do(t, "alice", "POST", "/api/instances/secretapp/db-hold/release", `{"confirm":"secretapp"}`); code != 403 {
		t.Errorf("non-admin: %d", code)
	}
	if code, b := e.do(t, "root", "POST", "/api/instances/secretapp/db-hold/release", `{"confirm":"x"}`); code != 400 {
		t.Errorf("wrong confirm: %d %s", code, b)
	}
	if code, b := e.do(t, "root", "POST", "/api/instances/secretapp/db-hold/release", `{"confirm":"secretapp"}`); code != 409 || !strings.Contains(b, "isn't held") {
		t.Errorf("not held: %d %s", code, b)
	}
}

// TestDBBatchRoutes: "Upgrade all databases" — administrators only, never
// on the people listener, a strict body (no field skips a backup or the
// data check), and what the start refuses (nothing to run) answered before
// the fresh sign-in.
func TestDBBatchRoutes(t *testing.T) {
	e := newToolEnv(t, nil, nil)
	if code, b := e.do(t, "root", "GET", "/api/updates/db-upgrades", ""); code != 200 || !strings.Contains(b, `"items":[]`) || !strings.Contains(b, `"fresh_auth"`) {
		t.Fatalf("preview: %d %s", code, b)
	}
	for _, user := range []string{"alice", "nobody", ""} {
		if code, _ := e.do(t, user, "GET", "/api/updates/db-upgrades", ""); code != 403 {
			t.Errorf("%q preview: %d", user, code)
		}
		if code, _ := e.do(t, user, "POST", "/api/updates/db-upgrades", `{"plan_hash":"x","typed":"y"}`); code != 403 {
			t.Errorf("%q start: %d", user, code)
		}
	}
	if resp, _ := doAs(t, e.ppl, "root", "GET", "/api/updates/db-upgrades", ""); resp.StatusCode != 404 {
		t.Errorf("people listener: %d", resp.StatusCode)
	}
	for _, body := range []string{`{"plan_hash":"x","skip_data_check":true}`, `{"plan_hash":"x","backup":"database"}`, `{"plan_hash":"x","kind":"major"}`} {
		if code, b := e.do(t, "root", "POST", "/api/updates/db-upgrades", body); code != 400 {
			t.Errorf("%s: %d %s", body, code, b)
		}
	}
	if code, b := e.do(t, "root", "POST", "/api/updates/db-upgrades", `{"plan_hash":"x","typed":"y"}`); code != 409 || !strings.Contains(b, "no database upgrade can run now") {
		t.Errorf("nothing to run: %d %s", code, b)
	}
}
