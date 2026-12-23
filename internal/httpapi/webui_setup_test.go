package httpapi

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/templates"
)

// Apps & instances Task 7: the setup form shown before an instance first
// starts (Install… / + Add instance). The browser behaviour is checked
// against the harness (task-7-report.md); these tests pin the id derived
// from the label (CheckIDShape's rules), the create body for each groups
// mode and where a refusal of the Hub is shown.

// setupJS runs the setup form's helpers from the served page with stub
// state and answers expr (JSON).
func setupJS(t *testing.T, expr string) any {
	t.Helper()
	page := hubIndex(t)
	var src strings.Builder
	src.WriteString(`let catalogCache = {nextcloud: {manifest: {name: "Nextcloud", icon: "☁️", instances: "multi"}}};
const PortcullisSettings = { setupEditorHtml: o => '<span data-ed data-key="' + escapeHtml(o.key) + '"></span>', memoryHintHtml: (o, free) => o.profile_memory ? '<i data-mem-hint="' + o.key + ':' + free + '"></i>' : '' };
`)
	for _, c := range []string{"    const SLUG_FOLD = "} {
		j := strings.Index(page, c)
		if j < 0 {
			t.Fatalf("the hub index lacks %s", strings.TrimSpace(c))
		}
		src.WriteString(page[j : j+strings.Index(page[j:], "\n")+1])
	}
	i := strings.Index(page, "    const HOST_LABEL_RE = ")
	if i < 0 {
		t.Fatal("the hub index lacks HOST_LABEL_RE")
	}
	src.WriteString(page[i : i+strings.Index(page[i:], "\n")+1])
	for _, fn := range []string{"escapeHtml", "normHost", "hostProblem", "appName", "templateLabel", "modalHead", "deriveInstanceId", "idShapeProblem",
		"setupGroupNames", "setupHost", "setupFormHtml", "usersGroupChoices", "setupDerivedText", "setupProblems", "setupRequestBody", "setupErrorField",
		"setupIdTaken", "setupEmptyAllowed", "setupAfterCreate", "setupEnableNotice", "setupFlow"} {
		src.WriteString(hubFunc(t, page, fn))
	}
	var v any
	out := runNode(t, src.String()+"\nPromise.resolve("+expr+").then(v => process.stdout.write(JSON.stringify(v)));\n")
	if err := json.Unmarshal([]byte(out), &v); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	return v
}

// TestHubSetupDeriveID: a label gives "<template>-<its words>" by
// CheckIDShape's rules — lowercase ASCII letters and digits joined by
// single "-", no "portcullis" segment, at most 31 characters, never the
// template id itself; every derived id passes the Hub's own checks.
func TestHubSetupDeriveID(t *testing.T) {
	cases := map[string]string{
		"Family":                                "nextcloud-family",
		"Nextcloud family":                      "nextcloud-family",
		"  Team  A  ":                           "nextcloud-team-a",
		"Équipe Zürich":                         "nextcloud-equipe-zurich",
		"ops__2026--x":                          "nextcloud-ops-2026-x",
		"Portcullis team":                       "nextcloud-team",
		"portcullis":                            "",
		"Nextcloud":                             "",
		"":                                      "",
		"!!!":                                   "",
		"日本":                                    "",
		"a very long label that keeps going on": "nextcloud-a-very-long-label-tha",
		"Team-":                                 "nextcloud-team",
		"x portcullisx":                         "nextcloud-x-portcullisx",
		"Cloud <script>":                        "nextcloud-cloud-script",
		"Straße":                                "nextcloud-strasse",
		"Øresund":                               "nextcloud-oresund",
		"Æble":                                  "nextcloud-aeble",
		"Łódź":                                  "nextcloud-lodz",
		"Œuvre":                                 "nextcloud-oeuvre",
		"Đà Nẵng":                               "nextcloud-da-nang",
		"Þór":                                   "nextcloud-thor",
	}
	labels := make([]string, 0, len(cases))
	for k := range cases {
		labels = append(labels, k)
	}
	b, _ := json.Marshal(labels)
	got, ok := setupJS(t, string(b)+`.map(l => deriveInstanceId("nextcloud", l))`).([]any)
	if !ok || len(got) != len(labels) {
		t.Fatalf("derived = %v", got)
	}
	for i, l := range labels {
		id, _ := got[i].(string)
		if id != cases[l] {
			t.Errorf("%q → %q, want %q", l, id, cases[l])
		}
		if id == "" {
			continue
		}
		if err := templates.CheckIDShape(id); err != nil || !templates.InstanceIDRe.MatchString(id) || strings.HasPrefix(id, templates.ReservedInstancePrefix) {
			t.Errorf("%q → %q, which the Hub refuses (%v)", l, id, err)
		}
	}
	// A template id of several words isn't repeated either.
	if got := setupJS(t, `[deriveInstanceId("home-assistant", "Home Assistant upstairs"), deriveInstanceId("home-assistant", "Home office")]`); fmt.Sprint(got) != "[home-assistant-upstairs home-assistant-home-office]" {
		t.Errorf("multi-word template = %v", got)
	}
	// The id check says what CheckIDShape would refuse.
	shape := setupJS(t, `["nextcloud-a", "nextcloud", "Nextcloud-a", "1cloud", "next_cloud", "next--cloud", "next-", "next-portcullis-x", "a234567890123456789012345678901x", ""].map(i => idShapeProblem(i, "nextcloud"))`).([]any)
	for i, wantOK := range []bool{true, true, false, false, false, false, false, false, false, false} {
		if (shape[i] == "") != wantOK {
			t.Errorf("idShapeProblem #%d = %q", i, shape[i])
		}
	}
}

// TestHubSetupRequestBody: the form's POST /api/instances body for a
// first instance and a further one, groups new and existing (only the
// fields the manifest has), the hosts on the chosen domain, and setup
// values only when given.
func TestHubSetupRequestBody(t *testing.T) {
	got := setupJS(t, `(() => {
	  const ctx = {tid: "nextcloud", first: false, access: true, admin: true, setup: [], routers: [], domains: []};
	  const v = {label: "Family", id: "nextcloud-family", domain: "example.org", subs: {nextcloud: "Cloud-Family"}, mode: "new", users: "ignored", admins: "ignored", setup: {database: "mysql", default_quota: 20}};
	  const first = Object.assign({}, ctx, {first: true});
	  const usersOnly = Object.assign({}, ctx, {admin: false});
	  const none = Object.assign({}, ctx, {access: false, admin: false});
	  return [
	    setupRequestBody(ctx, v),
	    setupRequestBody(ctx, Object.assign({}, v, {mode: "existing", users: "family", admins: "lldap_admin", setup: {}})),
	    setupRequestBody(usersOnly, Object.assign({}, v, {mode: "existing", users: "family", admins: "x"})),
	    setupRequestBody(first, Object.assign({}, v, {id: "nextcloud", subs: {nextcloud: "", web: "files"}, domain: "team.example.net", setup: {}})),
	    setupRequestBody(none, Object.assign({}, v, {subs: {}, setup: {}})),
	  ];
	})()`)
	b, _ := json.Marshal(got)
	want := `[` +
		`{"template":"nextcloud","id":"nextcloud-family","label":"Family","hosts":{"nextcloud":"cloud-family.example.org"},"groups":{"mode":"new"},"setup":{"database":"mysql","default_quota":20}},` +
		`{"template":"nextcloud","id":"nextcloud-family","label":"Family","hosts":{"nextcloud":"cloud-family.example.org"},"groups":{"mode":"existing","users":"family","admins":"lldap_admin"}},` +
		`{"template":"nextcloud","id":"nextcloud-family","label":"Family","hosts":{"nextcloud":"cloud-family.example.org"},"groups":{"mode":"existing","users":"family"},"setup":{"database":"mysql","default_quota":20}},` +
		`{"template":"nextcloud","id":"nextcloud","label":"Family","hosts":{"nextcloud":"team.example.net","web":"files.team.example.net"},"groups":{"mode":"new"}},` +
		`{"template":"nextcloud","id":"nextcloud-family","label":"Family"}]`
	var w any
	json.Unmarshal([]byte(want), &w)
	if wb, _ := json.Marshal(w); string(b) != string(wb) {
		t.Errorf("bodies =\n%s\nwant\n%s", b, want)
	}
	// The body the Hub decodes strictly: every key one of the route's.
	var bodies []map[string]json.RawMessage
	json.Unmarshal(b, &bodies)
	for _, body := range bodies {
		for k := range body {
			if !strings.Contains("template id label hosts groups setup", k) {
				t.Errorf("unknown key %q", k)
			}
		}
	}

	// Checked before sending: label, id, hosts, missing groups, an
	// editor's own error.
	p := setupJS(t, `(() => {
	  const ctx = {tid: "nextcloud", first: false, access: true, admin: true, setup: [], routers: [{router: "nextcloud", subdomain: "cloud"}],
	    domains: [{name: "example.org", main: true, assignable: true}]};
	  return [
	    setupProblems(ctx, {label: "", id: "Bad_id", domain: "example.org", subs: {nextcloud: "a.b"}, mode: "existing", users: "", admins: "", setup: {}, bad: {"setup:default_quota": "at least 1"}}),
	    setupProblems(ctx, {label: "Family", id: "nextcloud-family", domain: "example.org", subs: {nextcloud: "cloud-family"}, mode: "new", users: "", admins: "", setup: {}, bad: {}}),
	    setupProblems(Object.assign({}, ctx, {first: true}), {label: "x".repeat(65), id: "anything", domain: "example.org", subs: {nextcloud: "cloud"}, mode: "existing", users: "family", admins: "", setup: {}, bad: {}}),
	  ].map(o => Object.keys(o).sort().join(","));
	})()`)
	if fmt.Sprint(p) != "[admins,hosts,id,label,setup:default_quota,users  admins,label]" {
		t.Errorf("problems = %q", p)
	}
}

// TestHubSetupErrorPlacement: every refusal the Hub answers a create
// with is shown next to its field — the real texts of the route — and
// the form has a slot for each field (the setup options' included); a
// hostile option label or key stays text.
func TestHubSetupErrorPlacement(t *testing.T) {
	e := newInstEnvWith(t, t.TempDir(), map[string][2]string{"dbapp": {dbappManifest, dbappCompose}}, nil)
	e.ll.AddGroup("family", "alice")
	if code, b := e.do(t, "root", "POST", "/api/instances", `{"template":"grafana","id":"grafana-taken","label":"Taken"}`); code != 202 {
		t.Fatalf("seed = %d %s", code, b)
	}
	waitIdle(t, e.s.Hub, "grafana-taken")
	cases := []struct{ body, field string }{
		{`{"template":"grafana","id":"grafana-x"}`, "label"},
		{`{"template":"grafana","id":"grafana-x","label":" x"}`, "label"},
		{`{"template":"grafana","id":"grafana-x","label":"x\u200b"}`, "label"},
		{`{"template":"grafana","id":"Bad_ID","label":"X"}`, "id"},
		{`{"template":"grafana","id":"grafana-portcullis","label":"X"}`, "id"},
		{`{"template":"grafana","id":"grafana-a--b","label":"X"}`, "id"},
		{`{"template":"grafana","id":"grafana-taken","label":"X"}`, "id"},
		{`{"template":"grafana","id":"home","label":"X"}`, "id"},
		{`{"template":"grafana","id":"grafana-x","label":"X","hosts":{"grafana":"a.b.example.org"}}`, "hosts"},
		{`{"template":"grafana","id":"grafana-x","label":"X","hosts":{"grafana":"grafana-taken.example.org"}}`, "hosts"},
		{`{"template":"grafana","id":"grafana-x","label":"X","hosts":{"grafana":"g.pending.example.net"}}`, "hosts"},
		{`{"template":"grafana","id":"grafana-x","label":"X","hosts":{"nope":"g.example.org"}}`, "hosts"},
		{`{"template":"grafana","id":"grafana-x","label":"X","groups":{"mode":"existing","users":"lldap_admin","admins":"lldap_admin"}}`, "users"},
		{`{"template":"grafana","id":"grafana-x","label":"X","groups":{"mode":"existing","users":"lldap_password_manager","admins":"lldap_admin"}}`, "users"},
		{`{"template":"grafana","id":"grafana-x","label":"X","groups":{"mode":"existing","users":"nope","admins":"lldap_admin"}}`, "users"},
		{`{"template":"grafana","id":"grafana-x","label":"X","groups":{"mode":"existing","users":"family","admins":"nope"}}`, "admins"},
		{`{"template":"grafana","id":"grafana-x","label":"X","groups":{"mode":"existing","users":"nope","admins":"nope"}}`, "users,admins"},
		{`{"template":"grafana","id":"grafana-x","label":"X","groups":{"mode":"existing","admins":"lldap_admin"}}`, "users"},
		{`{"template":"grafana","id":"grafana-x","label":"X","groups":{"mode":"existing","users":"family"}}`, "admins"},
		{`{"template":"dbapp","id":"dbapp-x","label":"X","setup":{"database":"oracle"}}`, "setup:database"},
		{`{"template":"dbapp","id":"dbapp-x","label":"X","setup":{"trash_days":7}}`, "setup:trash_days"},
	}
	type sent struct {
		Msg string            `json:"msg"`
		V   map[string]string `json:"v"`
	}
	var in []sent
	for _, c := range cases {
		code, b := e.do(t, "root", "POST", "/api/instances", c.body)
		if code != 400 && code != 409 {
			t.Fatalf("%s = %d %s, want a refusal", c.body, code, b)
		}
		var body struct {
			Groups struct{ Users, Admins string } `json:"groups"`
		}
		json.Unmarshal([]byte(c.body), &body)
		// The old UI's apiError reads a JSON answer's error (a refusal
		// that names its field, contract §11.9); the field it names is
		// the one the old UI places the message at.
		msg := strings.TrimSpace(b)
		var ans struct{ Error, Field, Code string }
		if json.Unmarshal([]byte(b), &ans) == nil && ans.Error != "" {
			msg = ans.Error
			want := map[string]string{"label": "label", "id": "id", "users": "groups.users", "admins": "groups.admins", "users,admins": "groups.users"}[c.field]
			if k, ok := strings.CutPrefix(c.field, "setup:"); ok {
				want = "setup." + k
			}
			if c.field == "hosts" {
				if !strings.HasPrefix(ans.Field, "hosts") {
					t.Errorf("%s: field %q, want hosts…", c.body, ans.Field)
				}
			} else if ans.Field != want || ans.Code == "" {
				t.Errorf("%s: field %q code %q, want %q", c.body, ans.Field, ans.Code, want)
			}
		} else {
			t.Errorf("%s: %q names no field", c.body, b)
		}
		in = append(in, sent{msg, map[string]string{"users": body.Groups.Users, "admins": body.Groups.Admins}})
	}
	b, _ := json.Marshal(in)
	got, ok := setupJS(t, `(() => {
	  const ctx = {tid: "grafana", setup: [{key: "database", label: "Database"}, {key: "default_quota", label: "Default quota"}, {key: "trash_days", label: "Trash days"}]};
	  return `+string(b)+`.map(c => setupErrorField(c.msg, ctx, c.v));
	})()`).([]any)
	if !ok || len(got) != len(cases) {
		t.Fatalf("fields = %v", got)
	}
	for i, c := range cases {
		if got[i] != c.field {
			t.Errorf("%q → %v, want %s", in[i].Msg, got[i], c.field)
		}
	}
	// Not about one field: the general slot.
	if f := setupJS(t, `["busy: create is running on this app", "users & groups is not available: the groups to bind can't be checked", "the template changed while creating: try again"].map(m => setupErrorField(m, {setup: []}, {}))`); fmt.Sprint(f) != "[general general general]" {
		t.Errorf("general = %v", f)
	}
	// A fixed choice (a started default instance's) is its option's.
	if f := setupJS(t, `setupErrorField("Database is fixed after the first start: changing it would mean moving the data (create a new instance and restore a backup into it)", {setup: [{key: "database", label: "Database"}]}, {})`); f != "setup:database" {
		t.Errorf("fixed = %v", f)
	}

	// The form's slots: one per field it shows, the general one, the
	// lock on a fixed choice; markup escaped.
	html, _ := setupJS(t, `setupFormHtml({tid: "nextcloud", first: false, access: true, admin: true, accessName: "users_nextcloud", adminName: "admin_nextcloud",
	  setup: [{key: "database", label: "Data<b>base</b>", fixed_after_start: true}, {key: "q\"><img src=x>", label: "Quota", description: "<i>GiB</i>"}]})`).(string)
	for _, want := range []string{`data-setup-err="label"`, `data-setup-err="id"`, `data-setup-err="hosts"`, `data-setup-err="users"`, `data-setup-err="admins"`,
		`data-setup-err="groups"`, `data-setup-err="setup:database"`, `data-setup-err="general"`, `data-setup-go="start">Start</button>`,
		`data-setup-go="save">Save without starting</button>`, `data-inst-close="1">Cancel</button>`, "🔒 fixed after the first start (changing it would mean moving the data)",
		"Data&lt;b&gt;base&lt;/b&gt;", "&lt;i&gt;GiB&lt;/i&gt;", "Change it any time in Settings.", "Nothing starts until you press Start.", "Set up ☁️ Nextcloud",
		`value="new" data-setup-groups-mode checked> New groups from the label`, `value="existing" data-setup-groups-mode> Existing groups`, "users: <code>users_&lt;id&gt;</code>"} {
		if !strings.Contains(html, want) {
			t.Errorf("the form lacks %q", want)
		}
	}
	for _, bad := range []string{"<b>base", "<img", "<i>GiB"} {
		if strings.Contains(html, bad) {
			t.Errorf("the form carries %q", bad)
		}
	}
	// The first instance: its id locked to the template's, the manifest's
	// groups; a template without groups asks nobody.
	first, _ := setupJS(t, `setupFormHtml({tid: "nextcloud", first: true, access: true, admin: false, accessName: "users_nextcloud", adminName: "", setup: []})`).(string)
	if !regexp.MustCompile(`id="setup-id" data-setup-id value="nextcloud" spellcheck="false" maxlength="31" readonly>`).MatchString(first) ||
		!strings.Contains(first, "users: <code>users_nextcloud</code>") || strings.Contains(first, "setup-admins") || strings.Contains(first, "Setup choices") {
		t.Errorf("first instance form = %s", first)
	}
	if bare, _ := setupJS(t, `setupFormHtml({tid: "nextcloud", first: false, access: false, admin: false, setup: []})`).(string); strings.Contains(bare, "Who can use it") {
		t.Error("a template without groups asks who can use it")
	}
	// Users choices: no built-in, administrator or permission group.
	if g := setupJS(t, `usersGroupChoices({groups: [{name: "family"}, {name: "lldap_admin", builtin: true}, {name: "it", admin: true}, {name: "inviters"}, {name: "team"}], permissions: {invite: "inviters"}}).map(g => g.name)`); fmt.Sprint(g) != "[family team]" {
		t.Errorf("users choices = %v", g)
	}
}

// TestHubSetupFirstGroupsWording: a first instance's "New groups" says
// that only users_<template> / admin_<template> are created; another
// manifest group is only a warning (§11.9 "First instance").
func TestHubSetupFirstGroupsWording(t *testing.T) {
	got := setupJS(t, `[
	  setupDerivedText({users: "users_nextcloud", admins: "admin_nextcloud", tid: "nextcloud"}),
	  setupDerivedText({users: "family", admins: "admin_nextcloud", tid: "nextcloud"}),
	  setupDerivedText({users: "family", admins: "it", tid: "nextcloud"}),
	  setupDerivedText({users: "users_nextcloud-x", admins: ""})]`).([]any)
	want := [][]string{
		{"users_nextcloud / admin_nextcloud are created empty if missing", "add people on People."},
		{"users_nextcloud / admin_nextcloud are created empty if missing", "the Hub doesn't create <code>family</code> (only a warning)", "make sure it exists"},
		{"the Hub doesn't create <code>family</code> or <code>it</code> (only a warning)", "make sure they exist"},
		{"users: <code>users_nextcloud-x</code> — created empty"},
	}
	for i, w := range want {
		for _, part := range w {
			if !strings.Contains(got[i].(string), part) {
				t.Errorf("%d: %q lacks %q", i, got[i], part)
			}
		}
	}
	if strings.Contains(got[2].(string), "are created empty") {
		t.Errorf("no conventional group, yet: %q", got[2])
	}
}

// TestHubSetupSmallRules: an id an instance already has is said early;
// an optional size / duration left empty is sent as nothing, a required
// one, one with a default or a filled one isn't.
func TestHubSetupSmallRules(t *testing.T) {
	got := setupJS(t, `(() => {
	  const ed = (num, unl) => ({querySelector: s => s === '[data-part="num"]' ? {value: num} : s === '[data-part="unl"]' ? (unl === undefined ? null : {checked: unl}) : null});
	  const list = [{id: "nextcloud"}, {id: "nextcloud-family"}];
	  return [setupIdTaken("nextcloud-family", list), setupIdTaken("nextcloud-team", list), setupIdTaken("", list),
	    setupEmptyAllowed({type: "size"}, ed("")), setupEmptyAllowed({type: "duration"}, ed(" ")), setupEmptyAllowed({type: "size", required: true}, ed("")),
	    setupEmptyAllowed({type: "size", default: "1GiB"}, ed("")), setupEmptyAllowed({type: "size"}, ed("", true)), setupEmptyAllowed({type: "size"}, ed("3")),
	    setupEmptyAllowed({type: "int"}, ed(""))];
	})()`)
	if fmt.Sprint(got) != "[true false false true true false false false false false]" {
		t.Errorf("rules = %v", got)
	}
}

// TestHubSetupStartFlow: the decisions after Start / Save without
// starting — a form cancelled or replaced while the create ran starts
// nothing (no LAN check, no enable) and the page says "Created. Not
// started."; an enable that fails lands on the page with its notice and
// error; a refused create opens nothing; Save without starting never
// enables; a declined LAN check doesn't enable.
func TestHubSetupStartFlow(t *testing.T) {
	got := setupJS(t, `(async () => {
	  const run = async (start, o) => {
	    const log = [];
	    const d = {
	      create: async () => { log.push("create"); if (o.refuse) throw new Error("refused"); return {warnings: ["w1"]}; },
	      refused: e => log.push("refused:" + e.message),
	      isOpen: () => !o.cancelled,
	      close: () => log.push("close"),
	      page: (n, w) => log.push("page:" + n + ":" + w.join(",")),
	      confirmLan: async () => { log.push("lan"); return !o.declined; },
	      enable: async () => { log.push("enable"); if (o.fail) throw Object.assign(new Error("compose up failed"), {status: 500}); return {warnings: ["w2"]}; },
	      notice: f => log.push("notice:" + f.notice + ":" + f.warnings.join(",") + (f.error ? ":error=" + f.error.message : "")),
	    };
	    const out = await setupFlow(start, d);
	    return out + " | " + log.join(" | ");
	  };
	  return [await run(true, {cancelled: true}), await run(true, {fail: true}), await run(true, {}), await run(false, {}),
	    await run(true, {refuse: true}), await run(true, {declined: true}), await run(false, {cancelled: true})];
	})()`)
	want := []string{
		"created | create | close | page:Created. Not started.:w1",
		"enable failed | create | close | page:Created. Starting it…:w1 | lan | enable | notice:Created, but it didn't start: the instance stays created and stopped.:w1:error=compose up failed",
		"started | create | close | page:Created. Starting it…:w1 | lan | enable | notice:Started.:w1,w2",
		"created | create | close | page:Created. Nothing runs yet: review its settings and groups, then press Enable.:w1",
		"refused | create | refused:refused",
		"not started | create | close | page:Created. Starting it…:w1 | lan | notice:Created, not started: press Enable once its ports are blocked from the internet.:w1",
		"created | create | close | page:Created. Not started.:w1",
	}
	l, ok := got.([]any)
	if !ok || len(l) != len(want) {
		t.Fatalf("flows = %v", got)
	}
	for i, w := range want {
		if l[i] != w {
			t.Errorf("flow %d:\n got %v\nwant %s", i, l[i], w)
		}
	}
}

// TestSettingsSetupEditors: settings.js's setup editors — a group /
// groups option carries the picker (data-pick="group"), a size default
// written "10GiB" shows in its unit.
func TestSettingsSetupEditors(t *testing.T) {
	src := webAsset(t, "settings.js")
	got := runNode(t, `const window = {escapeHtml: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')};
`+src+`
const S = window.PortcullisSettings;
process.stdout.write(JSON.stringify([S.setupEditorHtml({key: "team", type: "group"}), S.setupEditorHtml({key: "teams", type: "groups"}),
  S.setupEditorHtml({key: "quota", type: "size", default: "10GiB"})]));
`)
	var l []string
	if err := json.Unmarshal([]byte(got), &l); err != nil || len(l) != 3 {
		t.Fatalf("editors = %s (%v)", got, err)
	}
	for i := 0; i < 2; i++ {
		if !strings.Contains(l[i], `data-pick="group"`) {
			t.Errorf("group editor %d lacks the picker: %s", i, l[i])
		}
	}
	if !strings.Contains(l[2], `value="10"`) || !strings.Contains(l[2], `<option value="GiB" selected>`) {
		t.Errorf("size editor = %s", l[2])
	}
}

// TestSetupResourceWarningsNode: the setup form shows RAM and disk
// warnings when the host has less than the template's min_memory_mib /
// min_disk_gib; warnings never block Install.
func TestSetupResourceWarningsNode(t *testing.T) {
	page := hubIndex(t)
	// A template with resources.
	catalog := `{"nextcloud": {` +
		`"id": "nextcloud", "source": "portcullis",` +
		`"manifest": {"name": "Nextcloud", "icon": "☁️", "instances": "multi",` +
		`"auth": {"method": "native-oidc", "group_access": true, "group_admin": true},` +
		`"resources": {"min_memory_mib": 4096, "min_disk_gib": 18}}}}`

	// Low resources: 2 GiB RAM, 12 GiB free disk.
	out := setupFormWithResources(t, page, catalog, 2<<30, 12<<30)
	t.Logf("Setup form HTML length: %d", len(out))
	t.Logf("Has 'This app needs': %v", strings.Contains(out, "This app needs"))
	t.Logf("Has 'Start button': %v", strings.Contains(out, "data-setup-go"))
	if !strings.Contains(out, "This app needs about 4 GiB of RAM; this server has 2 GiB") {
		t.Error("the RAM warning is missing")
	}
	if !strings.Contains(out, "It may not start or may slow other apps.") {
		t.Error("the RAM warning detail is missing")
	}
	if !strings.Contains(out, "This app needs about 18 GiB of free disk; this server has 12 GiB free.") {
		t.Error("the disk warning is missing")
	}
	if !strings.Contains(out, `data-setup-go="start"`) {
		t.Error("the Start button is missing")
	}
	if strings.Contains(out, "disabled") {
		t.Error("the Start button is disabled (should stay enabled)")
	}

	// OK resources: 8 GiB RAM, 40 GiB free.
	out = setupFormWithResources(t, page, catalog, 8<<30, 40<<30)
	if strings.Contains(out, "This app needs about 4 GiB of RAM; this server has 8 GiB") {
		t.Error("the RAM warning is shown when it shouldn't be")
	}
	if strings.Contains(out, "This app needs about 18 GiB of free disk; this server has 40 GiB free") {
		t.Error("the disk warning is shown when it shouldn't be")
	}
}

// setupFormWithResources renders the setup form with given host resources.
func setupFormWithResources(t *testing.T, page, catalog string, memBytes, diskFreeBytes int64) string {
	t.Helper()
	src := fmt.Sprintf(`
let catalogCache = JSON.parse(%s);
`, jsonQ(catalog))
	var sb strings.Builder
	sb.WriteString(src)
	// Add stub for PortcullisSettings.setupEditorHtml
	sb.WriteString(`const PortcullisSettings = { setupEditorHtml: o => '<span data-ed data-key="' + (o.key || '') + '"></span>', memoryHintHtml: () => '' };` + "\n")
	for _, fn := range []string{"escapeHtml", "appName", "templateLabel", "modalHead", "setupGroupNames", "setupDerivedText", "setupFormHtml"} {
		sb.WriteString(hubFunc(t, page, fn))
	}
	sb.WriteString(fmt.Sprintf(`
try {
  const ctx = { tid: 'nextcloud', first: true, access: true, admin: true, setup: [], freeMem: %d, freeDisk: %d };
  const h = setupFormHtml(ctx);
  process.stdout.write(h);
} catch (e) {
  process.stderr.write('Error: ' + String(e && e.stack || e));
  process.exit(1);
}
`, memBytes, diskFreeBytes))
	return runNode(t, sb.String())
}

func jsonQ(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// TestSettingsMemoryHint: settings.js's memory hint (contract §13.18) —
// one line per value of a profiles option that starts services, amber
// with the free figure when the value adds more than the server has
// free, plain without a figure; nothing for options without the field.
func TestSettingsMemoryHint(t *testing.T) {
	src := webAsset(t, "settings.js")
	got := runNode(t, `const window = {escapeHtml: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')};
`+src+`
const S = window.PortcullisSettings;
const o = {key: "fulltext_search", type: "enum", options: [{value: "off", label: "Off"}, {value: "on", label: "On"}],
  profile_memory: {on: {bytes: 2147483648, services: ["nextcloud-search", "nextcloud-search-indexer"]}}};
const db = {key: "database", type: "enum", options: [{value: "postgres", label: "PostgreSQL <x>"}],
  profile_memory: {postgres: {bytes: 536870912, services: ["nextcloud-postgres"], unlimited: ["helper"]}}};
process.stdout.write(JSON.stringify([S.memoryHintHtml(o, null), S.memoryHintHtml(o, 1610612736), S.memoryHintHtml(o, 4294967296),
  S.memoryHintHtml(db, null), S.memoryHintHtml({key: "x", type: "enum", options: []}, 0)]));
`)
	var l []string
	if err := json.Unmarshal([]byte(got), &l); err != nil || len(l) != 5 {
		t.Fatalf("hints = %s (%v)", got, err)
	}
	if want := `<div class="ps-hint" data-mem-hint="on">On adds up to 2 GiB of memory (nextcloud-search, nextcloud-search-indexer).</div>`; l[0] != want {
		t.Errorf("no figure:\n got %s\nwant %s", l[0], want)
	}
	if !strings.Contains(l[1], `class="ps-warn setup-warn"`) || !strings.Contains(l[1], "more than this server has free (1.5 GiB)") {
		t.Errorf("low memory = %s", l[1])
	}
	if strings.Contains(l[2], "warn") {
		t.Errorf("enough memory warns: %s", l[2])
	}
	if !strings.Contains(l[3], "PostgreSQL &lt;x> adds up to 512 MiB of memory (nextcloud-postgres), plus helper without a memory limit.") {
		t.Errorf("database hint = %s", l[3])
	}
	if l[4] != "" {
		t.Errorf("an option without profile_memory = %q", l[4])
	}
}

// TestSetupFormMemoryHint: the setup form shows each setup choice's
// memory hint with the server's free memory.
func TestSetupFormMemoryHint(t *testing.T) {
	v := setupJS(t, `setupFormHtml({tid: "nextcloud", first: true, setup: [{key: "fulltext_search", type: "enum", setup: true, options: [], profile_memory: {on: {bytes: 1}}}], freeMem: 42})`)
	if s, _ := v.(string); !strings.Contains(s, `data-mem-hint="fulltext_search:42"`) {
		t.Errorf("setup form = %v", v)
	}
}
