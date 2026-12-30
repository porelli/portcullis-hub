package hub

import (
	"context"
	"fmt"
	"log"
	"maps"
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"
)

// Settings attention (contract §11.7, Plan 7.0): per Settings tab, how
// many things there need an administrator, why (the Hub's own words) and
// how bad. GET /api/nav-counts carries it as settings; the Settings page
// badges its tabs with it and the sidebar its Settings item.
//
// Every rule reads state the Hub already keeps (state.yaml, the op
// records, the last sync's status, the FIDO list's status, the SSH CA
// problems): never core, Keycloak, the domains service, a mail provider
// or an agent. A rule's read that fails (a panic) gives its tab 0 and is
// logged; the other tabs are unaffected.

// SettingsTabAttention is one Settings tab's attention (contract §11.7).
type SettingsTabAttention struct {
	Count   int      `json:"count"`
	Tone    string   `json:"tone"`    // "" (count 0) | warn | danger
	Reasons []string `json:"reasons"` // [] when count is 0; plain text, the Hub's own words
	// Items: every thing Count counts (Count == len(Items)); the Settings
	// page lists each with what to do.
	Items []AttentionItem `json:"items"`
}

// SettingsAttention is every Settings tab's attention.
type SettingsAttention struct {
	// Tabs has every key of SettingsSections, always.
	Tabs  map[string]SettingsTabAttention `json:"tabs"`
	Count int                             `json:"count"` // the sum of the tabs' counts
	Tone  string                          `json:"tone"`  // danger when any tab is danger, else warn when Count > 0, else ""
}

// The tones of a tab, a reason and the whole (SettingsAttention.Tone;
// "" = nothing to show).
const (
	SettingsToneWarn   = "warn"
	SettingsToneDanger = "danger"
)

// SettingsSections are the Settings page's tabs, in their order.
var SettingsSections = []string{"signin", "network", "storage", "mail", "ai", "servers", "ssh", "sources"}

// settingsRow is one rule's outcome: its items (none = nothing to
// say), the reason the tab's badge words use and its tone.
type settingsRow struct {
	items  []AttentionItem
	reason string
	tone   string
}

// n is how many things the row counts: always its items.
func (r settingsRow) n() int { return len(r.items) }

// settingsTabLabels are the Settings tabs' names, as the page shows them.
var settingsTabLabels = map[string]string{
	"signin": "Sign-in", "network": "Network", "storage": "Storage", "mail": "Mail",
	"ai": "AI", "servers": "Servers", "ssh": "SSH", "sources": "Template sources",
}

// attentionRow is a rule's row: the items get tone, and tab's address
// ("Open Settings → <tab>") when they name no other.
func attentionRow(tab, tone, reason string, items []AttentionItem) settingsRow {
	for i := range items {
		items[i].Tone = tone
		if items[i].Href == "" {
			items[i].Href, items[i].Link = settingsHref(tab), "Open Settings → "+settingsTabLabels[tab]
		}
	}
	return settingsRow{items: items, reason: reason, tone: tone}
}

// countReason is "<n> <one>" for 1, else "<n> <many>" ("1 domain needs
// attention", "2 domains need attention").
func countReason(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return strconv.Itoa(n) + " " + many
}

// one is a single item when b, else none.
func one(b bool, it AttentionItem) []AttentionItem {
	if !b {
		return nil
	}
	return []AttentionItem{it}
}

// SettingsAttention reads cached state only: no call to core, Keycloak, a
// provider or an agent.
func (h *Hub) SettingsAttention(ctx context.Context) SettingsAttention {
	out := SettingsAttention{Tabs: make(map[string]SettingsTabAttention, len(SettingsSections))}
	for _, tab := range SettingsSections {
		rows, err := h.settingsTabRows(tab)
		if err != nil {
			log.Printf("settings attention: the %s tab couldn't be read: %v", tab, err)
			rows = nil
		}
		a := SettingsTabAttention{Reasons: []string{}, Items: []AttentionItem{}}
		for _, r := range rows {
			if r.n() == 0 {
				continue
			}
			a.Items = append(a.Items, r.items...)
			a.Reasons = append(a.Reasons, r.reason)
			if r.tone == SettingsToneDanger {
				a.Tone = SettingsToneDanger
			}
		}
		a.Count = len(a.Items)
		if a.Count > 0 && a.Tone == "" {
			a.Tone = SettingsToneWarn
		}
		out.Tabs[tab] = a
		out.Count += a.Count
		if a.Tone == SettingsToneDanger {
			out.Tone = SettingsToneDanger
		}
	}
	if out.Count > 0 && out.Tone == "" {
		out.Tone = SettingsToneWarn
	}
	return out
}

// FailSettingsTabForTest makes tab's attention read fail ("" = none
// fails). Tests only: it refuses to work outside them.
func (h *Hub) FailSettingsTabForTest(tab string) {
	if !testing.Testing() {
		panic("FailSettingsTabForTest: refuses to work outside tests")
	}
	if tab == "" {
		h.settingsFail.Store(nil)
		return
	}
	h.settingsFail.Store(&tab)
}

// settingsTabRows is tab's rules (contract §11.7's table); a panic in a
// read is its error.
func (h *Hub) settingsTabRows(tab string) (rows []settingsRow, err error) {
	defer func() {
		if p := recover(); p != nil {
			rows, err = nil, fmt.Errorf("panic: %v", p)
		}
	}()
	if f := h.settingsFail.Load(); f != nil && *f == tab {
		return nil, fmt.Errorf("failing for a test")
	}
	switch tab {
	case "signin":
		return h.settingsSignIn(), nil
	case "network":
		return h.settingsNetwork(), nil
	case "storage":
		return h.settingsStorage(), nil
	case "mail":
		return h.settingsMail(), nil
	case "ai":
		return h.settingsAI(), nil
	case "servers":
		return h.settingsServers(), nil
	case "ssh":
		return h.settingsSSH(), nil
	case "sources":
		return h.settingsSources(), nil
	}
	return nil, fmt.Errorf("unknown tab %q", tab)
}

// settingsSignIn: the core pages with a weak sign-in (SignInView's
// core_warnings) and a stale or unavailable FIDO list (its mds_warning).
func (h *Hub) settingsSignIn() []settingsRow {
	weak := func() []string {
		h.mu.RLock()
		defer h.mu.RUnlock()
		return h.weakCoreKeysLocked()
	}()
	var pages []AttentionItem
	for _, k := range weak {
		pages = append(pages, AttentionItem{
			Key:    "weak_core:" + k,
			Title:  "The " + corePageName(k) + " opens with a password and a code: both can be phished.",
			Action: "Pick a sign-in with a passkey or a certificate for it under Core pages on the Sign-in tab.",
		})
	}
	mds := h.mdsWarning(h.mdsStatus())
	return []settingsRow{
		attentionRow("signin", SettingsToneWarn, countReason(len(weak), "core page opens with a weak sign-in", "core pages open with a weak sign-in"), pages),
		attentionRow("signin", SettingsToneWarn, "the FIDO list is stale", one(mds != "", AttentionItem{
			Key: "fido_list", Title: mds, Action: "Check that the Hub can reach the FIDO list; it is fetched again every day.",
		})),
	}
}

// corePageName is a core page's name in a sentence.
func corePageName(k string) string {
	switch k {
	case "hub":
		return "Hub"
	case "people":
		return "people page"
	}
	return k + " page"
}

// settingsNetwork: the enrolled domains (the last known list) that
// aren't ready.
func (h *Hub) settingsNetwork() []settingsRow {
	var items []AttentionItem
	for _, d := range h.KnownDomains() {
		if d.State != DomainReady {
			items = append(items, AttentionItem{
				Key:    "domain:" + d.Name,
				Title:  d.Name + " isn't ready (" + strings.ReplaceAll(d.State, "_", " ") + ").",
				Action: "Open it under Domains on the Network tab to see what it waits for.",
			})
		}
	}
	return []settingsRow{attentionRow("network", SettingsToneWarn, countReason(len(items), "domain needs attention", "domains need attention"), items)}
}

// settingsStorage: the shared folders whose last op record ended in an
// error (OpRecord.Failed: a running one hasn't ended, a stopped one is no
// failure, contract §11.7). mu and opsMu are never held together.
func (h *Hub) settingsStorage() []settingsRow {
	names := func() map[string]string {
		h.mu.RLock()
		defer h.mu.RUnlock()
		out := make(map[string]string, len(h.st.Folders))
		for id, f := range h.st.Folders {
			out[id] = f.Name
		}
		return out
	}()
	failed := func() []string {
		h.opsMu.Lock()
		defer h.opsMu.Unlock()
		var ids []string
		for id := range names {
			if r, ok := h.ops[opKeyFolder(id)]; ok && r.Failed() {
				ids = append(ids, id)
			}
		}
		return ids
	}()
	slices.SortFunc(failed, func(a, b string) int { return strings.Compare(names[a]+"\x00"+a, names[b]+"\x00"+b) })
	var items []AttentionItem
	for _, id := range failed {
		name := names[id]
		if name == "" {
			name = id
		}
		items = append(items, AttentionItem{
			Key:    "folder_failed:" + id,
			Title:  "The last change to the shared folder " + name + " failed.",
			Action: "Open the folder on the Storage tab to see the error, then apply it again.",
		})
	}
	return []settingsRow{attentionRow("storage", SettingsToneWarn, countReason(len(items), "shared folder with a failed apply", "shared folders with a failed apply"), items)}
}

// settingsMail: a void owed, a mass removal not yet confirmed and a held
// provider (state.yaml mail).
func (h *Hub) settingsMail() []settingsRow {
	h.mu.RLock()
	defer h.mu.RUnlock()
	m := h.st.Mail
	pending := m.PendingRemoval != nil && (m.PendingRemoval.ConfirmedHash == "" || m.PendingRemoval.ConfirmedHash != pendingHash(m.PendingRemoval))
	held := AttentionItem{
		Key:    "mail_held",
		Title:  "The mail server's template changed since it was wired: mail runs held (no new passwords) until you confirm the change.",
		Action: "Review the updated template and confirm it on the mail server's Mail tab.",
	}
	if m.Held != nil {
		held.At = timePtr(m.Held.Since)
		if m.Provider != nil && m.Provider.Instance != "" {
			held.Href, held.Link = instanceHref(m.Provider.Instance, "mail"), "Review and confirm on its Mail tab"
		}
	}
	return []settingsRow{
		attentionRow("mail", SettingsToneWarn, "a void of the mail passwords is owed", one(m.VoidOwed != nil, AttentionItem{
			Key: "mail_void", Title: "A void of every mail password is owed.", Action: "Press Retry on the Mail tab's Mail server card.",
		})),
		attentionRow("mail", SettingsToneWarn, "a mailbox removal waits for your confirmation", one(pending, AttentionItem{
			Key: "mail_removal", Title: "A mailbox removal waits for your confirmation.", Action: "Review the mailboxes on the Mail tab and confirm the removal, or keep them.",
		})),
		attentionRow("mail", SettingsToneWarn, "the mail server's template change waits for confirmation", one(m.Held != nil, held)),
	}
}

// settingsAI: AI support switched on while core's mcp-gate can't work
// (AISettings' enabled && !gate_present).
func (h *Hub) settingsAI() []settingsRow {
	on := func() bool {
		h.mu.RLock()
		defer h.mu.RUnlock()
		return h.st.AI.Enabled
	}()
	return []settingsRow{attentionRow("ai", SettingsToneWarn, "AI support is on, but core's mcp-gate isn't installed", one(on && !h.gatePresent(), AttentionItem{
		Key: "ai_gate", Title: "AI support is on, but core's mcp-gate isn't installed.", Action: "Install core's mcp-gate on the server, or switch AI support off.",
	}))}
}

// settingsServers: the servers last known offline (state.yaml servers).
func (h *Hub) settingsServers() []settingsRow {
	items := func() []AttentionItem {
		h.mu.RLock()
		defer h.mu.RUnlock()
		var out []AttentionItem
		for _, id := range slices.Sorted(maps.Keys(h.st.Servers)) {
			s := h.st.Servers[id]
			if s.State != ServerOffline {
				continue
			}
			name := s.Name
			if name == "" {
				name = "Server " + id
			}
			out = append(out, AttentionItem{
				Key:    "server_offline:" + id,
				Title:  name + " is offline.",
				Action: "Check that the server is up and its agent runs (./portcullis worker status on it).",
			})
		}
		return out
	}()
	return []settingsRow{attentionRow("servers", SettingsToneDanger, countReason(len(items), "server offline", "servers offline"), items)}
}

// settingsSSH: SSHSettings' problems (the CA problems the last compile
// found).
func (h *Hub) settingsSSH() []settingsRow {
	probs := func() []string {
		h.sshrt.mu.Lock()
		defer h.sshrt.mu.Unlock()
		return slices.Clone(h.sshrt.caProblems)
	}()
	var items []AttentionItem
	for i, p := range probs {
		items = append(items, AttentionItem{Key: "ssh:" + strconv.Itoa(i), Title: sentenceOf(p), Action: "See the problems on the SSH tab."})
	}
	return []settingsRow{attentionRow("ssh", SettingsToneWarn, countReason(len(items), "SSH problem", "SSH problems"), items)}
}

// sentenceOf is s with a capital first letter and a full stop.
func sentenceOf(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return s
	}
	r, n := utf8.DecodeRuneInString(s)
	s = string(unicode.ToUpper(r)) + s[n:]
	if !strings.HasSuffix(s, ".") {
		s += "."
	}
	return s
}

// settingsSources: the last source sync failed (once it finished), and
// the enabled instances it left with no template.
func (h *Hub) settingsSources() []settingsRow {
	st := h.SourceSync()
	if st == nil {
		return nil
	}
	// A running sync publishes a fresh status with no MissingTemplates
	// (syncSources fills them at its end), so this counts the finished
	// sync's only.
	var missing []AttentionItem
	for _, id := range slices.Compact(slices.Sorted(slices.Values(st.MissingTemplates))) {
		missing = append(missing, AttentionItem{
			Key:    "no_template:" + id,
			Title:  "The app " + id + " has no template in any source.",
			Action: "Add the source that has its template back, or delete the app.",
			Href:   instanceHref(id, ""),
			Link:   "Open the app",
		})
	}
	return []settingsRow{
		attentionRow("sources", SettingsToneWarn, "the last template source sync failed", one(!st.Running && !st.OK, AttentionItem{
			Key: "source_sync", Title: "The last template source sync failed.", Action: "See the error on the Template sources tab, fix the source and sync again.",
		})),
		attentionRow("sources", SettingsToneDanger, countReason(len(missing), "app has no template", "apps have no template"), missing),
	}
}
