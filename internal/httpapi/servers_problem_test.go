package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/nodeadm"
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

// The tools' top-level keys before Hub UI Plan 7f: always there, and
// allowed when set (omitempty / omitzero).
var (
	mcpServerKeys = []string{"id", "name", "state", "runtime", "rootless", "arch", "cpus", "mem_bytes",
		"disk_total", "disk_free", "data_total", "data_free", "instances"}
	mcpServerOptional = []string{"error", "last_contact", "agent_version", "cert_not_after", "tunnel_ip", "bind_roots",
		"kind", "role", "class", "site", "mesh_ip", "ingress", "storage", "revoke_confirmed"}
	mcpDetailKeys = append(slices.Clone(mcpServerKeys), "local_networks", "local_networks_default", "backup_schedule")
	mcpHAKeys     = []string{"experimental", "enabled", "checklist", "guarantee", "nodes", "quorum", "sites", "dns",
		"credentials_note", "command", "frontdoor", "volumes", "warnings", "known_gaps"}
)

// checkKeys: obj's top-level keys hold every key of always and nothing
// outside always ∪ optional.
func checkKeys(t *testing.T, what string, obj json.RawMessage, always, optional []string) {
	t.Helper()
	var m map[string]json.RawMessage
	if err := json.Unmarshal(obj, &m); err != nil {
		t.Fatalf("%s: %v: %s", what, err, obj)
	}
	keys := slices.Sorted(maps.Keys(m))
	for _, k := range always {
		if _, ok := m[k]; !ok {
			t.Errorf("%s: no %q in %v", what, k, keys)
		}
	}
	for _, k := range keys {
		if !slices.Contains(always, k) && !slices.Contains(optional, k) {
			t.Errorf("%s: key %q isn't in the tool's pre-7f body (%v)", what, k, keys)
		}
	}
}

// TestMCPServerToolKeys (Plan 7f fix round 1): list_servers, get_server,
// set_backup_schedule and ha_status (snapshot and degraded paths) answer
// exactly their pre-7f top-level keys.
func TestMCPServerToolKeys(t *testing.T) {
	e := newServersEnv(t)
	e.s.registerMCPTools()
	mustDo(t, e.hub, "root", "POST", "/api/servers", `{"id":"nas","name":"NAS",`+proofJSON+`}`, 201)
	var list []json.RawMessage
	if err := json.Unmarshal([]byte(runToolJSON(t, e.s, "list_servers", `{}`)), &list); err != nil || len(list) != 2 {
		t.Fatalf("list_servers: %v %d entries", err, len(list))
	}
	for i, v := range list {
		checkKeys(t, fmt.Sprintf("list_servers[%d]", i), v, mcpServerKeys, mcpServerOptional)
	}
	for _, c := range []struct{ tool, args string }{
		{"get_server", `{"id":"primary"}`},
		{"get_server", `{"id":"nas"}`},
		{"set_backup_schedule", `{"server":"primary","mode":"daily","hour":3}`},
		{"set_backup_schedule", `{"server":"nas","mode":"weekly","hour":4,"weekday":0}`},
	} {
		got := runToolJSON(t, e.s, c.tool, c.args)
		checkKeys(t, c.tool+" "+c.args, json.RawMessage(got), mcpDetailKeys, mcpServerOptional)
	}
	if got := runToolJSON(t, e.s, "get_server", `{"id":"nas"}`); !strings.Contains(got, `"backup_schedule":{"mode":"weekly","hour":4,"weekday":0}`) {
		t.Errorf("get_server nas after set_backup_schedule: %s", got)
	}

	ha := newAvailEnv(t, true, nil)
	ha.s.registerMCPTools()
	// A snapshot with a synchronous standby: zero loss.
	ha.na.mu.Lock()
	ha.na.snap.Postgres = nodeadm.Postgres{Instances: 2, SyncStandbys: 1}
	ha.na.mu.Unlock()
	if _, body := ha.do(t, "root", "GET", "/api/ha", ""); !strings.Contains(body, `"guarantee_code":"zero_loss"`) {
		t.Errorf("GET /api/ha (snapshot): %s", body)
	}
	got := runToolJSON(t, ha.s, "ha_status", `{}`)
	checkKeys(t, "ha_status (snapshot)", json.RawMessage(got), mcpHAKeys, nil)
	if !strings.Contains(got, `"guarantee":"Zero loss on one failure"`) {
		t.Errorf("ha_status (snapshot): %s", got)
	}
	// nodeadm failing: the degraded page.
	ha.na.mu.Lock()
	ha.na.err = errors.New("nodeadm: 503 not_leader")
	ha.na.mu.Unlock()
	if _, body := ha.do(t, "root", "GET", "/api/ha", ""); !strings.Contains(body, `"guarantee_code":"degraded"`) || !strings.Contains(body, "not_leader") {
		t.Errorf("GET /api/ha (degraded): %s", body)
	}
	got = runToolJSON(t, ha.s, "ha_status", `{}`)
	checkKeys(t, "ha_status (degraded)", json.RawMessage(got), mcpHAKeys, nil)
	if !strings.Contains(got, `"guarantee":"Degraded: one more failure may lose the last writes"`) || !strings.Contains(got, "not_leader") {
		t.Errorf("ha_status (degraded): %s", got)
	}
}

// jsonFieldNames are the top-level JSON names encoding/json writes for
// struct type t: embedded structs without a name followed, the
// shallowest name winning (two at the same depth: neither, as json does).
func jsonFieldNames(t reflect.Type) map[string]bool {
	type found struct{ depth, count int }
	names := map[string]found{}
	var walk func(t reflect.Type, depth int)
	walk = func(t reflect.Type, depth int) {
		for i := range t.NumField() {
			f := t.Field(i)
			tag := f.Tag.Get("json")
			if tag == "-" {
				continue
			}
			name, _, _ := strings.Cut(tag, ",")
			ft := f.Type
			if ft.Kind() == reflect.Pointer {
				ft = ft.Elem()
			}
			if f.Anonymous && name == "" && ft.Kind() == reflect.Struct {
				walk(ft, depth+1)
				continue
			}
			if !f.IsExported() {
				continue
			}
			if name == "" {
				name = f.Name
			}
			switch cur, ok := names[name]; {
			case !ok || depth < cur.depth:
				names[name] = found{depth, 1}
			case depth == cur.depth:
				names[name] = found{depth, cur.count + 1}
			}
		}
	}
	walk(t, 0)
	out := map[string]bool{}
	for n, f := range names {
		if f.count == 1 {
			out[n] = true
		}
	}
	return out
}

// TestMCPViewFieldSplit (Plan 7f fix round 1): every JSON name of the
// views the tools answer is either an MCP field or a UI-only one, and
// each UI-only name is shadowed in the tool's wrapper by a depth-0,
// omitempty pointer field. A new view field fails here until it is
// sorted; neither the views nor the wrappers marshal themselves.
func TestMCPViewFieldSplit(t *testing.T) {
	marshaler := reflect.TypeFor[json.Marshaler]()
	for _, c := range []struct {
		view, wrapper reflect.Type
		mcp, uiOnly   []string
	}{
		{reflect.TypeFor[hub.ServerView](), reflect.TypeFor[toolServerView](),
			append(slices.Clone(mcpServerKeys), mcpServerOptional...), []string{"problem", "backup_schedule"}},
		{reflect.TypeFor[hub.ServerDetail](), reflect.TypeFor[toolServerDetail](),
			append(slices.Clone(mcpDetailKeys), mcpServerOptional...), []string{"problem"}},
		{reflect.TypeFor[hub.HAView](), reflect.TypeFor[toolHAView](), mcpHAKeys, []string{"guarantee_code"}},
	} {
		for _, ty := range []reflect.Type{c.view, c.wrapper} {
			if ty.Implements(marshaler) || reflect.PointerTo(ty).Implements(marshaler) {
				t.Errorf("%s implements json.Marshaler: the shadows would be bypassed", ty)
			}
		}
		names := jsonFieldNames(c.view)
		for n := range names {
			inMCP, inUI := slices.Contains(c.mcp, n), slices.Contains(c.uiOnly, n)
			if inMCP == inUI {
				t.Errorf("%s field %q: in MCP %v, UI-only %v; want exactly one (sort it into the tool's body or the UI's)", c.view, n, inMCP, inUI)
			}
		}
		for _, n := range append(slices.Clone(c.mcp), c.uiOnly...) {
			if !names[n] {
				t.Errorf("%s has no JSON field %q (stale list)", c.view, n)
			}
		}
		for _, n := range c.uiOnly {
			ok := false
			for i := range c.wrapper.NumField() {
				f := c.wrapper.Field(i)
				name, opts, _ := strings.Cut(f.Tag.Get("json"), ",")
				if f.Anonymous || name != n {
					continue
				}
				ok = f.Type.Kind() == reflect.Pointer && slices.Contains(strings.Split(opts, ","), "omitempty")
			}
			if !ok {
				t.Errorf("%s: no depth-0 omitempty pointer field %q shadowing %s's", c.wrapper, n, c.view)
			}
		}
	}
}
