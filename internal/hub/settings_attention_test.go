package hub

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
)

// emptyTab is a tab with nothing to show.
var emptyTab = SettingsTabAttention{Count: 0, Tone: "", Reasons: []string{}, Items: []AttentionItem{}}

// tabWant is a tab's count, tone and reasons (its items: checkItems).
type tabWant struct {
	Count   int
	Tone    string
	Reasons []string
}

// wantOf is a tab without its items; its count must be len(items).
func wantOf(t *testing.T, at, tab string, a SettingsTabAttention) tabWant {
	t.Helper()
	if a.Count != len(a.Items) {
		t.Errorf("%s: %s count %d but %d items: %+v", at, tab, a.Count, len(a.Items), a.Items)
	}
	return tabWant{a.Count, a.Tone, a.Reasons}
}

// checkTabs: a has every key of SettingsSections and nothing else; the
// tabs in want are as given, every other one is emptyTab.
func checkTabs(t *testing.T, at string, a SettingsAttention, want map[string]tabWant) {
	t.Helper()
	if got := slices.Sorted(maps.Keys(a.Tabs)); !slices.Equal(got, slices.Sorted(slices.Values(SettingsSections))) {
		t.Errorf("%s: tabs = %v, want %v", at, got, SettingsSections)
	}
	for _, k := range SettingsSections {
		w, ok := want[k]
		if !ok {
			w = tabWant{0, "", []string{}}
		}
		if g := wantOf(t, at, k, a.Tabs[k]); !reflect.DeepEqual(g, w) {
			t.Errorf("%s: %s = %+v, want %+v", at, k, g, w)
		}
	}
}

// TestSettingsAttention: one case per rule row (contract §11.7), the
// fixture's two (a domain not ready, a void owed), danger winning, the
// plural forms, and an empty Hub.
func TestSettingsAttention(t *testing.T) {
	ctx := context.Background()

	// An empty Hub: every tab {0, "", []}, count 0, tone "".
	f := newFixture(t)
	a := f.h.SettingsAttention(ctx)
	checkTabs(t, "empty", a, nil)
	if a.Count != 0 || a.Tone != "" {
		t.Errorf("empty: count %d tone %q", a.Count, a.Tone)
	}
	b, err := json.Marshal(a.Tabs["mail"])
	if err != nil || string(b) != `{"count":0,"tone":"","reasons":[],"items":[]}` {
		t.Errorf("empty tab JSON = %s %v", b, err)
	}

	// The fixture's two: a domain in dns_pending (a ready one doesn't
	// count) and a void owed.
	f.h.mu.Lock()
	f.h.st.Domains = []state.KnownDomain{{Name: "team-a.example.net", State: DomainReady}, {Name: "team-b.example.org", State: "dns_pending"}}
	f.h.st.Mail.VoidOwed = &state.MailVoid{Reason: state.MailVoidWire, Since: time.Now()}
	f.h.mu.Unlock()
	a = f.h.SettingsAttention(ctx)
	checkTabs(t, "fixture", a, map[string]tabWant{
		"network": {1, "warn", []string{"1 domain needs attention"}},
		"mail":    {1, "warn", []string{"a void of the mail passwords is owed"}},
	})
	if a.Count != 2 || a.Tone != "warn" {
		t.Errorf("fixture: count %d tone %q, want 2 warn", a.Count, a.Tone)
	}

	// An offline server: tone danger (a ready one doesn't count).
	f.h.mu.Lock()
	f.h.st.Servers = map[string]state.Server{"nas": {Name: "NAS", State: ServerOffline}, "pi": {Name: "Pi", State: ServerReady}}
	f.h.mu.Unlock()
	a = f.h.SettingsAttention(ctx)
	if g := wantOf(t, "offline", "servers", a.Tabs["servers"]); !reflect.DeepEqual(g, tabWant{1, "danger", []string{"1 server offline"}}) {
		t.Errorf("servers = %+v", g)
	}
	if a.Count != 3 || a.Tone != "danger" {
		t.Errorf("offline: count %d tone %q, want 3 danger", a.Count, a.Tone)
	}

	// Every row, plural forms where a row counts.
	f = newFixture(t)
	h := f.h
	setSignIn(f, func(si *state.SignIn) {
		si.Methods["password"], si.Methods["totp"] = true, true
		b := si.Templates["password-and-code"]
		b.Enabled = true
		si.Templates["password-and-code"] = b
		si.Core["hub"], si.Core["people"] = "password-and-code", "password-and-code"
	})
	h.mds.mu.Lock()
	h.mds.meta, h.mds.status.Err = nil, "the download failed"
	h.mds.mu.Unlock()
	h.mu.Lock()
	h.st.Domains = []state.KnownDomain{{Name: "a.example.net", State: "dns_pending"}, {Name: "b.example.net", State: "cert_failed"}}
	h.st.Folders = map[string]state.Folder{"media": {Name: "Media"}, "docs": {Name: "Docs"}, "photos": {Name: "Photos"}, "music": {Name: "Music"}, "books": {Name: "Books"}}
	h.st.Mail.VoidOwed = &state.MailVoid{Reason: state.MailVoidWire, Since: time.Now()}
	h.st.Mail.PendingRemoval = &state.MailPendingRemoval{Since: time.Now(), Accounts: []state.MailPendingAccount{{Username: "bob"}}}
	h.st.Mail.Held = &state.MailHold{Reason: "the template changed", Since: time.Now()}
	h.st.AI.Enabled = true
	h.st.Servers = map[string]state.Server{"a": {State: ServerOffline}, "b": {State: ServerOffline}}
	h.mu.Unlock()
	h.opsMu.Lock()
	h.ops[opKeyFolder("media")] = OpRecord{Op: "apply", OK: false, Error: "chown failed"}
	h.ops[opKeyFolder("docs")] = OpRecord{Op: "apply", OK: false, Error: "setfacl failed"}
	h.ops[opKeyFolder("photos")] = OpRecord{Op: "apply", OK: true}
	// A stopped apply (Stop accepted, undo finished: ok false, no error)
	// is no failure (contract §11.7); a running one hasn't ended.
	stoppedAt := time.Now()
	h.ops[opKeyFolder("music")] = OpRecord{Op: "apply", OK: false, StoppedAt: &stoppedAt}
	h.ops[opKeyFolder("books")] = OpRecord{Op: "apply", Running: true}
	h.ops[opKeyFolder("gone")] = OpRecord{Op: "apply", OK: false, Error: "a folder no longer there"}
	h.opsMu.Unlock()
	h.sshrt.mu.Lock()
	h.sshrt.caProblems = []string{"no user CA", "enroll's SSH CA can't be read"}
	h.sshrt.mu.Unlock()
	h.sourceSyncStMu.Lock()
	h.sourceSyncSt = &SourceSyncStatus{OK: false, MissingTemplates: []string{"gitea", "wiki"}}
	h.sourceSyncStMu.Unlock()

	a = h.SettingsAttention(ctx)
	checkTabs(t, "every row", a, map[string]tabWant{
		"signin":  {3, "warn", []string{"2 core pages open with a weak sign-in", "the FIDO list is stale"}},
		"network": {2, "warn", []string{"2 domains need attention"}},
		"storage": {2, "warn", []string{"2 shared folders with a failed apply"}},
		"mail": {3, "warn", []string{"a void of the mail passwords is owed", "a mailbox removal waits for your confirmation",
			"the mail server's template change waits for confirmation"}},
		"ai":      {1, "warn", []string{"AI support is on, but core's mcp-gate isn't installed"}},
		"servers": {2, "danger", []string{"2 servers offline"}},
		"ssh":     {2, "warn", []string{"2 SSH problems"}},
		"sources": {3, "danger", []string{"the last template source sync failed", "2 apps have no template"}},
	})
	if a.Count != 18 || a.Tone != "danger" {
		t.Errorf("every row: count %d tone %q, want 18 danger", a.Count, a.Tone)
	}
	// One item per thing counted, each with what to do and where: the
	// Settings page lists exactly these (TestSettingsAttentionItems' rule).
	keys := map[string][]string{}
	for _, tab := range SettingsSections {
		for _, it := range a.Tabs[tab].Items {
			keys[tab] = append(keys[tab], it.Key)
			if it.Title == "" || it.Action == "" || it.Href == "" || it.Link == "" || it.Tone != a.Tabs[tab].Tone && tab != "sources" {
				t.Errorf("%s item %+v: a title, an action, a link and the tab's tone", tab, it)
			}
		}
	}
	if want := map[string][]string{
		"signin":  {"weak_core:hub", "weak_core:people", "fido_list"},
		"network": {"domain:a.example.net", "domain:b.example.net"},
		"storage": {"folder_failed:docs", "folder_failed:media"},
		"mail":    {"mail_void", "mail_removal", "mail_held"},
		"ai":      {"ai_gate"},
		"servers": {"server_offline:a", "server_offline:b"},
		"ssh":     {"ssh:0", "ssh:1"},
		"sources": {"source_sync", "no_template:gitea", "no_template:wiki"},
	}; !reflect.DeepEqual(keys, want) {
		t.Errorf("item keys = %v\nwant %v", keys, want)
	}
	// No provider wired: the held item points at its own tab.
	if it := a.Tabs["mail"].Items[2]; it.Href != "/settings/?section=mail" {
		t.Errorf("held without a provider: href %q", it.Href)
	}
	h.mu.Lock()
	h.st.Mail.Provider = &state.MailProvider{Instance: "stalwart", Template: "stalwart"}
	h.mu.Unlock()
	if it := h.SettingsAttention(ctx).Tabs["mail"].Items[2]; it.Href != "/apps/instance/?id=stalwart&tab=mail" || it.Link != "Review and confirm on its Mail tab" || it.At == nil {
		t.Errorf("held: %+v, want the instance's Mail tab and the hold's time", it)
	}
	if it := a.Tabs["sources"].Items[1]; it.Href != "/apps/instance/?id=gitea" || it.Tone != "danger" {
		t.Errorf("no template: %+v", it)
	}

	// The singular forms.
	setSignIn(f, func(si *state.SignIn) { si.Core["people"] = "strong" })
	h.mu.Lock()
	h.st.Servers = map[string]state.Server{"a": {State: ServerOffline}}
	h.mu.Unlock()
	h.opsMu.Lock()
	delete(h.ops, opKeyFolder("docs"))
	h.opsMu.Unlock()
	h.sshrt.mu.Lock()
	h.sshrt.caProblems = []string{"no user CA"}
	h.sshrt.mu.Unlock()
	h.sourceSyncStMu.Lock()
	h.sourceSyncSt = &SourceSyncStatus{OK: true, MissingTemplates: []string{"gitea"}}
	h.sourceSyncStMu.Unlock()
	a = h.SettingsAttention(ctx)
	for tab, want := range map[string][]string{
		"signin":  {"1 core page opens with a weak sign-in", "the FIDO list is stale"},
		"storage": {"1 shared folder with a failed apply"},
		"servers": {"1 server offline"},
		"ssh":     {"1 SSH problem"},
		"sources": {"1 app has no template"},
	} {
		if g := a.Tabs[tab].Reasons; !slices.Equal(g, want) {
			t.Errorf("singular %s = %q, want %q", tab, g, want)
		}
	}

	// A confirmed removal, a running sync and AI with the gate: nothing.
	h.mu.Lock()
	pr := h.st.Mail.PendingRemoval
	pr.ConfirmedHash = pendingHash(pr)
	h.st.Mail.VoidOwed, h.st.Mail.Held = nil, nil
	h.mu.Unlock()
	h.sourceSyncStMu.Lock()
	h.sourceSyncSt = &SourceSyncStatus{Running: true}
	h.sourceSyncStMu.Unlock()
	a = h.SettingsAttention(ctx)
	if g := a.Tabs["mail"]; !reflect.DeepEqual(g, emptyTab) {
		t.Errorf("confirmed removal: mail = %+v", g)
	}
	if g := a.Tabs["sources"]; !reflect.DeepEqual(g, emptyTab) {
		t.Errorf("running sync: sources = %+v", g)
	}

	// A failing tab is 0; every other tab is unchanged.
	before := h.SettingsAttention(ctx)
	h.FailSettingsTabForTest("ssh")
	a = h.SettingsAttention(ctx)
	if g := a.Tabs["ssh"]; !reflect.DeepEqual(g, emptyTab) {
		t.Errorf("failing ssh = %+v", g)
	}
	for _, k := range SettingsSections {
		if k != "ssh" && !reflect.DeepEqual(a.Tabs[k], before.Tabs[k]) {
			t.Errorf("failing ssh changed %s: %+v, was %+v", k, a.Tabs[k], before.Tabs[k])
		}
	}
	if a.Count != before.Count-before.Tabs["ssh"].Count {
		t.Errorf("failing ssh: count %d, was %d", a.Count, before.Count)
	}
	h.FailSettingsTabForTest("")
}

// failDomains is a domains service that fails the test when it is used.
type failDomains struct {
	DomainsAPI
	t *testing.T
}

func (d failDomains) Available() error {
	d.t.Error("SettingsAttention called the domains service")
	return errors.New("called")
}

// The fakes below embed a nil interface: any call but the ones they
// define panics. SettingsAttention recovers a panic per tab (that tab
// reads 0), so a call shows as a wrong tab below as well as in the log.

// failIdP is an IdP whose every call panics.
type failIdP struct{ IdP }

// failMail is a mail provider client whose every call panics.
type failMail struct{ MailAPI }

// failAgent is a worker agent backend whose every call panics.
type failAgent struct{ runtime.Instances }

// TestSettingsAttentionNoNetwork: SettingsAttention reads cached state
// only. With a domains service, an IdP, a mail provider client and a
// worker's agent that fail when called, it still answers every tab from
// the last known states.
func TestSettingsAttentionNoNetwork(t *testing.T) {
	f := newFixture(t)
	h := f.h
	h.SetDomainsAPI(failDomains{t: t})
	h.SetMailAPI(failMail{})
	h.mu.Lock()
	h.idp = failIdP{}
	h.st.Domains = []state.KnownDomain{{Name: "team-b.example.org", State: "dns_pending"}}
	h.st.Mail.VoidOwed = &state.MailVoid{Reason: state.MailVoidWire, Since: time.Now()}
	h.st.Mail.Provider = &state.MailProvider{Instance: "stalwart"}
	h.st.AI.Enabled = true
	h.st.Servers = map[string]state.Server{"nas": {Name: "NAS", State: ServerOffline}, "pi": {Name: "Pi", State: ServerReady}}
	h.mu.Unlock()
	h.setServer("pi", &serverRT{Name: "Pi", State: ServerReady, RT: failAgent{}})
	h.sourceSyncStMu.Lock()
	h.sourceSyncSt = &SourceSyncStatus{OK: false}
	h.sourceSyncStMu.Unlock()

	a := h.SettingsAttention(context.Background())
	checkTabs(t, "no network", a, map[string]tabWant{
		"network": {1, "warn", []string{"1 domain needs attention"}},
		"mail":    {1, "warn", []string{"a void of the mail passwords is owed"}},
		"ai":      {1, "warn", []string{"AI support is on, but core's mcp-gate isn't installed"}},
		"servers": {1, "danger", []string{"1 server offline"}},
		"sources": {1, "warn", []string{"the last template source sync failed"}},
	})
	if a.Count != 5 || a.Tone != "danger" {
		t.Errorf("count %d tone %q, want 5 danger", a.Count, a.Tone)
	}
}
