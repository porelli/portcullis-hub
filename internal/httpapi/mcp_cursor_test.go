package httpapi

import (
	"bytes"
	"encoding/base64"
	"encoding/gob"
	"fmt"
	"strings"
	"testing"
	"time"
)

// TestMCPCursorRefused: on the MCP listener as the gate forwards it, both
// scopes, every served protocol version and every list method refuse any
// client cursor (the Hub accepts only cursors it issued, and it issues
// none) as invalid params, fast, without running a tool; both servers
// then still answer every caller.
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
						start := time.Now()
						code, a := e.rpc(t, rpcCall{path: path, user: user, version: v, method: m, params: map[string]any{"cursor": c}})
						if d := time.Since(start); d > 2*time.Second {
							t.Errorf("%s took %v", what, d)
						}
						errObj, _ := a["error"].(map[string]any)
						want := 200 // the SDK's status for invalid params
						if v == "2026-07-28" {
							want = 400
						}
						if code != want || errObj == nil || errObj["code"] != float64(-32602) {
							t.Errorf("%s = %d %v, want %d -32602", what, code, errObj, want)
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
