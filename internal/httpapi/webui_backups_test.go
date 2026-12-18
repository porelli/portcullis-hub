package httpapi

import (
	"encoding/json"
	"regexp"
	"strings"
	"testing"
)

// The Backups tab (web/backups.js; design 2026-12-18): "In core backup"
// on both sides of its boundaries, the filters, every state of the core
// card (old core: "not reported"; new core: offsite and the timer), the
// rows' escaping and actions, and its place in index.html.

func backupsEval(t *testing.T, body string) map[string]any {
	t.Helper()
	out := nodeEval(t, `
global.window = { escapeHtml: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'),
  errorBox: e => '<div class="err">' + window.escapeHtml(e.message) + '</div>' };
global.document = { addEventListener() {} };
`+webAsset(t, "backups.js")+`
const B = window.PortcullisBackups;
const r = {};
`+body+`
process.stdout.write(JSON.stringify(r));
`)
	var r map[string]any
	if err := json.Unmarshal([]byte(out), &r); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	return r
}

func TestBackupsInCore(t *testing.T) {
	r := backupsEval(t, `
const T = s => new Date(Date.UTC(2026, 11, 18, 3, 0, s)).toISOString();
// Local: ended 03:00:00 after 100 s (started 02:58:20). Offsite: ended
// 03:10:00 after 300 s (started 03:05:00), after that local run, so its
// archive's start is the local run's.
const core = { source: 'textfile', error: '',
  local: { last_success: T(0), duration_s: 100, size: 1 },
  offsite: { last_success: T(600), duration_s: 300, size: 1 } };
r.before = B.inCore(T(-101), core);
r.atLocalStart = B.inCore(T(-100), core);
r.betweenRuns = B.inCore(T(100), core);
// A later local-only run: the offsite one stays its own start.
const later = { source: 'textfile', error: '', local: { last_success: T(3600), duration_s: 60 }, offsite: { last_success: T(600), duration_s: 300 } };
r.laterOffsite = B.inCore(T(299), later);
r.laterOffsiteEdge = B.inCore(T(300), later);
r.laterLocal = B.inCore(T(3539), later);
r.laterLocalEdge = B.inCore(T(3540), later);
// Kubernetes: no duration, the 2 h bound.
const kube = { source: 'kubernetes', error: '', local: null, offsite: { last_success: T(7200), duration_s: null, size: null } };
r.kubeIn = B.inCore(T(-1), kube);
r.kubeEdge = B.inCore(T(0), kube);
r.never = B.inCore(T(0), { source: 'textfile', error: '', local: null, offsite: null });
r.err = B.inCore(T(0), { source: 'textfile', error: 'bad', local: null, offsite: null });
r.none = B.inCore(T(0), { source: 'none', error: '' });
r.nocore = B.inCore(T(0), null);
r.badDate = B.inCore('x', core);
`)
	for k, want := range map[string]string{
		"before": "offsite", "atLocalStart": "not yet", "betweenRuns": "not yet",
		"laterOffsite": "offsite", "laterOffsiteEdge": "local", "laterLocal": "local", "laterLocalEdge": "not yet",
		"kubeIn": "offsite", "kubeEdge": "not yet", "never": "not yet",
		"err": "unknown", "none": "unknown", "nocore": "unknown", "badDate": "unknown",
	} {
		if r[k] != want {
			t.Errorf("%s = %v, want %s", k, r[k], want)
		}
	}
}

func TestBackupsFilters(t *testing.T) {
	r := backupsEval(t, `
const L = [
  { archive: 'a/1.tar', instance: 'a', reason: 'manual', instance_exists: true },
  { archive: 'a/2.tar', instance: 'a', reason: 'update', instance_exists: true },
  { archive: 'b/1.tar', instance: 'b', reason: 'delete', instance_exists: false },
  { archive: 'c/1.tar', instance: 'c', reason: 'scheduled', instance_exists: true }];
const ids = l => l.map(b => b.archive).join(' ');
r.all = ids(B.filtered(L, { instance: '', reasons: new Set(), deleted: false }));
r.inst = ids(B.filtered(L, { instance: 'a', reasons: new Set(), deleted: false }));
r.reasons = ids(B.filtered(L, { instance: '', reasons: new Set(['update', 'delete']), deleted: false }));
r.deleted = ids(B.filtered(L, { instance: '', reasons: new Set(), deleted: true }));
r.both = ids(B.filtered(L, { instance: 'a', reasons: new Set(['delete']), deleted: false }));
`)
	for k, want := range map[string]string{"all": "a/1.tar a/2.tar b/1.tar c/1.tar", "inst": "a/1.tar a/2.tar", "reasons": "a/2.tar b/1.tar", "deleted": "b/1.tar", "both": ""} {
		if r[k] != want {
			t.Errorf("%s = %q, want %q", k, r[k], want)
		}
	}
}

func TestBackupsCoreCard(t *testing.T) {
	r := backupsEval(t, `
const now = Date.UTC(2026, 11, 18, 12, 0, 0);
const ago = h => new Date(now - h * 3600000).toISOString();
const run = (h, d, s) => ({ last_success: ago(h), duration_s: d, size: s });
r.none = B.coreHtml({ source: 'none', error: '', local: null, offsite: null, destination: null }, null, now);
r.err = B.coreHtml({ source: 'textfile', error: 'backup_local.prom: <b>bad</b>', local: null, offsite: null }, null, now);
r.listErr = B.coreHtml(null, new Error('HTTP <500>'), now);
r.old = B.coreHtml({ source: 'textfile', error: '', local: run(216, 60, 2048), offsite: null, destination: null, config_reported: false, next_run: null }, null, now);
r.fresh = B.coreHtml({ source: 'textfile', error: '', local: run(2, 60, 2048), offsite: run(1, 300, 99), destination: true, config_reported: true, next_run: ago(-15), config_at: ago(1) }, null, now);
r.notimer = B.coreHtml({ source: 'textfile', error: '', local: run(2, 60, 2048), offsite: null, destination: false, config_reported: true, next_run: null, config_at: ago(1) }, null, now);
r.overdue = B.coreHtml({ source: 'textfile', error: '', local: run(30, 60, 2048), offsite: null, destination: true, config_reported: true, next_run: ago(6), config_at: ago(30) }, null, now);
r.kube = B.coreHtml({ source: 'kubernetes', error: '', local: null, offsite: { last_success: ago(3), duration_s: null, size: null }, destination: true, config_reported: false }, null, now);
`)
	str := func(k string) string { s, _ := r[k].(string); return s }
	if s := str("none"); !strings.Contains(s, "can't see core backups here") || strings.Contains(s, "never recorded") {
		t.Errorf("none:\n%s", s)
	}
	if s := str("err"); !strings.Contains(s, "can't be read: backup_local.prom: &lt;b&gt;bad&lt;/b&gt;") || strings.Contains(s, "never") || strings.Contains(s, "<b>") {
		t.Errorf("error:\n%s", s)
	}
	if s := str("listErr"); !strings.Contains(s, "HTTP &lt;500&gt;") {
		t.Errorf("request error:\n%s", s)
	}
	old := str("old")
	for _, want := range []string{"last success 9 days ago", `pill warn" data-bk-age`, "Last offsite backup (restic)</dt><dd>never recorded", "2.0 KiB", "took 60 s",
		`data-bk-dest>not reported by this core`, `data-bk-next>not reported by this core`, "their schedule (the host&#39;s systemd timer), whether offsite is configured", "A failed run writes no record"} {
		if !strings.Contains(old, want) {
			t.Errorf("old core lacks %q:\n%s", want, old)
		}
	}
	fresh := str("fresh")
	for _, want := range []string{"last success 2 hours ago", "last success 60 minutes ago", `data-bk-dest>configured`, "(in 15 hours)"} {
		if !strings.Contains(fresh, want) {
			t.Errorf("new core lacks %q:\n%s", want, fresh)
		}
	}
	if strings.Contains(fresh, "whether offsite is configured") || strings.Contains(fresh, "pill warn") {
		t.Errorf("new core, fresh: still says the schedule / offsite is unseen, or warns:\n%s", fresh)
	}
	if s := str("notimer"); !strings.Contains(s, "no backup timer is scheduled") || !strings.Contains(s, "not configured</span> the backups stay on this server") {
		t.Errorf("no timer, no offsite:\n%s", s)
	}
	if s := str("overdue"); !strings.Contains(s, "overdue</span> was due") || !strings.Contains(s, "(6 hours ago); core last reported 30 hours ago") {
		t.Errorf("overdue:\n%s", s)
	}
	kube := str("kube")
	if !strings.Contains(kube, "Last local backup</dt><dd>not recorded on Kubernetes") || !strings.Contains(kube, "last success 3 hours ago") || strings.Contains(kube, "data-bk-next") || strings.Contains(kube, "took") {
		t.Errorf("kubernetes:\n%s", kube)
	}
}

func TestBackupsRowsAndSchedules(t *testing.T) {
	r := backupsEval(t, `
const core = { source: 'textfile', error: '', local: { last_success: '2026-12-18T03:00:00Z', duration_s: 60 }, offsite: null };
const ops = { 'ev"il': { op: 'restore', running: true } };
r.live = B.rowHtml({ archive: 'ev"il/20261201T000000Z.tar', instance: 'ev"il', template: '<t>', reason: '<img src=x>', size: 10, created_at: '2026-12-01T00:00:00Z', instance_exists: true }, core, id => ops[id]);
r.gone = B.rowHtml({ archive: 'gone/20261219T000000Z.tar', instance: 'gone', template: 'g', reason: 'delete', size: 10, created_at: '2026-12-19T00:00:00Z', instance_exists: false }, core, () => undefined);
r.sched = B.schedsHtml([{ server: 'primary', name: 'Primary', state: 'ready', schedule: { mode: 'weekly', hour: 3, weekday: 0 }, next_run: '2026-12-20T03:00:00Z', instances: 2 },
  { server: 'w1', name: '<w>', state: 'offline', schedule: { mode: 'off', hour: 0, weekday: 0 }, next_run: null, instances: 0 }], null, Date.UTC(2026, 11, 18));
`)
	live, _ := r["live"].(string)
	for _, want := range []string{`data-bk-restore="ev&quot;il/20261201T000000Z.tar" data-bk-instance="ev&quot;il"`, `data-bk-restore-as="ev&quot;il/20261201T000000Z.tar" data-bk-template="&lt;t&gt;"`,
		`data-bk-delete="ev&quot;il/20261201T000000Z.tar"`, `data-bk-exists="1"`, "&lt;img src=x&gt;", `data-bk-incore="local"`, "at least once",
		`data-bk-op>Restoring…`, `data-op-show="ev&quot;il"`, `<tr data-bk-panel="ev&quot;il/20261201T000000Z.tar" hidden><td colspan="7">`} {
		if !strings.Contains(strings.ToLower(live), strings.ToLower(want)) {
			t.Errorf("live row lacks %q:\n%s", want, live)
		}
	}
	if regexp.MustCompile(`<img|onclick=|onerror=`).MatchString(live) {
		t.Errorf("markup or an inline handler in a row:\n%s", live)
	}
	gone, _ := r["gone"].(string)
	if strings.Contains(gone, "data-bk-restore=") || !strings.Contains(gone, "data-bk-restore-as=") || !strings.Contains(gone, `pill warn">deleted`) || !strings.Contains(gone, `data-bk-incore="not yet"`) || strings.Contains(gone, "data-bk-op") {
		t.Errorf("deleted instance's row:\n%s", gone)
	}
	sched, _ := r["sched"].(string)
	for _, want := range []string{"weekly on Sunday at 03:00", "&lt;w&gt; <span class=\"pill warn\">offline</span>", "<td>off</td><td>—</td>", `href="#settings/servers">Change…`} {
		if !strings.Contains(sched, want) {
			t.Errorf("schedules lack %q:\n%s", want, sched)
		}
	}
}

// TestBackupsTabWired: the tab sits after Updates with its routes, Apps
// has no All backups button any more, the instance tab links to the
// filtered view, and the delete's outcome names the Backups tab.
func TestBackupsTabWired(t *testing.T) {
	src := webAsset(t, "index.html")
	for _, want := range []string{
		`data-tab="updates" id="updates-tab">Updates`, `<button type="button" class="tab" data-tab="backups">Backups</button>`, `id="tab-backups"`, `id="backups-root"`,
		`<script src="/static/backups.js"></script>`, "PortcullisBackups.render(document.getElementById('backups-root')",
		`'<a class="btn btn-secondary btn-sm" href="#backups?instance=' + escapeHtml(encodeURIComponent(id)) + '"`,
		"listed on the Backups tab", "if (btn.closest('#backups-root') && window.PortcullisBackups) await PortcullisBackups.reload();",
	} {
		if !strings.Contains(src, want) {
			t.Errorf("index.html lacks %q", want)
		}
	}
	for _, gone := range []string{"data-all-backups", "openAllBackups", "listed under All backups"} {
		if strings.Contains(src, gone) {
			t.Errorf("index.html still has %q", gone)
		}
	}
	js := webAsset(t, "backups.js")
	if strings.Contains(js, "onclick=") || strings.Contains(js, "onchange=") {
		t.Error("backups.js has inline handlers")
	}
	// The routes: the tab, filtered, the core card.
	_, routes := hubRoutes(t)
	for _, h := range []string{"backups", "backups?instance=grafana-b", "backups/core"} {
		ok := false
		for _, re := range routes {
			if re.MatchString(h) {
				ok = true
				break
			}
		}
		if !ok {
			t.Errorf("#%s has no route", h)
		}
	}
}
