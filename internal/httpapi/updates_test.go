package httpapi

import (
	"strings"
	"testing"
)

// TestUpdateRoutes: administrators only, never on the people listener;
// strict bodies (no field skips the backup); the refusals and the
// settings' validation answered as the Hub's.
func TestUpdateRoutes(t *testing.T) {
	e := newToolEnv(t, nil, nil)
	if code, b := e.do(t, "root", "GET", "/api/updates", ""); code != 200 || !strings.Contains(b, `"window":{"start":"03:00","end":"05:00"}`) {
		t.Fatalf("list: %d %s", code, b)
	}
	// Never installed: unknown to every update route (§11.12).
	if code, b := e.do(t, "root", "GET", "/api/instances/secretapp/update", ""); code != 404 {
		t.Fatalf("preview of a never-installed app: %d %s", code, b)
	}
	if code, b := e.do(t, "root", "POST", "/api/instances/secretapp/update", `{"plan_hash":"x"}`); code != 404 {
		t.Fatalf("start of a never-installed app: %d %s", code, b)
	}
	if err := e.s.Hub.Enable("secretapp"); err != nil {
		t.Fatal(err)
	}
	if code, b := e.do(t, "root", "GET", "/api/instances/secretapp/update", ""); code != 200 || !strings.Contains(b, "no update available") {
		t.Fatalf("preview: %d %s", code, b)
	}
	for _, user := range []string{"alice", "nobody", ""} {
		for _, c := range [][3]string{
			{"GET", "/api/updates", ""}, {"GET", "/api/instances/secretapp/update", ""},
			{"POST", "/api/instances/secretapp/update", `{"plan_hash":"x"}`}, {"PUT", "/api/instances/secretapp/update-mode", `{"mode":"manual"}`},
			{"POST", "/api/instances/secretapp/update/resume", `{}`}, {"POST", "/api/updates/apply", `{"kind":"minor"}`},
			{"POST", "/api/updates/stop", `{}`}, {"GET", "/api/settings/updates", ""}, {"PUT", "/api/settings/updates", `{"window_start":"01:00","window_end":"02:00","security_days":3}`},
		} {
			if code, _ := e.do(t, user, c[0], c[1], c[2]); code != 403 {
				t.Errorf("%q %s %s: %d", user, c[0], c[1], code)
			}
		}
	}
	if resp, _ := doAs(t, e.ppl, "root", "GET", "/api/updates", ""); resp.StatusCode != 404 {
		t.Errorf("people listener: %d", resp.StatusCode)
	}
	if code, _ := e.do(t, "root", "POST", "/api/instances/secretapp/update", `{"plan_hash":"x","skip_backup":true}`); code != 400 {
		t.Errorf("a backup skip field: %d", code)
	}
	if code, b := e.do(t, "root", "POST", "/api/instances/secretapp/update", `{"plan_hash":"x"}`); code != 409 || !strings.Contains(b, "no update available") {
		t.Errorf("no update: %d %s", code, b)
	}
	if code, _ := e.do(t, "root", "PUT", "/api/instances/secretapp/update-mode", `{"mode":"often"}`); code != 400 {
		t.Errorf("bad mode: %d", code)
	}
	if code, b := e.do(t, "root", "PUT", "/api/instances/secretapp/update-mode", `{"mode":"manual"}`); code != 200 || !strings.Contains(b, `"mode":"manual"`) {
		t.Errorf("mode: %d %s", code, b)
	}
	if code, _ := e.do(t, "root", "POST", "/api/instances/secretapp/update/resume", ``); code != 409 {
		t.Errorf("resume when not paused: %d", code)
	}
	if code, _ := e.do(t, "root", "POST", "/api/updates/apply", `{"kind":"patch"}`); code != 400 {
		t.Errorf("batch patch: %d", code)
	}
	if code, _ := e.do(t, "root", "POST", "/api/updates/apply", `{"kind":"major"}`); code != 409 {
		t.Errorf("batch majors too, with nothing: %d", code)
	}
	if code, _ := e.do(t, "root", "POST", "/api/updates/apply", `{"kind":"minor"}`); code != 409 {
		t.Errorf("batch with nothing: %d", code)
	}
	if code, _ := e.do(t, "root", "POST", "/api/updates/stop", `{"op_id":"zz"}`); code != 400 {
		t.Errorf("stop with a bad op id: %d", code)
	}
	if code, _ := e.do(t, "root", "PUT", "/api/settings/updates", `{"window_start":"3:00","window_end":"05:00","security_days":7}`); code != 400 {
		t.Errorf("bad window: %d", code)
	}
	if code, b := e.do(t, "root", "PUT", "/api/settings/updates", `{"window_start":"22:30","window_end":"01:00","security_days":3}`); code != 200 || !strings.Contains(b, `"window_start":"22:30"`) {
		t.Errorf("settings: %d %s", code, b)
	}
}
