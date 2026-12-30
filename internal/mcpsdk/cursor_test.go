package mcpsdk

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/gob"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/jsonrpc"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// The Hub accepts only cursors it issued, and it issues none (NewServer
// never pages): every client cursor is refused as invalid params before
// the SDK reads it, in Handler (before the SDK's transport) and in
// RefuseCursors (before the SDK's list handlers).

// listMethods are the SDK's paginated methods.
var listMethods = []string{"tools/list", "resources/list", "resources/templates/list", "prompts/list"}

// sdkShapedCursor is a cursor in the SDK's own format (base64url of a gob
// page token): the unpatched SDK reads it and answers a page.
func sdkShapedCursor(t *testing.T, uid string) string {
	t.Helper()
	type pageToken struct{ LastUID string }
	var buf bytes.Buffer
	if err := gob.NewEncoder(&buf).Encode(pageToken{LastUID: uid}); err != nil {
		t.Fatal(err)
	}
	return base64.URLEncoding.EncodeToString(buf.Bytes())
}

// testCursors are client cursors of several sizes (a short one, one of
// about 300 K characters and one of about 4 MB, under the 8 MiB body
// cap) and the SDK's own format. None is ever decoded.
func testCursors(t *testing.T) map[string]string {
	pad := func(n int) string { return strings.Repeat("A", n) }
	return map[string]string{
		"sdk-shaped": sdkShapedCursor(t, "a"),
		"short-108":  pad(108),
		"short-116":  pad(116),
		"mid-305k":   pad(305_000),
		"big-4m":     pad(4_000_076),
		"not-base64": "!!",
	}
}

// testServer is a server with one item of every list.
func testServer() *Server {
	s := NewServer("t", "T")
	for _, n := range []string{"a", "b"} {
		s.AddTool(&mcp.Tool{Name: n, InputSchema: json.RawMessage(`{"type":"object"}`)},
			func(context.Context, *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
				return TextResult("ok", false), nil
			})
	}
	s.AddResource(&mcp.Resource{URI: "x://r", Name: "r"}, func(context.Context, *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		return TextResource("x://r", "text/plain", "r"), nil
	})
	s.AddResourceTemplate(&mcp.ResourceTemplate{URITemplate: "x://t/{id}", Name: "t"}, func(context.Context, *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		return nil, ErrResourceNotFound("x://t/1")
	})
	s.AddPrompt(&mcp.Prompt{Name: "p"}, func(context.Context, *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		return UserPrompt("p", "p"), nil
	})
	return s
}

type spyHandler struct {
	srv   *httptest.Server
	calls atomic.Int64 // times the SDK asked for the server
}

func newSpyHandler(t *testing.T, s *Server) *spyHandler {
	sp := &spyHandler{}
	sp.srv = httptest.NewServer(Handler(func(*http.Request) *Server { sp.calls.Add(1); return s }))
	t.Cleanup(sp.srv.Close)
	return sp
}

// post sends body with version's headers → status, the JSON-RPC answer
// (JSON or SSE; nil if neither) and the raw body.
func (sp *spyHandler) post(t *testing.T, version, method string, body []byte) (int, map[string]any, string) {
	t.Helper()
	req, _ := http.NewRequest("POST", sp.srv.URL, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	if version != "" {
		req.Header.Set("Mcp-Protocol-Version", version)
	}
	if version == ProtocolStateless {
		req.Header.Set("Mcp-Method", method)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	text := string(raw)
	for _, line := range strings.Split(text, "\n") {
		if d, ok := strings.CutPrefix(line, "data: "); ok {
			text = d
		}
	}
	var a map[string]any
	json.Unmarshal([]byte(text), &a)
	return resp.StatusCode, a, string(raw)
}

// listBody is one list request; cursor is put in params verbatim (raw
// JSON members, "" = none).
func listBody(version, method, members string) []byte {
	params := `{`
	if version == ProtocolStateless {
		params += `"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{},"io.modelcontextprotocol/clientInfo":{"name":"t","version":"1"}}`
		if members != "" {
			params += ","
		}
	}
	params += members + `}`
	return []byte(fmt.Sprintf(`{"jsonrpc":"2.0","id":7,"method":%q,"params":%s}`, method, params))
}

func quote(s string) string { b, _ := json.Marshal(s); return string(b) }

// cursorStatus is the HTTP status of a refused cursor (the SDK's for
// invalid params): 400 on 2026-07-28, 200 on the session versions.
func cursorStatus(version string) int {
	if version == ProtocolStateless {
		return http.StatusBadRequest
	}
	return http.StatusOK
}

func wantCursorRefused(t *testing.T, version, what string, code int, a map[string]any, raw string) {
	t.Helper()
	e, _ := a["error"].(map[string]any)
	if code != cursorStatus(version) || e == nil || e["code"] != float64(jsonrpc.CodeInvalidParams) || e["message"] != ErrCursor.Message || a["id"] != float64(7) {
		t.Errorf("%s = %d %.300s, want %d -32602 %q with id 7", what, code, raw, cursorStatus(version), ErrCursor.Message)
	}
}

// TestHandlerRefusesCursors: every list method, every protocol version,
// every cursor size and spelling is refused before the SDK is reached
// (the spy counts every request the SDK got: none, so no cursor is ever
// decoded); the server then still answers. "Fast" is that count and the
// body walk's single pass over the JSON tokens (bodies capped at 8 MiB),
// not wall time, which measured the machine's load (flaky-tests #28).
func TestHandlerRefusesCursors(t *testing.T) {
	sp := newSpyHandler(t, testServer())
	cursors := testCursors(t)
	for _, v := range SupportedProtocols {
		for _, m := range listMethods {
			for name, c := range cursors {
				what := fmt.Sprintf("%s %s cursor %s", v, m, name)
				code, a, raw := sp.post(t, v, m, listBody(v, m, `"cursor":`+quote(c)))
				wantCursorRefused(t, v, what, code, a, raw)
			}
			// Spellings the SDK's reader would not take, refused anyway,
			// and an escaped name it would.
			for _, members := range []string{
				`"Cursor":"x"`, `"CURSOR":"x"`, `"\u0063ursor":"x"`,
				`"cursor":"x","cursor":""`, `"cursor":"","cursor":"x"`,
				`"cursor":5`, `"cursor":{}`, `"cursor":["x"]`,
			} {
				code, a, raw := sp.post(t, v, m, listBody(v, m, members))
				wantCursorRefused(t, v, v+" "+m+" "+members, code, a, raw)
			}
		}
	}
	if n := sp.calls.Load(); n != 0 {
		t.Errorf("the SDK was reached %d times by refused requests", n)
	}
	// A params member whose name differs only in case is refused too.
	code, a, raw := sp.post(t, Protocol20251125, "tools/list", []byte(`{"jsonrpc":"2.0","id":7,"method":"tools/list","Params":{"cursor":"x"}}`))
	wantCursorRefused(t, Protocol20251125, "Params", code, a, raw)
	// A batch carrying a cursor: refused (400, id null) before the SDK.
	for _, v := range SupportedProtocols {
		body := []byte(`[` + string(listBody(v, "tools/list", `"cursor":"x"`)) + `]`)
		code, a, raw := sp.post(t, v, "tools/list", body)
		if e, _ := a["error"].(map[string]any); code != 400 || e == nil || e["code"] != float64(jsonrpc.CodeInvalidParams) {
			t.Errorf("batch %s = %d %.300s, want 400 -32602", v, code, raw)
		}
	}
	// Invalid JSON is refused without the SDK (fail closed).
	for _, b := range []string{`{"jsonrpc":"2.0","id":7,"method":"tools/list","params":{"cursor":"x"`, `{} {}`, `[{}`, `[[{"params":{"cursor":"x"}}]]`} {
		code, a, raw := sp.post(t, Protocol20251125, "tools/list", []byte(b))
		if e, _ := a["error"].(map[string]any); code != 400 || e == nil || e["code"] != float64(jsonrpc.CodeParseError) {
			t.Errorf("invalid body %q = %d %.300s, want 400 -32700", b, code, raw)
		}
	}
	if n := sp.calls.Load(); n != 0 {
		t.Errorf("the SDK was reached %d times by refused requests", n)
	}
	// Still alive and answering.
	for _, v := range SupportedProtocols {
		code, a, raw := sp.post(t, v, "tools/list", listBody(v, "tools/list", ""))
		if res, _ := a["result"].(map[string]any); code != 200 || res == nil || len(res["tools"].([]any)) != 2 {
			t.Errorf("tools/list %s after refusals = %d %.300s", v, code, raw)
		}
	}
}

// TestHandlerListsWithoutCursor: no cursor, an empty one or null list
// every item, on every list method and version, with no nextCursor.
func TestHandlerListsWithoutCursor(t *testing.T) {
	sp := newSpyHandler(t, testServer())
	key := map[string]string{"tools/list": "tools", "resources/list": "resources", "resources/templates/list": "resourceTemplates", "prompts/list": "prompts"}
	want := map[string]int{"tools/list": 2, "resources/list": 1, "resources/templates/list": 1, "prompts/list": 1}
	for _, v := range SupportedProtocols {
		for _, m := range listMethods {
			for _, members := range []string{``, `"cursor":""`, `"cursor":null`} {
				code, a, raw := sp.post(t, v, m, listBody(v, m, members))
				res, _ := a["result"].(map[string]any)
				items, _ := res[key[m]].([]any)
				if code != 200 || len(items) != want[m] {
					t.Errorf("%s %s %s = %d %.300s, want %d items", v, m, members, code, raw, want[m])
				}
				if _, ok := res["nextCursor"]; ok {
					t.Errorf("%s %s issued a nextCursor: %.300s", v, m, raw)
				}
			}
		}
	}
}

// TestNoPageIssued: a list far longer than the SDK's default page (1000)
// is one page with no nextCursor, so the Hub never issues a cursor.
func TestNoPageIssued(t *testing.T) {
	s := NewServer("t", "T")
	const n = 2*mcp.DefaultPageSize + 1
	for i := range n {
		s.AddTool(&mcp.Tool{Name: fmt.Sprintf("t%05d", i), InputSchema: json.RawMessage(`{"type":"object"}`)},
			func(context.Context, *mcp.CallToolRequest) (*mcp.CallToolResult, error) { return nil, nil })
	}
	sp := newSpyHandler(t, s)
	code, a, raw := sp.post(t, Protocol20251125, "tools/list", listBody(Protocol20251125, "tools/list", ""))
	res, _ := a["result"].(map[string]any)
	tools, _ := res["tools"].([]any)
	if code != 200 || len(tools) != n {
		t.Fatalf("tools/list = %d, %d tools, want %d", code, len(tools), n)
	}
	if _, ok := res["nextCursor"]; ok {
		t.Errorf("nextCursor issued: %.200s", raw)
	}
}

// TestRefuseCursorsMiddleware: without Handler (an in-memory session),
// RefuseCursors refuses a cursor in the SDK's own format — which the SDK
// would otherwise read and answer — on every list method, also with the
// caller's middleware around it; no cursor still lists.
func TestRefuseCursorsMiddleware(t *testing.T) {
	ctx := context.Background()
	s := testServer()
	var outer atomic.Int64
	s.AddReceivingMiddleware(func(next MethodHandler) MethodHandler {
		return func(ctx context.Context, method string, req Request) (Result, error) {
			outer.Add(1)
			return next(ctx, method, req)
		}
	})
	st, ct := mcp.NewInMemoryTransports()
	ss, err := s.Connect(ctx, st, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ss.Close()
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "c", Version: "1"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer cs.Close()
	c := sdkShapedCursor(t, "")
	calls := map[string]func() error{
		"tools/list": func() error { _, err := cs.ListTools(ctx, &mcp.ListToolsParams{Cursor: c}); return err },
		"resources/list": func() error {
			_, err := cs.ListResources(ctx, &mcp.ListResourcesParams{Cursor: c})
			return err
		},
		"resources/templates/list": func() error {
			_, err := cs.ListResourceTemplates(ctx, &mcp.ListResourceTemplatesParams{Cursor: c})
			return err
		},
		"prompts/list": func() error { _, err := cs.ListPrompts(ctx, &mcp.ListPromptsParams{Cursor: c}); return err },
	}
	for _, m := range listMethods {
		err := calls[m]()
		var we *jsonrpc.Error
		if !errors.As(err, &we) || we.Code != jsonrpc.CodeInvalidParams || we.Message != ErrCursor.Message {
			t.Errorf("%s with an SDK-shaped cursor = %v, want %v", m, err, ErrCursor)
		}
	}
	if outer.Load() == 0 {
		t.Error("the caller's middleware never ran")
	}
	res, err := cs.ListTools(ctx, &mcp.ListToolsParams{})
	if err != nil || len(res.Tools) != 2 || res.NextCursor != "" {
		t.Errorf("tools/list without a cursor = %v, %v", res, err)
	}
}

func TestParamsCursor(t *testing.T) {
	for _, c := range []struct {
		p    any
		want string
	}{
		{nil, ""}, {(*mcp.ListToolsParams)(nil), ""}, {&mcp.ListToolsParams{Cursor: "x"}, "x"},
		{&mcp.ListPromptsParams{Cursor: "y"}, "y"}, {&mcp.CallToolParams{Name: "x"}, ""}, {struct{ Cursor int }{1}, ""},
	} {
		if got := paramsCursor(c.p); got != c.want {
			t.Errorf("paramsCursor(%#v) = %q, want %q", c.p, got, c.want)
		}
	}
}
