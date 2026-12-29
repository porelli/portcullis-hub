package httpapi

import (
	"encoding"
	"encoding/json"
	"fmt"
	"os"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/portcullis/hub/internal/cliapi"
	"github.com/portcullis/hub/internal/confirm"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/mailprovider"
	"github.com/portcullis/hub/internal/nminus1"
	"github.com/portcullis/hub/internal/nodeadm"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/signin"
	"github.com/portcullis/hub/internal/signinhistory"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// api/openapi.yaml (OpenAPI 3.1) is the Next.js UI's API: the generated
// client (ui/, openapi-typescript) is only as complete as it. These tests
// check it against the routes the Hub and people listeners register
// (Server.Routes); the CLI and MCP listeners are not UI APIs.

const openAPIFile = "../../api/openapi.yaml"

type oaSpec struct {
	OpenAPI    string                     `yaml:"openapi"`
	Paths      map[string]map[string]oaOp `yaml:"paths"`
	Components struct {
		Schemas map[string]map[string]any `yaml:"schemas"`
	} `yaml:"components"`
}

type oaOp struct {
	OperationID string   `yaml:"operationId"`
	Tags        []string `yaml:"tags"`
	Listener    string   `yaml:"x-portcullis-listener"`
	Methods     []string `yaml:"x-portcullis-methods"`
	Schema      string   `yaml:"x-portcullis-schema"`
	MethodCheck string   `yaml:"x-portcullis-method-check"`
	Parameters  []struct {
		Name     string         `yaml:"name"`
		In       string         `yaml:"in"`
		Required bool           `yaml:"required"`
		Schema   map[string]any `yaml:"schema"`
	} `yaml:"parameters"`
	RequestBody struct {
		Required bool `yaml:"required"`
		Content  map[string]struct {
			Schema map[string]any `yaml:"schema"`
		} `yaml:"content"`
	} `yaml:"requestBody"`
	Responses map[string]struct {
		Content map[string]struct {
			Schema map[string]any `yaml:"schema"`
		} `yaml:"content"`
	} `yaml:"responses"`
}

var oaMethods = []string{"get", "put", "post", "delete", "patch", "head", "options"}

// prefixRoute is a method-less /api/ pattern's methods, read from its
// handler's method check (x-portcullis-methods). noCheck: the handler
// checks no method and answers any (x-portcullis-method-check: none);
// methods is then what the UI calls it with (GET).
type prefixRoute struct {
	methods []string
	noCheck bool
}

var prefixMethods = map[string]prefixRoute{
	"/api/templates":          {[]string{"GET"}, false},
	"/api/templates/enable":   {[]string{"POST"}, false},
	"/api/templates/disable":  {[]string{"POST"}, false},
	"/api/templates/status/":  {[]string{"GET"}, false},
	"/api/templates/logs/":    {[]string{"GET"}, false},
	"/api/templates/compose/": {[]string{"GET", "PUT"}, false},
	"/api/templates/exec/":    {[]string{"POST"}, false},
	"/api/templates/restart/": {[]string{"POST"}, false},
	"/api/templates/lastop/":  {[]string{"GET"}, false},
	"/api/sources":            {[]string{"GET"}, false},
	"/api/sources/add":        {[]string{"POST"}, false},
	"/api/sources/remove":     {[]string{"POST"}, false},
	"/api/sources/sync":       {[]string{"GET", "POST"}, false},
	"/api/status":             {[]string{"GET"}, false},
	"/api/drift":              {[]string{"GET", "POST"}, false},
	"/api/drift/resolve":      {[]string{"POST"}, false},
}

// inSpec: the UI API routes (/api/ on both listeners, and the people
// listener's /vpn/api/ the VPN page calls).
func inSpec(path string) bool {
	return strings.HasPrefix(path, "/api/") || strings.HasPrefix(path, "/vpn/api/")
}

// openAPIPath maps a Go ServeMux path to its OpenAPI path:
//   - a host ("hub.example.org/api/x") is dropped (the listener says where);
//   - "{name...}" (the rest of the path) is the parameter "{name}": the
//     client percent-encodes it, and Go matches the encoded remainder;
//   - "{$}" (exactly this path, trailing slash) is dropped;
//   - a method-less prefix pattern ("/api/templates/status/") takes the
//     handler's id suffix as "{id}" (appID).
//
// Every other "{name}" is kept as written.
func openAPIPath(r Route) string {
	p := r.Pattern
	if !strings.HasPrefix(p, "/") {
		if i := strings.Index(p, "/"); i >= 0 {
			p = p[i:]
		}
	}
	p = regexp.MustCompile(`\{([A-Za-z_][A-Za-z0-9_]*)\.\.\.\}`).ReplaceAllString(p, "{$1}")
	p = strings.ReplaceAll(p, "{$}", "")
	if r.Method == "" && strings.HasSuffix(p, "/") {
		p += "{id}"
	}
	return p
}

func loadOpenAPI(t *testing.T) oaSpec {
	t.Helper()
	b, err := os.ReadFile(openAPIFile)
	if err != nil {
		t.Fatal(err)
	}
	var s oaSpec
	if err := yaml.Unmarshal(b, &s); err != nil {
		t.Fatalf("%s: %v", openAPIFile, err)
	}
	return s
}

// TestOpenAPICoversEveryRoute: every /api/ route of either listener is
// one operation per method in api/openapi.yaml, with the same path and
// listener (hub, people, or both when both register it), and the spec
// lists nothing that isn't registered.
func TestOpenAPICoversEveryRoute(t *testing.T) {
	spec := loadOpenAPI(t)
	if !strings.HasPrefix(spec.OpenAPI, "3.1") {
		t.Errorf("openapi = %q, want 3.1.x", spec.OpenAPI)
	}

	type want struct {
		listeners map[string]bool
		methods   []string // x-portcullis-methods (method-less patterns)
		noCheck   bool     // x-portcullis-method-check: none
	}
	wantOps := map[string]*want{} // "GET /api/x/{id}"
	seenPrefix := map[string]bool{}
	hub, people := (&Server{}).Routes()
	for listener, routes := range map[string][]Route{"hub": hub, "people": people} {
		for _, r := range routes {
			path := openAPIPath(r)
			// "/vpn/api/" is the fallback (apiFallback), not a route.
			if !inSpec(path) || r.Method == "" && r.Pattern == "/vpn/api/" {
				continue
			}
			methods := []string{r.Method}
			var xm []string
			noCheck := false
			if r.Method == "" {
				seenPrefix[r.Pattern] = true
				pr, ok := prefixMethods[r.Pattern]
				xm, noCheck = pr.methods, pr.noCheck
				if !ok {
					t.Errorf("%s: method-less %q is not in prefixMethods (read its handler's method check)", listener, r.Pattern)
					continue
				}
				methods = xm
			}
			for _, m := range methods {
				k := m + " " + path
				if wantOps[k] == nil {
					wantOps[k] = &want{listeners: map[string]bool{}, methods: xm, noCheck: noCheck}
				}
				wantOps[k].listeners[listener] = true
			}
		}
	}
	for p := range prefixMethods {
		if !seenPrefix[p] {
			t.Errorf("prefixMethods lists %q, which no listener registers without a method", p)
		}
	}

	ids := map[string]string{}
	camel := regexp.MustCompile(`^[a-z][A-Za-z0-9]*$`)
	param := regexp.MustCompile(`\{([^}]+)\}`)
	got := map[string]bool{}
	for path, item := range spec.Paths {
		for m, op := range item {
			if !slices.Contains(oaMethods, m) {
				t.Errorf("%s: %q is not an operation (path-level keys are not used)", path, m)
				continue
			}
			k := strings.ToUpper(m) + " " + path
			got[k] = true
			w := wantOps[k]
			if w == nil {
				t.Errorf("spec has %s, which no listener registers", k)
				continue
			}
			wl := "both"
			if !w.listeners["hub"] {
				wl = "people"
			} else if !w.listeners["people"] {
				wl = "hub"
			}
			if op.Listener != wl {
				t.Errorf("%s: x-portcullis-listener = %q, want %q", k, op.Listener, wl)
			}
			if !slices.Equal(op.Methods, w.methods) {
				t.Errorf("%s: x-portcullis-methods = %v, want %v", k, op.Methods, w.methods)
			}
			// The handlers that check no method, exactly (prefixMethods'
			// noCheck): a new one or a fixed one fails until the spec says so.
			if wc := map[bool]string{true: "none"}[w.noCheck]; op.MethodCheck != wc {
				t.Errorf("%s: x-portcullis-method-check = %q, want %q", k, op.MethodCheck, wc)
			}
			if !camel.MatchString(op.OperationID) {
				t.Errorf("%s: operationId %q is not camelCase", k, op.OperationID)
			} else if prev, dup := ids[op.OperationID]; dup {
				t.Errorf("operationId %q on %s and %s", op.OperationID, prev, k)
			}
			ids[op.OperationID] = k
			if len(op.Tags) == 0 {
				t.Errorf("%s: no tags", k)
			}
			var inPath, declared []string
			for _, mm := range param.FindAllStringSubmatch(path, -1) {
				inPath = append(inPath, mm[1])
			}
			for _, p := range op.Parameters {
				if p.In == "path" {
					if !p.Required {
						t.Errorf("%s: path parameter %q is not required", k, p.Name)
					}
					declared = append(declared, p.Name)
				}
			}
			sort.Strings(inPath)
			sort.Strings(declared)
			if !slices.Equal(inPath, declared) {
				t.Errorf("%s: path parameters declared %v, path has %v", k, declared, inPath)
			}
			d, ok := op.Responses["default"]
			if !ok || d.Content["application/json"].Schema["$ref"] != "#/components/schemas/Error" {
				t.Errorf("%s: no default response with the Error schema", k)
			}
		}
	}
	for k := range wantOps {
		if !got[k] {
			t.Errorf("spec lacks %s", k)
		}
	}

	e := spec.Components.Schemas["Error"]
	props, _ := e["properties"].(map[string]any)
	for _, f := range []string{"error", "error_kind"} {
		if p, _ := props[f].(map[string]any); p["type"] != "string" {
			t.Errorf("Error.%s is not a string: %v", f, props[f])
		}
	}
	if req, _ := e["required"].([]any); len(req) != 1 || req[0] != "error" {
		t.Errorf("Error.required = %v, want [error]", e["required"])
	}
}

// TestOpenAPISessionSchema (ruling R7): GET /api/session has its full
// schema (the UI's Session type), every sessionView JSON key required,
// impersonation and fresh_auth nullable objects.
func TestOpenAPISessionSchema(t *testing.T) {
	spec := loadOpenAPI(t)
	op := spec.Paths["/api/session"]["get"]
	if op.Schema == "todo" {
		t.Fatal("GET /api/session is still x-portcullis-schema: todo")
	}
	s := op.Responses["200"].Content["application/json"].Schema
	checkSchema(t, spec, "GET /api/session 200", s, reflect.TypeOf(sessionView{}))
}

// TestOpenAPIUpdatesSchemas: the Updates operations (Plan 2) have their
// schemas, tagged updates: each 200/202 answer and each request body
// compared with the Go type the handler writes or decodes, and the string
// enums the UI switches on equal to the Go constants.
func TestOpenAPIUpdatesSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	type check struct {
		method, path string
		status       string       // the success answer's status
		resp         reflect.Type // its body
		req          reflect.Type // the request body (nil: none checked)
	}
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []check{
		{"get", "/api/updates", "200", ty(hub.UpdatesList{}), nil},
		{"post", "/api/updates/apply", "202", ty(OpStarted{}), ty(updateBatchBody{})},
		{"post", "/api/updates/stop", "200", ty(hub.OpRecord{}), ty(stopBatchBody{})},
		{"get", "/api/updates/db-upgrades", "200", ty(dbBatchPreviewView{}), nil},
		{"post", "/api/updates/db-upgrades", "202", ty(OpStarted{}), ty(dbBatchBody{})},
		{"get", "/api/instances/{id}/update", "200", ty(hub.UpdatePreview{}), nil},
		{"post", "/api/instances/{id}/update", "202", ty(OpStarted{}), ty(updateBody{})},
		{"put", "/api/instances/{id}/update-mode", "200", ty(hub.UpdateView{}), ty(updateModeBody{})},
		{"post", "/api/instances/{id}/update/resume", "200", ty(hub.UpdateView{}), ty(updateResumeBody{})},
		{"get", "/api/settings/updates", "200", ty(updateSettingsBody{}), nil},
		{"put", "/api/settings/updates", "200", ty(updateSettingsBody{}), ty(updateSettingsBody{})},
		{"get", "/api/instances/{id}/op", "200", ty(hub.OpRecord{}), nil},
		{"post", "/api/instances/{id}/op/stop", "202", ty(hub.OpRecord{}), ty(stopOpBody{})},
		{"get", "/api/sources/sync", "200", ty(sourceSyncView{}), nil},
		{"post", "/api/sources/sync", "200", ty(sourceSyncResult{}), nil},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		if !slices.Equal(op.Tags, []string{"updates"}) {
			t.Errorf("%s: tags = %v, want [updates]", k, op.Tags)
		}
		s := op.Responses[c.status].Content["application/json"].Schema
		if s == nil {
			t.Errorf("%s: no %s application/json answer", k, c.status)
		} else {
			checkSchema(t, spec, k+" "+c.status, s, c.resp)
		}
		if c.req != nil {
			// decodeOptionalStrict takes no body as {}; decodeStrict needs one.
			optional := k == "POST /api/updates/stop" || k == "POST /api/instances/{id}/update/resume"
			if op.RequestBody.Required == optional {
				t.Errorf("%s: requestBody.required = %v, want %v", k, op.RequestBody.Required, !optional)
			}
			rs := op.RequestBody.Content["application/json"].Schema
			if rs == nil {
				t.Errorf("%s: no application/json request body", k)
			} else {
				checkSchema(t, spec, k+" request", rs, c.req)
			}
		}
	}

	// OpStep's structured lists reuse their schemas (checkSchema compares
	// their fields with the Go types).
	for prop, ref := range map[string]string{"images": "#/components/schemas/ImagePull", "changes": "#/components/schemas/UpdateChange"} {
		props, _ := spec.Components.Schemas["OpStep"]["properties"].(map[string]any)
		p, _ := props[prop].(map[string]any)
		items, _ := p["items"].(map[string]any)
		if p["type"] != "array" || items["$ref"] != ref {
			t.Errorf("OpStep.%s = %v, want an array of %s", prop, p, ref)
		}
	}
	// The enums, from the Go constants.
	for _, e := range []struct {
		schema, prop string
		want         []string
	}{
		{"UpdateView", "status", []string{hub.UpdateCurrent, hub.UpdateAvailable, hub.UpdateDatabase, hub.UpdateMail, hub.UpdateFailedSt}},
		{"UpdateView", "kind", []string{string(templates.ChangePatch), string(templates.ChangeMinor), string(templates.ChangeMajor)}},
		{"UpdateView", "mode", []string{state.UpdateManual, state.UpdateAutoMinor, state.UpdateAutoAll}},
		{"OpStep", "state", []string{hub.StepWaiting, hub.StepRunning, hub.StepDone, hub.StepFailed, hub.StepStopped, hub.StepUndone}},
		{"OpStep", "outcome", []string{hub.OutcomeUpdated, hub.OutcomeFailed, hub.OutcomeSkipped, hub.OutcomeNotStarted, hub.OutcomeStopped}},
		{"ImagePull", "state", []string{hub.ImageWaiting, hub.ImagePulling, hub.ImageDone, hub.ImageLeft, hub.ImageFailed, hub.ImageCancelled, hub.ImageBackoff}},
		// hub's dbUpgradeStates (unexported) values, in its doc order.
		{"DatabaseUpgradeView", "state", []string{"pending", "kept", "held", "failed"}},
	} {
		props, _ := spec.Components.Schemas[e.schema]["properties"].(map[string]any)
		p, _ := props[e.prop].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		if !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %v, want %v", e.schema, e.prop, got, e.want)
		}
	}
	// The request bodies' enums.
	for _, e := range []struct {
		path, method, prop string
		want               []string
	}{
		{"/api/updates/apply", "post", "kind", []string{string(templates.ChangeMinor), string(templates.ChangeMajor)}},
		{"/api/instances/{id}/update-mode", "put", "mode", []string{state.UpdateManual, state.UpdateAutoMinor, state.UpdateAutoAll}},
	} {
		s := spec.Paths[e.path][e.method].RequestBody.Content["application/json"].Schema
		props, _ := s["properties"].(map[string]any)
		p, _ := props[e.prop].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		if !slices.Equal(got, e.want) {
			t.Errorf("%s %s request %s enum = %v, want %v", e.method, e.path, e.prop, got, e.want)
		}
	}
}

// TestOpenAPIAppsListSchemas: the operations the Apps list and the
// Marketplace call (Plan 3a) have their schemas: each success answer and
// each request body compared with the Go type the handler writes or
// decodes, the asset routes' media types, and the enums the UI switches on
// equal to the Go constants.
func TestOpenAPIAppsListSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	type check struct {
		method, path string
		status       string       // the success answer's status
		resp         reflect.Type // its body
		req          reflect.Type // the request body (nil: none)
		reqRequired  bool         // the handler refuses a missing body
	}
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	noBody := ty(struct{}{}) // the handler reads no body
	for _, c := range []check{
		{"get", "/api/instances", "200", ty([]hub.InstanceView{}), nil, false},
		{"get", "/api/templates", "200", ty([]templates.Template{}), nil, false},
		{"get", "/api/status", "200", ty(statusView{}), nil, false},
		{"get", "/api/sources", "200", ty([]hub.SourceView{}), nil, false},
		{"get", "/api/runtime", "200", ty(hub.RuntimeView{}), nil, false},
		{"get", "/api/drift", "200", ty(hub.DriftReport{}), nil, false},
		{"post", "/api/drift", "200", ty(hub.DriftReport{}), noBody, false},
		{"post", "/api/drift/resolve", "200", ty(driftResolved{}), ty(driftResolveBody{}), true},
		{"get", "/api/instances/missing-groups", "200", ty(hub.MissingGroupsReport{}), nil, false},
		{"post", "/api/instances/missing-groups", "200", ty(missingGroupsCreated{}), ty(missingGroupsBody{}), true},
		{"get", "/api/keycloak/user-sweep", "200", ty(hub.UserSweepStatus{}), nil, false},
		{"post", "/api/keycloak/user-sweep/resume", "200", ty(hub.UserSweepStatus{}), ty(userSweepResumeBody{}), true},
		{"get", "/api/instances/ops", "200", ty(map[string]hub.OpSummary{}), nil, false},
		{"post", "/api/templates/enable", "202", ty(OpStarted{}), ty(templateIDBody{}), true},
		{"post", "/api/templates/disable", "202", ty(OpStarted{}), ty(templateIDBody{}), true},
		{"get", "/api/templates/status/{id}", "200", ty([]hub.ContainerStatus{}), nil, false},
		{"get", "/api/instances/{id}/settings", "200", ty(hub.SettingsPanel{}), nil, false},
		{"get", "/api/usage", "200", ty(hub.UsageView{}), nil, false},
		{"post", "/api/instances/{id}/backups", "202", ty(OpStarted{}), noBody, false},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		if s := op.Responses[c.status].Content["application/json"].Schema; s == nil {
			t.Errorf("%s: no %s application/json answer", k, c.status)
		} else {
			checkSchema(t, spec, k+" "+c.status, s, c.resp)
		}
		if c.req == nil {
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
			continue
		}
		if op.RequestBody.Required != c.reqRequired {
			t.Errorf("%s: requestBody.required = %v, want %v", k, op.RequestBody.Required, c.reqRequired)
		}
		if rs := op.RequestBody.Content["application/json"].Schema; rs == nil {
			t.Errorf("%s: no application/json request body", k)
		} else {
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}

	// GET /api/directory: an administrator's Overview (every Hub listener
	// caller) or, on the people listener, the allow-listed PeopleOverview.
	{
		op := spec.Paths["/api/directory"]["get"]
		if op.Schema == "todo" {
			t.Error("GET /api/directory is still x-portcullis-schema: todo")
		}
		alts := asList(op.Responses["200"].Content["application/json"].Schema["oneOf"])
		if len(alts) != 2 {
			t.Errorf("GET /api/directory 200: want oneOf [DirectoryView, DirectoryPeopleView], got %v", alts)
		} else {
			for i, typ := range []reflect.Type{ty(directory.Overview{}), ty(directory.PeopleOverview{})} {
				a, _ := alts[i].(map[string]any)
				checkSchema(t, spec, fmt.Sprintf("GET /api/directory 200 oneOf[%d]", i), a, typ)
			}
		}
	}

	// The catalog assets: bytes, by media type.
	for path, types := range map[string][]string{
		"/api/catalog/{id}/logo.svg":        {"image/svg+xml"},
		"/api/catalog/{id}/screenshots/{n}": {"image/jpeg", "image/png", "image/webp"},
	} {
		op := spec.Paths[path]["get"]
		if op.Schema == "todo" {
			t.Errorf("GET %s is still x-portcullis-schema: todo", path)
		}
		content := op.Responses["200"].Content
		var got []string
		for mt, c := range content {
			got = append(got, mt)
			if c.Schema["type"] != "string" {
				t.Errorf("GET %s 200 %s: schema = %v, want type string", path, mt, c.Schema)
			}
			if wantBin := mt != "image/svg+xml"; wantBin != (c.Schema["contentEncoding"] == "binary") {
				t.Errorf("GET %s 200 %s: contentEncoding = %v", path, mt, c.Schema["contentEncoding"])
			}
		}
		sort.Strings(got)
		if !slices.Equal(got, types) {
			t.Errorf("GET %s 200: media types %v, want %v", path, got, types)
		}
	}

	// The enums, from the Go constants.
	enumOf := func(p map[string]any) []string {
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	prop := func(schema, name string) map[string]any {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		return p
	}
	actions := []string{hub.ActionStart, hub.ActionApply, hub.ActionRestart, hub.ActionDisable, hub.ActionStop, hub.ActionAdopt}
	driftActions, _ := prop("DriftItem", "actions")["items"].(map[string]any)
	resolveProps, _ := spec.Paths["/api/drift/resolve"]["post"].RequestBody.Content["application/json"].Schema["properties"].(map[string]any)
	resolveAction, _ := resolveProps["action"].(map[string]any)
	for _, e := range []struct {
		at   string
		p    map[string]any
		want []string
	}{
		{"InstanceView.state", prop("InstanceView", "state"), []string{hub.StateCreated, hub.StateEnabled, hub.StateDisabled, hub.StateDeleting,
			hub.StateRestoring, hub.StateError, hub.StateMoving, hub.StateOrphaned, hub.StateUnreachable}},
		// hub's job words (unexported) but "missing" (StateMissing), in
		// InstanceStatus.Job's doc order.
		{"InstanceStatus.job", prop("InstanceStatus", "job"), []string{"", "done", "failed", hub.StateMissing, "running", "pending"}},
		{"Bypass.kind", prop("Bypass", "kind"), []string{hub.BypassOpenHost, hub.BypassOpenRouter, hub.BypassPublicPaths, hub.BypassWeakTLS}},
		{"DriftItem.actions[]", driftActions, actions},
		{"POST /api/drift/resolve request action", resolveAction, actions},
	} {
		if got := enumOf(e.p); !slices.Equal(got, e.want) {
			t.Errorf("%s enum = %q, want %q", e.at, got, e.want)
		}
	}
}

// TestOpenAPIInstanceShellSchemas: the operations the instance page's
// shell, Overview, Groups, Access and Logs call (Plan 3b) have their
// schemas, each answer and request body compared with the Go type the
// handler writes or decodes, and the enums the UI switches on equal to
// the Go constants.
func TestOpenAPIInstanceShellSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	type check struct {
		method, path string
		status       string       // an answer's status
		resp         reflect.Type // its JSON body (nil: none)
		req          reflect.Type // the request body (nil: none)
	}
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []check{
		{"get", "/api/templates/logs/{id}", "200", ty(hub.LogsView{}), nil},
		{"get", "/api/templates/lastop/{id}", "200", ty((*hub.OpRecord)(nil)), nil},
		{"put", "/api/instances/{id}/label", "200", ty(hub.InstanceView{}), ty(instanceLabelBody{})},
		{"put", "/api/instances/{id}/hosts", "200", ty(hub.InstanceView{}), ty(instanceHostsBody{})},
		{"put", "/api/instances/{id}/reach", "204", nil, ty(state.Reach{})},
		{"post", "/api/instances/{id}/move", "202", ty(OpStarted{}), ty(moveBody{})},
		{"post", "/api/instances/{id}/move/undo", "202", ty(OpStarted{}), ty(serverConfirmBody{})},
		{"delete", "/api/instances/{id}/move-leftover", "200", ty(hub.InstanceView{}), ty(serverConfirmBody{})},
		{"post", "/api/instances/{id}/quarantine/lift", "200", ty(quarantineLifted{}), ty(freshBody{})},
		{"delete", "/api/instances/{id}", "202", ty(OpStarted{}), ty(deleteInstanceBody{})},
		{"get", "/api/vpn", "200", ty(hub.VPNView{}), nil},
		{"get", "/api/servers", "200", ty(serversPage{}), nil},
		{"get", "/api/domains", "200", ty([]domains.Domain{}), nil},
		{"get", "/api/domains", "503", ty(domainsUnavailable{}), nil},
		{"get", "/api/doctor", "200", ty(doctor.Report{}), nil},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		if c.req == nil {
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
			continue
		}
		if !op.RequestBody.Required {
			t.Errorf("%s: requestBody.required = false, the handler refuses a missing body", k)
		}
		if rs := op.RequestBody.Content["application/json"].Schema; rs == nil {
			t.Errorf("%s: no application/json request body", k)
		} else {
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	// GET /api/templates/lastop/{id}: 404 for an unknown instance.
	if _, ok := spec.Paths["/api/templates/lastop/{id}"]["get"].Responses["404"]; !ok {
		t.Error("GET /api/templates/lastop/{id}: no 404 answer")
	}

	// The enums, from the Go constants.
	prop := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	for _, e := range []struct {
		schema, name string
		want         []string
	}{
		{"LogLine", "level", []string{"error", "warn", "info", "debug", ""}},
		{"ReachView", "mode", []string{state.ReachInternet, state.ReachVPN}},
		{"ServersPage", "add_kind", []string{state.KindWorker, state.KindClusterNode}},
		{"ServerProblem", "code", []string{hub.ProblemJoinVoided, hub.ProblemRevokeParked, hub.ProblemRevoking, hub.ProblemOffline, hub.ProblemAgentError}},
		{"DoctorFinding", "severity", []string{string(doctor.Problem), string(doctor.Warning), string(doctor.Info)}},
		{"DoctorFinding", "fix_class", []string{string(doctor.FixOneClick), string(doctor.FixExplain), string(doctor.FixLink)}},
	} {
		if got := prop(e.schema, e.name); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
}

// TestOpenAPISettingsExpertSchemas: the operations the instance page's
// Settings and Expert tabs call (Plan 3c) have their schemas, each answer
// and request body compared with the Go type the handler writes or
// decodes, and the enums the UI switches on equal to the Go constants.
func TestOpenAPISettingsExpertSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	type check struct {
		method, path string
		status       string       // the success answer's status
		resp         reflect.Type // its JSON body (nil: none)
		req          reflect.Type // the request body (nil: none)
		// ignored: the handler reads no body (an optional empty object).
		ignored bool
	}
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []check{
		{"put", "/api/instances/{id}/settings", "200", ty(hub.SaveResult{}), ty(settingsBody{}), false},
		{"post", "/api/instances/{id}/settings/preview", "200", ty(hub.Preview{}), ty(settingsBody{}), false},
		{"post", "/api/instances/{id}/settings/retry", "200", ty(hub.DeliveryReport{}), nil, true},
		{"post", "/api/instances/{id}/settings/records/{key}", "200", ty(hub.RecordAdded{}), ty(addRecordBody{}), false},
		{"put", "/api/instances/{id}/settings/entries/{key}/{user}", "200", ty(hub.EntryRow{}), ty(entryBody{}), false},
		{"delete", "/api/instances/{id}/settings/entries/{key}/{user}", "204", nil, nil, false},
		{"get", "/api/instances/{id}/signin", "200", ty(hub.InstanceSignInView{}), nil, false},
		{"get", "/api/instances/{id}/env", "200", ty(envView{}), nil, false},
		{"put", "/api/instances/{id}/env/{name}", "200", ty(hub.EnvChange{}), ty(envValueBody{}), false},
		{"delete", "/api/instances/{id}/env/{name}", "200", ty(hub.EnvChange{}), nil, false},
		{"get", "/api/templates/compose/{id}", "200", ty(hub.ComposeView{}), nil, false},
		{"put", "/api/templates/compose/{id}", "200", ty(overrideSaved{}), ty(userOverrideBody{}), false},
		{"post", "/api/templates/exec/{id}", "200", ty(hub.ExecResult{}), ty(execBody{}), false},
		{"post", "/api/templates/restart/{id}", "202", ty(OpStarted{}), nil, true},
		{"get", "/api/folders", "200", ty(foldersView{}), nil, false},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.ignored:
			props, _ := rs["properties"].(map[string]any)
			if op.RequestBody.Required || rs == nil || rs["type"] != "object" || rs["additionalProperties"] != false || len(props) != 0 {
				t.Errorf("%s: the handler reads no body: want an optional empty object, got required=%v %v", k, op.RequestBody.Required, rs)
			}
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required:
			t.Errorf("%s: requestBody.required = false, the handler refuses a missing body", k)
		case rs == nil:
			t.Errorf("%s: no application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}

	// The enums, from the Go constants.
	prop := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	effects := []string{settings.EffectNone, settings.EffectReload, settings.EffectRestart}
	for _, e := range []struct {
		schema, name string
		want         []string
	}{
		{"SaveResult", "effect", effects},
		{"Preview", "effect", effects},
		// An env change restarts an enabled instance, else nothing.
		{"EnvChange", "effect", []string{settings.EffectNone, settings.EffectRestart}},
		{"EnvRow", "source", []string{hub.EnvSourceTemplate, hub.EnvSourceHub, hub.EnvSourceOption, hub.EnvSourceCustom}},
		{"ResolveReason", "source", []string{settings.ReasonGroup, settings.ReasonDefault, settings.ReasonCombined, settings.ReasonFailClosed}},
		{"OverrideSaved", "status", []string{"saved", "removed"}},
	} {
		if got := prop(e.schema, e.name); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
}

func asList(v any) []any { l, _ := v.([]any); return l }

// toFloat is a YAML number (int or float) as a float; -1 for anything else.
func toFloat(v any) float64 {
	switch n := v.(type) {
	case int:
		return float64(n)
	case float64:
		return n
	}
	return -1
}

// (rawMessageType is mcp.go's.)
var (
	timeType     = reflect.TypeFor[time.Time]()
	majorType    = reflect.TypeFor[templates.Major]()
	siteViewType = reflect.TypeFor[hub.SiteView]()
)

// jsonField is one key encoding/json writes for a struct field.
type jsonField struct {
	name string
	typ  reflect.Type
	// omissible: omitempty on a kind encoding/json omits when empty (a
	// struct, time.Time included, is never omitted by omitempty), or
	// omitzero.
	omissible bool
	// owner is the struct that declares the field (an embedded one's own
	// type); depth how deep it is embedded (0: typ's own).
	owner reflect.Type
	depth int
}

// jsonFields lists typ's JSON keys in order, an embedded struct's (or
// pointer to struct's) flattened into its parent's as encoding/json does:
// of two keys with one name the shallower one wins (two at the same depth
// are both kept, and checkSchema reports the clash).
func jsonFields(typ reflect.Type) []jsonField {
	all := embeddedJSONFields(typ, 0)
	min := map[string]int{}
	for _, f := range all {
		if d, ok := min[f.name]; !ok || f.depth < d {
			min[f.name] = f.depth
		}
	}
	var out []jsonField
	for _, f := range all {
		if f.depth == min[f.name] {
			out = append(out, f)
		}
	}
	return out
}

func embeddedJSONFields(typ reflect.Type, depth int) []jsonField {
	var out []jsonField
	for i := range typ.NumField() {
		f := typ.Field(i)
		tag := f.Tag.Get("json")
		if tag == "-" {
			continue
		}
		name, opts, _ := strings.Cut(tag, ",")
		if f.Anonymous && name == "" {
			et := f.Type
			if et.Kind() == reflect.Pointer {
				et = et.Elem()
			}
			if et.Kind() == reflect.Struct {
				inner := embeddedJSONFields(et, depth+1)
				if nilEmbeds[typ.String()+"."+f.Name] {
					// A nil embedded pointer writes none of its keys.
					for i := range inner {
						inner[i].omissible = true
					}
				}
				out = append(out, inner...)
				continue
			}
		}
		if !f.IsExported() {
			continue
		}
		if name == "" {
			name = f.Name
		}
		omissible := false
		for _, o := range strings.Split(opts, ",") {
			switch o {
			case "omitzero":
				omissible = true
			case "omitempty":
				omissible = omissible || f.Type.Kind() != reflect.Struct
			}
		}
		out = append(out, jsonField{name, f.Type, omissible, typ, depth})
	}
	return out
}

// nullCollections are the always-written slices and maps outside package
// templates that are seen as null (nil) on the wire (owner type "." JSON
// key): their schemas are oneOf [array|object, null].
var nullCollections = map[string]bool{
	"hub.AppSettingsView.port_definitions": true, // a template without ports
	"hub.ComposeView.services":             true, // a compose.yml that doesn't parse
	"hub.PublicAccessView.published":       true,
	"hub.RuntimeView.uid_map":              true, // docker: no id maps
	"hub.RuntimeView.gid_map":              true,
	"hub.UsePlan.env":                      true, // an undo plan's uses (folderassign.go)
	"httpapi.dbHoldReleased.databases":     true, // an instance that declares no database
	"state.Reach.via":                      true, // a stored reach read back from YAML
	"directory.Cell.current":               true, // an import cell the person has no value for
	"directory.Cell.file":                  true, // a missing row's cells, an empty file cell

	// A DNS plan's lists are the domains service's, passed through: null
	// when it sends null (Plan 7b).
	"domains.Plan.items":       true,
	"domains.PlanItem.want":    true,
	"domains.PlanItem.live":    true,
	"domains.PlanItem.steps":   true,
	"domains.PlanDNSSEC.ds":    true,
	"domains.PlanDNSSEC.steps": true,
}

// nilEmbeds are the embedded struct pointers that may be nil (owner type
// "." Go field name): their keys are all absent together, so each is
// optional in the schema.
var nilEmbeds = map[string]bool{
	"httpapi.grantPreview.GrantCheck": true, // the draft can't be checked
	"httpapi.createdUser.settled":     true, // a create without groups
}

// neverWritten are the keys a type declares only to shadow an embedded
// struct's key of that name out of its JSON (always nil, omitempty;
// owner type "." JSON key): the schema leaves them out.
var neverWritten = map[string]bool{
	"hub.SSHHostGroupEditable.no_host_certs":    true, // host_certs is the one fact
	"httpapi.hostGroupUpdateWire.no_host_certs": true, // the same in PUT's and POST's bodies
	"httpapi.grantDraftWire.privileged_save":    true, // the Hub sets it (RR-H1)
}

// nullableCollection: an always-written slice or map field that may be
// null — every one a package templates struct declares (manifest values
// decoded from YAML, nil when the manifest leaves them out), and
// nullCollections.
func nullableCollection(owner reflect.Type, name string, typ reflect.Type) bool {
	if typ.Kind() != reflect.Slice && typ.Kind() != reflect.Map {
		return false
	}
	return owner.PkgPath() == templatesPkg || nullCollections[owner.String()+"."+name]
}

var (
	templatesPkg = reflect.TypeFor[templates.Template]().PkgPath()
	durationType = reflect.TypeFor[templates.Duration]()
	ownerRefType = reflect.TypeFor[templates.OwnerRef]()
	nodeType     = reflect.TypeFor[signin.Node]()
	jsonMarshal  = reflect.TypeFor[json.Marshaler]()
	textMarshal  = reflect.TypeFor[encoding.TextMarshaler]()
)

// fieldShaped are the types whose own MarshalJSON writes their fields as
// encoding/json would (hub.Created: its nil lists as []).
var fieldShaped = map[reflect.Type]bool{reflect.TypeFor[hub.Created](): true}

// marshalsItself: typ (or *typ) has its own JSON or text encoding, which
// reflection over its fields can't describe (fieldShaped aside).
func marshalsItself(typ reflect.Type) bool {
	if typ.Kind() == reflect.Pointer || typ.Kind() == reflect.Interface || fieldShaped[typ] {
		return false
	}
	pt := reflect.PointerTo(typ)
	return typ.Implements(jsonMarshal) || pt.Implements(jsonMarshal) || typ.Implements(textMarshal) || pt.Implements(textMarshal)
}

// checkSchema compares schema s (following $ref) with Go type typ:
//   - a struct is an object, additionalProperties false, with exactly its
//     JSON keys (an embedded struct's flattened in), each required unless
//     it is omissible (omitempty, omitzero);
//   - a pointer field that is always written is oneOf [X, null]; an
//     omissible one is plain X (absent, never null);
//   - a slice is an array (items checked), a map an object
//     (additionalProperties checked);
//   - an always-written slice or map that may be nil (nullableCollection)
//     is oneOf [array|object, null];
//   - time.Time is a date-time string; templates.Major (a number, or an
//     "X.Y" series) and templates.OwnerRef (a number or an option key)
//     are [integer, string]; templates.Duration is a string; a
//     json.RawMessage (a request value its handler validates itself) any
//     declared schema; an interface (any JSON value) any schema, {}
//     included; any other type with its own JSON or text encoding is
//     refused (its fields are not what is written);
//   - a float is a number.
//
// A recursive type (a $ref back to a schema being checked against the
// same Go type) is checked once.
func checkSchema(t *testing.T, spec oaSpec, at string, s map[string]any, typ reflect.Type) {
	t.Helper()
	checkSchemaIn(t, spec, at, s, typ, map[string]bool{})
}

func checkSchemaIn(t *testing.T, spec oaSpec, at string, s map[string]any, typ reflect.Type, checking map[string]bool) {
	t.Helper()
	checkSchema := func(t *testing.T, spec oaSpec, at string, s map[string]any, typ reflect.Type) {
		t.Helper()
		checkSchemaIn(t, spec, at, s, typ, checking)
	}
	if ref, ok := s["$ref"].(string); ok {
		name := strings.TrimPrefix(ref, "#/components/schemas/")
		if s = spec.Components.Schemas[name]; s == nil {
			t.Errorf("%s: $ref %s is not defined", at, ref)
			return
		}
		key := name + "|" + typ.String()
		if checking[key] {
			return
		}
		checking[key] = true
		defer delete(checking, key)
	}
	switch {
	case typ == timeType:
		if s["type"] != "string" || s["format"] != "date-time" {
			t.Errorf("%s: want type string, format date-time, got %v", at, s)
		}
		return
	case typ == majorType, typ == ownerRefType:
		if l := asList(s["type"]); len(l) != 2 || l[0] != "integer" || l[1] != "string" {
			t.Errorf("%s: want type [integer, string], got %v", at, s["type"])
		}
		return
	case typ == durationType:
		if s["type"] != "string" {
			t.Errorf("%s: want type string (a Go duration), got %v", at, s["type"])
		}
		return
	case typ == siteViewType:
		// hub.SiteView has custom MarshalJSON (gateway and rtt_ms are nullable)
		if s["type"] != "object" {
			t.Errorf("%s: want type object, got %v", at, s["type"])
		}
		return
	case typ.String() == "jsonstrict.Nullable[string]":
		// jsonstrict.Nullable[T] marshals as T or null
		obj, ok := nullAlt(s)
		if !ok {
			t.Errorf("%s: Nullable[string] want oneOf [string, null], got %v", at, s)
			return
		}
		if obj["type"] != "string" {
			t.Errorf("%s: Nullable[string] want string, got %v", at, obj["type"])
		}
		return
	case typ == nodeType:
		// signin.Node is a recursive type (string or object with op/items)
		// Check for oneOf [string, object]
		oneOf, ok := s["oneOf"].([]any)
		if !ok || len(oneOf) != 2 {
			t.Errorf("%s: signin.Node should be oneOf [string, object], got %v", at, s)
			return
		}
		// Check first alternative is string
		alt0, ok := oneOf[0].(map[string]any)
		if !ok || alt0["type"] != "string" {
			t.Errorf("%s: signin.Node first alternative should be type:string, got %v", at, oneOf[0])
		}
		// Check second alternative is object with op and items
		alt1, ok := oneOf[1].(map[string]any)
		if !ok || alt1["type"] != "object" {
			t.Errorf("%s: signin.Node second alternative should be type:object, got %v", at, oneOf[1])
		}
		return
	case typ == rawMessageType:
		if len(s) == 0 {
			t.Errorf("%s: no schema", at)
		}
		return
	case marshalsItself(typ):
		t.Errorf("%s: Go type %s has its own JSON encoding: describe it in checkSchema", at, typ)
		return
	}
	switch typ.Kind() {
	case reflect.Pointer:
		obj, ok := nullAlt(s)
		if !ok {
			t.Errorf("%s: want oneOf [object, null], got %v", at, s)
			return
		}
		checkSchema(t, spec, at, obj, typ.Elem())
	case reflect.Struct:
		if s["type"] != "object" {
			t.Errorf("%s: type = %v, want object", at, s["type"])
		}
		props, _ := s["properties"].(map[string]any)
		var want []string
		seen := map[string]bool{}
		for _, f := range jsonFields(typ) {
			if neverWritten[f.owner.String()+"."+f.name] {
				if _, ok := props[f.name]; ok {
					t.Errorf("%s: property %q is never written (%s.%s): leave it out", at, f.name, f.owner, f.name)
				}
				continue
			}
			if seen[f.name] {
				t.Errorf("%s: Go type %s has the key %q twice", at, typ, f.name)
			}
			seen[f.name] = true
			if !f.omissible {
				want = append(want, f.name)
			}
			p, _ := props[f.name].(map[string]any)
			if p == nil {
				t.Errorf("%s: no property %q", at, f.name)
				continue
			}
			ft := f.typ
			if f.omissible && ft.Kind() == reflect.Pointer {
				ft = ft.Elem() // absent when nil, never null
			}
			if !f.omissible && nullableCollection(f.owner, f.name, ft) {
				inner, ok := nullAlt(p)
				if !ok {
					t.Errorf("%s.%s: %s.%s may be null: want oneOf [%s, null], got %v", at, f.name, f.owner, f.name, map[bool]string{true: "array", false: "object"}[ft.Kind() == reflect.Slice], p)
					continue
				}
				p = inner
			}
			checkSchema(t, spec, at+"."+f.name, p, ft)
		}
		var req []string
		for _, r := range asList(s["required"]) {
			req = append(req, fmt.Sprint(r))
		}
		sort.Strings(want)
		sort.Strings(req)
		if !slices.Equal(want, req) {
			t.Errorf("%s: required = %v, want %v (every key always present, omitempty ones aside)", at, req, want)
		}
		if len(props) != len(seen) {
			t.Errorf("%s: %d properties, want %d", at, len(props), len(seen))
		}
		if s["additionalProperties"] != false {
			t.Errorf("%s: additionalProperties is not false", at)
		}
	// Slice and Map: a non-null array / object. This assumes the producer
	// hands out non-nil slices and maps (encoding/json writes a nil one as
	// null) — reflection can't see that; the hub's marshal tests pin it
	// for the Updates types (internal/hub/updates_json_test.go).
	case reflect.Slice:
		if s["type"] != "array" {
			t.Errorf("%s: type = %v, want array", at, s["type"])
			return
		}
		items, _ := s["items"].(map[string]any)
		if items == nil {
			t.Errorf("%s: no items", at)
			return
		}
		checkSchema(t, spec, at+"[]", items, typ.Elem())
	case reflect.Array:
		// A fixed-length array: minItems = maxItems = its length.
		n := float64(typ.Len())
		if s["type"] != "array" || toFloat(s["minItems"]) != n || toFloat(s["maxItems"]) != n {
			t.Errorf("%s: want an array of exactly %d items, got %v", at, typ.Len(), s)
			return
		}
		items, _ := s["items"].(map[string]any)
		if items == nil {
			t.Errorf("%s: no items", at)
			return
		}
		checkSchema(t, spec, at+"[]", items, typ.Elem())
	case reflect.Map:
		if s["type"] != "object" {
			t.Errorf("%s: type = %v, want object", at, s["type"])
			return
		}
		ap, _ := s["additionalProperties"].(map[string]any)
		if ap == nil {
			t.Errorf("%s: additionalProperties is not a schema", at)
			return
		}
		checkSchema(t, spec, at+"{}", ap, typ.Elem())
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		if s["type"] != "integer" {
			t.Errorf("%s: type = %v, want integer", at, s["type"])
		}
	case reflect.Float32, reflect.Float64:
		if s["type"] != "number" {
			t.Errorf("%s: type = %v, want number", at, s["type"])
		}
	case reflect.String:
		if s["type"] != "string" {
			t.Errorf("%s: type = %v, want string", at, s["type"])
		}
	case reflect.Bool:
		if s["type"] != "boolean" {
			t.Errorf("%s: type = %v, want boolean", at, s["type"])
		}
	case reflect.Interface:
		// Any JSON value: any schema.
	default:
		t.Errorf("%s: unhandled Go kind %s", at, typ.Kind())
	}
}

// nullAlt is X of s = oneOf [X, {type: null}] (either order).
func nullAlt(s map[string]any) (map[string]any, bool) {
	alts, _ := s["oneOf"].([]any)
	var obj map[string]any
	null := false
	for _, a := range alts {
		am, _ := a.(map[string]any)
		if am["type"] == "null" {
			null = true
		} else {
			obj = am
		}
	}
	return obj, null && obj != nil && len(alts) == 2
}

// TestOpenAPISignInSchemas (Plan 7a Task 1): the Sign-in operations have
// their schemas, tagged sign-in and impersonation: each 200/204 answer
// and each request body compared with the Go type the handler writes or
// decodes.
func TestOpenAPISignInSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	type check struct {
		method, path string
		status       string       // the success answer's status
		resp         reflect.Type // its body (nil: 204 no content)
		req          reflect.Type // the request body (nil: none checked)
		tag          string       // sign-in or impersonation
	}
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []check{
		{"get", "/api/signin", "200", ty(hub.SignInView{}), nil, "sign-in"},
		{"put", "/api/signin/methods/{method}", "200", ty(hub.SignInChange{}), ty(struct {
			On bool `json:"on"`
		}{}), "sign-in"},
		{"post", "/api/signin/templates", "200", ty(hub.SignInChange{}), ty(struct {
			ID   string      `json:"id,omitempty"`
			Name string      `json:"name"`
			Rule signin.Node `json:"rule"`
		}{}), "sign-in"},
		{"put", "/api/signin/templates/{id}", "200", ty(hub.SignInChange{}), ty(hub.TemplateInput{}), "sign-in"},
		{"put", "/api/signin/templates/{id}/enabled", "200", ty(hub.SignInChange{}), ty(struct {
			On bool `json:"on"`
		}{}), "sign-in"},
		{"delete", "/api/signin/templates/{id}", "200", ty(hub.SignInChange{}), nil, "sign-in"},
		{"post", "/api/signin/templates/preview", "200", ty(hub.TemplatePreview{}), ty(struct {
			ID   *string      `json:"id,omitempty"`
			Name *string      `json:"name,omitempty"`
			Rule *signin.Node `json:"rule,omitempty"`
		}{}), "sign-in"},
		{"post", "/api/signin/impact", "200", ty(hub.SignInImpact{}), ty(hub.SignInDraft{}), "sign-in"},
		{"put", "/api/signin/default", "200", ty(hub.SignInChange{}), ty(struct {
			Template string `json:"template"`
		}{}), "sign-in"},
		{"put", "/api/signin/core/{key}", "200", ty(hub.SignInChange{}), ty(struct {
			Template string `json:"template"`
		}{}), "sign-in"},
		{"put", "/api/signin/add-stronger", "204", nil, ty(struct {
			On bool `json:"on"`
		}{}), "sign-in"},
		{"put", "/api/signin/limits", "200", ty(hub.LimitsView{}), ty(state.SignInLimits{}), "sign-in"},
		{"get", "/api/impersonations", "200", ty(hub.ImpersonationsView{}), nil, "impersonation"},
		{"put", "/api/signin/impersonation", "200", ty(hub.ImpersonationsView{}), ty(struct {
			Allowed bool `json:"allowed"`
		}{}), "sign-in"},
		{"post", "/api/directory/users/{username}/impersonation/stop", "204", nil, ty(struct{}{}), "people"},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		if !slices.Equal(op.Tags, []string{c.tag}) {
			t.Errorf("%s: tags = %v, want [%s]", k, op.Tags, c.tag)
		}
		if c.resp != nil {
			s := op.Responses[c.status].Content["application/json"].Schema
			if s == nil {
				t.Errorf("%s: no %s application/json answer", k, c.status)
			} else {
				checkSchema(t, spec, k+" "+c.status, s, c.resp)
			}
		} else {
			// 204 No Content
			if len(op.Responses[c.status].Content) > 0 {
				t.Errorf("%s: 204 should have no content", k)
			}
		}
		if c.req != nil {
			// Most sign-in operations require a body
			required := c.method == "post" || c.method == "put"
			if op.RequestBody.Required != required {
				t.Errorf("%s: requestBody.required = %v, want %v", k, op.RequestBody.Required, required)
			}
			rs := op.RequestBody.Content["application/json"].Schema
			if rs == nil {
				t.Errorf("%s: no application/json request body", k)
			} else {
				checkSchema(t, spec, k+" request", rs, c.req)
			}
		}
	}
}

// TestOpenAPISchemaTodoCount reports how many operations still have no
// request/response schema (x-portcullis-schema: todo). It never fails in
// the UI foundation plan; Plan 12 makes it "must be 0".
func TestOpenAPISchemaTodoCount(t *testing.T) {
	spec := loadOpenAPI(t)
	todo, all, noCheck := 0, 0, []string{}
	for _, item := range spec.Paths {
		for _, op := range item {
			all++
			if op.Schema == "todo" {
				todo++
			}
			if op.MethodCheck == "none" {
				noCheck = append(noCheck, op.OperationID)
			}
		}
	}
	sort.Strings(noCheck)
	t.Logf("api/openapi.yaml: %d of %d operations are x-portcullis-schema: todo; %d operations with no method check %v",
		todo, all, len(noCheck), noCheck)
}

// TestOpenAPISetupDeleteSchemas (Plan 3d): the setup form's create and
// defaults operations have their schemas, the delete keeps its typed
// body, and the op record's and OpError's hint_action enums are the Go
// constants.
func TestOpenAPISetupDeleteSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type
	}{
		{"post", "/api/instances", "202", ty(OpStarted{}), ty(instanceCreateBody{})},
		{"get", "/api/instances/defaults", "200", ty(instanceDefaultsView{}), nil},
		{"delete", "/api/instances/{id}", "202", ty(OpStarted{}), ty(deleteInstanceBody{})},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		if !ok || resp.Content["application/json"].Schema == nil {
			t.Errorf("%s: no %s application/json answer", k, c.status)
		} else {
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	want := []string{hub.HintPorts, hub.HintSettings}
	for _, schema := range []string{"OpRecord", "Error"} {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props["hint_action"].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		if !slices.Equal(got, want) {
			t.Errorf("%s.hint_action enum = %q, want %q", schema, got, want)
		}
	}
}

// TestOpenAPISourcesSchemas (Plan 7g): the five template-source
// operations have their schemas, each compared with the Go type the
// handler writes or decodes, the status consts, and the sync trigger's
// enum equal to the Go constants.
func TestOpenAPISourcesSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type
		reqRequired          bool
		statusConst          string
	}{
		{"get", "/api/sources", "200", ty([]hub.SourceView{}), nil, false, ""},
		{"post", "/api/sources/add", "200", ty(sourceChanged{}), ty(sourceAddBody{}), true, "added"},
		{"post", "/api/sources/remove", "200", ty(sourceChanged{}), ty(sourceRemoveBody{}), true, "removed"},
		{"get", "/api/sources/sync", "200", ty(sourceSyncView{}), nil, false, ""},
		{"post", "/api/sources/sync", "200", ty(sourceSyncResult{}), ty(struct{}{}), false, "synced"},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		s := op.Responses[c.status].Content["application/json"].Schema
		if s == nil {
			t.Errorf("%s: no %s application/json answer", k, c.status)
		} else {
			checkSchema(t, spec, k+" "+c.status, s, c.resp)
			if c.statusConst != "" {
				props, _ := s["properties"].(map[string]any)
				st, _ := props["status"].(map[string]any)
				if st["const"] != c.statusConst {
					t.Errorf("%s: status = %v, want const %q", k, st, c.statusConst)
				}
			}
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case rs == nil || op.RequestBody.Required != c.reqRequired:
			t.Errorf("%s: want an application/json request body, required %v", k, c.reqRequired)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	props, _ := spec.Components.Schemas["SourceSyncStatus"]["properties"].(map[string]any)
	trig, _ := props["trigger"].(map[string]any)
	var got []string
	for _, v := range asList(trig["enum"]) {
		got = append(got, fmt.Sprint(v))
	}
	if want := []string{hub.SyncStartup, hub.SyncSignal, hub.SyncAPI}; !slices.Equal(got, want) {
		t.Errorf("SourceSyncStatus.trigger enum = %q, want %q", got, want)
	}
}

// TestOpenAPIDataTabsSchemas (Plan 3e): the operations the instance
// page's Database, Backups, Usage, File sharing and Availability tabs
// call have their schemas, each answer and request body compared with the
// Go type the handler writes or decodes, the enums the UI switches on
// equal to the Go constants, and each route still answers on its pattern
// (administrators only, never on the people listener: it replaces
// TestDBUpgradeRoutes and TestDBBatchRoutes in the parity map).
func TestOpenAPIDataTabsSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type // nil: no body
		ignored              bool         // the handler reads no body (an optional empty object)
	}{
		{"get", "/api/instances/{id}/db-upgrade", "200", ty(dbUpgradePreviewView{}), nil, false},
		{"post", "/api/instances/{id}/db-upgrade", "202", ty(OpStarted{}), ty(dbUpgradeBody{}), false},
		{"post", "/api/instances/{id}/db-hold/release", "200", ty(dbHoldReleased{}), ty(dbHoldReleaseBody{}), false},
		{"get", "/api/instances/{id}/backups", "200", ty([]hub.BackupEntry{}), nil, false},
		{"post", "/api/instances/{id}/backups", "202", ty(OpStarted{}), nil, true},
		{"post", "/api/instances/{id}/restore", "202", ty(OpStarted{}), ty(restoreBody{}), false},
		{"post", "/api/instances/restore", "202", ty(OpStarted{}), ty(restoreAsBody{}), false},
		{"delete", "/api/backups/{id}/{name}", "204", nil, ty(deleteBackupBody{}), false},
		{"get", "/api/usage/instances/{id}", "200", ty(hub.UsageGroup{}), nil, false},
		{"get", "/api/instances/{id}/credentials", "200", ty([]hub.CredentialsView{}), nil, false},
		{"delete", "/api/instances/{id}/credentials/{key}/{user}", "204", nil, nil, false},
		{"get", "/api/instances/{id}/availability", "200", ty(hub.AvailabilityView{}), nil, false},
		{"put", "/api/instances/{id}/availability", "200", ty(hub.AvailabilityView{}), ty(availabilityBody{}), false},
		{"put", "/api/instances/{id}/availability", "409", ty(availabilityRefused{}), ty(availabilityBody{}), false},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		case c.status == "409":
			// The N−1 refusal, or any other 409 (off Kubernetes, busy):
			// oneOf [AvailabilityRefusal, Error].
			alts := asList(resp.Content["application/json"].Schema["oneOf"])
			var a0, a1 map[string]any
			if len(alts) == 2 {
				a0, _ = alts[0].(map[string]any)
				a1, _ = alts[1].(map[string]any)
			}
			if a0["$ref"] != "#/components/schemas/AvailabilityRefusal" || a1["$ref"] != "#/components/schemas/Error" {
				t.Errorf("%s 409: want oneOf [AvailabilityRefusal, Error], got %v", k, resp.Content["application/json"].Schema)
			} else {
				checkSchema(t, spec, k+" 409", a0, c.resp)
			}
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.ignored:
			props, _ := rs["properties"].(map[string]any)
			if op.RequestBody.Required || rs == nil || rs["type"] != "object" || rs["additionalProperties"] != false || len(props) != 0 {
				t.Errorf("%s: the handler reads no body: want an optional empty object, got required=%v %v", k, op.RequestBody.Required, rs)
			}
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}

	// The enums, from the Go constants (items: an array property's).
	enum := func(schema, name string, items bool) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		if items {
			p, _ = p["items"].(map[string]any)
		}
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	scopes := []string{hub.ScopeInstance, hub.ScopeDatabase}
	priorities := []string{runtime.PriorityCritical, runtime.PriorityHigh, runtime.PriorityNormal, runtime.PriorityLow}
	for _, e := range []struct {
		schema, name string
		items        bool
		want         []string
	}{
		{"DBUpgradePreview", "backup_scopes", true, scopes},
		{"DBUpgradeBody", "backup", false, scopes},
		{"CredentialRow", "status", false, []string{hub.CredStatusNone, hub.CredStatusActive, hub.CredStatusVoided, hub.CredStatusUnavailable, hub.CredStatusRevoked}},
		{"AvailabilityView", "priority", false, priorities},
		{"AvailabilityBody", "priority", false, priorities},
		{"RunsOn", "mode", false, []string{runtime.RunsOnAnywhere, runtime.RunsOnPrefer, runtime.RunsOnOnly}},
		{"NMinus1Result", "level", false, []string{string(nminus1.Green), string(nminus1.Yellow), string(nminus1.Red), string(nminus1.Unknown)}},
	} {
		if got := enum(e.schema, e.name, e.items); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}

	// Each route answers on its pattern: a non-administrator is refused
	// by the handler (403, not the mux's 404 or 405), and the people
	// listener doesn't serve it.
	e := newToolEnv(t, nil, nil)
	for _, r := range []struct{ method, path, body string }{
		{"GET", "/api/instances/secretapp/db-upgrade", ""},
		{"POST", "/api/instances/secretapp/db-upgrade", `{"plan_hash":"x","typed":"y"}`},
		{"POST", "/api/instances/secretapp/db-hold/release", `{"confirm":"secretapp"}`},
		{"GET", "/api/updates/db-upgrades", ""},
		{"POST", "/api/updates/db-upgrades", `{"plan_hash":"x","typed":"y"}`},
		{"GET", "/api/instances/secretapp/backups", ""},
		{"POST", "/api/instances/secretapp/backups", ""},
		{"POST", "/api/instances/secretapp/restore", `{"archive":"secretapp/20260101T000000Z.tar"}`},
		{"POST", "/api/instances/restore", `{"archive":"secretapp/20260101T000000Z.tar","id":"secretapp2"}`},
		{"DELETE", "/api/backups/secretapp/20260101T000000Z.tar", `{"confirm":"secretapp/20260101T000000Z.tar"}`},
		{"GET", "/api/usage/instances/secretapp", ""},
		{"GET", "/api/instances/secretapp/credentials", ""},
		{"DELETE", "/api/instances/secretapp/credentials/pw/alice", ""},
		{"GET", "/api/instances/secretapp/availability", ""},
		{"PUT", "/api/instances/secretapp/availability", `{"priority":"normal","runs_on":{"mode":"anywhere"}}`},
	} {
		if code, b := e.do(t, "alice", r.method, r.path, r.body); code != 403 {
			t.Errorf("%s %s as a non-administrator: %d %s, want 403", r.method, r.path, code, b)
		}
		if resp, _ := doAs(t, e.ppl, "root", r.method, r.path, r.body); resp.StatusCode != 404 {
			t.Errorf("%s %s on the people listener: %d, want 404", r.method, r.path, resp.StatusCode)
		}
	}
	// An administrator's preview carries the schema's keys.
	if err := e.s.Hub.Enable("secretapp"); err != nil {
		t.Fatal(err)
	}
	code, b := e.do(t, "root", "GET", "/api/instances/secretapp/db-upgrade", "")
	var got map[string]json.RawMessage
	if code != 200 || json.Unmarshal([]byte(b), &got) != nil {
		t.Fatalf("preview: %d %s", code, b)
	}
	var keys, want []string
	for k := range got {
		keys = append(keys, k)
	}
	for _, r := range asList(spec.Components.Schemas["DBUpgradePreview"]["required"]) {
		want = append(want, fmt.Sprint(r))
	}
	sort.Strings(keys)
	sort.Strings(want)
	if !slices.Equal(keys, want) {
		t.Errorf("preview keys = %v, want DBUpgradePreview's required %v", keys, want)
	}
}

// TestOpenAPIBackupsSchemas (Plan 4): the Backups page's operations and
// the nav counts have their schemas, tagged backups, each 200 answer
// compared with the Go type the handler writes; the string enums the UI
// switches on equal the Go values; and the op record carries the
// per-volume progress and the coded warnings.
func TestOpenAPIBackupsSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []struct {
		path string
		resp reflect.Type
		tag  string
	}{
		{"/api/backups", ty([]hub.BackupEntry{}), "backups"},
		{"/api/backups/core", ty(hub.CoreBackupStatus{}), "backups"},
		{"/api/backups/schedules", ty([]hub.BackupScheduleView{}), "backups"},
		{"/api/nav-counts", ty(navCounts{}), "backups"},
		{"/api/session", ty(sessionView{}), ""},
	} {
		k := "GET " + c.path
		op, ok := spec.Paths[c.path]["get"]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		if c.tag != "" && !slices.Equal(op.Tags, []string{c.tag}) {
			t.Errorf("%s: tags = %v, want [%s]", k, op.Tags, c.tag)
		}
		if len(op.RequestBody.Content) != 0 {
			t.Errorf("%s: a request body, the handler reads none", k)
		}
		s := op.Responses["200"].Content["application/json"].Schema
		if s == nil {
			t.Errorf("%s: no 200 application/json answer", k)
			continue
		}
		checkSchema(t, spec, k+" 200", s, c.resp)
	}

	// The op record's new keys (Task 2's Step.Volumes and
	// OpRecord.WarningDetails), checked through their Go types.
	prop := func(schema, name string) map[string]any {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		return p
	}
	if p := prop("OpStep", "volumes"); p == nil {
		t.Error("OpStep: no property \"volumes\"")
	} else {
		checkSchema(t, spec, "OpStep.volumes", p, ty([]hub.VolumeProgress{}))
	}
	if p := prop("OpRecord", "warning_details"); p == nil {
		t.Error("OpRecord: no property \"warning_details\"")
	} else {
		checkSchema(t, spec, "OpRecord.warning_details", p, ty([]hub.OpWarning{}))
	}

	// The enums. The warning codes have no Go constants: these are the
	// codes internal/hub passes to warn / WarnCoded (hub.OpWarning's doc).
	enum := func(schema, name string) []string {
		var got []string
		for _, v := range asList(prop(schema, name)["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	for _, e := range []struct {
		schema, name string
		want         []string
	}{
		{"BackupEntry", "in_core", []string{hub.InCoreOffsite, hub.InCoreLocal, hub.InCoreNotYet, hub.InCoreUnknown}},
		{"CoreBackupStatus", "source", []string{hub.CoreBackupTextfile, hub.CoreBackupKubernetes, hub.CoreBackupNone}},
		{"BackupSchedule", "mode", []string{"off", "daily", "weekly"}},
		{"OpWarning", "code", []string{"volume_emptied", "database_only", "folder_ref_dropped", "path_shared", "archived_rows", "placeholder_rows", "rolled_back", "other"}},
	} {
		if got := enum(e.schema, e.name); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
}

// TestOpenAPINavCountsSettings (Plan 7.0): NavCounts matches navCounts
// with its settings; SettingsAttention.tabs names every Settings tab
// (required, in hub.SettingsSections' order) and the tones are the Go
// values.
func TestOpenAPINavCountsSettings(t *testing.T) {
	spec := loadOpenAPI(t)
	s := spec.Components.Schemas["NavCounts"]
	if s == nil {
		t.Fatal("spec lacks NavCounts")
	}
	checkSchema(t, spec, "NavCounts", s, reflect.TypeOf(navCounts{}))
	sa := spec.Components.Schemas["SettingsAttention"]
	if sa == nil {
		t.Fatal("spec lacks SettingsAttention")
	}
	props, _ := sa["properties"].(map[string]any)
	tabs, _ := props["tabs"].(map[string]any)
	var req []string
	for _, r := range asList(tabs["required"]) {
		req = append(req, fmt.Sprint(r))
	}
	if !slices.Equal(req, hub.SettingsSections) {
		t.Errorf("SettingsAttention.tabs required = %v, want %v", req, hub.SettingsSections)
	}
	tp, _ := tabs["properties"].(map[string]any)
	if len(tp) != len(hub.SettingsSections) {
		t.Errorf("SettingsAttention.tabs has %d properties, want %d", len(tp), len(hub.SettingsSections))
	}
	for _, k := range hub.SettingsSections {
		p, _ := tp[k].(map[string]any)
		if p["$ref"] != "#/components/schemas/SettingsTabAttention" {
			t.Errorf("SettingsAttention.tabs.%s = %v, want the SettingsTabAttention $ref", k, p)
		}
	}
	tones := []string{"", hub.SettingsToneWarn, hub.SettingsToneDanger}
	for _, schema := range []string{"SettingsAttention", "SettingsTabAttention"} {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		tone, _ := props["tone"].(map[string]any)
		var got []string
		for _, v := range asList(tone["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		if !slices.Equal(got, tones) {
			t.Errorf("%s.tone enum = %q, want %q", schema, got, tones)
		}
	}
}

// fixApplyWire is fixApplyBody on the wire: plan_hash a required string
// (the handler's pointer only tells an absent plan_hash from a wrong
// one; null is refused like absent).
type fixApplyWire struct {
	PlanHash string            `json:"plan_hash"`
	Params   map[string]string `json:"params,omitempty"`
}

// TestOpenAPIDoctorUsageLiveSchemas (Plan 5): the Doctor, Usage and Live
// pages' operations have their schemas, each answer and request body
// compared with the Go type the handler writes or decodes (a fix's poll,
// the folder and domain op records, included), the CSV export's view
// and media type, and the enums the UI switches on equal to the Go
// constants.
func TestOpenAPIDoctorUsageLiveSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type // nil: no body
		ignored              bool         // the handler reads no body (an optional empty object)
	}{
		{"get", "/api/doctor", "200", ty(doctor.Report{}), nil, false},
		{"post", "/api/doctor/scan", "202", ty(OpAccepted{}), nil, true},
		{"get", "/api/doctor/op", "200", ty(hub.OpRecord{}), nil, false},
		{"post", "/api/doctor/findings/{fp}/preview", "200", ty(hub.FixPlan{}), ty(fixPreviewBody{}), false},
		{"post", "/api/doctor/findings/{fp}/apply", "202", ty(OpAccepted{}), ty(fixApplyWire{}), false},
		{"post", "/api/doctor/findings/{fp}/mute", "204", nil, ty(muteBody{}), false},
		{"delete", "/api/doctor/findings/{fp}/mute", "204", nil, nil, false},
		{"get", "/api/folders/{id}/op", "200", ty(hub.OpRecord{}), nil, false},
		{"get", "/api/domains/{name}/op", "200", ty(hub.OpRecord{}), nil, false},
		{"get", "/api/usage/storage", "200", ty(hub.StorageView{}), nil, false},
		{"post", "/api/usage/storage/measure", "202", ty(OpAccepted{}), ty(usageMeasureBody{}), false},
		{"get", "/api/usage/storage/op", "200", ty(hub.OpRecord{}), nil, false},
		{"post", "/api/usage/storage/op/stop", "202", ty(hub.OpRecord{}), ty(usageStopBody{}), false},
		{"get", "/api/live", "200", ty(hub.LiveView{}), nil, false},
		{"get", "/api/session", "200", ty(sessionView{}), nil, false},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.ignored:
			props, _ := rs["properties"].(map[string]any)
			if op.RequestBody.Required || rs == nil || rs["type"] != "object" || rs["additionalProperties"] != false || len(props) != 0 {
				t.Errorf("%s: the handler reads no body: want an optional empty object, got required=%v %v", k, op.RequestBody.Required, rs)
			}
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	// fixApplyWire has fixApplyBody's keys.
	var wire, body []string
	for _, f := range jsonFields(ty(fixApplyWire{})) {
		wire = append(wire, f.name)
	}
	for _, f := range jsonFields(ty(fixApplyBody{})) {
		body = append(body, f.name)
	}
	if !slices.Equal(wire, body) {
		t.Errorf("fixApplyWire keys %v, fixApplyBody's %v", wire, body)
	}

	// The CSV export: ?view= (required, the three views) answers text/csv.
	k := "GET /api/usage/export.csv"
	op := spec.Paths["/api/usage/export.csv"]["get"]
	if op.Schema == "todo" {
		t.Errorf("%s is still x-portcullis-schema: todo", k)
	}
	var view map[string]any
	for _, p := range op.Parameters {
		if p.In == "query" && p.Name == "view" {
			if !p.Required {
				t.Errorf("%s: view is not required", k)
			}
			view = p.Schema
		}
	}
	var views []string
	for _, v := range asList(view["enum"]) {
		views = append(views, fmt.Sprint(v))
	}
	if want := []string{"apps", "containers", "storage"}; view["type"] != "string" || !slices.Equal(views, want) {
		t.Errorf("%s: view = %v, want a string enum %q", k, view, want)
	}
	csv := op.Responses["200"].Content
	if s := csv["text/csv"].Schema; len(csv) != 1 || s["type"] != "string" {
		t.Errorf("%s 200: want only text/csv, a string, got %v", k, csv)
	}

	// The enums, from the Go constants (items: an array property's).
	enum := func(schema, name string, items bool) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		if items {
			p, _ = p["items"].(map[string]any)
		}
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	for _, e := range []struct {
		schema, name string
		items        bool
		want         []string
	}{
		{"LiveOp", "target_kind", false, []string{hub.LiveTargetInstance, hub.LiveTargetUpdates, hub.LiveTargetDoctor, hub.LiveTargetMail,
			hub.LiveTargetUsage, hub.LiveTargetFolder, hub.LiveTargetServer, hub.LiveTargetDomain, hub.LiveTargetOther}},
		{"DiskView", "role", false, []string{hub.DiskDockerData, hub.DiskFolderRoot, hub.DiskAgentData, hub.DiskOther}},
		{"DiskView", "other_includes", true, []string{hub.OtherSystem, hub.OtherContainerLogs, hub.OtherWritableLayers, hub.OtherBuildCache, hub.OtherCoreBackups}},
		{"Reclaim", "what", false, []string{hub.ReclaimUnusedImages, hub.ReclaimBuildCache}},
	} {
		if got := enum(e.schema, e.name, e.items); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
}

// The Access request bodies on the wire, where the handler's type says
// less than it accepts: a proof that may be left out (proofOrNil), and
// the keys the handler sets itself (a grant's id comes from the path,
// group_id from the directory) optional. Each has its handler type's
// keys (TestOpenAPIAccessSchemas); the privileged_save and no_host_certs
// keys are left out (neverWritten).
type (
	proofWire struct {
		Code         string `json:"code,omitempty"`
		CodeVerifier string `json:"code_verifier,omitempty"`
		Nonce        string `json:"nonce,omitempty"`
	}
	sshSettingsWire struct {
		Enabled         bool `json:"enabled"`
		DefaultTTLHours int  `json:"default_ttl_hours"`
		proofWire
	}
	hostUpdateWire struct {
		hub.HostInput
		proofWire
	}
	// hostGroupUpdateWire is the PUT body (the id is the path's).
	hostGroupUpdateWire struct {
		state.SSHHostGroup
		NoHostCerts *bool `json:"no_host_certs,omitempty"`
		HostCerts   *bool `json:"host_certs,omitempty"`
		proofWire
	}
	hostGroupCreateWire struct {
		ID string `json:"id"`
		hostGroupUpdateWire
	}
	grantDraftWire struct {
		state.SSHGrant
		ID             string `json:"id,omitempty"`
		GroupID        int    `json:"group_id,omitempty"`
		PrivilegedSave *bool  `json:"privileged_save,omitempty"`
	}
	grantWire struct {
		grantDraftWire
		Confirm string `json:"confirm,omitempty"`
		proofWire
	}
	certRevokeWire struct {
		User         string   `json:"user,omitempty"`
		Fingerprints []string `json:"fingerprints,omitempty"`
	}
)

// wireKeys are typ's JSON keys, sorted, the neverWritten ones aside.
func wireKeys(typ reflect.Type) []string {
	var out []string
	for _, f := range jsonFields(typ) {
		if !neverWritten[f.owner.String()+"."+f.name] {
			out = append(out, f.name)
		}
	}
	sort.Strings(out)
	return out
}

// TestOpenAPIAccessSchemas (Plan 6): the Access page's operations (SSH
// access, VPN devices, a person's sign-in history) and the people SSH
// card's have their schemas, each answer and request body compared with
// the Go type the handler writes or decodes, and the enums the UI
// switches on equal to the Go constants.
func TestOpenAPIAccessSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	// Each wire type has its handler type's keys (less the left-out ones).
	for _, w := range []struct {
		wire, body reflect.Type
		minus      []string
	}{
		{ty(sshSettingsWire{}), ty(sshSettingsBody{}), nil},
		{ty(hostUpdateWire{}), ty(sshHostBody{}), nil},
		{ty(hostGroupUpdateWire{}), ty(hostGroupBody{}), []string{"id", "no_host_certs"}},
		{ty(hostGroupCreateWire{}), ty(hostGroupBody{}), []string{"no_host_certs"}},
		{ty(grantDraftWire{}), ty(state.SSHGrant{}), []string{"privileged_save"}},
		{ty(grantWire{}), ty(grantBody{}), []string{"privileged_save"}},
		{ty(certRevokeWire{}), ty(certRevokeBody{}), nil},
	} {
		want := slices.DeleteFunc(wireKeys(w.body), func(k string) bool { return slices.Contains(w.minus, k) })
		if got := wireKeys(w.wire); !slices.Equal(got, want) {
			t.Errorf("%s keys %v, want %s's %v", w.wire, got, w.body, want)
		}
	}
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type // nil: no body
		ignored              bool         // the handler reads no body (an optional empty object)
	}{
		{"get", "/api/ssh/settings", "200", ty(sshSettingsPage{}), nil, false},
		{"put", "/api/ssh/settings", "200", ty(sshSettingsPage{}), ty(sshSettingsWire{}), false},
		{"get", "/api/ssh/hosts", "200", ty(sshHostsAnswer{}), nil, false},
		{"post", "/api/ssh/hosts", "200", ty(sshHostCode{}), ty(sshHostBody{}), false},
		{"put", "/api/ssh/hosts/{id}", "204", nil, ty(hostUpdateWire{}), false},
		{"delete", "/api/ssh/hosts/{id}", "204", nil, ty(proofBody{}), false},
		{"post", "/api/ssh/hosts/{id}/code", "200", ty(sshHostCode{}), ty(proofBody{}), false},
		{"post", "/api/ssh/hosts/{id}/accounts/{name}/remove", "204", nil, nil, true},
		{"get", "/api/ssh/hosts/{id}/access", "200", ty(sshRowsAnswer{}), nil, false},
		{"get", "/api/ssh/hostgroups", "200", ty(sshHostGroupsAnswer{}), nil, false},
		{"post", "/api/ssh/hostgroups", "204", nil, ty(hostGroupCreateWire{}), false},
		{"put", "/api/ssh/hostgroups/{id}", "204", nil, ty(hostGroupUpdateWire{}), false},
		{"delete", "/api/ssh/hostgroups/{id}", "204", nil, nil, false},
		{"get", "/api/ssh/hostgroups/{id}/access", "200", ty(sshRowsAnswer{}), nil, false},
		{"get", "/api/ssh/people/{u}/access", "200", ty(sshRowsAnswer{}), nil, false},
		{"get", "/api/ssh/grants", "200", ty(sshGrantsAnswer{}), nil, false},
		{"post", "/api/ssh/grants", "200", ty(state.SSHGrant{}), ty(grantWire{}), false},
		{"put", "/api/ssh/grants/{id}", "200", ty(state.SSHGrant{}), ty(grantWire{}), false},
		{"delete", "/api/ssh/grants/{id}", "204", nil, nil, false},
		{"post", "/api/ssh/grants/check", "200", ty(hub.GrantCheck{}), ty(grantDraftWire{}), false},
		{"post", "/api/ssh/grants/preview", "200", ty(grantPreview{}), ty(grantDraftWire{}), false},
		{"get", "/api/ssh/certificates", "200", ty(hub.SSHCertificatesView{}), nil, false},
		{"post", "/api/ssh/certificates/revoke", "200", ty(sshRevokedAnswer{}), ty(certRevokeWire{}), false},
		{"post", "/api/ssh/certificates/unrevoke", "200", ty(sshUnrevokedAnswer{}), ty(certUnrevokeBody{}), false},
		{"post", "/api/ssh/host-certificates", "200", ty(cliapi.HostCertAnswer{}), ty(hostKeyBody{}), false},
		{"get", "/api/vpn/devices", "200", ty([]hub.HostDeviceView{}), nil, false},
		{"delete", "/api/vpn/devices/{id}", "204", nil, nil, false},
		{"get", "/api/directory/users/{username}/signin/history", "200", ty(hub.HistoryPage{}), nil, false},
		{"get", "/api/me/ssh", "200", ty(hub.PersonSSH{}), nil, false},
		{"post", "/api/me/ssh/revoke-all", "200", ty(sshRevokedAnswer{}), nil, true},
		{"get", "/api/directory/users/{u}/ssh", "200", ty(hub.PersonSSH{}), nil, false},
		{"post", "/api/directory/users/{u}/ssh/revoke-all", "200", ty(sshRevokedAnswer{}), nil, true},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.ignored:
			props, _ := rs["properties"].(map[string]any)
			if op.RequestBody.Required || rs == nil || rs["type"] != "object" || rs["additionalProperties"] != false || len(props) != 0 {
				t.Errorf("%s: the handler reads no body: want an optional empty object, got required=%v %v", k, op.RequestBody.Required, rs)
			}
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}

	// The enums, from the Go constants (items: an array property's).
	enum := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	kinds := func(ks ...signinhistory.Kind) []string {
		var out []string
		for _, k := range ks {
			out = append(out, string(k))
		}
		return out
	}
	for _, e := range []struct {
		schema, name string
		want         []string
	}{
		{"SSHHostView", "state", []string{hub.HostStateReady, hub.HostStateProblem, hub.HostStateStale, hub.HostStateWaiting, hub.HostStateRemoved, hub.HostStateUnmanaged}},
		{"SSHHostNote", "code", []string{hub.HostNoteStale, hub.HostNoteBehind, hub.HostNoteNotEnrolled, hub.HostNoteRemovalPending}},
		{"HistoryEntry", "kind", kinds(signinhistory.KindSignIn, signinhistory.KindStepUp, signinhistory.KindFailed, signinhistory.KindConfirmed,
			signinhistory.KindOpened, signinhistory.KindHelp, signinhistory.KindMethod, signinhistory.KindCertificate,
			signinhistory.KindSSHCertificate, signinhistory.KindImpersonation)},
	} {
		if got := enum(e.schema, e.name); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
}

// The Settings → Mail request bodies on the wire, where the handler's
// type says less than it accepts (Plan 7d): a quota row's id may be left
// out (a new row), the proof too, and relay is a JSON value the Hub
// decodes itself (null clears it). Each has its handler type's keys
// (TestOpenAPIMailSettingsSchemas).
type (
	mailQuotaRowWire struct {
		ID    string `json:"id,omitempty"`
		Group string `json:"group"`
		Bytes int64  `json:"bytes"`
	}
	mailRelayWire struct {
		Host       string  `json:"host"`
		Port       int     `json:"port"`
		Username   string  `json:"username"`
		SPFInclude string  `json:"spf_include"`
		Password   *string `json:"password,omitempty"`
	}
	mailSettingsWire struct {
		PrimaryDomain     string              `json:"primary_domain"`
		Spam              hub.MailSpamView    `json:"spam"`
		Limits            mailprovider.Limits `json:"limits"`
		Quotas            []mailQuotaRowWire  `json:"quotas"`
		QuotaDefaultBytes *int64              `json:"quota_default_bytes,omitempty"`
		Relay             json.RawMessage     `json:"relay,omitempty"`
		DKIMRotate        *string             `json:"dkim_rotate,omitempty"`
		FormerRetention   *string             `json:"former_retention,omitempty"`
		proofWire
	}
	// mailSettingsBodyType is handleSetMailSettings' body.
	mailSettingsBodyType struct {
		hub.MailSettingsInput
		Code         string `json:"code"`
		CodeVerifier string `json:"code_verifier"`
		Nonce        string `json:"nonce"`
	}
	mailSettingsGet struct {
		hub.MailSettingsView
		FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
	}
	// groupMailListWire is handleSetGroupList's body.
	groupMailListWire struct {
		Enabled bool   `json:"enabled"`
		Domain  string `json:"domain"`
		Posting string `json:"posting"`
	}
	mailDomainBody struct {
		Enabled bool     `json:"enabled"`
		Groups  []string `json:"groups"`
	}
	mailConfirmRemovalBody struct {
		Accounts     []string `json:"accounts"`
		Confirm      string   `json:"confirm"`
		Code         string   `json:"code"`
		CodeVerifier string   `json:"code_verifier"`
		Nonce        string   `json:"nonce"`
	}
)

// TestOpenAPIMailSettingsSchemas (Plan 7d Task 1): the Settings → Mail
// operations have their schemas, tagged mail, each answer and request
// body compared with the Go type the handler writes or decodes.
func TestOpenAPIMailSettingsSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	if got, want := wireKeys(ty(mailSettingsWire{})), wireKeys(ty(mailSettingsBodyType{})); !slices.Equal(got, want) {
		t.Errorf("mailSettingsWire keys %v, want the handler's %v", got, want)
	}
	if got, want := wireKeys(ty(mailQuotaRowWire{})), wireKeys(ty(state.MailQuotaRow{})); !slices.Equal(got, want) {
		t.Errorf("mailQuotaRowWire keys %v, want %v", got, want)
	}
	// GET /api/mail/settings: the Hub listener's full view, or on the
	// people listener (Plan 9c) the group lists' view only.
	{
		alts := asList(spec.Paths["/api/mail/settings"]["get"].Responses["200"].Content["application/json"].Schema["oneOf"])
		if len(alts) != 2 {
			t.Errorf("GET /api/mail/settings 200: want oneOf [MailSettingsGetView, GroupMailView], got %v", alts)
		} else {
			for i, typ := range []reflect.Type{ty(mailSettingsGet{}), ty(GroupMailView{})} {
				a, _ := alts[i].(map[string]any)
				checkSchema(t, spec, fmt.Sprintf("GET /api/mail/settings 200 oneOf[%d]", i), a, typ)
			}
		}
		op := spec.Paths["/api/directory/groups/{group}/mail-list"]["put"]
		if op.Schema == "todo" || op.Listener != "both" {
			t.Errorf("PUT …/mail-list: schema %q listener %q, want typed, both", op.Schema, op.Listener)
		}
		if _, ok := op.Responses["204"]; !ok {
			t.Error("PUT …/mail-list: no 204 answer")
		}
		checkSchema(t, spec, "PUT …/mail-list body", op.RequestBody.Content["application/json"].Schema, ty(groupMailListWire{}))
	}
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type // nil: none
	}{
		{"put", "/api/mail/settings", "200", ty(hub.MailSettingsView{}), ty(mailSettingsWire{})},
		{"put", "/api/mail/domains/{name}", "200", ty(hub.MailSettingsView{}), ty(mailDomainBody{})},
		{"post", "/api/mail/confirm-removal", "204", nil, ty(mailConfirmRemovalBody{})},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		if !slices.Equal(op.Tags, []string{"mail"}) {
			t.Errorf("%s: tags = %v, want [mail]", k, op.Tags)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s: %s should have no content", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	// relay: null or the relay with its write-only password.
	props, _ := spec.Components.Schemas["MailSettingsInput"]["properties"].(map[string]any)
	relay, _ := props["relay"].(map[string]any)
	if obj, ok := nullAlt(relay); !ok {
		t.Errorf("MailSettingsInput.relay = %v, want oneOf [relay, null]", relay)
	} else {
		checkSchema(t, spec, "MailSettingsInput.relay", obj, ty(mailRelayWire{}))
	}
}

// The confirm page's request body and answer on the wire: the decision
// is the only key the handler insists on (decisionBody's others may be
// left out: "" = none); the answer is a map with one key.
type (
	decisionWire struct {
		Decision string `json:"decision"`
		Typed    string `json:"typed,omitempty"`
		proofWire
	}
	decidedWire struct {
		State string `json:"state"`
	}
)

// TestOpenAPIAuditConfirmSchemas (Plan 8): the confirm page's read and
// decision and the Audit page's GET /api/audit have their schemas, each
// answer and request body compared with the Go type the handler writes or
// decodes; the decision's 409 is the state JSON or the typed check's
// text; the enums the UI switches on equal the Go constants.
func TestOpenAPIAuditConfirmSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	if got, want := wireKeys(ty(decisionWire{})), wireKeys(ty(decisionBody{})); !slices.Equal(got, want) {
		t.Errorf("decisionWire keys %v, want decisionBody's %v", got, want)
	}
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type // nil: no body
	}{
		{"get", "/api/me/confirmations/{id}", "200", ty(confirmationJSON{}), nil},
		{"post", "/api/me/confirmations/{id}", "200", ty(decidedWire{}), ty(decisionWire{})},
		{"post", "/api/me/confirmations/{id}", "409", ty(decidedWire{}), ty(decisionWire{})},
		{"get", "/api/audit", "200", ty(auditPage{}), nil},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		if c.status == "409" {
			// "type <check> to confirm" (X-Portcullis-Error-Kind:
			// typed_mismatch) is http.Error's text.
			if s := resp.Content["text/plain"].Schema; s["type"] != "string" {
				t.Errorf("%s 409: want a text/plain string alternative, got %v", k, s)
			}
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}

	// The confirmation's state is one named enum (ConfirmationState) on
	// the view and both decision answers.
	if got, want := asList(spec.Components.Schemas["ConfirmationState"]["enum"]), []any{
		confirm.Pending, confirm.Approved, confirm.Declined, confirm.Consumed, confirm.Expired,
	}; !slices.Equal(got, want) {
		t.Errorf("ConfirmationState enum = %q, want %q", got, want)
	}
	stateRef := func(schema string) any {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props["state"].(map[string]any)
		return p["$ref"]
	}
	for _, s := range []string{"ConfirmationView", "ConfirmationDecided"} {
		if got := stateRef(s); got != "#/components/schemas/ConfirmationState" {
			t.Errorf("%s.state = %v, want $ref ConfirmationState", s, got)
		}
	}
	enum := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	for _, e := range []struct {
		schema, name string
		want         []string
	}{
		{"ConfirmationDecision", "decision", []string{"approve", "decline"}},
		{"AuditItem", "source", []string{"audit", "access"}},
		{"AuditAccess", "state", []string{"ok", "unavailable"}},
	} {
		if got := enum(e.schema, e.name); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
}

// The shared folders' bodies and answers on the wire (folders.go): the
// handlers decode anonymous structs and answer maps. Optional request keys
// are omitempty here (a missing one is its zero value: server "" = the
// primary, confirm_different_directory false); plan_hash is required (a
// missing one is a 400).
type (
	folderCreatedWire struct {
		Folder   hub.FolderView `json:"folder"`
		Warnings []string       `json:"warnings"`
	}
	folderAnswerWire struct {
		Folder hub.FolderView `json:"folder"`
	}
	folderUpdateWire struct {
		Name        string `json:"name"`
		Path        string `json:"path"`
		Description string `json:"description"`
	}
	folderCheckWire struct {
		Path   string `json:"path"`
		Create bool   `json:"create"`
		Server string `json:"server,omitempty"`
	}
	assignApplyWire struct {
		PlanHash string          `json:"plan_hash"`
		Uses     []hub.FolderUse `json:"uses"`
	}
	undoApplyWire struct {
		PlanHash string `json:"plan_hash"`
	}
	recheckApplyWire struct {
		PlanHash         string `json:"plan_hash"`
		ConfirmDifferent bool   `json:"confirm_different_directory,omitempty"`
	}
)

// usageKeys are the JSON keys a handler's usage text names ("body must
// be " + usage), nested ones included.
func usageKeys(usage string) []string {
	var out []string
	for _, m := range regexp.MustCompile(`"([a-z_]+)":`).FindAllStringSubmatch(usage, -1) {
		if !slices.Contains(out, m[1]) {
			out = append(out, m[1])
		}
	}
	sort.Strings(out)
	return out
}

// TestOpenAPIFolderSchemas (Plan 7c): the shared folders' writes have
// their schemas, each answer and request body compared with the Go type
// the handler writes or decodes; each wire type has the keys of the
// handler's usage text.
func TestOpenAPIFolderSchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	union := func(ts ...reflect.Type) []string {
		var out []string
		for _, t := range ts {
			for _, k := range wireKeys(t) {
				if !slices.Contains(out, k) {
					out = append(out, k)
				}
			}
		}
		sort.Strings(out)
		return out
	}
	for _, w := range []struct {
		usage string
		types []reflect.Type
	}{
		{folderCreateUsage, []reflect.Type{ty(hub.FolderInput{})}},
		{folderUpdateUsage, []reflect.Type{ty(folderUpdateWire{})}},
		{folderCheckUsage, []reflect.Type{ty(folderCheckWire{})}},
		{assignUsage, []reflect.Type{ty(hub.AssignRequest{}), ty(hub.FolderUse{})}},
		{assignApplyUsage, []reflect.Type{ty(assignApplyWire{}), ty(hub.FolderUse{})}},
		{undoApplyUsage, []reflect.Type{ty(undoApplyWire{})}},
		{recheckUsage, []reflect.Type{ty(recheckApplyWire{})}},
	} {
		if got, want := union(w.types...), usageKeys(w.usage); !slices.Equal(got, want) {
			t.Errorf("%v keys %v, want the usage's %v (%s)", w.types, got, want, w.usage)
		}
	}
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type // nil: no body
		ignored              bool         // the handler reads no body (an optional empty object)
	}{
		{"post", "/api/folders", "201", ty(folderCreatedWire{}), ty(hub.FolderInput{}), false},
		{"put", "/api/folders/{id}", "200", ty(folderAnswerWire{}), ty(folderUpdateWire{}), false},
		{"delete", "/api/folders/{id}", "204", nil, nil, false},
		{"post", "/api/folders/check", "200", ty(hub.PathCheck{}), ty(folderCheckWire{}), false},
		{"post", "/api/folders/{id}/assign/preview", "200", ty(hub.AssignPlan{}), ty(hub.AssignRequest{}), false},
		{"post", "/api/folders/{id}/assign/apply", "202", ty(OpAccepted{}), ty(assignApplyWire{}), false},
		{"post", "/api/folders/{id}/undo/preview", "200", ty(hub.AssignPlan{}), nil, true},
		{"post", "/api/folders/{id}/undo/apply", "202", ty(OpAccepted{}), ty(undoApplyWire{}), false},
		{"post", "/api/folders/{id}/recheck/preview", "200", ty(hub.IdentityCheck{}), nil, true},
		{"post", "/api/folders/{id}/recheck/apply", "200", ty(folderAnswerWire{}), ty(recheckApplyWire{}), false},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		for st := range op.Responses {
			if st != c.status && st != "default" {
				t.Errorf("%s: a %s answer, the handler's success is %s", k, st, c.status)
			}
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.ignored:
			props, _ := rs["properties"].(map[string]any)
			if op.RequestBody.Required || rs == nil || rs["type"] != "object" || rs["additionalProperties"] != false || len(props) != 0 {
				t.Errorf("%s: the handler reads no body: want an optional empty object, got required=%v %v", k, op.RequestBody.Required, rs)
			}
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
}

// TestOpenAPIServersHASchemas (Plan 7f Task 2): the Servers and HA
// operations have their schemas, each answer and request body compared with
// the Go type the handler writes or decodes, and the enums the UI switches
// on equal to the Go constants.
func TestOpenAPIServersHASchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	type check struct {
		method, path string
		status       string       // the success answer's status
		resp         reflect.Type // its body
		req          reflect.Type // the request body (nil: none checked)
	}
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }

	// POST /api/servers answers addedServer (a worker) or addedClusterNode
	// (contract §20.1): one schema, the keys both always send required,
	// a node's own ones optional.
	type addedServerOrNode struct {
		Code      string    `json:"code"`
		ExpiresAt time.Time `json:"expires_at"`
		OpID      string    `json:"op_id"`
		Op        string    `json:"op"`
		Poll      string    `json:"poll"`
		Role      string    `json:"role,omitempty"`
		Class     string    `json:"class,omitempty"`
		Site      string    `json:"site,omitempty"`
		Ingress   bool      `json:"ingress,omitempty"`
		Storage   bool      `json:"storage,omitempty"`
		Warnings  []string  `json:"warnings,omitempty"`
		Notice    string    `json:"notice,omitempty"`
		Command   string    `json:"command,omitempty"`
	}
	{
		keys := func(typ reflect.Type) map[string]bool {
			m := map[string]bool{}
			for _, f := range jsonFields(typ) {
				m[f.name] = true
			}
			return m
		}
		union, worker, node := keys(ty(addedServerOrNode{})), keys(ty(addedServer{})), keys(ty(addedClusterNode{}))
		both := map[string]bool{}
		for k := range worker {
			both[k] = true
			if !node[k] {
				t.Errorf("addedServer key %q not in addedClusterNode: the union's required keys are wrong", k)
			}
		}
		for k := range node {
			both[k] = true
		}
		if !reflect.DeepEqual(union, both) {
			t.Errorf("addedServerOrNode keys %v, want addedServer ∪ addedClusterNode %v", union, both)
		}
	}

	// Stop op body (optional)
	type stopOpBody struct {
		OpID string `json:"op_id,omitempty"`
	}

	// The servers list page (getServers) already has its schema (serversPage);
	// this test completes the remaining operations.
	for _, c := range []check{
		{"get", "/api/servers/{id}", "200", ty(hub.ServerDetail{}), nil},
		{"post", "/api/servers", "201", ty(addedServerOrNode{}), ty(addServerBody{})},
		{"get", "/api/servers/{id}/op", "200", ty(hub.OpRecord{}), nil},
		{"post", "/api/servers/{id}/op/stop", "200", nil, ty(stopOpBody{})}, // map response, optional body
		{"put", "/api/servers/{id}/settings", "200", ty(hub.ServerDetail{}), ty(serverSettingsBody{})},
		{"put", "/api/servers/primary/settings", "200", ty(hub.ServerDetail{}), ty(serverSettingsBody{})},
		{"post", "/api/servers/{id}/revoke", "200", nil, ty(serverConfirmBody{})}, // map response
		{"delete", "/api/servers/{id}", "200", nil, ty(serverConfirmBody{})},      // map response
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			// For operations that return empty objects or maps, we check
			// they have a JSON response but don't validate structure
			if resp.Content["application/json"].Schema == nil {
				t.Errorf("%s: no %s application/json answer", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}

	// HA operations
	type haView struct {
		*hub.HAView
		FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
	}
	for _, c := range []check{
		{"get", "/api/ha", "200", ty(haView{}), nil},
		{"post", "/api/ha/maintenance", "200", ty(nodeadm.MaintenanceAnswer{}), ty(haMaintenanceBody{})},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}

	// Enums: state, guarantee_code, robustness, frontdoor.state
	enum := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	for _, e := range []struct {
		schema, name string
		want         []string
	}{
		{"ServerView", "state", []string{"ready", "offline", "enrolling", "removing", "revoked"}},
		{"ServerProblem", "code", []string{hub.ProblemJoinVoided, hub.ProblemRevokeParked, hub.ProblemRevoking, hub.ProblemOffline, hub.ProblemAgentError}},
		{"HAView", "guarantee_code", []string{hub.GuaranteeCodeZeroLoss, hub.GuaranteeCodeDegraded}},
	} {
		if got := enum(e.schema, e.name); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
}

// Settings → AI's bodies and answers on the wire (Plan 7e Task 2). The
// handlers write maps (aiProvidersAnswer, aiProviderAdded,
// aiProviderSaved: TestModelProvidersKinds and TestProviderAPI pin
// their keys) and decode types whose keys may each be left out (an
// update: only what changed; a provider: credentials defaults to admin,
// models to none): each wire type has its handler type's keys.
type (
	aiProvidersAnswer struct {
		Providers []hub.ProviderView     `json:"providers"`
		Kinds     []hub.ProviderKindView `json:"kinds"`
	}
	aiProviderAdded struct {
		Provider hub.ProviderView `json:"provider"`
	}
	aiProviderSaved struct {
		Provider hub.ProviderView `json:"provider"`
		Restarts []string         `json:"restarts"`
	}
	aiSettingsUpdateWire struct {
		Enabled          *bool                `json:"enabled,omitempty"`
		Clients          *aiClientsUpdateWire `json:"clients,omitempty"`
		PortcullisAdmin  *bool                `json:"portcullis_admin,omitempty"`
		PortcullisPeople *bool                `json:"portcullis_people,omitempty"`
		OfflineIdleDays  *int                 `json:"offline_idle_days,omitempty"`
		OfflineMaxDays   *int                 `json:"offline_max_days,omitempty"`
		Limits           *aiLimitsUpdateWire  `json:"limits,omitempty"`
		AllowedOrigins   *[]string            `json:"allowed_origins,omitempty"`
	}
	aiClientsUpdateWire struct {
		Claude     *aiClientUpdateWire `json:"claude,omitempty"`
		ClaudeCode *aiClientUpdateWire `json:"claude_code,omitempty"`
		Generic    *aiClientUpdateWire `json:"generic,omitempty"`
	}
	aiClientUpdateWire struct {
		Offered *bool `json:"offered,omitempty"`
		Admin   *bool `json:"admin,omitempty"`
	}
	aiLimitsUpdateWire struct {
		ResourceRPM          *int `json:"resource_rpm,omitempty"`
		ResourceBurst        *int `json:"resource_burst,omitempty"`
		PersonRPM            *int `json:"person_rpm,omitempty"`
		ToolCallsRPM         *int `json:"tool_calls_rpm,omitempty"`
		ConfirmationsPerHour *int `json:"confirmations_per_hour,omitempty"`
		MintsPerMinute       *int `json:"mints_per_minute,omitempty"`
		Fanout               *int `json:"fanout,omitempty"`
	}
	modelProviderWire struct {
		Name         string                `json:"name"`
		Label        string                `json:"label"`
		Kind         string                `json:"kind"`
		Instance     string                `json:"instance,omitempty"`
		BaseURL      string                `json:"base_url,omitempty"`
		Region       string                `json:"region,omitempty"`
		InstanceName string                `json:"instance_name,omitempty"`
		APIVersion   string                `json:"api_version,omitempty"`
		Deployments  map[string]string     `json:"deployments,omitempty"`
		Models       *state.ProviderModels `json:"models,omitempty"`
		Credentials  string                `json:"credentials,omitempty"`
	}
	// The secret route's two bodies (exactly one of them).
	secretValueWire struct {
		Value string `json:"value"`
	}
	secretClearWire struct {
		Clear bool `json:"clear"`
	}
)

// TestOpenAPISettingsAISchemas (Plan 7e Task 2): Settings → AI's
// operations have their schemas, each answer and request body compared
// with the Go type the handler writes or decodes; the secret route's
// value is writeOnly and no answer has a value property; the enums the
// UI switches on equal the Go constants.
func TestOpenAPISettingsAISchemas(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, w := range []struct{ wire, body reflect.Type }{
		{ty(aiSettingsUpdateWire{}), ty(hub.AISettingsUpdate{})},
		{ty(aiClientsUpdateWire{}), ty(hub.AIClientsUpdate{})},
		{ty(aiClientUpdateWire{}), ty(hub.AIClientUpdate{})},
		{ty(aiLimitsUpdateWire{}), ty(hub.AILimitsUpdate{})},
		{ty(modelProviderWire{}), ty(state.ModelProvider{})},
	} {
		if got, want := wireKeys(w.wire), wireKeys(w.body); !slices.Equal(got, want) {
			t.Errorf("%s keys %v, want %s's %v", w.wire, got, w.body, want)
		}
	}
	var resps []map[string]any
	for _, c := range []struct {
		method, path, status string
		resp, req            reflect.Type // nil: no body
	}{
		{"get", "/api/ai/settings", "200", ty(hub.AISettingsView{}), nil},
		{"put", "/api/ai/settings", "200", ty(hub.AISettingsView{}), ty(aiSettingsUpdateWire{})},
		{"get", "/api/ai/providers", "200", ty(aiProvidersAnswer{}), nil},
		{"post", "/api/ai/providers", "201", ty(aiProviderAdded{}), ty(modelProviderWire{})},
		{"put", "/api/ai/providers/{name}", "200", ty(aiProviderSaved{}), ty(modelProviderWire{})},
		{"delete", "/api/ai/providers/{name}", "204", nil, nil},
		{"put", "/api/ai/providers/{name}/secrets/{field}", "200", ty(providerSecretAnswer{}), nil},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		if !slices.Contains(op.Tags, "ai") || op.Listener != "hub" {
			t.Errorf("%s: tags %v listener %q, want ai on the hub listener", k, op.Tags, op.Listener)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			s := resp.Content["application/json"].Schema
			resps = append(resps, s)
			checkSchema(t, spec, k+" "+c.status, s, c.resp)
		}
		for st := range op.Responses {
			if st != c.status && st != "default" {
				t.Errorf("%s: answer %s, the handler's success is %s", k, st, c.status)
			}
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.path == "/api/ai/providers/{name}/secrets/{field}":
			// oneOf {value} (writeOnly) | {clear: true}.
			if !op.RequestBody.Required {
				t.Errorf("%s: requestBody.required = false", k)
			}
			alts := asList(rs["oneOf"])
			if len(alts) != 2 {
				t.Fatalf("%s request: want oneOf [value, clear], got %v", k, rs)
			}
			val, _ := alts[0].(map[string]any)
			clr, _ := alts[1].(map[string]any)
			checkSchema(t, spec, k+" request (value)", val, ty(secretValueWire{}))
			checkSchema(t, spec, k+" request (clear)", clr, ty(secretClearWire{}))
			if ref, ok := val["$ref"].(string); ok {
				val = spec.Components.Schemas[strings.TrimPrefix(ref, "#/components/schemas/")]
			}
			if ref, ok := clr["$ref"].(string); ok {
				clr = spec.Components.Schemas[strings.TrimPrefix(ref, "#/components/schemas/")]
			}
			vp, _ := val["properties"].(map[string]any)
			if v, _ := vp["value"].(map[string]any); v["writeOnly"] != true {
				t.Errorf("%s: value is not writeOnly: %v", k, v)
			}
			cp, _ := clr["properties"].(map[string]any)
			if c, _ := cp["clear"].(map[string]any); fmt.Sprint(asList(c["enum"])) != "[true]" {
				t.Errorf("%s: clear enum = %v, want [true]", k, c["enum"])
			}
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required:
			t.Errorf("%s: requestBody.required = false, the handler refuses a missing body", k)
		case rs == nil:
			t.Errorf("%s: no application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	// No answer has a value property (secrets are {set, updated_at}).
	var walk func(at string, s any, seen map[string]bool)
	walk = func(at string, s any, seen map[string]bool) {
		switch v := s.(type) {
		case map[string]any:
			if ref, ok := v["$ref"].(string); ok {
				name := strings.TrimPrefix(ref, "#/components/schemas/")
				if !seen[name] {
					seen[name] = true
					walk(name, spec.Components.Schemas[name], seen)
				}
				return
			}
			if p, ok := v["properties"].(map[string]any); ok {
				if _, bad := p["value"]; bad {
					t.Errorf("answer schema %s has a value property", at)
				}
			}
			for key, x := range v {
				walk(at+"."+key, x, seen)
			}
		case []any:
			for _, x := range v {
				walk(at, x, seen)
			}
		}
	}
	for _, s := range resps {
		walk("answer", s, map[string]bool{})
	}

	// The enums, from the Go constants.
	enum := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	if got := enum("ProviderKindView", "egress"); !slices.Equal(got, []string{hub.EgressExternal, hub.EgressSelfHosted, hub.EgressConfigured}) {
		t.Errorf("ProviderKindView.egress enum = %q", got)
	}
	// kind is a plain string: the UI renders a kind it doesn't know.
	if got := enum("ProviderKindView", "kind"); len(got) != 0 {
		t.Errorf("ProviderKindView.kind enum = %q, want none", got)
	}
	inputs := enum("ProviderFieldSpec", "input")
	for kind, k := range hub.ProviderKinds {
		for _, f := range k.FieldSpecs(nil) {
			if !slices.Contains(inputs, f.Input) {
				t.Errorf("%s.%s input %q is not in ProviderFieldSpec.input's enum %q", kind, f.Name, f.Input, inputs)
			}
		}
	}
	if got := enum("ModelProviderInput", "credentials"); !slices.Equal(got, []string{hub.ProviderCredentialsAdmin, hub.ProviderCredentialsPerPerson}) {
		t.Errorf("ModelProviderInput.credentials enum = %q", got)
	}
}

// The People list's request bodies on the wire (Plan 9a), where the
// handler's type requires less than its keys say: only the username (a
// create) or user (an import row) is needed. Each has its handler type's
// keys (TestOpenAPIDirectoryList).
type (
	createUserWire struct {
		Username       string            `json:"username"`
		Email          string            `json:"email,omitempty"`
		DisplayName    string            `json:"display_name,omitempty"`
		Groups         []string          `json:"groups,omitempty"`
		Reasons        map[string]string `json:"reasons,omitempty"`
		Onboarding     string            `json:"onboarding,omitempty"`
		Password       string            `json:"password,omitempty"`
		Generate       bool              `json:"generate_password,omitempty"`
		RequirePasskey bool              `json:"require_passkey,omitempty"`
	}
	importApplyRowWire struct {
		User        string              `json:"user"`
		Create      bool                `json:"create,omitempty"`
		Remove      bool                `json:"remove,omitempty"`
		Attrs       map[string][]string `json:"attrs,omitempty"`
		DisplayName string              `json:"display_name,omitempty"`
		Email       string              `json:"email,omitempty"`
	}
	importApplyWire struct {
		Rows []importApplyRowWire `json:"rows"`
	}
	importReviewJSONWire struct {
		Header []string   `json:"header"`
		Rows   [][]string `json:"rows"`
	}
	staleRemovedWire struct {
		Status string `json:"status"`
	}
)

// TestOpenAPIDirectoryList (Plan 9a Task 1): the People list's
// operations have their schemas, each answer and request body compared
// with the Go type the handler writes or decodes; the import review
// takes the multipart upload too.
func TestOpenAPIDirectoryList(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	for _, c := range []struct {
		method, path string
		resp, req    reflect.Type
	}{
		{"post", "/api/directory/users", ty(createdUser{}), ty(createUserWire{})},
		{"post", "/api/directory/import/review", ty(importReviewAnswer{}), ty(importReviewJSONWire{})},
		{"post", "/api/directory/import/apply", ty(directory.ApplyResult{}), ty(importApplyWire{})},
		{"delete", "/api/directory/keycloak-stale/{username}", ty(staleRemovedWire{}), ty(confirmBody{})},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		if resp, ok := op.Responses["200"]; !ok || resp.Content["application/json"].Schema == nil {
			t.Errorf("%s: no 200 application/json answer", k)
		} else {
			checkSchema(t, spec, k+" 200", resp.Content["application/json"].Schema, c.resp)
		}
		if rs := op.RequestBody.Content["application/json"].Schema; !op.RequestBody.Required || rs == nil {
			t.Errorf("%s: want a required application/json request body", k)
		} else {
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	// GET /api/directory is checked by TestOpenAPIAppsListSchemas.
	if op := spec.Paths["/api/directory"]["get"]; op.Schema == "todo" {
		t.Error("GET /api/directory is still x-portcullis-schema: todo")
	}

	// The wire types have their handler types' keys.
	keys := func(typ reflect.Type) []string {
		var out []string
		for _, f := range jsonFields(typ) {
			out = append(out, f.name)
		}
		sort.Strings(out)
		return out
	}
	for _, p := range [][2]reflect.Type{
		{ty(createUserWire{}), ty(directory.CreateRequest{})},
		{ty(importApplyRowWire{}), ty(directory.ApplyRow{})},
		{ty(importApplyWire{}), ty(directory.ApplyRequest{})},
	} {
		if w, h := keys(p[0]), keys(p[1]); !slices.Equal(w, h) {
			t.Errorf("%s keys %v, %s's %v", p[0], w, p[1], h)
		}
	}

	// The upload: multipart/form-data with a binary "file" part.
	up := spec.Paths["/api/directory/import/review"]["post"].RequestBody.Content["multipart/form-data"].Schema
	if ref, _ := up["$ref"].(string); ref != "" {
		up = spec.Components.Schemas[strings.TrimPrefix(ref, "#/components/schemas/")]
	}
	props, _ := up["properties"].(map[string]any)
	file, _ := props["file"].(map[string]any)
	if file["type"] != "string" || file["format"] != "binary" || !slices.Equal(asList(up["required"]), []any{"file"}) {
		t.Errorf("import review upload: want a required binary file part, got %v", up)
	}

	enum := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	if got := enum("CreateUserRequest", "onboarding"); !slices.Equal(got, []string{directory.OnboardInvite, directory.OnboardPassword}) {
		t.Errorf("CreateUserRequest.onboarding enum = %q", got)
	}
	if got := enum("ImportReviewRow", "status"); !slices.Equal(got, []string{"new", "changed", "missing", "same"}) {
		t.Errorf("ImportReviewRow.status enum = %q", got)
	}
	if got := enum("StaleRemoved", "status"); !slices.Equal(got, []string{"removed"}) {
		t.Errorf("StaleRemoved.status enum = %q", got)
	}
}

// credentialCreatedWire is handleCreateCredential's answer as it writes
// it (bytes, never a struct: the password is zeroed after the write).
type credentialCreatedWire struct {
	Password   string `json:"password"`
	Credential struct {
		Status string    `json:"status"`
		Since  time.Time `json:"since"`
	} `json:"credential"`
}

// TestOpenAPIMyAppsAndAI (UI plan 9f Task 1): the seven My apps and My
// AI operations have their schemas (none is todo), each the Go type its
// handler writes; the enums the new UI branches on are the Hub's, the
// password's answer is marked secret, and an AccessLine's decision_kind
// is required.
func TestOpenAPIMyAppsAndAI(t *testing.T) {
	spec := loadOpenAPI(t)
	ty := func(v any) reflect.Type { return reflect.TypeOf(v) }
	if got, want := wireKeys(ty(credentialCreatedWire{})), []string{"credential", "password"}; !slices.Equal(got, want) {
		t.Errorf("credentialCreatedWire keys %v, want %v", got, want)
	}
	for _, c := range []struct {
		method, path, status, tag string
		resp, req                 reflect.Type // nil: no body
	}{
		{"get", "/api/me/apps", "200", "my-apps", ty(hub.MyAppsView{}), nil},
		{"put", "/api/me/apps/{instance}/values/{key}", "200", "my-apps", ty(hub.MyEntry{}), ty(entryBody{})},
		{"delete", "/api/me/apps/{instance}/values/{key}", "204", "my-apps", nil, nil},
		{"post", "/api/me/apps/{instance}/credentials/{key}", "200", "my-apps", ty(credentialCreatedWire{}), ty(credentialBody{})},
		{"delete", "/api/me/apps/{instance}/credentials/{key}", "204", "my-apps", nil, nil},
		{"get", "/api/me/ai", "200", "ai", ty(hub.MyAIView{}), nil},
		{"delete", "/api/me/ai/connections/{client}", "204", "ai", nil, nil},
	} {
		k := strings.ToUpper(c.method) + " " + c.path
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s", k)
			continue
		}
		if op.Schema == "todo" {
			t.Errorf("%s is still x-portcullis-schema: todo", k)
		}
		if !slices.Contains(op.Tags, c.tag) || op.Listener != "people" {
			t.Errorf("%s: tags %v listener %q, want %s on the people listener", k, op.Tags, op.Listener, c.tag)
		}
		resp, ok := op.Responses[c.status]
		switch {
		case !ok:
			t.Errorf("%s: no %s answer", k, c.status)
		case c.resp == nil:
			if len(resp.Content) != 0 {
				t.Errorf("%s %s: a body, the handler writes none", k, c.status)
			}
		case resp.Content["application/json"].Schema == nil:
			t.Errorf("%s: no %s application/json answer", k, c.status)
		default:
			checkSchema(t, spec, k+" "+c.status, resp.Content["application/json"].Schema, c.resp)
		}
		for st := range op.Responses {
			if st != c.status && st != "default" {
				t.Errorf("%s: answer %s, the handler's success is %s", k, st, c.status)
			}
		}
		rs := op.RequestBody.Content["application/json"].Schema
		switch {
		case c.req == nil:
			if len(op.RequestBody.Content) != 0 {
				t.Errorf("%s: a request body, the handler reads none", k)
			}
		case !op.RequestBody.Required || rs == nil:
			t.Errorf("%s: want a required application/json request body", k)
		default:
			checkSchema(t, spec, k+" request", rs, c.req)
		}
	}
	enum := func(schema, name string) []string {
		props, _ := spec.Components.Schemas[schema]["properties"].(map[string]any)
		p, _ := props[name].(map[string]any)
		var got []string
		for _, v := range asList(p["enum"]) {
			got = append(got, fmt.Sprint(v))
		}
		return got
	}
	for _, e := range []struct {
		schema, name string
		want         []string
	}{
		{"MyAppCredential", "status", []string{hub.CredStatusActive, hub.CredStatusVoided, hub.CredStatusUnavailable, hub.CredStatusNone}},
		{"AccessLine", "decision_kind", []string{hub.DecisionAllow, hub.DecisionConfirm, hub.DecisionDeny, hub.DecisionRateLimited, hub.DecisionOther}},
		{"AccessLine", "after", []string{hub.DecisionAllow}},
		{"CredentialCreatedState", "status", []string{hub.CredStatusActive}},
	} {
		if got := enum(e.schema, e.name); !slices.Equal(got, e.want) {
			t.Errorf("%s.%s enum = %q, want %q", e.schema, e.name, got, e.want)
		}
	}
	props, _ := spec.Components.Schemas["AccessLine"]["properties"].(map[string]any)
	if p, _ := props["deny_code"].(map[string]any); p["pattern"] != "^[a-z_]{1,32}$" {
		t.Errorf("AccessLine.deny_code pattern = %v", p["pattern"])
	}
	if spec.Components.Schemas["CredentialCreated"]["x-portcullis-secret"] != true {
		t.Error("CredentialCreated isn't marked x-portcullis-secret: true")
	}
}
