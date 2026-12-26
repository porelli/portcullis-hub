package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	dockerrt "github.com/portcullis/hub/internal/runtime/docker"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/state"
)

// runningEngine is the fake engine with grafana's web container running
// (exec needs one).
type runningEngine struct{ *fakeEngine }

// Exec exits 3 for a command containing "exit3".
func (e runningEngine) Exec(ctx context.Context, id string, cmd []string, d time.Duration) (*docker.ExecResult, error) {
	if strings.Contains(strings.Join(cmd, " "), "exit3") {
		return &docker.ExecResult{Output: []byte("ok\n"), ExitCode: 3}, nil
	}
	return e.fakeEngine.Exec(ctx, id, cmd, d)
}

func (e runningEngine) ListContainers(ctx context.Context, f docker.Filters) ([]docker.Container, error) {
	out, err := e.fakeEngine.ListContainers(ctx, f)
	c := docker.Container{ID: "c-grafana-web", Names: []string{"/portcullis-grafana-web-1"}, State: "running",
		Labels: map[string]string{docker.LabelProject: "portcullis-grafana", docker.LabelService: "web", docker.LabelNumber: "1"}}
	if matchLabels(c.Labels, f) {
		out = append(out, c)
	}
	return out, err
}

// localTemplateRepo makes a git repository with one commit and maps
// https://git.example.invalid/tmpl.git to it for every git the Hub runs.
func localTemplateRepo(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not installed")
	}
	repo := filepath.Join(t.TempDir(), "tmpl")
	os.MkdirAll(repo, 0755)
	os.WriteFile(filepath.Join(repo, "README.md"), []byte("templates\n"), 0644)
	for _, args := range [][]string{
		{"init", "-q", "-b", "main"},
		{"add", "."},
		{"-c", "user.name=t", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init"},
	} {
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	const url = "https://git.example.invalid/tmpl.git"
	t.Setenv("GIT_CONFIG_COUNT", "2")
	t.Setenv("GIT_CONFIG_KEY_0", "url."+repo+".insteadOf")
	t.Setenv("GIT_CONFIG_VALUE_0", url)
	t.Setenv("GIT_CONFIG_KEY_1", "protocol.file.allow")
	t.Setenv("GIT_CONFIG_VALUE_1", "always")
	return url
}

// TestUnauditedMutationsNowAudited (Task 7c, ruling G57): enable,
// disable, restart, exec, env save, drift resolve, source add / remove /
// sync and the default policy write one audit entry each — the action,
// the target, the result the answer stands for (2xx ok, 4xx refused,
// 5xx error) and the actor with via / client. The exec detail is the
// service name only (never the command or its output), env saves name
// the variables (never values), a source URL's credentials never reach
// the log.
func TestUnauditedMutationsNowAudited(t *testing.T) {
	url := localTemplateRepo(t)
	e := newInstEnvWith(t, t.TempDir(), nil, func(f *fakeEngine) dockerrt.Engine { return runningEngine{f} })
	handler, err := e.s.Handler()
	if err != nil {
		t.Fatal(err)
	}
	ai := directory.Actor{User: "root", Via: directory.ViaAI, Client: "portcullis-ai-claude-code"}
	call := func(a directory.Actor, method, path, body string) int {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set(ProxySecretHeader, testSecret)
		req.Header.Set("X-Forwarded-User", a.User)
		if a.Via != "" {
			req = withMCPIdentity(req, a)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec.Code
	}
	resultOf := func(code int) string {
		switch {
		case code < 300:
			return "ok"
		case code < 500:
			return "refused"
		}
		return "error"
	}

	const secretCmd = "echo cmd-SECRET-42"
	const secretVal = "env-SECRET-value-42"
	const urlToken = "ghp_URLTOKEN42"
	steps := []struct {
		name                 string
		actor                directory.Actor
		method, path, body   string
		code                 int // expected HTTP status
		action, target, want string
	}{
		// Enable, restart and disable run in the background (202, §11.7):
		// audited by the Hub with the outcome, once the operation ended.
		{"enable", ai, "POST", "/api/templates/enable", `{"id":"grafana"}`, 202, "instance.enable", "grafana", ""},
		{"enable unknown (human)", directory.Human("root"), "POST", "/api/templates/enable", `{"id":"missing"}`, 404, "instance.enable", "missing", ""},
		{"enable invalid id", ai, "POST", "/api/templates/enable", `{"id":"Bad_ID"}`, 400, "instance.enable", "Bad_ID", ""},
		{"restart", ai, "POST", "/api/templates/restart/grafana", `{}`, 202, "instance.restart", "grafana", ""},
		{"restart unknown", ai, "POST", "/api/templates/restart/nosuch", `{}`, 404, "instance.restart", "nosuch", ""},
		{"exec", ai, "POST", "/api/templates/exec/grafana", `{"service":"web","command":"` + secretCmd + `"}`, 200, "instance.exec", "grafana", "service=web exit=0"},
		{"exec non-zero exit", ai, "POST", "/api/templates/exec/grafana", `{"service":"web","command":"` + secretCmd + ` exit3"}`, 200, "instance.exec", "grafana", "service=web exit=3"},
		{"exec bad service", ai, "POST", "/api/templates/exec/grafana", `{"service":"db","command":"` + secretCmd + `"}`, 400, "instance.exec", "grafana", "service=db"},
		{"drift resolve", ai, "POST", "/api/drift/resolve", `{"id":"grafana","action":"apply"}`, 200, "drift.resolve", "grafana", "apply"},
		{"drift resolve bogus", ai, "POST", "/api/drift/resolve", `{"id":"grafana","action":"bogus"}`, 400, "drift.resolve", "grafana", "bogus"},
		{"disable", ai, "POST", "/api/templates/disable", `{"id":"grafana"}`, 202, "instance.disable", "grafana", ""},
		{"disable again", ai, "POST", "/api/templates/disable", `{"id":"grafana"}`, 400, "instance.disable", "grafana", ""},
		// Env overrides (§11.9) of the disabled instance: audited by the
		// Hub, never with the value.
		{"env override", ai, "PUT", "/api/instances/grafana/env/MY_VAR", `{"value":"` + secretVal + `"}`, 200, "settings.env", "grafana/MY_VAR", "added"},
		{"env override Hub-set", ai, "PUT", "/api/instances/grafana/env/PORTCULLIS_DOMAIN", `{"value":"` + secretVal + `"}`, 400, "settings.env", "grafana/PORTCULLIS_DOMAIN", "refused"},
		{"env reset", ai, "DELETE", "/api/instances/grafana/env/MY_VAR", ``, 200, "settings.env", "grafana/MY_VAR", "reset"},
		{"source add", ai, "POST", "/api/sources/add", `{"name":"extra","url":"` + url + `"}`, 200, "source.add", "extra", url},
		{"source add bad url", ai, "POST", "/api/sources/add", `{"name":"other","url":"file:///etc"}`, 400, "source.add", "other", ""},
		{"source add with credentials", ai, "POST", "/api/sources/add", `{"name":"tok","url":"https://` + urlToken + `@git.example.invalid/x.git"}`, 400, "source.add", "tok", "https://git.example.invalid/x.git"},
		{"source sync", ai, "POST", "/api/sources/sync", ``, 200, "source.sync", "sources", ""},
		{"source remove", ai, "POST", "/api/sources/remove", `{"name":"extra"}`, 200, "source.remove", "extra", ""},
		{"source remove unknown", ai, "POST", "/api/sources/remove", `{"name":"extra"}`, 400, "source.remove", "extra", ""},
		{"sign-in template", ai, "PUT", "/api/instances/grafana/settings", `{"sign_in_template":"strong"}`, 200, "settings.change", "grafana/sign_in_template", "scope=sign_in_template: default -> strong"},
		{"sign-in template refused", ai, "PUT", "/api/instances/grafana/settings", `{"sign_in_template":"basic"}`, 409, "settings.change", "grafana/sign_in_template", ""},
		// Signing in as someone else (sign-in part 3, D44): the switch.
		{"impersonation off", ai, "PUT", "/api/signin/impersonation", `{"allowed":false}`, 200, "signin.impersonation", "impersonation", "off"},
		{"impersonation on", directory.Human("root"), "PUT", "/api/signin/impersonation", `{"allowed":true}`, 200, "signin.impersonation", "impersonation", "on"},
	}
	for _, s := range steps {
		before := len(readAudit(t, e.audit))
		code := call(s.actor, s.method, s.path, s.body)
		if code != s.code {
			t.Errorf("%s: HTTP %d, want %d", s.name, code, s.code)
		}
		if code == http.StatusAccepted {
			waitIdle(t, e.s.Hub, s.target)
			if r := e.s.Hub.LastOp(s.target); r == nil || !r.OK {
				t.Errorf("%s: the operation failed: %+v", s.name, r)
			}
		}
		var mine []directory.AuditEntry
		for _, a := range readAudit(t, e.audit)[before:] {
			if a.Action == s.action {
				mine = append(mine, a)
			}
		}
		if len(mine) != 1 {
			t.Errorf("%s: %s entries = %+v, want exactly one", s.name, s.action, mine)
			continue
		}
		a := mine[0]
		if a.Target != s.target || a.Result != resultOf(code) {
			t.Errorf("%s: entry target=%q result=%q, want %q %q (%+v)", s.name, a.Target, a.Result, s.target, resultOf(code), a)
		}
		if a.Actor != s.actor.User || a.Via != s.actor.Via || a.Client != s.actor.Client {
			t.Errorf("%s: actor=%q via=%q client=%q, want %+v", s.name, a.Actor, a.Via, a.Client, s.actor)
		}
		if s.want != "" && a.Detail != s.want {
			t.Errorf("%s: detail = %q, want %q", s.name, a.Detail, s.want)
		}
		if a.Result != "ok" && a.Error == "" {
			t.Errorf("%s: a %s entry without its error", s.name, a.Result)
		}
	}
	raw, _ := os.ReadFile(e.audit)
	for _, secret := range []string{secretCmd, "cmd-SECRET", secretVal, urlToken, "ok\\n"} {
		if strings.Contains(string(raw), secret) {
			t.Errorf("the audit log holds %q:\n%s", secret, raw)
		}
	}
}

// A sign-in template pick saved unchanged changes nothing and writes no
// entry.
func TestSignInTemplateUnchangedNotAudited(t *testing.T) {
	e := newInstEnv(t)
	body := `{"sign_in_template":"strong"}`
	mustDo(t, e.hub, "root", http.MethodPut, "/api/instances/grafana/settings", body, 200)
	n := len(e.auditActions(t, "settings.change"))
	mustDo(t, e.hub, "root", http.MethodPut, "/api/instances/grafana/settings", body, 200)
	if got := e.auditActions(t, "settings.change"); len(got) != n {
		t.Errorf("unchanged save audited: %q", got)
	}
}

const cloudManifest = `name: Cloud
category: productivity
ai: {unsupported: "test fixture"}
auth:
  method: forward-auth
  group_access: true
  access_group: users_cloud
  public_access:
    enabled_by_default: true
    description: Public share links
    token_pattern: '^[A-Za-z0-9-]{1,32}$'
    paths:
      - prefix: "/s/{token}"
        description: Share page
`

const cloudCompose = "services:\n  cloud:\n    image: nc\n    labels:\n" +
	"      traefik.http.routers.cloud.rule: Host(`${PORTCULLIS_HOST_CLOUD:-cloud.portcullis.local}`)\n" +
	"      traefik.http.services.cloud.loadbalancer.server.port: \"80\"\n"

// TestRefusedPublicTokenNotInAuditFile (security review): a settings
// save refused over its public tokens answers the admin the Hub's
// message, but audit.jsonl holds no form of any token — raw, quoted or a
// share URL's segment.
func TestRefusedPublicTokenNotInAuditFile(t *testing.T) {
	e := newInstEnvWith(t, t.TempDir(), map[string][2]string{"cloud": {cloudManifest, cloudCompose}}, nil)
	if e.s.Hub.Template("cloud") == nil {
		t.Fatal("cloud template not loaded")
	}
	for _, in := range []string{`raw tok!SECRET1`, `tok"SECRET2`, "https://cloud.example.org/s/seg!SECRET3", "https://other.example.org/x/SECRET4"} {
		body, _ := json.Marshal(map[string]any{"public_mode": "listed", "public_tokens": []string{in}})
		code, b := e.do(t, "root", "PUT", "/api/instances/cloud/settings", string(body))
		if code != 400 {
			t.Fatalf("%q: %d %s, want 400", in, code, b)
		}
		// R31: nor the answer (JSON error, field): it names the line.
		var got struct{ Error, Field, Code string }
		if err := json.Unmarshal([]byte(b), &got); err != nil || got.Field != "public_access" || !strings.Contains(got.Error, "line 1") || strings.Contains(b, "SECRET") {
			t.Errorf("%q: answer %s (%v)", in, b, err)
		}
	}
	raw, _ := os.ReadFile(e.audit)
	if strings.Contains(string(raw), "SECRET") {
		t.Errorf("a token form in audit.jsonl:\n%s", raw)
	}
	if !strings.Contains(string(raw), "public token refused (400)") {
		t.Errorf("no fixed refusal in audit.jsonl:\n%s", raw)
	}
}

// TestRefusedPublicTokenSignInAudit (fix round 2, S2): a save that
// changes the sign-in mode and carries public tokens, refused, writes
// the fixed text into the app.sign_in entry too — never a token. No
// template can have both native_login (custom only) and public_access
// (forward-auth / header-auth / native-oidc only: Discover refuses
// "auth.public_access needs auth.method …"), so the fixture is plex
// (custom, native_login): its public tokens are refused ("declares no
// public exceptions") and the sign-in entry must still carry the
// fixed text.
func TestRefusedPublicTokenSignInAudit(t *testing.T) {
	e := newSetEnv(t)
	for _, in := range []string{`raw tok!SECRET1`, `tok"SECRET2`, "https://plex.example.org/s/seg!SECRET3"} {
		body, _ := json.Marshal(map[string]any{"sign_in": "native", "public_mode": "listed", "public_tokens": []string{in}})
		if code, b := e.do(t, "root", "PUT", "/api/instances/plex/settings", string(body)); code != 400 {
			t.Fatalf("%q: %d %s, want 400", in, code, b)
		}
	}
	var signIn int
	for _, a := range readAudit(t, e.audit) {
		if strings.Contains(a.Detail+a.Error, "SECRET") {
			t.Errorf("a token form in the audit: %+v", a)
		}
		if a.Action == "app.sign_in" {
			signIn++
			if a.Result != "refused" || a.Error != "public token refused (400)" || a.Target != "plex" {
				t.Errorf("app.sign_in = %+v, want refused with the fixed error", a)
			}
		}
	}
	if signIn != 3 {
		t.Errorf("app.sign_in entries = %d, want 3", signIn)
	}
}

// TestSourceURLDetail (fix round 2, S1): a source URL in the audit is
// scheme://host[:port]/path — no user info, query or fragment (they
// may carry a token); through the API, none reaches audit.jsonl.
func TestSourceURLDetail(t *testing.T) {
	for in, want := range map[string]string{
		"https://user:pass@git.example.org:8443/org/repo.git?access_token=T1&token=T2#token=T3": "https://git.example.org:8443/org/repo.git",
		"https://git.example.org/org/repo.git?x=1&token=T2":                                     "https://git.example.org/org/repo.git",
		"https://git.example.org/org/repo.git#token=T3":                                         "https://git.example.org/org/repo.git",
		"ssh://git@git.example.org/org/repo.git":                                                "ssh://git.example.org/org/repo.git",
		// Never derived from text that isn't a URL with scheme and host.
		"git@github.com:org/repo.git":                     "(scp-style source)",
		"user:pass@host:repo.git":                         "(scp-style source)",
		"tok3n@github.com:org/repo.git?token=T4#token=T5": "(scp-style source)",
		"garbage pass:word stuff":                         "(invalid URL)",
		"https:///no-host/path?token=T6":                  "(invalid URL)",
		"https://%zz":                                     "(invalid URL)",
	} {
		if got := sourceURLDetail(in); got != want {
			t.Errorf("sourceURLDetail(%q) = %q, want %q", in, got, want)
		}
	}

	e := newInstEnv(t)
	for _, u := range []string{
		"https://user:pass@git.example.invalid/x.git",
		"https://git.example.invalid/x.git?access_token=SECRETQ1",
		"https://git.example.invalid/x.git?a=1&token=SECRETQ2",
		"https://git.example.invalid/x.git#token=SECRETQ3",
		"user:SECRETQ4@git.example.invalid:repo.git",
	} {
		body, _ := json.Marshal(map[string]string{"name": "tok", "url": u})
		e.do(t, "root", "POST", "/api/sources/add", string(body))
	}
	raw, _ := os.ReadFile(e.audit)
	for _, bad := range []string{"SECRETQ", "access_token", "token=", "user:pass", "pass@"} {
		if strings.Contains(string(raw), bad) {
			t.Errorf("audit.jsonl holds %q:\n%s", bad, raw)
		}
	}
	if n := strings.Count(string(raw), `"action":"source.add"`); n != 5 {
		t.Errorf("source.add entries = %d, want 5:\n%s", n, raw)
	}
}

// TestSourcesReadHasNoSecret (Plan 7g Review Focus 1): a source stored
// with a credential reads as its cleaned URL and a credentials flag; no
// byte of the user, the token, the query or the checkout path is in the
// answer.
func TestSourcesReadHasNoSecret(t *testing.T) {
	root := t.TempDir()
	repos := filepath.Join(root, "data", "repos")
	e := newInstEnvOpts(t, root, instEnvOpts{seed: func(st *state.AppState) {
		st.Sources = append(st.Sources, state.Source{Name: "my-templates", URL: "https://bob:ghp_x1@git.example.org/me/t.git?private_token=y#z", Path: filepath.Join(repos, "my-templates")})
	}})
	code, body := e.do(t, "root", "GET", "/api/sources", "")
	if code != 200 {
		t.Fatalf("GET /api/sources = %d %s", code, body)
	}
	for _, bad := range []string{"bob", "ghp_x1", "private_token", `"path"`, repos, root} {
		if strings.Contains(body, bad) {
			t.Errorf("GET /api/sources holds %q: %s", bad, body)
		}
	}
	var got []hub.SourceView
	if err := json.Unmarshal([]byte(body), &got); err != nil {
		t.Fatal(err)
	}
	var mine *hub.SourceView
	for i := range got {
		if got[i].Name == "my-templates" {
			mine = &got[i]
		}
	}
	if mine == nil || mine.URL != "https://git.example.org/me/t.git" || !mine.Credentials || mine.Default || mine.Apps == nil {
		t.Errorf("my-templates = %+v (all: %s)", mine, body)
	}
}

// TestSourcesViewRedactsURL: GET /api/sources never shows a source URL's
// credential, query or fragment, whatever state.yaml holds; and an
// add's refusal never echoes them.
func TestSourcesViewRedactsURL(t *testing.T) {
	const marker = "srcAPIMARKER51d0"
	e := newInstEnvOpts(t, t.TempDir(), instEnvOpts{seed: func(st *state.AppState) {
		st.Sources = append(st.Sources, state.Source{Name: "old", URL: "https://u:" + marker + "@git.example.invalid/x.git?t=" + marker + "#" + marker})
	}})
	code, body := e.do(t, "root", "GET", "/api/sources", "")
	if code != 200 || strings.Contains(body, marker) || !strings.Contains(body, `"url":"https://git.example.invalid/x.git"`) {
		t.Errorf("GET /api/sources = %d %s", code, body)
	}
	for _, u := range []string{
		"http://u:" + marker + "@git.example.invalid/x.git",
		"https://git.example.invalid/x.git?t=" + marker,
		"ssh://git:" + marker + "@git.example.invalid/x.git",
	} {
		b, _ := json.Marshal(map[string]string{"name": "tok", "url": u})
		code, body := e.do(t, "root", "POST", "/api/sources/add", string(b))
		if code != 400 || strings.Contains(body, marker) {
			t.Errorf("add %q = %d %s", u, code, body)
		}
	}
	raw, _ := os.ReadFile(e.audit)
	if strings.Contains(string(raw), marker) {
		t.Errorf("audit.jsonl holds the marker:\n%s", raw)
	}
}
