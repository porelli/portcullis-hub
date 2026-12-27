package httpapi

import (
	"encoding/json"
	"reflect"
	"testing"

	"github.com/portcullis/hub/internal/hub"
)

// ruleParseError is the 400 body of a rule text that doesn't parse
// (contract §9.7): the message, its 1-based byte column and the end of
// the span it names.
type ruleParseError struct {
	Error  string `json:"error"`
	Column int    `json:"column"`
	End    int    `json:"end"`
}

// TestRuleErrorBodyHasEnd: every route that takes a rule answers a parse
// error with the span's end next to the unchanged column and message.
func TestRuleErrorBodyHasEnd(t *testing.T) {
	e := newPeopleEnv(t)
	e.setup(t)
	e.ll.AddGroup("sales", "bob")
	const broken = `{"rule": "city = \"abc"}`
	want := ruleParseError{Error: "parse error at column 8: unterminated string", Column: 8, End: 12}
	for _, c := range []struct{ method, path string }{
		{"POST", "/api/directory/rules/preview"},
		{"PUT", "/api/directory/groups/eng/rule"},
		{"POST", "/api/directory/groups/sales/convert-preview"},
		{"POST", "/api/directory/groups/sales/convert"},
	} {
		r, b := doAs(t, e.people, "root", c.method, c.path, broken)
		var got ruleParseError
		if r.StatusCode != 400 || json.Unmarshal([]byte(b), &got) != nil || got != want {
			t.Errorf("%s %s = %d %s, want 400 %+v", c.method, c.path, r.StatusCode, b, want)
		}
	}
	r, b := doAs(t, e.people, "root", "POST", "/api/directory/rules/preview", `{"expr": {"op": "bogus"}}`)
	var raw map[string]any
	if r.StatusCode != 400 || json.Unmarshal([]byte(b), &raw) != nil || raw["column"] != float64(0) || raw["end"] != float64(0) {
		t.Errorf("expr error = %d %s, want column 0 and end 0", r.StatusCode, b)
	}
}

// TestOpenAPIGroupUses: the group page's Used by read (Plan 9c).
func TestOpenAPIGroupUses(t *testing.T) {
	checkPersonSchemas(t, []personSchema{
		{"get", "/api/directory/groups/{group}/uses", "200", reflect.TypeOf(hub.GroupUsesView{})},
	})
}

// TestOpenAPIRuleParseError: the four rule routes document their 400 body.
func TestOpenAPIRuleParseError(t *testing.T) {
	spec := loadOpenAPI(t)
	for _, c := range []struct{ method, path string }{
		{"post", "/api/directory/rules/preview"},
		{"put", "/api/directory/groups/{group}/rule"},
		{"post", "/api/directory/groups/{group}/convert-preview"},
		{"post", "/api/directory/groups/{group}/convert"},
	} {
		op, ok := spec.Paths[c.path][c.method]
		if !ok {
			t.Errorf("spec lacks %s %s", c.method, c.path)
			continue
		}
		s := op.Responses["400"].Content["application/json"].Schema
		if s == nil {
			t.Errorf("%s %s: no 400 application/json answer", c.method, c.path)
			continue
		}
		checkSchema(t, spec, c.method+" "+c.path+" 400", s, reflect.TypeOf(ruleParseError{}))
	}
}
