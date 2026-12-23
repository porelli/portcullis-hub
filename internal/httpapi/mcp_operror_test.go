package httpapi

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/hub"
	sdk "github.com/portcullis/hub/internal/mcpsdk"
)

// TestToolErrorOpErrorHintAction: an MCP tool's OpError result carries
// hint_action exactly as writeErr's body does: only when the record has one.
func TestToolErrorOpErrorHintAction(t *testing.T) {
	body := func(rec hub.OpRecord) map[string]any {
		t.Helper()
		txt := sdk.TextOf(toolError(&hub.OpError{Record: rec}, func(s string) string { return s }))
		_, js, ok := strings.Cut(txt, ": ")
		if !ok {
			t.Fatalf("no status prefix: %q", txt)
		}
		var m map[string]any
		if err := json.Unmarshal([]byte(js), &m); err != nil {
			t.Fatalf("%q: %v", js, err)
		}
		return m
	}
	with := body(hub.OpRecord{Op: "enable", Error: "Bind for 0.0.0.0:9980 failed: port is already allocated",
		Hint: "Port 9980 is used by another app.", HintAction: "ports"})
	if with["hint_action"] != "ports" || with["hint"] != "Port 9980 is used by another app." || with["op"] != "enable" {
		t.Fatalf("with an action: %v", with)
	}
	without := body(hub.OpRecord{Op: "enable", Error: "compose up failed", Hint: "see the output"})
	if _, ok := without["hint_action"]; ok {
		t.Fatalf("no action: hint_action must be absent: %v", without)
	}
	if without["hint"] != "see the output" {
		t.Fatalf("no action: %v", without)
	}
}
