package hub

import (
	"encoding/json"
	"net/http"
	"net/http/cgi"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// Credentialed template sources (sourcecreds.go): the credential never
// reaches git's argv, a log, an error, state.yaml, the clone's
// .git/config, the sync status or the API view.

const (
	srcUserMarker  = "srcUSERMARKER7f3a"
	srcPassMarker  = "srcPASSMARKER9c1e"
	srcWrongMarker = "srcWRONGMARKER2b8d"
)

var srcMarkers = []string{srcUserMarker, srcPassMarker, srcWrongMarker, "MARKER"}

// privateGitServer serves a bare repo holding grafana over https (real
// git http-backend), only to srcUserMarker:srcPassMarker. It returns
// the server's host, and the upstream work tree (commit + push to move
// it on).
func privateGitServer(t *testing.T) (host, work string) {
	t.Helper()
	gitPath, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git not installed")
	}
	execPath, err := exec.Command(gitPath, "--exec-path").Output()
	if err != nil {
		t.Skip("git --exec-path failed")
	}
	if _, err := os.Stat(filepath.Join(strings.TrimSpace(string(execPath)), "git-http-backend")); err != nil {
		t.Skip("git http-backend not installed")
	}
	root := t.TempDir()
	work = filepath.Join(root, "work")
	srv := filepath.Join(root, "srv")
	writeFile(t, filepath.Join(work, "grafana", "manifest.yaml"), grafanaManifest)
	writeFile(t, filepath.Join(work, "grafana", "compose.yml"), grafanaCompose)
	git(t, work, "init", "-q", "-b", "main")
	git(t, work, "add", ".")
	git(t, work, "commit", "-qm", "one")
	os.MkdirAll(srv, 0o755)
	git(t, root, "clone", "-q", "--bare", "--", work, filepath.Join(srv, "tpl.git"))
	git(t, work, "remote", "add", "origin", filepath.Join(srv, "tpl.git"))
	backend := &cgi.Handler{Path: gitPath, Args: []string{"http-backend"}, Env: []string{"GIT_PROJECT_ROOT=" + srv, "GIT_HTTP_EXPORT_ALL=1"}}
	ts := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if u, p, ok := r.BasicAuth(); !ok || u != srcUserMarker || p != srcPassMarker {
			w.Header().Set("WWW-Authenticate", `Basic realm="t"`)
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		backend.ServeHTTP(w, r)
	}))
	t.Cleanup(ts.Close)
	// The Hub's git trusts the test server; no user or system config.
	t.Setenv("GIT_SSL_NO_VERIFY", "true")
	t.Setenv("GIT_CONFIG_GLOBAL", "/dev/null")
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	return strings.TrimPrefix(ts.URL, "https://"), work
}

// captureGit records every git command's argv.
func captureGit(t *testing.T) func() [][]string {
	var mu sync.Mutex
	var argv [][]string
	gitCmdHook = func(c *exec.Cmd) {
		mu.Lock()
		argv = append(argv, append([]string(nil), c.Args...))
		mu.Unlock()
	}
	t.Cleanup(func() { gitCmdHook = nil })
	return func() [][]string {
		mu.Lock()
		defer mu.Unlock()
		return append([][]string(nil), argv...)
	}
}

func assertNoMarker(t *testing.T, where, text string) {
	t.Helper()
	for _, m := range srcMarkers {
		if strings.Contains(text, m) {
			t.Errorf("%s carries the secret marker %q:\n%s", where, m, text)
		}
	}
}

func newSourceHub(t *testing.T) (*Hub, string) {
	t.Helper()
	root := t.TempDir()
	project, data := filepath.Join(root, "project"), filepath.Join(root, "data")
	writeFile(t, filepath.Join(project, ".env"), "CORE_VAR=x\n")
	h, err := newTestHub(Config{ProjectDir: project, DataDir: data, Domain: "example.org"}, newFakeRunner(), &fakeEngine{logs: map[string]string{}}, &fakeIdP{})
	if err != nil {
		t.Fatal(err)
	}
	h.Init()
	t.Cleanup(h.Wait)
	return h, data
}

// TestCredentialedSourceNeverLeaks: a private https source with a
// credential in its URL clones and syncs through the credential helper;
// the credential is in its 0600 file only.
func TestCredentialedSourceNeverLeaks(t *testing.T) {
	host, work := privateGitServer(t)
	h, data := newSourceHub(t)
	argv := captureGit(t)
	logs := captureLog(t)
	var errs []string

	clean := "https://" + host + "/tpl.git"
	withCred := "https://" + srcUserMarker + ":" + srcPassMarker + "@" + host + "/tpl.git"
	if err := h.AddSource("priv", withCred); err != nil {
		t.Fatalf("AddSource: %v", err)
	}
	if h.Template("grafana") == nil {
		t.Fatal("grafana not in the catalog after the add")
	}
	// A wrong credential fails, without echoing it.
	wrong := "https://" + srcUserMarker + ":" + srcWrongMarker + "@" + host + "/tpl.git"
	if err := h.AddSource("wrong", wrong); err == nil {
		t.Error("AddSource with a wrong credential succeeded")
	} else {
		errs = append(errs, err.Error())
	}
	if _, err := os.Stat(filepath.Join(data, "repos", "wrong")); !os.IsNotExist(err) {
		t.Errorf("the failed clone was left behind: %v", err)
	}
	if _, err := os.Stat(h.sourceCredPath("wrong")); !os.IsNotExist(err) {
		t.Errorf("a failed add stored its credential: %v", err)
	}

	// The sync pulls with the stored credential.
	writeFile(t, filepath.Join(work, "grafana", "README"), "next\n")
	git(t, work, "add", ".")
	git(t, work, "commit", "-qm", "two")
	want := git(t, work, "rev-parse", "HEAD")
	git(t, work, "push", "-q", "origin", "main")
	if err := h.SyncSources(); err != nil {
		t.Fatalf("SyncSources: %v", err)
	}
	if got := git(t, filepath.Join(data, "repos", "priv"), "rev-parse", "HEAD"); got != want {
		t.Errorf("clone at %s after the sync, want %s", got, want)
	}

	// The credential's file: 0600 in a 0700 directory, the only place
	// it is.
	fi, err := os.Stat(h.sourceCredPath("priv"))
	if err != nil || fi.Mode().Perm() != 0o600 {
		t.Fatalf("credential file %v %v", fi, err)
	}
	if di, err := os.Stat(filepath.Dir(h.sourceCredPath("priv"))); err != nil || di.Mode().Perm() != 0o700 {
		t.Errorf("credential directory %v %v", di, err)
	}
	var c sourceCredential
	if b, _ := os.ReadFile(h.sourceCredPath("priv")); json.Unmarshal(b, &c) != nil || c.Username != srcUserMarker || c.Password != srcPassMarker {
		t.Errorf("stored credential = %+v", c)
	}

	srcs := h.Sources()
	if len(srcs) != 1 || srcs[0].URL != clean {
		t.Errorf("Sources() = %+v, want the URL %s", srcs, clean)
	}
	for _, a := range argv() {
		assertNoMarker(t, "git argv", strings.Join(a, " "))
	}
	if len(argv()) == 0 {
		t.Error("no git command recorded")
	}
	assertNoMarker(t, "the log", logs.String())
	assertNoMarker(t, "errors", strings.Join(errs, "\n"))
	for _, f := range []string{filepath.Join(data, "state.yaml"), filepath.Join(data, "repos", "priv", ".git", "config"), h.sourceSyncPath()} {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		assertNoMarker(t, f, string(b))
	}
	b, _ := json.Marshal(srcs)
	assertNoMarker(t, "Sources()", string(b))
	b, _ = json.Marshal(h.SourceSync())
	assertNoMarker(t, "the sync status", string(b))

	// Removing the source removes its credential.
	if err := h.RemoveSource("priv"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(h.sourceCredPath("priv")); !os.IsNotExist(err) {
		t.Errorf("credential kept after the removal: %v", err)
	}
}

// TestSourceURLRefusals: URLs whose secret can't be kept off the wire
// or the clone are refused with fixed text, before any git runs.
func TestSourceURLRefusals(t *testing.T) {
	h, _ := newSourceHub(t)
	argv := captureGit(t)
	logs := captureLog(t)
	for _, u := range []string{
		"http://" + srcUserMarker + ":" + srcPassMarker + "@git.example.invalid/x.git",
		"http://" + srcPassMarker + "@git.example.invalid/x.git",
		"ssh://git:" + srcPassMarker + "@git.example.invalid/x.git",
		"https://git.example.invalid/x.git?access_token=" + srcPassMarker,
		"https://git.example.invalid/x.git#" + srcPassMarker,
		"https://git.example.invalid/x.git?",
		"https://" + srcUserMarker + ":" + url.PathEscape("a\n"+srcPassMarker) + "@git.example.invalid/x.git",
		"ftp://" + srcUserMarker + ":" + srcPassMarker + "@git.example.invalid/x.git",
	} {
		err := h.AddSource("tok", u)
		if err == nil {
			t.Errorf("AddSource(%q) accepted", u)
			continue
		}
		assertNoMarker(t, "the refusal", err.Error())
	}
	if a := argv(); len(a) != 0 {
		t.Errorf("a refusal ran git: %v", a)
	}
	assertNoMarker(t, "the log", logs.String())
	if len(h.Sources()) != 0 {
		t.Errorf("sources = %+v", h.Sources())
	}
}

func TestSplitAndRedactSourceURL(t *testing.T) {
	for in, want := range map[string]string{
		"https://git.example.org/o/r.git":         "https://git.example.org/o/r.git",
		"https://tok@git.example.org/o/r.git":     "https://git.example.org/o/r.git",
		"https://u:p%40ss@git.example.org:8443/r": "https://git.example.org:8443/r",
		"ssh://git@git.example.org/o/r.git":       "ssh://git@git.example.org/o/r.git",
		"git@github.com:o/r.git":                  "git@github.com:o/r.git",
		"http://git.example.org/o/r.git":          "http://git.example.org/o/r.git",
	} {
		got, _, err := splitSourceURL(in)
		if err != nil || got != want {
			t.Errorf("splitSourceURL(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, c, _ := splitSourceURL("https://u:p%40ss@h.example/r"); c == nil || c.Username != "u" || c.Password != "p@ss" {
		t.Errorf("credential = %+v", c)
	}
	if _, c, _ := splitSourceURL("https://tok@h.example/r"); c == nil || c.Username != "tok" || c.Password != "" {
		t.Errorf("token credential = %+v", c)
	}
	for in, want := range map[string]string{
		"https://u:" + srcPassMarker + "@h.example/r?t=" + srcPassMarker + "#" + srcPassMarker: "https://h.example/r",
		"http://" + srcPassMarker + "@h.example/r":                                             "http://h.example/r",
		"ssh://git:" + srcPassMarker + "@h.example/r":                                          "ssh://git@h.example/r",
		"git@github.com:o/r.git":                                                               "git@github.com:o/r.git",
		"not a url " + srcPassMarker:                                                           "(invalid URL)",
	} {
		if got := RedactSourceURL(in); got != want {
			t.Errorf("RedactSourceURL(%q) = %q, want %q", in, got, want)
		}
	}
	env := strings.Join(sourceGitEnv("https://h.example/r", &sourceCredential{Username: "u", Password: srcPassMarker}), "\n")
	if !strings.Contains(env, "GIT_CONFIG_KEY_1=credential.https://h.example.helper") || !strings.Contains(env, gitCredPassEnv+"="+srcPassMarker) {
		t.Errorf("env = %s", env)
	}
	if sourceGitEnv("https://h.example/r", nil) != nil {
		t.Error("an env without a credential")
	}
}
