package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/portcullis/hub/internal/confirm"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/signin"
)

// Plan 8 Task 1: the confirmation as JSON (GET /api/me/confirmations/{id},
// contract §15.6 "The page", §5.1), decided_at, the typed_mismatch kind
// and the new UI's /confirm/{id} redirect. The JSON tests are the twins
// of confirm_test.go's page tests, case for case.

// confirmJSONView is confirmationJSON as the client reads it.
type confirmJSONView struct {
	ID           string     `json:"id"`
	State        string     `json:"state"`
	Tool         string     `json:"tool"`
	Target       string     `json:"target"`
	Resource     string     `json:"resource"`
	Client       string     `json:"client"`
	Consequences []string   `json:"consequences"`
	Arguments    string     `json:"arguments"`
	Typed        string     `json:"typed"`
	Created      time.Time  `json:"created"`
	Expires      time.Time  `json:"expires"`
	DecidedAt    *time.Time `json:"decided_at"`
	FreshAuth    *struct {
		AuthorizeURL string `json:"authorize_url"`
		ClientID     string `json:"client_id"`
		RedirectURI  string `json:"redirect_uri"`
		PcMethod     string `json:"pc_method"`
		Refusal      string `json:"refusal"`
	} `json:"fresh_auth"`
}

// getConfirmJSON is GET /api/me/confirmations/<id> as user on srv, decoded
// on 200.
func getConfirmJSON(t *testing.T, srv *httptest.Server, user, id string) (*http.Response, string, *confirmJSONView) {
	t.Helper()
	r, b := doAs(t, srv, user, "GET", "/api/me/confirmations/"+id, "")
	if r.StatusCode != 200 {
		return r, b, nil
	}
	var v confirmJSONView
	dec := json.NewDecoder(strings.NewReader(b))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		t.Fatalf("decode %s: %v", b, err)
	}
	return r, b, &v
}

// TestConfirmJSON: TestConfirmPage and TestHubListenerConfirmRoutes as
// JSON — bob, a malformed id, the other listener and no user → 404, 404,
// 404, 401; alice on people → 200 no-store with the Hub-rendered view
// (the arguments unclipped, the typed check the label, the people
// verifier's redirect URI), any id spelling; the Hub's admin
// confirmation with the Hub's redirect URI; a declined one shows its
// state and decided_at.
func TestConfirmJSON(t *testing.T) {
	e := newConfirmEnv(t)
	args := `{"name":"<script>alert(1)</script>","note":"` + strings.Repeat("x", 3000) + `"}`
	id := e.create(t, "alice", "delete_repo", args)
	for _, c := range []struct {
		srv  *httptest.Server
		user string
		id   string
		want int
	}{
		{e.ppl, "bob", id, 404},
		{e.ppl, "alice", "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GG", 404},
		{e.ppl, "alice", "nope", 404},
		{e.hub, "alice", id, 404},
		{e.ppl, "", id, 401},
	} {
		if r, b, _ := getConfirmJSON(t, c.srv, c.user, c.id); r.StatusCode != c.want || strings.Contains(b, "delete_repo") {
			t.Errorf("%s GET as %q = %d %s, want %d", c.srv.URL, c.user, r.StatusCode, b, c.want)
		}
	}
	// The handler itself: no user → 401.
	w := httptest.NewRecorder()
	rq := httptest.NewRequest("GET", "/api/me/confirmations/"+id, nil)
	rq.SetPathValue("id", id)
	e.s.handleConfirmJSON(w, rq)
	if w.Code != 401 || w.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("handler without X-Forwarded-User = %d, Cache-Control %q", w.Code, w.Header().Get("Cache-Control"))
	}
	for _, spelled := range []string{id, strings.ToLower(id), strings.ReplaceAll(id, "-", "")} {
		r, b, v := getConfirmJSON(t, e.ppl, "Alice", spelled)
		if v == nil || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") || r.Header.Get("Cache-Control") != "no-store" ||
			r.Header.Get("Referrer-Policy") != "no-referrer" {
			t.Fatalf("alice GET %s = %d %v %s", spelled, r.StatusCode, r.Header, b)
		}
		// The page's three texts: the target and the two consequences.
		if v.ID != id || v.State != "pending" || v.Tool != "delete_repo" || v.Target != "Tokens on AI App (aiapp.example.org)" ||
			v.Resource != "https://aiapp.example.org/mcp" || v.Client != "portcullis-ai-claude" ||
			v.Arguments != args || v.Typed != "AI App" || v.DecidedAt != nil || strings.Contains(b, "decided_at") ||
			!v.Expires.Equal(v.Created.Add(confirm.TTL)) {
			t.Errorf("alice view = %s", clipMessage(b, 600))
		}
		want := []string{"Runs delete_repo once on AI App (aiapp.example.org) as you", "AI App asks you to confirm every call of delete_repo."}
		if len(v.Consequences) != len(want) {
			t.Errorf("consequences = %q", v.Consequences)
		}
		for i, w := range want {
			if i < len(v.Consequences) && !strings.HasPrefix(v.Consequences[i], w) {
				t.Errorf("consequence %d = %q, want %q…", i, v.Consequences[i], w)
			}
		}
		if fa := v.FreshAuth; fa == nil || fa.RedirectURI != "https://people.example.org/" || fa.ClientID != "portcullis-fresh-auth" ||
			fa.AuthorizeURL != "https://auth.example.org/realms/portcullis/protocol/openid-connect/auth" {
			t.Errorf("fresh_auth = %+v", v.FreshAuth)
		}
		if strings.Contains(b, "<script>") {
			t.Error("an argument is in the body as raw markup")
		}
	}
	// The Hub listener's admin confirmation, with the Hub's verifier.
	hargs := `{"id":"grafana"}`
	hc, err := e.s.Hub.CreateConfirmation(directory.Actor{User: "root", Via: directory.ViaAI, Client: "portcullis-ai-claude"}, confirm.Request{
		User: "root", Client: "portcullis-ai-claude", Resource: "https://hub.example.org/mcp", Tool: "delete_instance", ArgsSHA256: sha(hargs),
		ArgsPreview: hargs, Listener: confirm.ListenerHub, Typed: "grafana", Label: "instance grafana",
		Consequences: []string{"Takes a backup, then permanently removes its containers"}})
	if err != nil {
		t.Fatal(err)
	}
	if r, _, _ := getConfirmJSON(t, e.ppl, "root", hc.ID); r.StatusCode != 404 {
		t.Errorf("admin confirmation on people = %d", r.StatusCode)
	}
	if _, b, v := getConfirmJSON(t, e.hub, "root", hc.ID); v == nil || v.FreshAuth == nil || v.FreshAuth.RedirectURI != "https://hub.example.org/" ||
		v.Typed != "grafana" || len(v.Consequences) != 1 || v.Consequences[0] != "Takes a backup, then permanently removes its containers" {
		t.Errorf("hub view = %s", b)
	}
	// Decided: the state and when.
	before := time.Now().Add(-time.Second)
	doAs(t, e.ppl, "alice", "POST", "/api/me/confirmations/"+id, `{"decision":"decline"}`)
	if _, b, v := getConfirmJSON(t, e.ppl, "alice", id); v == nil || v.State != "declined" || v.DecidedAt == nil ||
		v.DecidedAt.Before(before) || v.DecidedAt.After(time.Now().Add(time.Second)) {
		t.Errorf("declined view = %s", b)
	}
}

// TestConfirmJSONShowsInvisibleCharacters: the twin of
// TestConfirmPageShowsInvisibleCharacters — no invisible character
// reaches the body raw; the escapes are shown as text.
func TestConfirmJSONShowsInvisibleCharacters(t *testing.T) {
	e := newConfirmEnv(t)
	const rlo, zwj, lri = "\u202e", "\u200d", "\u2066"
	hidden := []string{rlo, zwj, lri, "\u200b", "\ufeff", "\u00a0"}
	noneRaw := func(where, body string) {
		t.Helper()
		for _, h := range hidden {
			if strings.Contains(body, h) {
				t.Errorf("%s: raw %U in the body", where, []rune(h)[0])
			}
		}
	}
	args := `{"name":"repo` + rlo + `1-txt.exe` + zwj + `"}`
	id := e.create(t, "alice", "delete_repo", args)
	_, b, v := getConfirmJSON(t, e.ppl, "alice", id)
	if v == nil {
		t.Fatalf("companion = %s", b)
	}
	noneRaw("companion", b)
	if !strings.Contains(v.Arguments, `\u202E`) || !strings.Contains(v.Arguments, `\u200D`) {
		t.Errorf("companion arguments don't show the escapes: %q", v.Arguments)
	}
	hargs := `{"command":"echo ok #` + rlo + `mr- fr- mr","id":"grafana"}`
	hc, err := e.s.Hub.CreateConfirmation(directory.Actor{User: "root", Via: directory.ViaAI, Client: "portcullis-ai-claude"}, confirm.Request{
		User: "root", Client: "portcullis-ai-claude", Resource: "https://hub.example.org/mcp", Tool: "exec", ArgsSHA256: sha(hargs),
		ArgsPreview: hargs, Listener: confirm.ListenerHub, Typed: "grafana", Label: "instance graf" + zwj + "ana",
		Consequences: []string{"Runs echo ok #" + rlo + "mr- fr- mr in grafana" + lri + "."}})
	if err != nil {
		t.Fatal(err)
	}
	_, b, v = getConfirmJSON(t, e.hub, "root", hc.ID)
	if v == nil {
		t.Fatalf("hub = %s", b)
	}
	noneRaw("hub", b)
	if len(v.Consequences) != 1 || v.Consequences[0] != `Runs echo ok #\u202Emr- fr- mr in grafana\u2066.` || v.Target != `instance graf\u200Dana` {
		t.Errorf("hub view doesn't show the escapes: %s", b)
	}
}

// TestConfirmJSONFollowsGoverningTemplate: fresh_auth carries the
// governing template's pc_method and refusal, as the page's data-pc-method
// and data-refusal do (TestConfirmationPagePcMethod): a companion under
// password-and-code asks for the code; once the inventory knows alice
// has only a key, the refusal instead.
func TestConfirmJSONFollowsGoverningTemplate(t *testing.T) {
	e := newConfirmEnv(t)
	ctx := context.Background()
	root := directory.Human("root")
	h := e.s.Hub
	for _, m := range []signin.Method{signin.Password, signin.TOTP} {
		if _, err := h.SetMethod(ctx, m, true, root); err != nil {
			t.Fatalf("switching %s on: %v", m, err)
		}
	}
	if _, err := h.SetTemplateEnabled(ctx, "password-and-code", true, root); err != nil {
		t.Fatal(err)
	}
	if _, err := h.SetDefaultTemplate(ctx, "password-and-code", root); err != nil {
		t.Fatal(err)
	}
	id := e.create(t, "alice", "delete_repo", `{"name":"repo"}`)
	if _, b, v := getConfirmJSON(t, e.ppl, "alice", id); v == nil || v.FreshAuth == nil || v.FreshAuth.PcMethod != "totp" || v.FreshAuth.Refusal != "" {
		t.Errorf("password-and-code, alice unknown: %s", b)
	}
	h.SetSignInSources(hub.SignInSources{Passkeys: func(context.Context) (map[string][]keycloak.PasskeyCredential, error) {
		return map[string][]keycloak.PasskeyCredential{"alice": {{ID: "k", Type: string(signin.SecurityKey)}}}, nil
	}})
	h.MarkInventoryStale()
	if _, b, v := getConfirmJSON(t, e.ppl, "alice", id); v == nil || v.FreshAuth == nil || v.FreshAuth.PcMethod != "" ||
		v.FreshAuth.Refusal != "This needs a stronger sign-in: you don't have a method it accepts yet." {
		t.Errorf("password-and-code, alice with a key only: %s", b)
	}
}

// TestConfirmTypedMismatchKind: a wrong typed check is 409 with its text
// unchanged and X-Portcullis-Error-Kind: typed_mismatch.
func TestConfirmTypedMismatchKind(t *testing.T) {
	e := newConfirmEnv(t)
	id := e.create(t, "alice", "delete_repo", `{"name":"repo"}`)
	r, b := doAs(t, e.ppl, "alice", "POST", "/api/me/confirmations/"+id, decision("approve", "wrong", "good-code"))
	if r.StatusCode != 409 || strings.TrimSpace(b) != "type AI App to confirm" || r.Header.Get(ErrorKindHeader) != hub.KindTypedMismatch ||
		hub.KindTypedMismatch != "typed_mismatch" {
		t.Errorf("wrong typed = %d %q kind %q", r.StatusCode, b, r.Header.Get(ErrorKindHeader))
	}
	// Other refusals keep no kind (a decided one is {state}).
	doAs(t, e.ppl, "alice", "POST", "/api/me/confirmations/"+id, `{"decision":"decline"}`)
	if r, _ := doAs(t, e.ppl, "alice", "POST", "/api/me/confirmations/"+id, decision("approve", "AI App", "good-code")); r.StatusCode != 409 || r.Header.Get(ErrorKindHeader) != "" {
		t.Errorf("decided = %d kind %q", r.StatusCode, r.Header.Get(ErrorKindHeader))
	}
}

// noRedirect is GET path as user on srv without following redirects.
func noRedirect(t *testing.T, srv *httptest.Server, user, path string) (*http.Response, string) {
	t.Helper()
	req, _ := http.NewRequest("GET", srv.URL+path, nil)
	req.Header.Set(ProxySecretHeader, testSecret)
	if user != "" {
		req.Header.Set("X-Forwarded-User", user)
	}
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp, string(b)
}

// confirmPayloads are the export's RSC payload files of the confirm page
// (what the export writes under confirm/).
var confirmPayloads = []string{"index.txt", "__next._tree.txt", "__next.confirm.__PAGE__.txt"}

// TestNextUIConfirmRedirect: with NextUI, GET /confirm/{id} on both
// listeners is a 303 to the export's /confirm/?id=<id> (no-store; no
// user needed); a malformed id is the JSON 404; the confirm page's own
// payload files under /confirm/ are still the export's; the JSON read is
// on both listeners and in the people allowlist.
func TestNextUIConfirmRedirect(t *testing.T) {
	s, _, _ := newDirFixture(t, nil)
	s.NextUI = true
	fsys := nextUIDist()
	f := func(v string) *fstest.MapFile { return &fstest.MapFile{Data: []byte(v)} }
	for _, app := range []string{"hub", "people"} {
		fsys["dist/"+app+"/confirm/index.html"] = f("<html>confirm " + app + "</html>")
		for _, payload := range confirmPayloads {
			fsys["dist/"+app+"/confirm/"+payload] = f(payload + " " + app)
		}
	}
	fsys["dist/hub/csp.json"] = f(`{"index.html":[],"404.html":[],"confirm/index.html":[]}`)
	fsys["dist/people/csp.json"] = f(`{"index.html":[],"404.html":[],"impersonation/stop/index.html":[],"confirm/index.html":[]}`)
	s.uiFS = fsys
	h, err := s.Handler()
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.PeopleHandler()
	if err != nil {
		t.Fatal(err)
	}
	hubSrv, pplSrv := httptest.NewServer(h), httptest.NewServer(p)
	t.Cleanup(hubSrv.Close)
	t.Cleanup(pplSrv.Close)
	for name, srv := range map[string]*httptest.Server{"hub": hubSrv, "people": pplSrv} {
		for _, user := range []string{"alice", ""} {
			r, _ := noRedirect(t, srv, user, "/confirm/7Q2M-KDWX")
			if r.StatusCode != http.StatusSeeOther || r.Header.Get("Location") != "/confirm/?id=7Q2M-KDWX" || r.Header.Get("Cache-Control") != "no-store" {
				t.Errorf("%s as %q: GET /confirm/7Q2M-KDWX = %d Location %q Cache-Control %q", name, user, r.StatusCode, r.Header.Get("Location"), r.Header.Get("Cache-Control"))
			}
		}
		for _, bad := range []string{"/confirm/%3Cscript%3E", "/confirm/" + strings.Repeat("A", 65), "/confirm/a.b"} {
			r, b := noRedirect(t, srv, "alice", bad)
			if r.StatusCode != 404 || !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") || strings.TrimSpace(b) != `{"error":"not found"}` {
				t.Errorf("%s: GET %s = %d %q %s", name, bad, r.StatusCode, r.Header.Get("Content-Type"), b)
			}
		}
		// The export's confirm page and its payload.
		if r, b := noRedirect(t, srv, "alice", "/confirm/?id=7Q2M-KDWX"); r.StatusCode != 200 || b != "<html>confirm "+name+"</html>" {
			t.Errorf("%s: the export's page = %d %q", name, r.StatusCode, b)
		}
		for _, payload := range confirmPayloads {
			if r, b := noRedirect(t, srv, "alice", "/confirm/"+payload); r.StatusCode != 200 || b != payload+" "+name || r.Header.Get("Cache-Control") != "no-store" {
				t.Errorf("%s: the export's payload %s = %d %q %v", name, payload, r.StatusCode, b, r.Header)
			}
		}
	}
	// Both listeners register the redirect and the JSON read once.
	for name, pats := range map[string][]string{"hub": s.hubMux().patterns, "people": s.peopleMux().patterns} {
		n := map[string]int{}
		for _, p := range pats {
			n[p]++
		}
		for _, p := range []string{"GET /confirm/{id}", "GET /api/me/confirmations/{id}", "POST /api/me/confirmations/{id}"} {
			if n[p] != 1 {
				t.Errorf("%s registers %q %d times", name, p, n[p])
			}
		}
	}
	found := false
	for _, p := range peopleAppRoutes {
		found = found || p == "GET /api/me/confirmations/{id}"
	}
	if !found {
		t.Error("the people allowlist lacks GET /api/me/confirmations/{id}")
	}
	// Without NextUI the old page is unchanged (TestConfirmPage), and the
	// JSON read is there too.
	old, _, _ := newDirFixture(t, nil)
	n := 0
	for _, p := range old.peopleMux().patterns {
		if p == "GET /api/me/confirmations/{id}" {
			n++
		}
	}
	if n != 1 {
		t.Errorf("old UI people registers the JSON read %d times", n)
	}
}
