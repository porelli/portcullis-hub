package httpapi

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
)

// runToolJSON runs admin tool name as root (over AI) and answers its
// JSON body.
func runToolJSON(t *testing.T, s *Server, name, args string) string {
	t.Helper()
	for _, tl := range s.tools(ScopeAdmin) {
		if tl.Name != name {
			continue
		}
		ai := &directory.Caller{User: "root", Via: directory.ViaAI, Client: "portcullis-ai-claude"}
		v, err := tl.Run(context.Background(), ai, json.RawMessage(args))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		b, err := json.Marshal(v)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	t.Fatalf("no tool %s", name)
	return ""
}

// TestServersNewFieldsHTTPOnly (Hub UI Plan 7f, contract §17.3 / §20.1):
// GET /api/servers, GET /api/servers/{id} and GET /api/ha gain problem,
// backup_schedule and guarantee_code; the MCP tools' bodies don't change.
func TestServersNewFieldsHTTPOnly(t *testing.T) {
	e := newServersEnv(t)
	e.s.registerMCPTools()
	mustDo(t, e.hub, "root", "POST", "/api/servers", `{"id":"nas","name":"NAS",`+proofJSON+`}`, 201)
	code, body := e.do(t, "root", "GET", "/api/servers", "")
	if code != 200 {
		t.Fatalf("GET /api/servers: %d %s", code, body)
	}
	var page struct {
		Servers []map[string]json.RawMessage `json:"servers"`
	}
	if err := json.Unmarshal([]byte(body), &page); err != nil {
		t.Fatal(err)
	}
	for _, v := range page.Servers {
		if string(v["problem"]) != "null" || string(v["backup_schedule"]) != `{"mode":"off","hour":0,"weekday":0}` {
			t.Errorf("GET /api/servers %s: problem %s, backup_schedule %s", v["id"], v["problem"], v["backup_schedule"])
		}
	}
	for _, p := range []string{"/api/servers/primary", "/api/servers/nas"} {
		_, body := e.do(t, "root", "GET", p, "")
		if strings.Count(body, `"backup_schedule":`) != 1 || !strings.Contains(body, `"problem":null`) {
			t.Errorf("GET %s: %s", p, body)
		}
	}

	list := runToolJSON(t, e.s, "list_servers", `{}`)
	if strings.Contains(list, `"problem"`) || strings.Contains(list, `"backup_schedule"`) || !strings.Contains(list, `"id":"nas"`) {
		t.Errorf("list_servers: %s", list)
	}
	for _, c := range []struct{ tool, args string }{
		{"get_server", `{"id":"primary"}`},
		{"get_server", `{"id":"nas"}`},
	} {
		got := runToolJSON(t, e.s, c.tool, c.args)
		if strings.Contains(got, `"problem"`) || strings.Count(got, `"backup_schedule":{"mode":"off","hour":0,"weekday":0}`) != 1 {
			t.Errorf("%s %s: %s", c.tool, c.args, got)
		}
	}

	ha := newAvailEnv(t, true, nil)
	ha.s.registerMCPTools()
	code, body = ha.do(t, "root", "GET", "/api/ha", "")
	if code != 200 || !strings.Contains(body, `"guarantee_code":"degraded"`) {
		t.Errorf("GET /api/ha: %d %s", code, body)
	}
	got := runToolJSON(t, ha.s, "ha_status", `{}`)
	if strings.Contains(got, "guarantee_code") || !strings.Contains(got, `"guarantee":"Degraded: one more failure may lose the last writes"`) {
		t.Errorf("ha_status: %s", got)
	}
}
