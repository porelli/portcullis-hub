package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

// TestWebDatabaseCard: web/dbupgrade.js escapes every value of the Hub
// (service names, reasons, the typed line), offers the upgrade only when
// a service is upgradable, the database-only backup only when the preview
// offers it and the data-check skip only when it is skippable; it is
// wired into the instance page.
func TestWebDatabaseCard(t *testing.T) {
	out := nodeEval(t, `
global.window = { escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
`+webAsset(t, "dbupgrade.js")+`
const D = window.PortcullisDBUpgrade;
const card = D.section({ id: 'vik', databases: [{ service: '<b>db</b>', engine: 'postgres', data_major: 17, target_major: 18, status: 'pending', reason: '<i>upgrade</i>', upgradable: true }] });
const none = D.section({ id: 'vik', databases: [{ service: 'db', engine: 'postgres', data_major: 18, target_major: 18, status: 'current', upgradable: false }] });
const empty = D.section({ id: 'vik' });
const failed = D.section({ id: '<q>vik', databases: [{ service: 'db', engine: 'postgres', data_major: 17, target_major: 18, status: 'failed', reason: 'restore backup', upgradable: false }] });
const dlg = D.dialogHtml({ services: [{ service: '<u>db</u>', engine: 'postgres', from: 17, to: 18, helper: 'ghcr.io/x:17-to-18@sha256:1' }], typed: 'upgrade <s>vik</s>', backup_scopes: ['instance'], data_check_skippable: false, refusals: ['<x>busy</x>'], steps: [{ label: '<y>Back up</y>' }] });
const dlg2 = D.dialogHtml({ services: [], typed: 't', backup_scopes: ['instance', 'database'], data_check_skippable: true, refusals: [], steps: [] });
process.stdout.write(JSON.stringify({ card, none, empty, dlg, dlg2, failed }));
`)
	var got struct{ Card, None, Empty, Dlg, Dlg2, Failed string }
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	for _, s := range []string{got.Card, got.Dlg} {
		for _, bad := range []string{"<b>", "<i>", "<u>", "<s>", "<x>", "<y>"} {
			if strings.Contains(s, bad) {
				t.Errorf("unescaped %s in %s", bad, s)
			}
		}
	}
	if !strings.Contains(got.Card, "data-dbup-open") || strings.Contains(got.None, "data-dbup-open") || got.Empty != "" {
		t.Errorf("upgrade button: %q / %q / %q", got.Card, got.None, got.Empty)
	}
	if strings.Contains(got.Dlg, "data-dbup-backup") || strings.Contains(got.Dlg, "data-dbup-skip") || !strings.Contains(got.Dlg, "data-dbup-refusals") {
		t.Errorf("dialog offers what the preview doesn't: %s", got.Dlg)
	}
	if !strings.Contains(got.Dlg2, `value="database" data-dbup-backup`) || !strings.Contains(got.Dlg2, "data-dbup-skip") || !strings.Contains(got.Dlg, "can't be skipped") {
		t.Errorf("dialog 2: %s", got.Dlg2)
	}
	if !strings.Contains(got.Failed, "data-dbup-release") || strings.Contains(got.Failed, "<q>") || strings.Contains(got.Card, "data-dbup-release") {
		t.Errorf("release: %s", got.Failed)
	}
	if strings.Contains(webAsset(t, "dbupgrade.js"), "onclick=") {
		t.Error("an inline handler")
	}
	idx := webAsset(t, "index.html")
	for _, w := range []string{"/static/dbupgrade.js", "PortcullisDBUpgrade.section(inst)", "PortcullisDBUpgrade.wire(pane, inst"} {
		if !strings.Contains(idx, w) {
			t.Errorf("index.html lacks %q", w)
		}
	}
}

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
