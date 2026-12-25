package hub

import (
	"context"
	"fmt"
	"log"
	"slices"
	"strconv"
	"testing"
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

// settingsRow is one rule's outcome: n things (0 = nothing to say), the
// reason and its tone.
type settingsRow struct {
	n      int
	reason string
	tone   string
}

// warnRow / dangerRow: n things with one reason.
func warnRow(n int, reason string) settingsRow { return settingsRow{n, reason, SettingsToneWarn} }
func dangerRow(n int, reason string) settingsRow {
	return settingsRow{n, reason, SettingsToneDanger}
}

// countReason is "<n> <one>" for 1, else "<n> <many>" ("1 domain needs
// attention", "2 domains need attention").
func countReason(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return strconv.Itoa(n) + " " + many
}

// boolCount is 1 when b, else 0.
func boolCount(b bool) int {
	if b {
		return 1
	}
	return 0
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
		a := SettingsTabAttention{Reasons: []string{}}
		for _, r := range rows {
			if r.n <= 0 {
				continue
			}
			a.Count += r.n
			a.Reasons = append(a.Reasons, r.reason)
			if r.tone == SettingsToneDanger {
				a.Tone = SettingsToneDanger
			}
		}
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
	weak := func() int {
		h.mu.RLock()
		defer h.mu.RUnlock()
		return len(h.weakCoreKeysLocked())
	}()
	return []settingsRow{
		warnRow(weak, countReason(weak, "core page opens with a weak sign-in", "core pages open with a weak sign-in")),
		warnRow(boolCount(h.mdsWarning(h.mdsStatus()) != ""), "the FIDO list is stale"),
	}
}

// settingsNetwork: the enrolled domains (the last known list) that
// aren't ready.
func (h *Hub) settingsNetwork() []settingsRow {
	n := 0
	for _, d := range h.KnownDomains() {
		if d.State != DomainReady {
			n++
		}
	}
	return []settingsRow{warnRow(n, countReason(n, "domain needs attention", "domains need attention"))}
}

// settingsStorage: the shared folders whose last op record ended in an
// error (OpRecord.Failed: a running one hasn't ended, a stopped one is no
// failure, contract §11.7). mu and opsMu are never held together.
func (h *Hub) settingsStorage() []settingsRow {
	ids := func() []string {
		h.mu.RLock()
		defer h.mu.RUnlock()
		ids := make([]string, 0, len(h.st.Folders))
		for id := range h.st.Folders {
			ids = append(ids, id)
		}
		return ids
	}()
	n := func() int {
		h.opsMu.Lock()
		defer h.opsMu.Unlock()
		n := 0
		for _, id := range ids {
			if r, ok := h.ops[opKeyFolder(id)]; ok && r.Failed() {
				n++
			}
		}
		return n
	}()
	return []settingsRow{warnRow(n, countReason(n, "shared folder with a failed apply", "shared folders with a failed apply"))}
}

// settingsMail: a void owed, a mass removal not yet confirmed and a held
// provider (state.yaml mail).
func (h *Hub) settingsMail() []settingsRow {
	h.mu.RLock()
	defer h.mu.RUnlock()
	m := h.st.Mail
	pending := m.PendingRemoval != nil && (m.PendingRemoval.ConfirmedHash == "" || m.PendingRemoval.ConfirmedHash != pendingHash(m.PendingRemoval))
	return []settingsRow{
		warnRow(boolCount(m.VoidOwed != nil), "a void of the mail passwords is owed"),
		warnRow(boolCount(pending), "a mailbox removal waits for your confirmation"),
		warnRow(boolCount(m.Held != nil), "the mail server's template change waits for confirmation"),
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
	return []settingsRow{warnRow(boolCount(on && !h.gatePresent()), "AI support is on, but core's mcp-gate isn't installed")}
}

// settingsServers: the servers last known offline (state.yaml servers).
func (h *Hub) settingsServers() []settingsRow {
	n := func() int {
		h.mu.RLock()
		defer h.mu.RUnlock()
		n := 0
		for _, s := range h.st.Servers {
			if s.State == ServerOffline {
				n++
			}
		}
		return n
	}()
	return []settingsRow{dangerRow(n, countReason(n, "server offline", "servers offline"))}
}

// settingsSSH: SSHSettings' problems (the CA problems the last compile
// found).
func (h *Hub) settingsSSH() []settingsRow {
	n := func() int {
		h.sshrt.mu.Lock()
		defer h.sshrt.mu.Unlock()
		return len(h.sshrt.caProblems)
	}()
	return []settingsRow{warnRow(n, countReason(n, "SSH problem", "SSH problems"))}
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
	n := len(slices.Compact(slices.Sorted(slices.Values(st.MissingTemplates))))
	return []settingsRow{
		warnRow(boolCount(!st.Running && !st.OK), "the last template source sync failed"),
		dangerRow(n, countReason(n, "app has no template", "apps have no template")),
	}
}
