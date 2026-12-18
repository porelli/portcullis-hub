package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

// TestWebUpdatesCard: web/updates.js escapes every value of the Hub
// (services, images, reasons, advisories, failures), offers Update now
// only for an update that can run, Resume only for a paused one, and is
// wired into the instance page and Settings → Updates.
func TestWebUpdatesCard(t *testing.T) {
	out := nodeEval(t, `
global.window = { escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
`+webAsset(t, "updates.js")+`
const U = window.PortcullisUpdates;
const avail = U.cardHtml({ instance: 'vik', status: 'available', kind: 'minor', mode: 'auto_minor', automatic: true, reason: '<i>why</i>',
  current: { commit: 'abc<b>', images: {} }, target: { commit: 'def', images: {} },
  changes: [{ service: '<u>web</u>', change: 'minor', from: 'x:1.0<s>@sha256:1', to: 'x:1.1@sha256:2', advisories: ['CVE-<x>'] }],
  security: { advisories: ['CVE-<x>'], overdue: true } });
const cur = U.cardHtml({ instance: 'vik', status: 'current', mode: 'manual', current: { images: {} }, changes: [] });
const failed = U.cardHtml({ instance: 'vik', status: 'failed', kind: 'patch', mode: 'auto_minor', current: { images: {} }, changes: [], failed: { at: '2026-12-10T03:00:00Z', error: '<y>hook</y>', archive: 'vik/<z>.tar' } });
const fleet = U.fleetHtml({ instances: [{ instance: 'v<q>ik', status: 'available', kind: 'minor', mode: 'auto_minor', changes: [{ service: 'w<r>', from: 'x:1', to: 'x:2' }] }], batch: { running: true, op_id: 'ab<c>', steps: [{ label: '<l>', detail: '<d>' }, { key: 'instance:v<q>ik', label: 'Updating v<q>ik', state: 'running' }] } }, { window_start: '03:00', window_end: '05:00', security_days: 7 });
const lastBatch = U.fleetHtml({ instances: [
  { instance: 'a', status: 'current', mode: 'manual', changes: [] },
  { instance: 'b', status: 'available', kind: 'patch', mode: 'manual', changes: [] },
  { instance: 'mx', status: 'mail', mail_held: true, mode: 'manual', changes: [] },
  { instance: 'my', status: 'mail', mode: 'manual', changes: [] }],
  batch: { running: false, op_id: 'o', steps: [{ key: 'instance:a', state: 'done', detail: 'updated (patch)' }, { key: 'instance:b', state: 'done', detail: 'failed: <e>' }, { key: 'instance:gone', state: 'done', label: 'Updating gone', detail: 'updated (minor)' }] } },
  { window_start: '03:00', window_end: '05:00', security_days: 7 });
const quiet = U.fleetHtml({ instances: [{ instance: 'vik', status: 'current', mode: 'manual', changes: [] }] }, { window_start: '03:00', window_end: '05:00', security_days: 7 });
const SET = { window_start: '03:00', window_end: '05:00', security_days: 7 };
const now = U.fleetHtml({ instances: [{ instance: 'gr<f>', status: 'available', kind: 'minor', mode: 'auto_minor', automatic: true, changes: [],
  updating: { op_id: 'x', step: 'Downloading <the> new images', index: 2, total: 8, started_at: '2026-12-12T10:00:00Z', step_at: '2026-12-12T10:01:00Z',
    steps: [{ key: 'preflight', label: 'Checking', state: 'done', detail: 'minor <update>' }, { key: 'pull', label: 'Downloading', state: 'running' }, { key: 'backup', label: 'Backing up', state: 'waiting' }] } },
  { instance: 'ok1', status: 'current', mode: 'manual', changes: [] }] }, SET);
const allCurrent = U.fleetHtml({ instances: [{ instance: 'ok1', status: 'current', mode: 'auto_all', changes: [] }] }, SET);
const withMajor = U.fleetHtml({ instances: [{ instance: 'im<m>', status: 'available', kind: 'major', mode: 'auto_minor', changes: [] }, { instance: 'pz', status: 'available', kind: 'major', mode: 'manual', changes: [], failed: { at: 'x' } }] }, SET);
const badges = JSON.stringify(U.badgeCounts({ instances: [
  { status: 'available', kind: 'patch' }, { status: 'available', kind: 'minor' }, { status: 'available', kind: 'major' }, { status: 'database', kind: 'major' },
  { status: 'failed', kind: 'minor' }, { status: 'mail', mail_held: true }, { status: 'mail' }, { status: 'current' }],
  databases: [{ state: 'pending' }, { state: 'held' }, { state: 'kept' }] }));
// Only database upgrades waiting (test server 2026-12-17: oxicloud and
// vikunja on PG 18, no app update): the major badge shows them.
const bEls = {};
const fakeTab = { querySelector: sel => (bEls[sel] = bEls[sel] || { textContent: '', hidden: true, title: '' }) };
U.setBadges(fakeTab, { instances: [{ status: 'current' }], databases: [{ state: 'pending' }, { state: 'pending' }] });
const dbBadge = JSON.stringify([bEls['[data-upd-badge="major"]'], bEls['[data-upd-badge="minor"]']]);
process.stdout.write(JSON.stringify({ avail, cur, failed, fleet, quiet, lastBatch, now, allCurrent, badges, dbBadge, withMajor, section: U.section() }));
`)
	var got struct{ Avail, Cur, Failed, Fleet, Quiet, LastBatch, Now, AllCurrent, Badges, DbBadge, WithMajor, Section string }
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	// The batch shows in the table: each app's state in its own row, the
	// Stop next to the batch's button, no separate list but for apps no
	// longer listed; the mail provider with the usual pills.
	if !strings.Contains(got.Fleet, `data-upd-batch-state="running"`) || strings.Contains(got.LastBatch, "data-upd-batch-stop") {
		t.Errorf("running batch: %s / %s", got.Fleet, got.LastBatch)
	}
	// A running update: a spinner, its step n of total and the time it
	// runs; the tooltip lists the steps. Up-to-date apps are hidden behind
	// a toggle; modes read as words, the window as its hours.
	for _, w := range []string{`class="upd-spin"`, "Downloading &lt;the&gt; new images (2 of 8)", `data-upd-now="gr&lt;f&gt;"`, "✓ Checking: minor &lt;update&gt;", "◐ Downloading", "· Backing up",
		"1 app is up to date (hidden)", "data-upd-toggle-current", "automatic: patch + minor", "next window 03:00–05:00"} {
		if !strings.Contains(got.Now, w) {
			t.Errorf("running update lacks %q: %s", w, got.Now)
		}
	}
	if strings.Contains(got.Now, `data-upd-row="ok1"`) || strings.Contains(got.Now, "auto_minor<") {
		t.Errorf("up-to-date row shown or raw mode: %s", got.Now)
	}
	if !strings.Contains(got.AllCurrent, "Every app is up to date.") || strings.Contains(got.AllCurrent, "<table") {
		t.Errorf("all current: %s", got.AllCurrent)
	}
	for _, s := range []string{got.Now, got.AllCurrent} {
		for _, bad := range []string{"<f>", "<the>", "<update>"} {
			if strings.Contains(s, bad) {
				t.Errorf("unescaped %s in %s", bad, s)
			}
		}
	}
	for _, w := range []string{`data-upd-row="b"`, "Updating a — <small>updated (patch)", "updated (patch)", `upd-batch-detail bad`, "failed: &lt;e&gt;", `class="upd-batch-rest"`, "Updating gone", `data-upd-one="b"`, `data-upd-mail href="#apps/mx/mail"`, "2 apps are up to date (hidden)"} {
		if !strings.Contains(got.LastBatch, w) {
			t.Errorf("last batch lacks %q: %s", w, got.LastBatch)
		}
	}
	// The Updates tab's badges: pending minor (patch, minor, paused, a
	// held mail provider) and major (a database-first one included); db:
	// the database upgrades waiting but a kept one (its app's update counts).
	if got.Badges != `{"minor":4,"major":2,"db":2}` {
		t.Errorf("badges %s", got.Badges)
	}
	if want := `[{"textContent":"2","hidden":false,"title":"2 database upgrades pending"},{"textContent":"","hidden":true,"title":""}]`; got.DbBadge != want {
		t.Errorf("database-only badge %s", got.DbBadge)
	}
	idxBadge := webAsset(t, "index.html")
	for _, w := range []string{`data-tab="updates" id="updates-tab"`, `data-upd-badge="minor"`, `class="tab-badge bad" data-upd-badge="major"`, `id="tab-updates"`, "[/^updates$/, () => showTab('updates')]", "PortcullisUpdates.badge(document.getElementById('updates-tab'))"} {
		if !strings.Contains(idxBadge, w) {
			t.Errorf("index.html lacks %q", w)
		}
	}
	// Update all (majors too): offered with a major pending (a paused one
	// not named), never while a batch runs; the minors' button disabled.
	if !strings.Contains(got.WithMajor, `data-upd-all-major data-majors="im&lt;m&gt;"`) || !strings.Contains(got.WithMajor, "data-upd-all disabled") ||
		strings.Contains(got.Now, "data-upd-all-major") || strings.Contains(got.Fleet, "data-upd-all-major") {
		t.Errorf("majors button: %s", got.WithMajor)
	}
	if !strings.Contains(webAsset(t, "updates.js"), "apiPost('/api/updates/apply', { kind: 'major' })") {
		t.Error("the majors button doesn't start the majors batch")
	}
	// No per-app button while a batch or the app's own update runs.
	if strings.Contains(got.Fleet, "data-upd-one") || strings.Contains(got.Now, "data-upd-one") {
		t.Errorf("Update offered while updating: %s / %s", got.Fleet, got.Now)
	}
	if strings.Contains(got.LastBatch, "through its Mail tab") || strings.Contains(got.LastBatch, "applied in its Mail tab") {
		t.Errorf("mail row still a status of its own: %s", got.LastBatch)
	}
	for _, s := range []string{got.Avail, got.Failed, got.Fleet, got.LastBatch} {
		for _, bad := range []string{"<b>", "<i>", "<u>", "<s>", "<x>", "<y>", "<z>", "<q>", "<r>", "<c>", "<l>", "<d>", "<e>"} {
			if strings.Contains(s, bad) {
				t.Errorf("unescaped %s in %s", bad, s)
			}
		}
	}
	if !strings.Contains(got.Avail, "data-upd-go") || strings.Contains(got.Cur, "data-upd-go") || !strings.Contains(got.Avail, "data-upd-security") || !strings.Contains(got.Avail, "backs it up first") {
		t.Errorf("update button / security: %s / %s", got.Avail, got.Cur)
	}
	if !strings.Contains(got.Failed, "data-upd-resume") || strings.Contains(got.Avail, "data-upd-resume") {
		t.Errorf("resume: %s", got.Failed)
	}
	if !strings.Contains(got.Fleet, "data-upd-all") || strings.Contains(got.Fleet, "data-upd-all disabled") || !strings.Contains(got.Quiet, "data-upd-all disabled") || !strings.Contains(got.Fleet, "data-upd-batch-stop") {
		t.Errorf("fleet: %s / %s", got.Fleet, got.Quiet)
	}
	if !strings.Contains(got.Section, "data-upd-section") {
		t.Errorf("section %s", got.Section)
	}
	if strings.Contains(webAsset(t, "updates.js"), "onclick=") {
		t.Error("an inline handler")
	}
	idx := webAsset(t, "index.html")
	for _, w := range []string{"/static/updates.js", "PortcullisUpdates.section(inst)", "PortcullisUpdates.wire(pane, inst", `id="updates-root"`} {
		if !strings.Contains(idx, w) {
			t.Errorf("index.html lacks %q", w)
		}
	}
}

// TestUpdateRoutes: administrators only, never on the people listener;
// strict bodies (no field skips the backup); the refusals and the
// settings' validation answered as the Hub's.
// TestWebUpdatesDatabases: Settings → Updates lists the database majors
// waiting on their own upgrade (escaped), each linking to its instance's
// page (the Database card); no section without any, and nothing here
// starts an upgrade.
func TestWebUpdatesDatabases(t *testing.T) {
	out := nodeEval(t, `
global.window = { escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;') };
`+webAsset(t, "updates.js")+`
const U = window.PortcullisUpdates;
const SET = { window_start: '03:00', window_end: '05:00', security_days: 7 };
const cur = [{ instance: 'vikunja', status: 'current', mode: 'auto_minor', changes: [] }];
const withDB = U.fleetHtml({ instances: cur, databases: [
  { instance: 'vikunja', service: 'vikunja-db', engine: 'postgres', from: '18', to: '19', state: 'pending', reason: '<r>' },
  { instance: 'o<x>', service: 'db', engine: 'mysql', from: '8.4', to: '9.7', state: 'held' }] }, SET);
const none = U.fleetHtml({ instances: cur, databases: [] }, SET);
// Only held ones: nothing to offer.
const heldOnly = U.fleetHtml({ instances: cur, databases: [{ instance: 'o', service: 'db', engine: 'mysql', from: '8.4', to: '9.7', state: 'held' }] }, SET);
// A database batch running: no offer, each row's outcome, Stop.
const batch = { op: 'db_upgrade_batch', op_id: 'abcd', running: true, steps: [
  { key: 'database:vikunja', label: 'Upgrading the database of vikunja', state: 'running' },
  { key: 'database:gone', label: 'Upgrading the database of gone', state: 'done', detail: 'upgraded' },
  { key: 'database:o<x>', label: 'Upgrading the database of o<x>', state: 'done', detail: 'failed: <why>' }] };
const running = U.fleetHtml({ instances: cur, batch, databases: [
  { instance: 'vikunja', service: 'vikunja-db', engine: 'postgres', from: '18', to: '19', state: 'pending' },
  { instance: 'o<x>', service: 'db', engine: 'mysql', from: '8.4', to: '9.7', state: 'failed' }] }, SET);
const dialog = U.dbBatchHtml({ plan_hash: 'h', typed: 'upgrade the databases of 2 apps', items: [
  { instance: 'vikunja', plan_hash: 'a', refusals: [], services: [{ service: 'vikunja-db', engine: 'postgres', from: '18', to: '19' }] },
  { instance: 'ox', plan_hash: 'b', refusals: ['another operation on ox is in progress <now>'], services: [] }] });
const dialogNone = U.dbBatchHtml({ plan_hash: '', typed: '', items: [{ instance: 'ox', refusals: ['busy'], services: [] }] });
process.stdout.write(JSON.stringify({ withDB, none, heldOnly, running, dialog, dialogNone }));`)
	var got struct{ WithDB, None, HeldOnly, Running, Dialog, DialogNone string }
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	for _, w := range []string{"Database upgrades", `href="#apps/vikunja"`, "<code>vikunja-db</code>", "18 → 19", "upgrade available", `title="&lt;r&gt;"`,
		`href="#apps/o%3Cx%3E"`, "o&lt;x&gt;", "won't start", "8.4 → 9.7"} {
		if !strings.Contains(got.WithDB, w) {
			t.Errorf("databases section lacks %q:\n%s", w, got.WithDB)
		}
	}
	if strings.Contains(got.WithDB, "<x>") || strings.Contains(got.WithDB, "<r>") {
		t.Errorf("unescaped value:\n%s", got.WithDB)
	}
	// Upgrade all databases: offered with a pending (or kept) one, not for
	// held ones only, not while a batch runs.
	if !strings.Contains(got.WithDB, "data-upd-db-all>Upgrade all databases…</button>") || !strings.Contains(got.WithDB, "data-upd-db-box") {
		t.Errorf("no Upgrade all databases:\n%s", got.WithDB)
	}
	if strings.Contains(got.HeldOnly, "data-upd-db-all") || strings.Contains(got.Running, "data-upd-db-all") {
		t.Errorf("offered with nothing to run or a batch running:\n%s\n%s", got.HeldOnly, got.Running)
	}
	for _, w := range []string{"Upgrade all databases — started by the maintenance window", "2 of 3 apps done (", `data-upd-count="updated">1 upgraded</button>`, `data-upd-count="failed">1 failed</button>`, "data-upd-batch-stop", "<small data-upd-db-step>upgrading…</small>", "<small data-upd-db-step>failed: &lt;why&gt;</small>", "Upgrading the database of gone — <small>upgraded</small>"} {
		if !strings.Contains(got.Running, w) {
			t.Errorf("running batch lacks %q:\n%s", w, got.Running)
		}
	}
	if strings.Contains(got.Running, "<why>") || strings.Contains(got.Running, "Upgrading the database of vikunja —") {
		t.Errorf("unescaped, or a listed app's outcome below the table:\n%s", got.Running)
	}
	for _, w := range []string{"<strong>vikunja</strong>: <code>vikunja-db</code> postgres 18 → 19", "<strong>ox</strong> — <span class=\"pill warn\">won't run</span> <small>another operation on ox is in progress &lt;now&gt;</small>",
		"<code data-upd-db-phrase>upgrade the databases of 2 apps</code>", "data-upd-db-typed", "data-upd-db-go disabled>Upgrade</button>", "the first failure stops the rest"} {
		if !strings.Contains(got.Dialog, w) {
			t.Errorf("dialog lacks %q:\n%s", w, got.Dialog)
		}
	}
	if !strings.Contains(got.DialogNone, "None of them can run now.") || strings.Contains(got.DialogNone, "data-upd-db-go") {
		t.Errorf("dialog with none runnable:\n%s", got.DialogNone)
	}
	if strings.Contains(got.None, "Database upgrades") {
		t.Errorf("section without databases:\n%s", got.None)
	}
}

func TestUpdateRoutes(t *testing.T) {
	e := newToolEnv(t, nil, nil)
	if code, b := e.do(t, "root", "GET", "/api/updates", ""); code != 200 || !strings.Contains(b, `"window":{"start":"03:00","end":"05:00"}`) {
		t.Fatalf("list: %d %s", code, b)
	}
	// Never installed: unknown to every update route (§11.12).
	if code, b := e.do(t, "root", "GET", "/api/instances/secretapp/update", ""); code != 404 {
		t.Fatalf("preview of a never-installed app: %d %s", code, b)
	}
	if code, b := e.do(t, "root", "POST", "/api/instances/secretapp/update", `{"plan_hash":"x"}`); code != 404 {
		t.Fatalf("start of a never-installed app: %d %s", code, b)
	}
	if err := e.s.Hub.Enable("secretapp"); err != nil {
		t.Fatal(err)
	}
	if code, b := e.do(t, "root", "GET", "/api/instances/secretapp/update", ""); code != 200 || !strings.Contains(b, "no update available") {
		t.Fatalf("preview: %d %s", code, b)
	}
	for _, user := range []string{"alice", "nobody", ""} {
		for _, c := range [][3]string{
			{"GET", "/api/updates", ""}, {"GET", "/api/instances/secretapp/update", ""},
			{"POST", "/api/instances/secretapp/update", `{"plan_hash":"x"}`}, {"PUT", "/api/instances/secretapp/update-mode", `{"mode":"manual"}`},
			{"POST", "/api/instances/secretapp/update/resume", `{}`}, {"POST", "/api/updates/apply", `{"kind":"minor"}`},
			{"POST", "/api/updates/stop", `{}`}, {"GET", "/api/settings/updates", ""}, {"PUT", "/api/settings/updates", `{"window_start":"01:00","window_end":"02:00","security_days":3}`},
		} {
			if code, _ := e.do(t, user, c[0], c[1], c[2]); code != 403 {
				t.Errorf("%q %s %s: %d", user, c[0], c[1], code)
			}
		}
	}
	if resp, _ := doAs(t, e.ppl, "root", "GET", "/api/updates", ""); resp.StatusCode != 404 {
		t.Errorf("people listener: %d", resp.StatusCode)
	}
	if code, _ := e.do(t, "root", "POST", "/api/instances/secretapp/update", `{"plan_hash":"x","skip_backup":true}`); code != 400 {
		t.Errorf("a backup skip field: %d", code)
	}
	if code, b := e.do(t, "root", "POST", "/api/instances/secretapp/update", `{"plan_hash":"x"}`); code != 409 || !strings.Contains(b, "no update available") {
		t.Errorf("no update: %d %s", code, b)
	}
	if code, _ := e.do(t, "root", "PUT", "/api/instances/secretapp/update-mode", `{"mode":"often"}`); code != 400 {
		t.Errorf("bad mode: %d", code)
	}
	if code, b := e.do(t, "root", "PUT", "/api/instances/secretapp/update-mode", `{"mode":"manual"}`); code != 200 || !strings.Contains(b, `"mode":"manual"`) {
		t.Errorf("mode: %d %s", code, b)
	}
	if code, _ := e.do(t, "root", "POST", "/api/instances/secretapp/update/resume", ``); code != 409 {
		t.Errorf("resume when not paused: %d", code)
	}
	if code, _ := e.do(t, "root", "POST", "/api/updates/apply", `{"kind":"patch"}`); code != 400 {
		t.Errorf("batch patch: %d", code)
	}
	if code, _ := e.do(t, "root", "POST", "/api/updates/apply", `{"kind":"major"}`); code != 409 {
		t.Errorf("batch majors too, with nothing: %d", code)
	}
	if code, _ := e.do(t, "root", "POST", "/api/updates/apply", `{"kind":"minor"}`); code != 409 {
		t.Errorf("batch with nothing: %d", code)
	}
	if code, _ := e.do(t, "root", "POST", "/api/updates/stop", `{"op_id":"zz"}`); code != 400 {
		t.Errorf("stop with a bad op id: %d", code)
	}
	if code, _ := e.do(t, "root", "PUT", "/api/settings/updates", `{"window_start":"3:00","window_end":"05:00","security_days":7}`); code != 400 {
		t.Errorf("bad window: %d", code)
	}
	if code, b := e.do(t, "root", "PUT", "/api/settings/updates", `{"window_start":"22:30","window_end":"01:00","security_days":3}`); code != 200 || !strings.Contains(b, `"window_start":"22:30"`) {
		t.Errorf("settings: %d %s", code, b)
	}
}
