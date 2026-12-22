package httpapi

import (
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

	"github.com/portcullis/hub/internal/hub"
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
		Name     string `yaml:"name"`
		In       string `yaml:"in"`
		Required bool   `yaml:"required"`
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
	"/api/templates":          {[]string{"GET"}, true},
	"/api/templates/enable":   {[]string{"POST"}, false},
	"/api/templates/disable":  {[]string{"POST"}, false},
	"/api/templates/status/":  {[]string{"GET"}, true},
	"/api/templates/logs/":    {[]string{"GET"}, true},
	"/api/templates/compose/": {[]string{"GET", "PUT"}, false},
	"/api/templates/exec/":    {[]string{"POST"}, false},
	"/api/templates/restart/": {[]string{"POST"}, false},
	"/api/templates/lastop/":  {[]string{"GET"}, false},
	"/api/sources":            {[]string{"GET"}, true},
	"/api/sources/add":        {[]string{"POST"}, false},
	"/api/sources/remove":     {[]string{"POST"}, false},
	"/api/sources/sync":       {[]string{"GET", "POST"}, false},
	"/api/status":             {[]string{"GET"}, true},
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
			if !inSpec(path) {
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

func asList(v any) []any { l, _ := v.([]any); return l }

// (rawMessageType is mcp.go's.)
var (
	timeType  = reflect.TypeFor[time.Time]()
	majorType = reflect.TypeFor[templates.Major]()
)

// jsonField is one key encoding/json writes for a struct field.
type jsonField struct {
	name string
	typ  reflect.Type
	// omissible: omitempty on a kind encoding/json omits when empty (a
	// struct, time.Time included, is never omitted by omitempty), or
	// omitzero.
	omissible bool
}

// jsonFields lists typ's JSON keys in order, an embedded struct's (or
// pointer to struct's) flattened into its parent's as encoding/json does.
func jsonFields(typ reflect.Type) []jsonField {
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
				out = append(out, jsonFields(et)...)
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
		out = append(out, jsonField{name, f.Type, omissible})
	}
	return out
}

// checkSchema compares schema s (following $ref) with Go type typ:
//   - a struct is an object, additionalProperties false, with exactly its
//     JSON keys (an embedded struct's flattened in), each required unless
//     it is omissible (omitempty, omitzero);
//   - a pointer field that is always written is oneOf [X, null]; an
//     omissible one is plain X (absent, never null);
//   - a slice is an array (items checked), a map an object
//     (additionalProperties checked);
//   - time.Time is a date-time string; templates.Major (a number, or an
//     "X.Y" series) is [integer, string]; a json.RawMessage (a request
//     value its handler validates itself) any declared schema.
func checkSchema(t *testing.T, spec oaSpec, at string, s map[string]any, typ reflect.Type) {
	t.Helper()
	if ref, ok := s["$ref"].(string); ok {
		name := strings.TrimPrefix(ref, "#/components/schemas/")
		if s = spec.Components.Schemas[name]; s == nil {
			t.Errorf("%s: $ref %s is not defined", at, ref)
			return
		}
	}
	switch {
	case typ == timeType:
		if s["type"] != "string" || s["format"] != "date-time" {
			t.Errorf("%s: want type string, format date-time, got %v", at, s)
		}
		return
	case typ == majorType:
		if l := asList(s["type"]); len(l) != 2 || l[0] != "integer" || l[1] != "string" {
			t.Errorf("%s: want type [integer, string], got %v", at, s["type"])
		}
		return
	case typ == rawMessageType:
		if len(s) == 0 {
			t.Errorf("%s: no schema", at)
		}
		return
	}
	switch typ.Kind() {
	case reflect.Pointer:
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
		if !null || obj == nil || len(alts) != 2 {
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
	case reflect.String:
		if s["type"] != "string" {
			t.Errorf("%s: type = %v, want string", at, s["type"])
		}
	case reflect.Bool:
		if s["type"] != "boolean" {
			t.Errorf("%s: type = %v, want boolean", at, s["type"])
		}
	default:
		t.Errorf("%s: unhandled Go kind %s", at, typ.Kind())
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
