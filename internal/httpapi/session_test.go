package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hub"
)

// getSession is GET /api/session on srv as user (extra headers hdr):
// 200, no-store and JSON, decoded both as a map (exact keys) and raw.
func getSession(t *testing.T, srv *httptest.Server, user string, hdr map[string]string) (map[string]any, string) {
	t.Helper()
	r, b := doH(t, srv, user, "GET", "/api/session", "", hdr)
	if r.StatusCode != 200 || r.Header.Get("Cache-Control") != "no-store" || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("session as %s = %d %v %s", user, r.StatusCode, r.Header, b)
	}
	var v map[string]any
	if err := json.Unmarshal([]byte(b), &v); err != nil {
		t.Fatalf("session = %s: %v", b, err)
	}
	return v, b
}

// sessionKeys are GET /api/session's keys, exactly (contract §5.1).
var sessionKeys = []string{"listener", "domain", "hub_url", "people_url", "portal_name", "user", "email",
	"is_admin", "bootstrap_admin", "roles", "impersonation", "fresh_auth", "time_zone", "metrics_url"}

// TestSessionMetricsURL: the Hub listener names Grafana's usage
// dashboard on metrics.<domain>; the people listener names none.
func TestSessionMetricsURL(t *testing.T) {
	e := newImpEnv(t)
	if v, _ := getSession(t, e.hub, "root", nil); v["metrics_url"] != "https://metrics.example.org/d/portcullis-usage" {
		t.Errorf("hub metrics_url = %#v", v["metrics_url"])
	}
	for _, u := range []string{"root", "bob"} {
		if v, _ := getSession(t, e.people, u, nil); v["metrics_url"] != "" {
			t.Errorf("people (%s) metrics_url = %#v, want \"\"", u, v["metrics_url"])
		}
	}
}

func checkSessionKeys(t *testing.T, v map[string]any) {
	t.Helper()
	if len(v) != len(sessionKeys) {
		t.Errorf("session keys = %v, want %v", v, sessionKeys)
	}
	for _, k := range sessionKeys {
		if _, ok := v[k]; !ok {
			t.Errorf("session lacks %q: %v", k, v)
		}
	}
}

// sessionSecretWords: no key or value of the session may look like a
// token or secret (it is read by page script).
var sessionSecretWords = []string{"token", "secret", "password", "state", "nonce", "verifier", "code", "sid", "cookie", "csrf"}

func checkNoSecrets(t testing.TB, raw string) {
	t.Helper()
	var keys []string
	var walk func(any)
	walk = func(x any) {
		switch m := x.(type) {
		case map[string]any:
			for k, v := range m {
				keys = append(keys, k)
				walk(v)
			}
		case []any:
			for _, v := range m {
				walk(v)
			}
		}
	}
	var v any
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		t.Fatalf("session is not JSON: %v (%s)", err, raw)
	}
	walk(v)
	for _, k := range keys {
		for _, w := range sessionSecretWords {
			if strings.Contains(strings.ToLower(k), w) {
				t.Errorf("session key %q looks like a secret (%s)", k, raw)
			}
		}
	}
	for _, s := range []string{testSecret, "sid-", "eyJ"} {
		if strings.Contains(raw, s) {
			t.Errorf("session holds %q: %s", s, raw)
		}
	}
}

// TestSessionHubListener: an administrator on the Hub listener gets
// exactly the values index.html's template data holds (domain, the
// people/hub URLs nav.js derives, the portal name, the user, the
// bootstrap admin flag) plus the email group-gate forwards and the Hub
// listener's fresh-auth client (only its three static values).
func TestSessionHubListener(t *testing.T) {
	e := newImpEnv(t)
	e.s.Hub.SetFreshAuth(hub.ListenerHub, &confirmFA{base: "https://hub.example.org/"})
	v, raw := getSession(t, e.hub, "root", map[string]string{"X-Forwarded-Email": "root@example.org",
		"X-Forwarded-Access-Token": testJWT(`{"sid":"sid-root"}`)})
	checkSessionKeys(t, v)
	checkNoSecrets(t, raw)
	want := map[string]any{"listener": "hub", "domain": "example.org", "hub_url": "https://hub.example.org/",
		"people_url": "https://people.example.org/", "portal_name": "Portcullis", "user": "root",
		"email": "root@example.org", "is_admin": true, "bootstrap_admin": false, "impersonation": nil}
	for k, w := range want {
		if v[k] != w {
			t.Errorf("%s = %#v, want %#v", k, v[k], w)
		}
	}
	fa, _ := v["fresh_auth"].(map[string]any)
	if len(fa) != 3 || fa["authorize_url"] != "https://auth.example.org/realms/portcullis/protocol/openid-connect/auth" ||
		fa["client_id"] != e.s.Hub.AdminFreshAuthInfo().ClientID || fa["redirect_uri"] != "https://hub.example.org/" {
		t.Errorf("fresh_auth = %v", v["fresh_auth"])
	}

	// The harness overrides, the portal name and the bootstrap admin: as
	// index.html gets them.
	e.s.PortalName, e.s.HubURL, e.s.PeopleURL = "Acme", "http://127.0.0.1:1/", "http://127.0.0.1:2/"
	v, _ = getSession(t, e.hub, "Admin", nil)
	if v["portal_name"] != "Acme" || v["hub_url"] != "http://127.0.0.1:1/" || v["people_url"] != "http://127.0.0.1:2/" ||
		v["bootstrap_admin"] != true || v["user"] != "Admin" || v["email"] != "" {
		t.Errorf("overrides = %v", v)
	}
	// No fresh-auth client: null.
	e.s.Hub.SetFreshAuth(hub.ListenerHub, nil)
	if v, _ := getSession(t, e.hub, "root", nil); v["fresh_auth"] != nil {
		t.Errorf("no verifier: fresh_auth = %v", v["fresh_auth"])
	}
}

// TestSessionPeopleListener: on people the listener is "people", the
// admin flag is GET /api/directory/me's, the fresh-auth client is the
// people listener's; a non-admin is not an admin; no caller is 401.
func TestSessionPeopleListener(t *testing.T) {
	e := newImpEnv(t)
	e.s.Hub.SetFreshAuth(hub.ListenerPeople, &confirmFA{base: "https://people.example.org/signin"})
	for _, c := range []struct {
		user  string
		admin bool
	}{{"root", true}, {"ann", true}, {"bob", false}, {"alice", false}} {
		v, raw := getSession(t, e.people, c.user, nil)
		checkSessionKeys(t, v)
		checkNoSecrets(t, raw)
		var me map[string]any
		if err := json.Unmarshal([]byte(mustDo(t, e.people, c.user, "GET", "/api/directory/me", "", 200)), &me); err != nil {
			t.Fatal(err)
		}
		if v["listener"] != "people" || v["is_admin"] != c.admin || me["admin"] != c.admin || v["user"] != c.user ||
			v["domain"] != "example.org" || v["people_url"] != "https://people.example.org/" || v["hub_url"] != "https://hub.example.org/" ||
			v["impersonation"] != nil || v["bootstrap_admin"] != false {
			t.Errorf("%s: session = %v (me %v)", c.user, v, me)
		}
		fa, _ := v["fresh_auth"].(map[string]any)
		if len(fa) != 3 || fa["redirect_uri"] != "https://people.example.org/signin" {
			t.Errorf("%s: fresh_auth = %v", c.user, v["fresh_auth"])
		}
	}
	if r, b := doAs(t, e.people, "", "GET", "/api/session", ""); r.StatusCode != 401 {
		t.Errorf("no caller = %d %s, want 401", r.StatusCode, b)
	}
}

// TestSessionImpersonation: the impersonated browser's session names the
// running impersonation (as GET /api/me/impersonation does); another id
// or another person: null.
func TestSessionImpersonation(t *testing.T) {
	e := newImpEnv(t)
	out := e.start(t, e.people, "root", "alice")
	h := map[string]string{ImpersonationHeader: out.ID}
	v, raw := getSession(t, e.people, "alice", h)
	checkSessionKeys(t, v)
	checkNoSecrets(t, raw)
	if strings.Contains(raw, out.ID) {
		t.Errorf("session holds the impersonation id: %s", raw)
	}
	// started_at is the running record's start (RFC 3339 UTC), on both
	// listeners and the VPN session (the same struct).
	iv := e.s.Hub.ImpersonationOf("alice", out.ID)
	if iv == nil {
		t.Fatal("no running impersonation")
	}
	started := iv.Started.UTC().Format("2006-01-02T15:04:05Z")
	sessions := map[string]map[string]any{"people": v}
	sessions["hub"], _ = getSession(t, e.hub, "alice", h)
	r, b := doH(t, e.people, "alice", "GET", "/vpn/api/session", "", h)
	var vpn map[string]any
	if err := json.Unmarshal([]byte(b), &vpn); r.StatusCode != 200 || err != nil {
		t.Fatalf("vpn session = %d %s", r.StatusCode, b)
	}
	sessions["vpn"] = vpn
	for where, sv := range sessions {
		imp, _ := sv["impersonation"].(map[string]any)
		if len(imp) != 5 || imp["admin"] != "root" || imp["target"] != "alice" || imp["expires_at"] != out.Until.UTC().Format("2006-01-02T15:04:05Z") ||
			imp["reason"] != "checking quota" || imp["started_at"] != started {
			t.Errorf("%s: impersonation = %v, want started_at %s", where, sv["impersonation"], started)
		}
	}
	if v["user"] != "alice" || v["is_admin"] != false {
		t.Errorf("session = %v", v)
	}
	// Another id, or another person's: never that record's facts, only an
	// ended impersonation of the caller.
	for _, c := range [][2]string{{"alice", strings.Repeat("0", 32)}, {"dana", out.ID}} {
		v, _ := getSession(t, e.people, c[0], map[string]string{ImpersonationHeader: c[1]})
		checkEndedImpersonation(t, c[0]+" with "+c[1], c[0], v["impersonation"])
	}
}

// checkEndedImpersonation: imp names no administrator, no reason and no
// start (started_at ""), the caller as target, and an expiry already reached.
func checkEndedImpersonation(t *testing.T, where, user string, imp any) {
	t.Helper()
	m, _ := imp.(map[string]any)
	at, err := time.Parse(time.RFC3339, fmt.Sprint(m["expires_at"]))
	if len(m) != 5 || m["admin"] != "" || m["reason"] != "" || m["started_at"] != "" || m["target"] != user || err != nil || at.After(time.Now()) {
		t.Errorf("%s: impersonation = %v, want an ended one of %s", where, imp, user)
	}
}

// TestSessionImpersonationHeaderWithoutRecord (Plan 11 Task 1, M5): the
// header or an impersonation token with no running record (ended, stopped,
// switched off) still reads as impersonating: an ended impersonation, no
// fresh_auth, and the VPN session's fresh_auth.why "impersonating".
func TestSessionImpersonationHeaderWithoutRecord(t *testing.T) {
	e := newImpEnv(t)
	out := e.start(t, e.people, "root", "alice")
	mustDo(t, e.hub, "root", "POST", "/api/directory/users/alice/impersonation/stop", ``, 204)
	// Both listeners have a fresh-auth client to (not) offer.
	for _, l := range []string{hub.ListenerHub, hub.ListenerPeople} {
		e.s.Hub.SetFreshAuth(l, &confirmFA{base: "https://people.example.org/signin"})
	}
	e.s.Hub.SetFreshAuthReadyForTest(true)
	for name, h := range map[string]map[string]string{
		"old id":       {ImpersonationHeader: out.ID},
		"empty header": {ImpersonationHeader: ""},
		"act token":    {"X-Forwarded-Access-Token": testJWT(`{"act":{"sub":"root"}}`)},
		"pc_imp token": {"X-Forwarded-Access-Token": testJWT(`{"pc_imp":"x"}`)},
	} {
		for listener, srv := range map[string]*httptest.Server{"hub": e.hub, "people": e.people} {
			where := listener + " " + name
			v, _ := getSession(t, srv, "alice", h)
			checkEndedImpersonation(t, where, "alice", v["impersonation"])
			if v["fresh_auth"] != nil {
				t.Errorf("%s: fresh_auth = %v", where, v["fresh_auth"])
			}
		}
		r, b := doH(t, e.people, "alice", "GET", "/vpn/api/session", "", h)
		var v map[string]any
		if err := json.Unmarshal([]byte(b), &v); r.StatusCode != 200 || err != nil {
			t.Fatalf("%s: vpn session = %d %s", name, r.StatusCode, b)
		}
		checkEndedImpersonation(t, "vpn "+name, "alice", v["impersonation"])
		if fa, _ := v["fresh_auth"].(map[string]any); fa["available"] != false || fa["why"] != "impersonating" {
			t.Errorf("vpn %s: fresh_auth = %v", name, v["fresh_auth"])
		}
	}
}

// allPerms is what an administrator holds (perms(c)): the five, sorted.
var allPerms = []any{"edit_details", "invite", "remove", "sign_in_help", "ssh_access"}

// sessionRolesOf is v's roles, checked to be exactly {admin, perms}.
func sessionRolesOf(t *testing.T, who string, v map[string]any) (bool, []any) {
	t.Helper()
	roles, ok := v["roles"].(map[string]any)
	if !ok || len(roles) != 2 {
		t.Fatalf("%s: roles = %#v, want {admin, perms}", who, v["roles"])
	}
	admin, aok := roles["admin"].(bool)
	perms, pok := roles["perms"].([]any)
	if !aok || !pok {
		t.Fatalf("%s: roles = %#v (perms must be an array, never null)", who, roles)
	}
	return admin, perms
}

// TestSessionRoles (Plan 9.0 Task 1): roles is the caller's own
// GET /api/directory/me admin and perms (the people nav's hint; every
// route still checks): none, all five through a permission group, an
// administrator's five; the Hub listener is admins only (the five); with
// no Directory, none.
func TestSessionRoles(t *testing.T) {
	e := newImpEnv(t)
	// dana gets helpers, the group every delegated permission names
	// (sign_in_help moves off hr: bob holds none).
	e.ll.AddGroup("helpers")
	e.ll.AddMember("helpers", "dana")
	for _, p := range allPerms {
		mustDo(t, e.hub, "root", "PUT", "/api/directory/permissions/"+p.(string), `{"group":"helpers"}`, 200)
	}
	for _, c := range []struct {
		srv   *httptest.Server
		who   string
		admin bool
		perms []any
	}{
		{e.people, "bob", false, []any{}},
		{e.people, "alice", false, []any{}},
		{e.people, "dana", false, allPerms},
		{e.people, "ann", true, allPerms},
		{e.hub, "root", true, allPerms},
	} {
		v, raw := getSession(t, c.srv, c.who, nil)
		checkSessionKeys(t, v)
		checkNoSecrets(t, raw)
		admin, perms := sessionRolesOf(t, c.who, v)
		if admin != c.admin || fmt.Sprint(perms) != fmt.Sprint(c.perms) {
			t.Errorf("%s: roles = {%v %v}, want {%v %v}", c.who, admin, perms, c.admin, c.perms)
		}
		if c.srv == e.people {
			// The same facts as GET /api/directory/me's.
			var me struct {
				Admin bool  `json:"admin"`
				Perms []any `json:"perms"`
			}
			if err := json.Unmarshal([]byte(mustDo(t, e.people, c.who, "GET", "/api/directory/me", "", 200)), &me); err != nil {
				t.Fatal(err)
			}
			if me.Admin != admin || fmt.Sprint(me.Perms) != fmt.Sprint(perms) || v["is_admin"] != admin {
				t.Errorf("%s: roles {%v %v} differ from /api/directory/me %+v (is_admin %v)", c.who, admin, perms, me, v["is_admin"])
			}
		}
	}
	// No Directory: the people listener's roles are none.
	s := &Server{Hub: e.s.Hub}
	req := httptest.NewRequest("GET", "/api/session", nil)
	req.Header.Set("X-Forwarded-User", "dana")
	req = req.WithContext(context.WithValue(req.Context(), peopleKey{}, true))
	w := httptest.NewRecorder()
	s.handleSession(w, req)
	var v map[string]any
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &v) != nil {
		t.Fatalf("no directory: %d %s", w.Code, w.Body.String())
	}
	if admin, perms := sessionRolesOf(t, "no directory", v); admin || len(perms) != 0 || v["is_admin"] != false {
		t.Errorf("no directory: roles = %v", v["roles"])
	}
}

// TestSessionImpersonationReason (Plan 9.0 Task 1): the impersonated
// browser's session carries the reason the administrator gave, byte for
// byte (the UI draws it as text), and no fresh-auth client (no fresh
// sign-in starts while signed in as someone else); without the
// impersonation fresh_auth is there as before.
func TestSessionImpersonationReason(t *testing.T) {
	e := newImpEnv(t)
	const reason = `checking <i>his</i> calendar sync`
	r, b := doH(t, e.people, "root", "POST", "/api/directory/users/bob/impersonation",
		`{"reason":"checking <i>his</i> calendar sync","code":"c","code_verifier":"v","nonce":"n"}`,
		map[string]string{"X-Forwarded-Access-Token": testJWT(`{"sid":"sid-root"}`)})
	if r.StatusCode != 200 {
		t.Fatalf("start = %d %s", r.StatusCode, b)
	}
	var out hub.StartedImpersonation
	if err := json.Unmarshal([]byte(b), &out); err != nil {
		t.Fatal(err)
	}
	v, raw := getSession(t, e.people, "bob", map[string]string{ImpersonationHeader: out.ID})
	checkSessionKeys(t, v)
	checkNoSecrets(t, raw)
	imp, _ := v["impersonation"].(map[string]any)
	if imp["reason"] != reason || imp["admin"] != "root" || imp["target"] != "bob" {
		t.Errorf("impersonation = %#v, want the reason %q", v["impersonation"], reason)
	}
	if fa, ok := v["fresh_auth"]; !ok || fa != nil {
		t.Errorf("impersonating: fresh_auth = %#v, want null", v["fresh_auth"])
	}
	// bob's own session (no impersonation header): fresh_auth as before.
	v, _ = getSession(t, e.people, "bob", nil)
	if v["impersonation"] != nil {
		t.Errorf("own session: impersonation = %v", v["impersonation"])
	}
	if fa, _ := v["fresh_auth"].(map[string]any); len(fa) != 3 {
		t.Errorf("own session: fresh_auth = %#v", v["fresh_auth"])
	}
}

// TestSessionNextUI: /api/session is registered with HUB_UI=next too
// (never one of nextUIPages).
func TestSessionNextUI(t *testing.T) {
	if nextUIPages["GET /api/session"] {
		t.Fatal("/api/session is skipped with NextUI")
	}
	s := &Server{NextUI: true}
	for name, m := range map[string]*recordingMux{"hub": s.hubMux(), "people": s.peopleMux()} {
		found := false
		for _, p := range m.patterns {
			found = found || p == "GET /api/session"
		}
		if !found {
			t.Errorf("%s listener (NextUI) lacks GET /api/session", name)
		}
	}
}

// TestOldPagesTemplateData: index.html and people.html render
// byte-identically to their template executed with the data they got
// before /api/session (the literal maps below).
func TestOldPagesTemplateData(t *testing.T) {
	e := newImpEnv(t)
	e.s.PortalName, e.s.HubURL, e.s.PeopleURL = "Acme", "http://127.0.0.1:1/", "http://127.0.0.1:2/"
	for _, user := range []string{"root", "admin"} {
		var want bytes.Buffer
		if err := e.s.index.Execute(&want, map[string]interface{}{"Domain": "example.org", "PeopleURL": "http://127.0.0.1:2/",
			"HubURL": "http://127.0.0.1:1/", "PortalName": "Acme", "User": user, "BootstrapAdmin": user == "admin"}); err != nil {
			t.Fatal(err)
		}
		if _, b := doAs(t, e.hub, user, "GET", "/", ""); b != want.String() {
			t.Errorf("index.html as %s differs from the old template data", user)
		}
	}
	var want bytes.Buffer
	if err := e.s.people.Execute(&want, map[string]any{"Domain": "example.org", "HubURL": "http://127.0.0.1:1/", "PeopleURL": "http://127.0.0.1:2/"}); err != nil {
		t.Fatal(err)
	}
	if _, b := doAs(t, e.people, "bob", "GET", "/", ""); b != want.String() {
		t.Error("people.html differs from the old template data")
	}
}

// fatalTB records a Fatalf (and stops the calling goroutine, as
// testing.T does).
type fatalTB struct {
	testing.TB
	fatal string
}

func (f *fatalTB) Helper()                           {}
func (f *fatalTB) Errorf(format string, args ...any) {}
func (f *fatalTB) Fatalf(format string, args ...any) {
	f.fatal = fmt.Sprintf(format, args...)
	runtime.Goexit()
}

// TestCheckNoSecretsRejectsNonJSON: checkNoSecrets fails on a body that
// isn't JSON (else it walks nothing and passes vacuously).
func TestCheckNoSecretsRejectsNonJSON(t *testing.T) {
	for _, raw := range []string{"<html>sign in</html>", ""} {
		f := &fatalTB{TB: t}
		done := make(chan struct{})
		go func() { defer close(done); checkNoSecrets(f, raw) }()
		<-done
		if !strings.HasPrefix(f.fatal, "session is not JSON: ") {
			t.Errorf("checkNoSecrets(%q): fatal = %q, want a not-JSON failure", raw, f.fatal)
		}
	}
}
