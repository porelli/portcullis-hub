package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

// TestLiveRouteAdminOnly (contract §11.13): GET /api/live is the Hub
// listener's only (404 on the people listener), administrators only —
// a delegate, even one holding sign_in_help, gets 403; no user 401.
func TestLiveRouteAdminOnly(t *testing.T) {
	e, _ := usageEnv(t, "Team A")
	doAs(t, e.hub, "root", "PUT", "/api/directory/permissions/sign_in_help", `{"group":"helpers"}`)
	checkAdminOnly(t, e, []route{{"GET", "/api/live", ""}})
	for _, p := range e.s.peopleMux().patterns {
		if strings.Contains(p, "/api/live") {
			t.Errorf("people listener registers %q", p)
		}
	}
}

// TestLiveRouteShape: an administrator's answer is no-store and has the
// contract's sections; a Keycloak that isn't wired is each Keycloak
// section's error, never an empty list.
func TestLiveRouteShape(t *testing.T) {
	e, _ := usageEnv(t, "Team A")
	resp, body := doAs(t, e.hub, "root", "GET", "/api/live", "")
	if resp.StatusCode != 200 || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("GET /api/live = %d %q %s", resp.StatusCode, resp.Header.Get("Cache-Control"), body)
	}
	var v map[string]json.RawMessage
	if err := json.Unmarshal([]byte(body), &v); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"generated_at", "people", "impersonations", "apps", "ops", "failed_ops", "signins", "extras"} {
		if _, ok := v[k]; !ok {
			t.Errorf("no %q in %s", k, body)
		}
	}
	var people struct {
		Rows  []any  `json:"rows"`
		Error string `json:"error"`
	}
	json.Unmarshal(v["people"], &people)
	if people.Error == "" || people.Rows == nil {
		t.Errorf("people without Keycloak = %s", v["people"])
	}
	var apps struct {
		Rows []struct {
			Instance string `json:"instance"`
		} `json:"rows"`
	}
	json.Unmarshal(v["apps"], &apps)
	for _, a := range apps.Rows {
		if a.Instance == "" {
			t.Errorf("an app row without an instance: %s", v["apps"])
		}
	}
	if code, _ := e.do(t, "root", "POST", "/api/live", "{}"); code == 200 {
		t.Errorf("POST /api/live = %d: the route is GET only", code)
	}
}
