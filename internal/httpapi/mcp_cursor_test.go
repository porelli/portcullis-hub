package httpapi

import (
	"bytes"
	"encoding/base64"
	"encoding/gob"
	"fmt"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/mcpsdk"
)

// TestMCPCursorRefused: on the MCP listener as the gate forwards it, both
// scopes, every served protocol version and every list method refuse any
// client cursor (the Hub accepts only cursors it issued, and it issues
// none) as invalid params, without running a tool; both servers then still
// answer every caller.
//
// "Fast" is the Hub's own refusal (mcpsdk.ErrCursor, from the body walk
// before the SDK), never the SDK's base64 + gob decode of the cursor,
// which answers the same -32602 with another message: the message proves
// no cursor was decoded. The walk is one pass over the body's JSON tokens
// (linear: ~30 ms for 305 kB, ~0.3 s for 4 MB under -race on a loaded
// Mac), and bodies are capped at 8 MiB. A wall-clock bound measured the
// machine's load instead (flaky-tests #28: 2.1-2.7 s for big-4m in a
// loaded -race run, the refusal itself correct).
func TestMCPCursorRefused(t *testing.T) {
	e := newMCPTestEnv(t)
	type pageToken struct{ LastUID string }
	var tok bytes.Buffer
	if err := gob.NewEncoder(&tok).Encode(pageToken{"a"}); err != nil {
		t.Fatal(err)
	}
	cursors := map[string]string{
		"sdk-shaped": base64.URLEncoding.EncodeToString(tok.Bytes()), // the SDK's own format
		"short":      base64.URLEncoding.EncodeToString([]byte("not a page token from the hub")),
		"mid-305k":   strings.Repeat("A", 305_000),
		"big-4m":     strings.Repeat("A", 4_000_076),
	}
	for _, path := range []string{"/mcp/admin", "/mcp/people"} {
		for _, v := range []string{"2026-07-28", "2025-11-25", "2025-06-18"} {
			for _, m := range []string{"tools/list", "resources/list", "resources/templates/list", "prompts/list"} {
				for _, user := range []string{"root", "alice"} {
					for name, c := range cursors {
						what := fmt.Sprintf("%s %s %s %s cursor %s", path, user, v, m, name)
						code, a := e.rpc(t, rpcCall{path: path, user: user, version: v, method: m, params: map[string]any{"cursor": c}})
						errObj, _ := a["error"].(map[string]any)
						want := 200 // the SDK's status for invalid params
						if v == "2026-07-28" {
							want = 400
						}
						if code != want || errObj == nil || errObj["code"] != float64(-32602) || errObj["message"] != mcpsdk.ErrCursor.Message {
							t.Errorf("%s = %d %v, want %d -32602 %q (the Hub's refusal before the SDK decodes anything)", what, code, errObj, want, mcpsdk.ErrCursor.Message)
						}
					}
				}
			}
		}
	}
	for _, path := range []string{"/mcp/admin", "/mcp/people"} {
		for _, v := range []string{"2026-07-28", "2025-11-25", "2025-06-18"} {
			for _, user := range []string{"root", "alice"} {
				code, a := e.rpc(t, rpcCall{path: path, user: user, version: v, method: "tools/list", params: map[string]any{"cursor": ""}})
				if res, _ := a["result"].(map[string]any); code != 200 || res == nil {
					t.Errorf("%s %s %s tools/list with an empty cursor = %d %v", path, user, v, code, a)
				} else if _, ok := res["nextCursor"]; ok {
					t.Errorf("%s %s %s: a nextCursor was issued: %v", path, user, v, res)
				}
				e.list(t, path, user, v) // no cursor: still answers
			}
		}
	}
	for _, tool := range []string{"list_things", "my_things", "delete_thing", "save_thing"} {
		if n := e.runCount(tool); n != 0 {
			t.Errorf("%s ran %d times", tool, n)
		}
	}
}
