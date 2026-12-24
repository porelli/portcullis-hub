package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hub"
)

// TestErrorKindHeader (Plan 6 Task 1, contract §5.1): the refusals the UI
// branches on carry X-Portcullis-Error-Kind; body, status and
// Content-Type stay as they were; anything else carries no header.
func TestErrorKindHeader(t *testing.T) {
	e := sshPeopleEnv(t)
	e.s.Hub.SetPeople(e.s.Directory)
	e.s.Hub.SetSSHDirectory(e.s.Directory)

	// Switching SSH back on without a proof: the fresh sign-in refusal.
	mustDo(t, e.hub, "root", "PUT", "/api/ssh/settings", `{"enabled":false,"default_ttl_hours":8}`, 200)
	r, b := doAs(t, e.hub, "root", "PUT", "/api/ssh/settings", `{"enabled":true,"default_ttl_hours":8}`)
	if r.StatusCode != 403 || strings.TrimSpace(b) != "a fresh sign-in is required" {
		t.Errorf("enable without a proof = %d %q", r.StatusCode, b)
	}
	if k := r.Header.Get(ErrorKindHeader); k != "fresh_auth_required" {
		t.Errorf("fresh refusal kind = %q", k)
	}
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
		t.Errorf("fresh refusal Content-Type = %q", ct)
	}
	enableSSH(t, e.s.Hub)

	// A host group a grant uses: 409 in_use, the text unchanged.
	e.ll.AddGroup("lab-users")
	mustDo(t, e.hub, "root", "POST", "/api/ssh/hostgroups", `{"id":"lab","label":"Lab"}`, 204)
	var g struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal([]byte(mustDo(t, e.hub, "root", "POST", "/api/ssh/grants", `{"group":"lab-users","host_group":"lab","accounts":["{username}"],"sudo":"none"}`, 200)), &g); err != nil || g.ID == "" {
		t.Fatalf("grant: %v %q", err, g.ID)
	}
	r, b = doAs(t, e.hub, "root", "DELETE", "/api/ssh/hostgroups/lab", "")
	if want := "grant " + g.ID + " uses host group lab: delete it first"; r.StatusCode != 409 || strings.TrimSpace(b) != want {
		t.Errorf("delete used host group = %d %q, want 409 %q", r.StatusCode, b, want)
	}
	if k := r.Header.Get(ErrorKindHeader); k != "in_use" {
		t.Errorf("in-use kind = %q", k)
	}
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
		t.Errorf("in-use Content-Type = %q", ct)
	}

	// Any write while impersonated.
	imp := map[string]string{ImpersonationHeader: strings.Repeat("ab", 16)}
	for _, w := range []struct {
		srv                *httptest.Server
		method, path, body string
	}{
		{e.hub, "POST", "/api/ssh/hostgroups", `{"id":"x","label":"X"}`},
		{e.people, "POST", "/api/me/ssh/revoke-all", ``},
	} {
		r, b = doH(t, w.srv, "root", w.method, w.path, w.body, imp)
		if r.StatusCode != 403 || strings.TrimSpace(b) != errWhileImpersonated {
			t.Errorf("impersonated %s %s = %d %q", w.method, w.path, r.StatusCode, b)
		}
		if k := r.Header.Get(ErrorKindHeader); k != "impersonating" {
			t.Errorf("impersonated %s %s kind = %q", w.method, w.path, k)
		}
	}

	// A 400 carries no kind; nor does a success.
	r, _ = doAs(t, e.hub, "root", "PUT", "/api/ssh/settings", `{`)
	if r.StatusCode != 400 || r.Header.Get(ErrorKindHeader) != "" {
		t.Errorf("bad body = %d, kind %q", r.StatusCode, r.Header.Get(ErrorKindHeader))
	}
	r, _ = doAs(t, e.hub, "root", "POST", "/api/ssh/hostgroups", `{"id":"lab","label":"Lab"}`)
	if r.StatusCode != 409 || r.Header.Get(ErrorKindHeader) != "" {
		t.Errorf("duplicate host group = %d, kind %q (a 409 that isn't in use)", r.StatusCode, r.Header.Get(ErrorKindHeader))
	}
	r, _ = doAs(t, e.hub, "root", "GET", "/api/ssh/settings", "")
	if r.StatusCode != 200 || r.Header.Get(ErrorKindHeader) != "" {
		t.Errorf("read = %d, kind %q", r.StatusCode, r.Header.Get(ErrorKindHeader))
	}
}

// TestErrorKindWriters: every writer that answers a fresh-sign-in
// refusal on either listener sets the kind from the sentinel, never from
// the text.
func TestErrorKindWriters(t *testing.T) {
	fresh := &hub.StatusError{Status: 403, Err: freshauth.ErrRequired}
	textOnly := &hub.StatusError{Status: 403, Err: errors.New(freshauth.Message)}
	req := httptest.NewRequest("POST", "/x", nil)
	writers := map[string]func(http.ResponseWriter, error){
		"writeErr":      func(w http.ResponseWriter, err error) { writeErr(w, err, 500) },
		"writeAPIErr":   writeAPIErr,
		"writeAnyErr":   writeAnyErr,
		"credentialErr": func(w http.ResponseWriter, err error) { credentialErr(w, "alice", err) },
		"impErr":        func(w http.ResponseWriter, err error) { impErr(w, req, "start", err) },
		"mySignInErr":   func(w http.ResponseWriter, err error) { mySignInErr(w, "x", err) },
		"mailErr":       func(w http.ResponseWriter, err error) { mailErr(w, "x", err) },
		"myAIErr":       func(w http.ResponseWriter, err error) { myAIErr(w, "x", err) },
		"entryErr":      func(w http.ResponseWriter, err error) { entryErr(w, "alice", err) },
	}
	for name, write := range writers {
		rec := httptest.NewRecorder()
		write(rec, fresh)
		if rec.Code != 403 || !strings.Contains(rec.Body.String(), freshauth.Message) || rec.Header().Get(ErrorKindHeader) != hub.KindFreshAuthRequired {
			t.Errorf("%s(fresh) = %d %q kind %q", name, rec.Code, rec.Body.String(), rec.Header().Get(ErrorKindHeader))
		}
		rec = httptest.NewRecorder()
		write(rec, textOnly)
		if rec.Code != 403 || rec.Header().Get(ErrorKindHeader) != "" {
			t.Errorf("%s(text only) = %d kind %q", name, rec.Code, rec.Header().Get(ErrorKindHeader))
		}
	}
}
