package hub

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/state"

	"filippo.io/age"
)

var aiAdmin = directory.Human("root")

func ptr[T any](v T) *T { return &v }

// TestAISettingsDefaultsAndBounds (contract §15.11): a new install's
// values, the bounds (400, audited refused), a save audited settings.ai
// with the changed keys only, an unchanged save not audited, persisted.
func TestAISettingsDefaultsAndBounds(t *testing.T) {
	f := newInstanceFixture(t, nil)
	audit := &fakeAudit{}
	f.h.SetAudit(audit)

	v := f.h.AISettings()
	want := AISettingsView{
		Clients: state.AIClients{
			Claude:     state.AIClient{Offered: true},
			ClaudeCode: state.AIClient{Offered: true},
			Generic:    state.AIClient{Offered: true},
		},
		PortcullisAdmin: true, PortcullisPeople: true, OfflineIdleDays: 7, OfflineMaxDays: 30,
		Limits: state.AILimits{ResourceRPM: 120, ResourceBurst: 30, PersonRPM: 600, ToolCallsRPM: 60,
			ConfirmationsPerHour: 10, MintsPerMinute: 10, Fanout: 4},
		AllowedOrigins: []string{},
		Bounds:         aiBounds(), // TestAISettingsBounds
	}
	if !reflect.DeepEqual(v, want) {
		t.Fatalf("defaults =\n%+v\nwant\n%+v", v, want)
	}

	// gate_present is what the gate file writer sees (gateRecipient, T22
	// / T13a carry): a usable recipient file AND the MCP listener (a
	// usable HUB_MCP_GATE_SECRET_FILE). Without either the gate can't
	// work: mcp-gate.json says enabled: false.
	rec := filepath.Join(t.TempDir(), "age.pub")
	f.h.cfg.MCPGateRecipientFile = rec
	f.h.cfg.MCPListener = true
	if f.h.AISettings().GatePresent {
		t.Error("gate_present without the recipient file")
	}
	os.WriteFile(rec, []byte("age1xyz\n"), 0640)
	if f.h.AISettings().GatePresent {
		t.Error("gate_present with an unparseable recipient file")
	}
	gateID, gerr := age.GenerateX25519Identity()
	if gerr != nil {
		t.Fatal(gerr)
	}
	os.WriteFile(rec, []byte(gateID.Recipient().String()+"\n"), 0640)
	if !f.h.AISettings().GatePresent {
		t.Error("gate_present false with the recipient file and the listener")
	}
	f.h.cfg.MCPListener = false
	if f.h.AISettings().GatePresent {
		t.Error("gate_present without the MCP listener (no gate secret)")
	}
	f.h.cfg.MCPListener = true

	bad := map[string]AISettingsUpdate{
		"idle 0":           {OfflineIdleDays: ptr(0)},
		"idle 31":          {OfflineIdleDays: ptr(31)},
		"max 0":            {OfflineMaxDays: ptr(0)},
		"max 91":           {OfflineMaxDays: ptr(91)},
		"idle > max":       {OfflineIdleDays: ptr(20), OfflineMaxDays: ptr(10)},
		"fanout 5":         {Limits: &AILimitsUpdate{Fanout: ptr(5)}},
		"rpm 0":            {Limits: &AILimitsUpdate{ResourceRPM: ptr(0)}},
		"origin http":      {AllowedOrigins: &[]string{"http://claude.ai"}},
		"origin path":      {AllowedOrigins: &[]string{"https://claude.ai/"}},
		"origin user":      {AllowedOrigins: &[]string{"https://u@claude.ai"}},
		"origin query":     {AllowedOrigins: &[]string{"https://claude.ai?x"}},
		"origin port 0":    {AllowedOrigins: &[]string{"https://claude.ai:0"}},
		"origin bare":      {AllowedOrigins: &[]string{"claude.ai"}},
		"origin empty":     {AllowedOrigins: &[]string{"https://"}},
		"origin twice":     {AllowedOrigins: &[]string{"https://claude.ai", "https://CLAUDE.ai"}},
		"origin bad host":  {AllowedOrigins: &[]string{"https://exa mple.org"}},
		"origin fragment":  {AllowedOrigins: &[]string{"https://claude.ai#x"}},
		"origin empty prt": {AllowedOrigins: &[]string{"https://claude.ai:"}},
	}
	for name, u := range bad {
		if err := f.h.SaveAISettings(u, aiAdmin); statusOf(err) != 400 {
			t.Errorf("%s: err = %v, want 400", name, err)
		}
	}
	if n := len(audit.entries); n != len(bad) {
		t.Fatalf("%d audit entries for %d refusals", n, len(bad))
	}
	for _, e := range audit.entries {
		if e.Action != "settings.ai" || e.Result != "refused" || e.Actor != "root" {
			t.Errorf("refusal audit = %+v", e)
		}
	}
	if !reflect.DeepEqual(f.h.AISettings().Limits, want.Limits) || f.h.AISettings().OfflineIdleDays != 7 {
		t.Fatal("a refused save changed the settings")
	}
	if err := f.h.SaveAISettings(AISettingsUpdate{Enabled: ptr(true)}, directory.Actor{}); statusOf(err) != 401 {
		t.Errorf("no actor = %v, want 401", err)
	}

	n := len(audit.entries)
	err := f.h.SaveAISettings(AISettingsUpdate{
		Enabled:         ptr(true),
		Clients:         &AIClientsUpdate{Claude: &AIClientUpdate{Admin: ptr(true)}, Generic: &AIClientUpdate{Offered: ptr(false)}},
		OfflineIdleDays: ptr(14),
		Limits:          &AILimitsUpdate{Fanout: ptr(2)},
		AllowedOrigins:  &[]string{"https://x.example.org:8443", "https://Claude.AI"},
		PortcullisAdmin: ptr(true), // unchanged: not a changed key
	}, aiAdmin)
	if err != nil {
		t.Fatal(err)
	}
	got := f.h.AISettings()
	if !got.Enabled || !got.Clients.Claude.Admin || !got.Clients.Claude.Offered || got.Clients.Generic.Offered ||
		got.Clients.ClaudeCode.Admin || got.OfflineIdleDays != 14 || got.OfflineMaxDays != 30 || got.Limits.Fanout != 2 ||
		got.Limits.ResourceRPM != 120 || strings.Join(got.AllowedOrigins, ",") != "https://claude.ai,https://x.example.org:8443" {
		t.Fatalf("saved = %+v", got)
	}
	if len(audit.entries) != n+1 {
		t.Fatalf("audit entries %d, want %d", len(audit.entries), n+1)
	}
	e := audit.last()
	if e.Action != "settings.ai" || e.Result != "ok" || e.Actor != "root" {
		t.Fatalf("audit = %+v", e)
	}
	for _, k := range []string{"enabled: false -> true", "clients.claude.admin: false -> true", "clients.generic.offered: true -> false",
		"offline_idle_days: 7 -> 14", "limits.fanout: 4 -> 2", "allowed_origins: [] -> [https://claude.ai https://x.example.org:8443]"} {
		if !strings.Contains(e.Detail, k) {
			t.Errorf("detail %q lacks %q", e.Detail, k)
		}
	}
	for _, k := range []string{"portcullis_admin", "offline_max_days", "claude_code", "resource_rpm"} {
		if strings.Contains(e.Detail, k) {
			t.Errorf("detail %q names the unchanged %s", e.Detail, k)
		}
	}
	// The same values again: nothing changed, nothing audited.
	if err := f.h.SaveAISettings(AISettingsUpdate{Enabled: ptr(true), OfflineIdleDays: ptr(14)}, aiAdmin); err != nil {
		t.Fatal(err)
	}
	if len(audit.entries) != n+1 {
		t.Errorf("an unchanged save was audited: %+v", audit.last())
	}
	st, err := state.Load(filepath.Join(f.data, "state.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if !st.AI.Enabled || st.AI.OfflineIdleDays != 14 || !st.AI.Clients.Claude.Admin || len(st.AI.AllowedOrigins) != 2 {
		t.Errorf("persisted = %+v", st.AI)
	}
}

// TestAISettingsBounds (Hub UI Plan 7e): GET /api/ai/settings' bounds are
// SaveAISettings' own checks — for each bound, max+1 is refused (400) and
// max is saved; min-1 is refused and min is saved.
func TestAISettingsBounds(t *testing.T) {
	f := newInstanceFixture(t, nil)
	b := f.h.AISettings().Bounds
	want := AIBounds{
		OfflineIdleDays: AIBound{1, 30},
		OfflineMaxDays:  AIBound{1, 90},
		Limits: map[string]AIBound{
			"resource_rpm": {1, 1_000_000}, "resource_burst": {1, 1_000_000}, "person_rpm": {1, 1_000_000},
			"tool_calls_rpm": {1, 1_000_000}, "confirmations_per_hour": {1, 1_000_000}, "mints_per_minute": {1, 1_000_000},
			"fanout": {1, 4},
		},
	}
	if !reflect.DeepEqual(b, want) {
		t.Fatalf("bounds =\n%+v\nwant\n%+v", b, want)
	}
	if got := mustJSON(t, b.OfflineIdleDays); got != `{"min":1,"max":30}` {
		t.Errorf("bound JSON = %s", got)
	}
	limit := func(key string, v int) *AILimitsUpdate {
		u := &AILimitsUpdate{}
		p := map[string]**int{"resource_rpm": &u.ResourceRPM, "resource_burst": &u.ResourceBurst, "person_rpm": &u.PersonRPM,
			"tool_calls_rpm": &u.ToolCallsRPM, "confirmations_per_hour": &u.ConfirmationsPerHour,
			"mints_per_minute": &u.MintsPerMinute, "fanout": &u.Fanout}[key]
		if p == nil {
			t.Fatalf("no update field for limit %s", key)
		}
		*p = ptr(v)
		return u
	}
	type c struct {
		name string
		u    func(int) AISettingsUpdate
		b    AIBound
	}
	// offline_max_days at 90 first, so idle 30 ≤ max holds; the max-day
	// check runs with idle at its default 7.
	cases := []c{
		{"offline_max_days", func(v int) AISettingsUpdate { return AISettingsUpdate{OfflineMaxDays: ptr(v), OfflineIdleDays: ptr(1)} }, b.OfflineMaxDays},
		{"offline_idle_days", func(v int) AISettingsUpdate {
			return AISettingsUpdate{OfflineIdleDays: ptr(v), OfflineMaxDays: ptr(90)}
		}, b.OfflineIdleDays},
	}
	if len(b.Limits) != 7 {
		t.Fatalf("limits bounds = %v", b.Limits)
	}
	for key, lb := range b.Limits {
		cases = append(cases, c{"limits." + key, func(v int) AISettingsUpdate { return AISettingsUpdate{Limits: limit(key, v)} }, lb})
	}
	for _, tc := range cases {
		for _, v := range []int{tc.b.Max + 1, tc.b.Min - 1} {
			if err := f.h.SaveAISettings(tc.u(v), aiAdmin); statusOf(err) != 400 {
				t.Errorf("%s = %d: err %v, want 400", tc.name, v, err)
			}
		}
		for _, v := range []int{tc.b.Max, tc.b.Min} {
			if err := f.h.SaveAISettings(tc.u(v), aiAdmin); err != nil {
				t.Errorf("%s = %d: err %v, want saved", tc.name, v, err)
			}
		}
	}
}
