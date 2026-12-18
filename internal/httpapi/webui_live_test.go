package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

// liveView is a GET /api/live answer for the Live tab's JS tests:
// hostile names everywhere, an impersonated session, a person being
// impersonated with no session matched, the sign-ins with an unknown
// account's failures, a quiet app.
const liveView = `{
 "generated_at": "2026-12-18T14:30:00Z",
 "people": {"rows": [
   {"user": "carol", "by": "root", "impersonated_by": "", "sessions": 1, "started": "2026-12-18T14:20:00Z", "last_access": "2026-12-18T14:29:00Z", "active": true},
   {"user": "<img src=x onerror=alert(1)>", "by": "", "impersonated_by": "", "sessions": 2, "started": "2026-12-18T11:30:00Z", "last_access": "2026-12-18T14:29:30Z", "active": true},
   {"user": "dave", "by": "", "impersonated_by": "root", "sessions": 1, "started": "2026-12-18T10:00:00Z", "last_access": "2026-12-18T14:00:00Z", "active": false}
 ], "sessions": 4, "total": 4, "truncated": false, "marks_partial": true},
 "impersonations": [{"id": "abababababababababababababababab", "admin": "root", "person": "carol", "reason": "<b>help</b>", "started": "2026-12-18T14:20:00Z", "until": "2026-12-18T14:50:00Z"}],
 "apps": {"rows": [
   {"instance": "grafana", "name": "Grafana <script>x</script>", "opened": [{"user": "carol", "at": "2026-12-18T14:27:00Z", "by": "root"}], "net_rx_bps": 2048, "net_tx_bps": null, "net_partial": false, "oidc_active": 2, "oidc_offline": 1, "quiet": false},
   {"instance": "vikunja", "name": "Vikunja", "opened": [], "net_rx_bps": 10, "net_tx_bps": 10, "net_partial": false, "oidc_active": null, "oidc_offline": null, "quiet": true}
 ], "incomplete": true, "partial": true},
 "ops": [{"key": "grafana", "instance": "grafana", "name": "Grafana", "op": "enable", "op_id": "o1", "step": "Start <i>", "index": 2, "total": 3, "at":"2026-12-18T14:29:00Z", "actor": "", "stoppable": true, "stopping": false, "link": ""},
         {"key": "_updates", "op": "update_batch", "op_id": "o2", "step": "", "index": 0, "total": 0, "at":"2026-12-18T14:28:00Z", "actor": "", "stoppable": false, "stopping": false, "link": "#updates"}],
 "failed_ops": [{"key": "chat", "instance": "chat", "name": "Chat", "op": "backup", "op_id": "o3", "step": "Archive", "index": 1, "total": 1, "at":"2026-12-18T14:00:00Z", "actor": "root", "stoppable": false, "stopping": false, "link": "", "error": "disk <full>"}],
 "signins": {"events": [
   {"at": "2026-12-18T14:25:00Z", "user": "alice", "kind": "sign_in", "methods": ["security_key"], "error": "", "by": ""},
   {"at": "2026-12-18T14:24:00Z", "user": "dave", "kind": "failed", "methods": ["password"], "error": "wrong password", "by": ""},
   {"at": "2026-12-18T14:20:00Z", "user": "carol", "kind": "impersonation", "methods": [], "error": "", "by": "root"},
   {"at": "2026-12-18T14:10:00Z", "user": "", "removed": true, "kind": "sign_in", "methods": [], "error": "", "by": ""},
   {"at": "2026-12-18T14:05:00Z", "user": "", "unresolved": true, "kind": "sign_in", "methods": [], "error": "", "by": ""}
 ], "truncated": false, "failures": 3, "failures_incomplete": false, "unknown_failures": 2, "failed_ips": [{"ip": "203.0.113.7", "count": 2}]},
 "extras": {"vpn_online": 3, "ai_active": null}
}`

func liveSections(t *testing.T, view string, open string) map[string]string {
	t.Helper()
	out := nodeEval(t, `
global.window = global;
window.escapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
window.opWords = op => ({ enable: { ing: 'Enabling' }, update_batch: { ing: 'Updating' }, backup: { ing: 'Backing up' } }[op] || { ing: 'Running ' + op + ' on' });
`+webAsset(t, "live.js")+`
const v = `+view+`;
process.stdout.write(JSON.stringify(window.PortcullisLive._test.sections(v, Date.parse('2026-12-18T14:30:00Z'), `+open+`)));
`)
	var s map[string]string
	if err := json.Unmarshal([]byte(out), &s); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	return s
}

// TestLiveSectionsRender (contract §11.13): each section from the view;
// hostile names stay text; impersonation is always "<admin> as
// <person>"; an unknown account is a count, a removed one never named;
// the quiet apps behind Show quiet apps; instance ops get Show progress.
func TestLiveSectionsRender(t *testing.T) {
	s := liveSections(t, liveView, "{}")
	all := strings.Join([]string{s["strip"], s["imp"], s["people"], s["apps"], s["ops"], s["signins"]}, "\n")
	for _, bad := range []string{"<img", "<script>", "<b>help", "<i>", "<full>"} {
		if strings.Contains(all, bad) {
			t.Errorf("unescaped %q in:\n%s", bad, all)
		}
	}
	for sec, wants := range map[string][]string{
		"strip":   {"People signed in", ">2<", "Active now", "Operations running", "Failed sign-ins (1 h)", ">3<", "VPN devices online"},
		"imp":     {"Signed in as someone else", "root as <code>carol</code>", "&lt;b&gt;help&lt;/b&gt;", `href="#settings/signin"`},
		"people":  {"root as carol", "being impersonated by root", "active now", "idle 30 min", `href="#access/signins?user=dave"`, "data-live-marks-partial"},
		"apps":    {"root as <code>carol</code>", "2.0 KiB/s in", "not measured", "2 <span class=\"usage-sub\">+ 1 offline</span>", "Show quiet apps (1)", "A replica couldn", "data-live-partial", "longer than one read", "Grafana &lt;script&gt;"},
		"ops":     {"Enabling Grafana", "step 2 of 3: Start &lt;i&gt;", `data-live-op="grafana"`, "Updating the update batch", `href="#updates"`, "the maintenance window", "Failed in the last hour (1)", "disk &lt;full&gt;", "1 min"},
		"signins": {"2 failed sign-ins for unknown accounts.", "2 failures from <code>203.0.113.7</code>", "Signed in · security key", "Sign-in failed · password: wrong password", "root as <code>carol</code>", "an account Keycloak no longer has", "data-live-unresolved", "name unavailable"},
	} {
		for _, w := range wants {
			if !strings.Contains(s[sec], w) {
				t.Errorf("%s lacks %q:\n%s", sec, w, s[sec])
			}
		}
	}
	if strings.Contains(s["strip"], "AI clients") {
		t.Error("the AI count shows without its source")
	}
	// Unresolved is never shown as removed, nor removed as unavailable.
	if strings.Count(s["signins"], "name unavailable") != 1 || strings.Count(s["signins"], "no longer has") != 1 {
		t.Errorf("removed / unresolved:\n%s", s["signins"])
	}
	// The AI count's lower bound.
	if s := liveSections(t, strings.Replace(liveView, `"ai_active": null`, `"ai_active": 4, "ai_incomplete": true`, 1), "{}"); !strings.Contains(s["strip"], "≥ 4") {
		t.Errorf("ai_incomplete not shown as a lower bound:\n%s", s["strip"])
	}
	if strings.Contains(s["apps"], "<details data-live-details=\"quiet\" open") {
		t.Error("the quiet apps are open by default")
	}
	if strings.Contains(s["ops"], `data-live-op="chat"`) || strings.Contains(s["ops"], `data-live-op="_updates"`) {
		t.Error("Show progress on a failed or non-instance op")
	}
	// An open <details> stays open across redraws.
	if s := liveSections(t, liveView, `{quiet: true, failed: true}`); !strings.Contains(s["apps"], `data-live-details="quiet" open`) || !strings.Contains(s["ops"], `data-live-details="failed" open`) {
		t.Errorf("open state lost:\n%s\n%s", s["apps"], s["ops"])
	}
}

// TestLiveSectionsErrors: a section whose source can't be read says so,
// next to the others' data, never "Nobody" or "Nothing"; real empties say
// what they mean.
func TestLiveSectionsErrors(t *testing.T) {
	failing := `{"generated_at": "2026-12-18T14:30:00Z",
 "people": {"rows": [], "sessions": 0, "total": -1, "truncated": false, "error": "keycloak auth failed: HTTP 503"},
 "impersonations": [], "apps": {"rows": [{"instance": "grafana", "name": "Grafana", "opened": [], "net_rx_bps": null, "net_tx_bps": null, "oidc_active": null, "oidc_offline": null, "quiet": true}],
   "opened_error": "opened log: stat /gg: no such file", "net_error": "the usage sampler has no sample yet", "incomplete": false},
 "ops": [], "failed_ops": [],
 "signins": {"events": [], "failures": 0, "unknown_failures": 0, "failed_ips": [], "error": "read the realm login events: HTTP 500", "failures_error": "HTTP 500"},
 "extras": {"vpn_online": null, "vpn_error": "status.json: stale", "ai_active": 0}}`
	s := liveSections(t, failing, "{}")
	if !strings.Contains(s["people"], "Can’t be read right now: keycloak auth failed") || strings.Contains(s["people"], "Nobody") {
		t.Errorf("people:\n%s", s["people"])
	}
	if !strings.Contains(s["apps"], "who opened which app: opened log") || !strings.Contains(s["apps"], "the network figures") || strings.Contains(s["apps"], "No app shows any activity.") {
		t.Errorf("apps:\n%s", s["apps"])
	}
	if !strings.Contains(s["signins"], "the failed sign-ins: HTTP 500") || !strings.Contains(s["signins"], "Can’t be read right now: read the realm login events") || strings.Contains(s["signins"], "No sign-ins") {
		t.Errorf("signins:\n%s", s["signins"])
	}
	if !strings.Contains(s["ops"], "Nothing is running.") || s["imp"] != "" {
		t.Errorf("ops / imp:\n%s\n%s", s["ops"], s["imp"])
	}
	if !strings.Contains(s["strip"], "can’t be read") || !strings.Contains(s["strip"], "AI clients active") {
		t.Errorf("strip:\n%s", s["strip"])
	}
	empties := `{"people": {"rows": [], "sessions": 0, "total": 0}, "impersonations": [], "apps": {"rows": []}, "ops": [], "failed_ops": [],
 "signins": {"events": [], "failures": 0, "failed_ips": []}, "extras": {}}`
	s = liveSections(t, empties, "{}")
	for sec, w := range map[string]string{"people": "Nobody is signed in.", "ops": "Nothing is running.", "signins": "No sign-ins in the last hour.", "apps": "No app is enabled."} {
		if !strings.Contains(s[sec], w) {
			t.Errorf("%s lacks %q:\n%s", sec, w, s[sec])
		}
	}
}

// TestLiveTabWired: the Live tab sits after Usage, loads live.js, routes
// #live and stops its poll when another tab is shown.
func TestLiveTabWired(t *testing.T) {
	src := webAsset(t, "index.html")
	for _, want := range []string{`data-tab="usage">Usage</button>
      <button type="button" class="tab" data-tab="live">Live</button>`, `id="tab-live"`, `id="live-root"`, `<script src="/static/live.js"></script>`,
		"[/^live$/, () => showTab('live')]", "if (window.PortcullisLive) PortcullisLive.stop();", "if (name === 'live') PortcullisLive.render("} {
		if !strings.Contains(src, want) {
			t.Errorf("index.html lacks %q", want)
		}
	}
	js := webAsset(t, "live.js")
	for _, want := range []string{"document.visibilityState", "c.el.offsetParent !== null", "'/api/live'", "POLL_MS"} {
		if !strings.Contains(js, want) {
			t.Errorf("live.js lacks %q", want)
		}
	}
}
