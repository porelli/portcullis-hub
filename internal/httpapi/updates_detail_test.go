package httpapi

import (
	"encoding/json"
	"os"
	"os/exec"
	"strings"
	"testing"
)

// opViewJS is the served page's progress panel renderer
// (window.PortcullisOpView: oppBodyHtml and what it calls), so the
// Updates tab's inline details are checked against the panel's own
// markup, not a copy.
func opViewJS(t *testing.T) string {
	t.Helper()
	page := hubIndex(t)
	var src strings.Builder
	src.WriteString("const instancesCache = []; function appName(id) { return id; } function instName(i) { return i.id; }\n")
	for _, decl := range []string{"    const OP_WORDS = {", "    const OPP_STATES = {", "    const OPP_UNDO_NOTE = {"} {
		i := strings.Index(page, decl)
		if i < 0 {
			t.Fatalf("the hub index lacks %q", decl)
		}
		src.WriteString(page[i : i+strings.Index(page[i:], "\n    };\n")+len("\n    };\n")])
	}
	for _, decl := range []string{"    const OP_KEY_USAGE = ", "    const OPP_RESULT = "} {
		i := strings.Index(page, decl)
		if i < 0 {
			t.Fatalf("the hub index lacks %q", decl)
		}
		src.WriteString(page[i : i+strings.Index(page[i:], "\n")+1])
	}
	for _, fn := range []string{"escapeHtml", "opWords", "opAppName", "opRecordURL", "oppClock", "oppDur", "oppPct", "oppLines", "oppPhase", "oppStarted", "oppStoppedBy",
		"oppTitle", "oppStepHtml", "oppErrorHtml", "oppBodyHtml", "warningsList"} {
		src.WriteString(hubFunc(t, page, fn))
	}
	i := strings.Index(page, "    window.PortcullisOpView = {")
	if i < 0 {
		t.Fatal("the hub index doesn't expose window.PortcullisOpView")
	}
	src.WriteString(page[i : i+strings.Index(page[i:], "\n    };\n")+len("\n    };\n")])
	return src.String()
}

// nodeEvalStderr is nodeEval saying node's stderr on a failure (a
// script error names its line).
func nodeEvalStderr(t *testing.T, script string) string {
	t.Helper()
	node, err := exec.LookPath("node")
	if err != nil {
		if os.Getenv("CI") != "" {
			t.Fatal("node is required in CI for the web UI tests")
		}
		t.Skip("node not installed")
	}
	cmd := exec.Command(node, "-")
	cmd.Stdin = strings.NewReader(script)
	var stderr strings.Builder
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("node: %v: %s", err, stderr.String())
	}
	return string(out)
}

// TestWebUpdatesBatchDetails: each app of a batch opens inline into the
// progress panel's body — a running one from updating.steps (no extra
// request), an ended one from its record by op_id (fetched once), 404
// "no longer kept", a failed read never "ok"; markup stays text; the
// summary's counts match; skipped / not started / old records say their
// detail alone.
func TestWebUpdatesBatchDetails(t *testing.T) {
	out := nodeEvalStderr(t, `
global.window = {};
`+opViewJS(t)+`
window.escapeHtml = escapeHtml;
`+webAsset(t, "updates.js")+`
const U = window.PortcullisUpdates;
const SET = { window_start: '03:00', window_end: '05:00', security_days: 7 };
const T0 = '2026-12-18T03:00:00Z';
// A running batch: grafana being updated (its update's steps in the same
// response), gitea queued behind it, vik skipped, ox checked.
const running = { instances: [
  { instance: 'grafana', status: 'available', kind: 'minor', mode: 'auto_minor', changes: [],
    updating: { op_id: '1111111111111111', step: 'Downloading', index: 2, total: 3, started_at: T0, stoppable: true, actor: 'root',
      steps: [{ key: 'preflight', label: 'Checking', state: 'done', started_at: T0, ended_at: T0, detail: '<img src=x onerror=alert(1)>' },
              { key: 'pull', label: 'Downloading', state: 'running', started_at: T0, percent: 140 }, { key: 'backup', label: 'Backing up', state: 'waiting' }] } },
  { instance: 'gitea', status: 'available', kind: 'patch', mode: 'manual', changes: [] },
  { instance: 'vik', status: 'available', kind: 'patch', mode: 'manual', changes: [] }],
  batch: { op: 'update_batch', op_id: 'aaaaaaaaaaaaaaaa', running: true, actor: 'root', at: T0, steps: [
    { key: 'instance:vik', label: 'Updating vik', state: 'done', started_at: T0, ended_at: T0, detail: 'skipped: the update changed since the preview' },
    { key: 'instance:grafana', label: 'Updating grafana', state: 'running', started_at: T0, op_id: '1111111111111111' },
    { key: 'instance:gitea', label: 'Updating gitea' }] } };
const runHtml = U.fleetHtml(running, SET);
const runWanted = JSON.stringify(U.details.wanted());
// Ended: grafana failed (record cached), gitea's record no longer kept,
// vik not started, mx an old record without op_id, ok1 up to date now
// (listed below the table) with a backup taken.
U.details.cache.set('1111111111111111', { rec: { op: 'update', op_id: '1111111111111111', ok: false, running: false, actor: 'root', at: '2026-12-18T03:10:00Z',
  error: 'hook <b>update-check</b> failed', hint: 'see the output', rolled_back: true, output: 'line1\n<script>x</script>',
  steps: [{ key: 'preflight', label: 'Checking', state: 'done', started_at: T0, ended_at: T0 }, { key: 'verify', label: 'Verifying', state: 'failed', detail: 'exit 1' }] } });
U.details.cache.set('2222222222222222', { gone: true });
U.details.cache.set('3333333333333333', { rec: { op: 'update', op_id: '3333333333333333', ok: true, at: '2026-12-18T03:20:00Z', result: { archive: 'ok1/20261218T032000Z.tar', kind: 'minor' }, steps: [] } });
U.details.cache.set('4444444444444444', { err: 'HTTP 500' });
const ended = { instances: [
  { instance: 'grafana', status: 'failed', kind: 'minor', mode: 'auto_minor', changes: [], failed: { at: T0 } },
  { instance: 'gitea', status: 'available', kind: 'patch', mode: 'manual', changes: [] },
  { instance: 'vik', status: 'available', kind: 'patch', mode: 'manual', changes: [] },
  { instance: 'mx', status: 'available', kind: 'patch', mode: 'manual', changes: [] },
  { instance: 'er', status: 'available', kind: 'patch', mode: 'manual', changes: [] },
  { instance: 'ok1', status: 'current', mode: 'manual', changes: [] }],
  batch: { op: 'update_batch', op_id: 'aaaaaaaaaaaaaaaa', running: false, ok: true, actor: '', at: '2026-12-18T03:41:00Z', stopped_by: 'alice', stopped_at: '2026-12-18T03:30:00Z', steps: [
    { key: 'instance:grafana', state: 'done', started_at: T0, detail: 'failed: hook update-check failed', op_id: '1111111111111111' },
    { key: 'instance:gitea', state: 'done', started_at: T0, detail: 'failed: x', op_id: '2222222222222222' },
    { key: 'instance:ok1', label: 'Updating ok1', state: 'done', started_at: T0, detail: 'updated (minor)', op_id: '3333333333333333' },
    { key: 'instance:er', state: 'done', started_at: T0, detail: 'failed: y', op_id: '4444444444444444' },
    { key: 'instance:mx', state: 'done', started_at: T0, detail: 'failed: old' },
    { key: 'instance:vik', label: 'Updating vik', detail: 'not started: the batch was stopped' }] } };
const endHtml = U.fleetHtml(ended, SET);
// The admin's own collapse wins over the auto-expansion.
U.details.user.set('instance:grafana', false);
const collapsed = U.fleetHtml(ended, SET);
U.details.user.clear();
// Explicitly opened: a skipped row and the not-started one.
U.details.user.set('instance:vik', true);
const vikEnded = U.fleetHtml(ended, SET);
const notStarted = U.detailFor('instance:vik', ended.batch.steps[5], null, ended.batch);
const oldRec = U.detailFor('instance:mx', ended.batch.steps[4], null, ended.batch);
const skipped = U.detailFor('instance:vik', running.batch.steps[0], null, running.batch);
const queued = U.detailFor('instance:gitea', running.batch.steps[2], null, running.batch);
const checking = U.detailFor('instance:ox', { key: 'instance:ox', state: 'running' }, null, running.batch);
const dbChecking = U.detailFor('database:ox', { key: 'database:ox', state: 'running' }, null, running.batch);
process.stdout.write(JSON.stringify({ runHtml, runWanted, endHtml, collapsed, vikEnded, notStarted, oldRec, skipped, queued, checking, dbChecking }));
`)
	type det struct{ HTML, Phase string }
	var got struct {
		RunHTML    string `json:"runHtml"`
		RunWanted  string `json:"runWanted"`
		EndHTML    string `json:"endHtml"`
		Collapsed  string `json:"collapsed"`
		VikEnded   string `json:"vikEnded"`
		NotStarted det
		OldRec     det
		Skipped    det
		Queued     det
		Checking   det
		DbChecking det
	}
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	// Running: grafana's panel open on its own, rendered by the panel's
	// renderer from updating.steps, nothing fetched; Open progress panel,
	// no Stop of its own; the percent clamped; markup stays text.
	for _, w := range []string{
		`data-upd-det-toggle="instance:grafana" aria-expanded="true" aria-controls="upd-det-instance_grafana"`,
		`<div class="upd-det" id="upd-det-instance_grafana" data-upd-det="instance:grafana"`,
		`<ul class="opp-steps" aria-label="Steps">`, `<li class="opp-step opp-run">`, `aria-valuenow="100"`, "Updating grafana",
		`data-upd-open-panel="grafana">Open progress panel</button>`, "&lt;img src=x onerror=alert(1)&gt;",
		"Update all — started by root at", "1 of 3 apps done (",
		`data-upd-det-toggle="instance:gitea" aria-expanded="false"`,
	} {
		if !strings.Contains(got.RunHTML, w) {
			t.Errorf("running batch lacks %q:\n%s", w, got.RunHTML)
		}
	}
	if strings.Contains(got.RunHTML, "<img") || strings.Contains(got.RunHTML, "data-opp-stop") || strings.Contains(got.RunHTML, "finishing — it can") {
		t.Errorf("running batch: markup, a Stop of its own, or a wrong note:\n%s", got.RunHTML)
	}
	if got.RunWanted != "[]" {
		t.Errorf("a running row asked for a request: %s", got.RunWanted)
	}
	// Ended: the failed row opens on its own with the failing step, the
	// error, the hint, rolled back and Output; 404 "no longer kept"; a
	// failed read is said; the summary's counts and the backup taken.
	for _, w := range []string{
		`<li class="opp-step opp-bad">`, "Verifying — failed", "hook &lt;b&gt;update-check&lt;/b&gt; failed — rolled back", "see the output",
		"<details><summary>Output</summary>", "&lt;script&gt;x&lt;/script&gt;", "Updating grafana failed",
		"its record is no longer kept", "no longer keeps this operation",
		"The record can&#39;t be read right now: HTTP 500",
		"Last batch: Maintenance window updates — started by the maintenance window at", "ended ",
		`data-upd-count="updated">1 updated</button>`, `data-upd-count="failed">4 failed</button>`, `data-upd-count="not_started">1 not started</button>`,
		"(stopped by alice at ", `1 backup taken: <a class="group-link" href="#backups?instance=ok1">ok1</a>`,
		`<li data-upd-rest="instance:ok1">Updating ok1 — <small>updated (minor)</small>`,
	} {
		if !strings.Contains(got.EndHTML, w) {
			t.Errorf("ended batch lacks %q:\n%s", w, got.EndHTML)
		}
	}
	if strings.Contains(got.EndHTML, "<script>") || strings.Contains(got.EndHTML, "<b>update") || strings.Contains(got.EndHTML, ">ok<") {
		t.Errorf("ended batch: unescaped markup or an ok for an unread record:\n%s", got.EndHTML)
	}
	if !strings.Contains(got.Collapsed, `data-upd-det-toggle="instance:grafana" aria-expanded="false"`) || strings.Contains(got.Collapsed, "Verifying — failed") {
		t.Errorf("the admin's collapse didn't win:\n%s", got.Collapsed)
	}
	if !strings.Contains(got.VikEnded, `data-upd-det-toggle="instance:vik" aria-expanded="true"`) {
		t.Errorf("the admin's open didn't win:\n%s", got.VikEnded)
	}
	for name, c := range map[string]struct {
		got          det
		phase, want  string
		mustNotMatch string
	}{
		"not started": {got.NotStarted, "none", "<p>not started: the batch was stopped</p>", "aren't kept"},
		"old record":  {got.OldRec, "none", "Details aren&#39;t kept for this batch.", "Loading"},
		"skipped":     {got.Skipped, "none", "<p>skipped: the update changed since the preview</p>", "aren't kept"},
		"queued":      {got.Queued, "queued", "Waiting for its turn (1 app before it).", "Loading"},
		"checking":    {got.Checking, "checking", "Checking that ox can be updated…", "Loading"},
		"db checking": {got.DbChecking, "checking", "Checking that the database of ox can be upgraded…", "Loading"},
	} {
		if c.got.Phase != c.phase || !strings.Contains(c.got.HTML, c.want) || strings.Contains(c.got.HTML, c.mustNotMatch) {
			t.Errorf("%s: %+v", name, c.got)
		}
	}
}

// TestWebUpdatesUsesOpView: updates.js renders a batch's steps with the
// panel's renderer (window.PortcullisOpView), not a copy of its markup;
// OP_WORDS names the update ops (they fell back to "Running update on").
func TestWebUpdatesUsesOpView(t *testing.T) {
	src := webAsset(t, "updates.js")
	if !strings.Contains(src, "window.PortcullisOpView") || !strings.Contains(src, "OV.bodyHtml(") {
		t.Error("updates.js doesn't use window.PortcullisOpView")
	}
	for _, copy := range []string{"opp-step", "opp-steps", "opp-bar", "opp-err", "<summary>Output"} {
		if strings.Contains(src, copy) {
			t.Errorf("updates.js copies the panel's markup (%s)", copy)
		}
	}
	page := hubIndex(t)
	i := strings.Index(page, "    const OP_WORDS = {")
	words := page[i : i+strings.Index(page[i:], "\n    };\n")]
	for _, op := range []string{"update:", "db_upgrade:", "update_batch:", "db_upgrade_batch:"} {
		if !strings.Contains(words, "\n      "+op) {
			t.Errorf("OP_WORDS lacks %s", op)
		}
	}
}
