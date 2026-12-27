package httpapi

import (
	"reflect"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hub"
)

// personSchema is one operation of the person page (Plan 9b) whose
// answer is schema-checked.
type personSchema struct {
	method, path, status string
	resp                 reflect.Type
}

// checkPersonSchemas checks each operation's answer against its Go type
// and that none is left x-portcullis-schema: todo.
func checkPersonSchemas(t *testing.T, ops []personSchema) {
	t.Helper()
	spec := loadOpenAPI(t)
	for _, c := range ops {
		k := c.method + " " + c.path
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
			continue
		}
		checkSchema(t, spec, k+" "+c.status, s, c.resp)
	}
}

// TestOpenAPIDirectoryUserCan: a directory user's can (both views) and
// the person Sign-in view with its HelpCan.
func TestOpenAPIDirectoryUserCan(t *testing.T) {
	spec := loadOpenAPI(t)
	checkSchema(t, spec, "DirectoryUser", map[string]any{"$ref": "#/components/schemas/DirectoryUser"}, reflect.TypeOf(directory.UserView{}))
	checkSchema(t, spec, "DirectoryPeopleUser", map[string]any{"$ref": "#/components/schemas/DirectoryPeopleUser"}, reflect.TypeOf(directory.PeopleUser{}))
	checkSchema(t, spec, "HelpCan", map[string]any{"$ref": "#/components/schemas/HelpCan"}, reflect.TypeOf(hub.HelpCan{}))
	checkPersonSchemas(t, []personSchema{
		{"get", "/api/directory/users/{username}/signin", "200", reflect.TypeOf(hub.PersonSignIn{})},
	})
}

// TestOpenAPIPersonReads: the person page's other reads (apps and
// values, mail) and the impersonation start, body and answer.
func TestOpenAPIPersonReads(t *testing.T) {
	checkPersonSchemas(t, []personSchema{
		{"get", "/api/directory/users/{username}/apps", "200", reflect.TypeOf(hub.PersonAppsView{})},
		{"get", "/api/directory/users/{username}/mail", "200", reflect.TypeOf(hub.PersonMailView{})},
		{"post", "/api/directory/users/{username}/impersonation", "200", reflect.TypeOf(hub.StartedImpersonation{})},
	})
	spec := loadOpenAPI(t)
	op := spec.Paths["/api/directory/users/{username}/impersonation"]["post"]
	type startBody struct {
		Reason       string `json:"reason"`
		Code         string `json:"code"`
		CodeVerifier string `json:"code_verifier"`
		Nonce        string `json:"nonce"`
	}
	if rs := op.RequestBody.Content["application/json"].Schema; rs == nil || !op.RequestBody.Required {
		t.Error("the impersonation start has no required JSON body")
	} else {
		checkSchema(t, spec, "impersonation start body", rs, reflect.TypeOf(startBody{}))
	}
}

// TestOpenAPIDirHistory: GET /api/directory/audit's two answers.
func TestOpenAPIDirHistory(t *testing.T) {
	spec := loadOpenAPI(t)
	op, ok := spec.Paths["/api/directory/audit"]["get"]
	if !ok || op.Schema == "todo" {
		t.Fatal("GET /api/directory/audit missing or still todo")
	}
	s := op.Responses["200"].Content["application/json"].Schema
	alts := asList(s["oneOf"])
	if len(alts) != 2 {
		t.Fatalf("oneOf = %v", s)
	}
	checkSchema(t, spec, "audit entries", alts[0].(map[string]any), reflect.TypeOf([]directory.HistoryEntry{}))
	checkSchema(t, spec, "audit items", alts[1].(map[string]any), reflect.TypeOf([]auditItem{}))
}
