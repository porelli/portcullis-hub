package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	k8sruntime "k8s.io/apimachinery/pkg/runtime"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/runtime/kube"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/fidomds"
	"github.com/portcullis/hub/internal/hub"
)

// The spec: a corrupt directory.yaml refuses to start; a missing one is
// an empty directory.
func TestOpenDirectoryStore(t *testing.T) {
	dir := t.TempDir()
	if st, err := openDirectoryStore(dir); err != nil || st.Path != filepath.Join(dir, "directory.yaml") {
		t.Fatalf("missing file: %v %v", st, err)
	}
	for name, body := range map[string]string{
		"corrupt":         "version: 1\nfields: [\n",
		"unknown version": "version: 99\n",
		"unknown key":     "version: 1\nbogus: true\n",
		"bad rule":        "version: 1\ngroups:\n  g:\n    rule: 'city ='\n",
	} {
		if err := os.WriteFile(filepath.Join(dir, "directory.yaml"), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := openDirectoryStore(dir); err == nil || !strings.Contains(err.Error(), "directory.yaml") {
			t.Errorf("%s: err = %v, want a refusal naming directory.yaml", name, err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "directory.yaml"), []byte("version: 1\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := openDirectoryStore(dir); err != nil {
		t.Errorf("valid file: %v", err)
	}
}

// TestFolderfixDispatch runs the test binary as `hub folderfix …` with no
// Hub environment: the fixer answers, not the Hub's start-up checks.
func TestFolderfixDispatch(t *testing.T) {
	if args := os.Getenv("HUB_TEST_MAIN_ARGS"); args != "" {
		os.Args = append([]string{"hub"}, strings.Split(args, "\x1f")...)
		main()
		return
	}
	run := func(args ...string) (int, string, string) {
		cmd := exec.Command(os.Args[0], "-test.run=^TestFolderfixDispatch$")
		cmd.Env = []string{"HUB_TEST_MAIN_ARGS=" + strings.Join(args, "\x1f"), "PATH=" + os.Getenv("PATH")}
		var out, errb bytes.Buffer
		cmd.Stdout, cmd.Stderr = &out, &errb
		err := cmd.Run()
		var ee *exec.ExitError
		if err != nil && !errors.As(err, &ee) {
			t.Fatal(err)
		}
		return cmd.ProcessState.ExitCode(), out.String(), errb.String()
	}
	code, _, errOut := run("folderfix", "bogus")
	if code != 1 || strings.Contains(errOut, "HUB_PROXY_SECRET") || !strings.Contains(errOut, "folderfix:") {
		t.Fatalf("bad mode: exit %d stderr %q", code, errOut)
	}
	code, out, errOut := run("folderfix", "scan", "--root="+t.TempDir())
	line := strings.SplitN(out, "\n", 2)[0]
	var r struct{ Mode string }
	if code != 0 || json.Unmarshal([]byte(line), &r) != nil || r.Mode != "scan" {
		t.Fatalf("scan: exit %d out %q stderr %q", code, out, errOut)
	}
}

// HUB_FIXER_IMAGE is honoured only with HUB_DEV=1 (ruling 37): an
// env-selected root-capable image is otherwise refused at start.
func TestFixerImageFromEnv(t *testing.T) {
	pinned := "ghcr.io/porelli/portcullis-hub:dev@sha256:" + strings.Repeat("a", 64)
	for _, c := range []struct {
		img, dev string
		want     string
		ok       bool
	}{
		{"", "", "", true},
		{"", "1", "", true},
		{pinned, "1", pinned, true},
		{pinned, "", "", false},
		{pinned, "true", "", false},
		{pinned, "0", "", false},
	} {
		got, err := fixerImageFromEnv(func(k string) string {
			return map[string]string{"HUB_FIXER_IMAGE": c.img, "HUB_DEV": c.dev}[k]
		})
		if (err == nil) != c.ok || got != c.want {
			t.Errorf("image %q dev %q: %q, %v", c.img, c.dev, got, err)
		}
	}
}

// TestHubUIEnvIgnored: the Next.js UI is the only UI (Plan 11), so HUB_UI
// is never read: unset, "next" or anything else, with HUB_DEV unset, the
// start goes past every check before HUB_CLIENT_CERT_TTL's (left unset
// here, so the start stops there, before any service is dialled) and
// never names HUB_UI. No shim or warning (no back-compat until a release).
func TestHubUIEnvIgnored(t *testing.T) {
	if os.Getenv("HUB_TEST_HUB_UI_START") == "1" {
		os.Args = []string{"hub"}
		main()
		return
	}
	dir := t.TempDir()
	for _, ui := range []string{"", "next", "bogus"} {
		cmd := exec.Command(os.Args[0], "-test.run=^TestHubUIEnvIgnored$")
		cmd.Env = []string{
			"HUB_TEST_HUB_UI_START=1",
			"PATH=" + os.Getenv("PATH"),
			"HUB_PROXY_SECRET=" + strings.Repeat("p", 48),
			"HUB_CLI_PROXY_SECRET=" + strings.Repeat("c", 48),
			"HUB_MCP_GATE_SECRET_FILE=" + filepath.Join(dir, "no-mcp-secret"),
			"HUB_LINK_DOC_DIR=" + filepath.Join(dir, "no-link-doc"),
			"PROJECT_DIR=" + dir,
			"HUB_UI=" + ui,
		}
		var errb bytes.Buffer
		cmd.Stdout, cmd.Stderr = io.Discard, &errb
		err := cmd.Run()
		var ee *exec.ExitError
		if err != nil && !errors.As(err, &ee) {
			t.Fatal(err)
		}
		if out := errb.String(); strings.Contains(out, "HUB_UI") || !strings.Contains(out, "HUB_CLIENT_CERT_TTL is not set") {
			t.Errorf("HUB_UI=%q: exit %d, stderr %q; want the start to stop at HUB_CLIENT_CERT_TTL, never at HUB_UI", ui, cmd.ProcessState.ExitCode(), out)
		}
	}
	src, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(src), `"HUB_UI"`) {
		t.Error(`main.go still reads "HUB_UI"`)
	}
}

// TestExtraAuthenticatorsNeedDev: HUB_SIGNIN_EXTRA_AUTHENTICATORS without
// HUB_DEV=1 refuses the start; HUB_FIDO_MDS_URL defaults to FIDO's MDS3.
func TestExtraAuthenticatorsNeedDev(t *testing.T) {
	for _, c := range []struct {
		url, extra, dev string
		wantURL         string
		ok              bool
	}{
		{"", "", "", fidomds.DefaultURL, true},
		{"", "/x/extra.json", "1", fidomds.DefaultURL, true},
		{"", "/x/extra.json", "", "", false},
		{"", "/x/extra.json", "true", "", false},
		{"", "/x/extra.json", "0", "", false},
		{"http://mds.test:8080/blob", "", "", "http://mds.test:8080/blob", true},
		{"ftp://mds.test/", "", "", "", false},
		{"not a url", "", "", "", false},
		{"off", "", "", "", true},
	} {
		u, extra, err := signInMDSFromEnv(func(k string) string {
			return map[string]string{"HUB_FIDO_MDS_URL": c.url, "HUB_SIGNIN_EXTRA_AUTHENTICATORS": c.extra, "HUB_DEV": c.dev}[k]
		})
		if (err == nil) != c.ok || u != c.wantURL || (c.ok && extra != c.extra) {
			t.Errorf("url %q extra %q dev %q: %q %q %v", c.url, c.extra, c.dev, u, extra, err)
		}
	}
}

func TestFreshAuthFromEnv(t *testing.T) {
	get := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	fa, err := freshAuthFromEnv(get(nil), "example.org", "http://keycloak:8080")
	if err != nil {
		t.Fatal(err)
	}
	want := freshAuthSetup{
		Issuer:       "https://auth.example.org/realms/portcullis",
		TokenURL:     "http://keycloak:8080/realms/portcullis/protocol/openid-connect/token",
		JWKSURL:      "http://keycloak:8080/realms/portcullis/protocol/openid-connect/certs",
		AuthorizeURL: "https://auth.example.org/realms/portcullis/protocol/openid-connect/auth",
		AccountURL:   "https://auth.example.org/realms/portcullis/account/account-security/signing-in",
		RedirectURI:  "https://people.example.org/signin",
		WebOrigin:    "https://people.example.org",
		// The Hub listener's confirmation page (G11): its own verifier.
		HubRedirectURI: "https://hub.example.org/",
		HubWebOrigin:   "https://hub.example.org",
		// The VPN page (contract §8 per-host model, V8).
		VPNRedirectURI: "https://people.example.org/vpn/",
	}
	if fa != want {
		t.Errorf("default = %+v\nwant %+v", fa, want)
	}
	fa, err = freshAuthFromEnv(get(map[string]string{"HUB_KEYCLOAK_PUBLIC_URL": "https://login.example.net/"}), "example.org", "http://keycloak:8080/")
	if err != nil || fa.Issuer != "https://login.example.net/realms/portcullis" || fa.TokenURL != want.TokenURL {
		t.Errorf("set = %+v, %v", fa, err)
	}
	for _, bad := range []string{"http://auth.example.org", "https://auth.example.org/sub", "https://u:p@auth.example.org", "https://auth.example.org?x=1", "auth.example.org", "https://"} {
		if _, err := freshAuthFromEnv(get(map[string]string{"HUB_KEYCLOAK_PUBLIC_URL": bad}), "example.org", "http://keycloak:8080"); err == nil {
			t.Errorf("HUB_KEYCLOAK_PUBLIC_URL=%q accepted", bad)
		}
	}
}

// TestPeopleVerifierRedirect (sign-in part 2, D24): the people
// listener's verifier redirects to the Sign-in page, the Hub listener's
// to the Hub's "/"; EnsureFreshAuthClient gets the same two.
func TestPeopleVerifierRedirect(t *testing.T) {
	fa, err := freshAuthFromEnv(func(string) string { return "" }, "example.org", "http://keycloak:8080")
	if err != nil {
		t.Fatal(err)
	}
	cfgs := fa.verifierConfigs(http.DefaultClient, func() []string { return nil })
	if len(cfgs) != 3 || cfgs[hub.ListenerPeople].RedirectURI != "https://people.example.org/signin" || cfgs[hub.ListenerHub].RedirectURI != "https://hub.example.org/" ||
		cfgs[hub.ListenerPeopleVPN].RedirectURI != "https://people.example.org/vpn/" {
		t.Errorf("verifier configs = %+v", cfgs)
	}
	// The client: three redirect URIs, one web origin per host.
	if r, o := fa.redirectURIs(), fa.webOrigins(); strings.Join(r, " ") != "https://people.example.org/signin https://people.example.org/vpn/ https://hub.example.org/" ||
		strings.Join(o, " ") != "https://people.example.org https://hub.example.org" {
		t.Errorf("client URIs %v origins %v", r, o)
	}
	if fa.RedirectURI != "https://people.example.org/signin" || fa.HubRedirectURI != "https://hub.example.org/" {
		t.Errorf("client redirect URIs = %q, %q", fa.RedirectURI, fa.HubRedirectURI)
	}
}

type fakeDirHub struct{ syncs, checks, stale, vpn, ssh int }

func (f *fakeDirHub) TriggerVPNPublish() { f.vpn++ }
func (f *fakeDirHub) TriggerSSHCompile() { f.ssh++ }

func (f *fakeDirHub) TriggerDirectorySync()   { f.syncs++ }
func (f *fakeDirHub) TriggerCredentialCheck() { f.checks++ }
func (f *fakeDirHub) MarkInventoryStale()     { f.stale++ }

// Plan 3 Task 9: OnChange triggers the directory sync and the holder
// check; OnEvaluated (every evaluator run) the holder check only.
func TestWireDirectoryHooks(t *testing.T) {
	dir := &directory.Service{}
	h := &fakeDirHub{}
	wireDirectoryHooks(dir, h)
	if dir.OnChange == nil || dir.OnEvaluated == nil {
		t.Fatal("hooks not set")
	}
	dir.OnChange()
	if h.syncs != 1 || h.checks != 1 || h.stale != 1 || h.vpn != 1 || h.ssh != 1 {
		t.Errorf("OnChange: syncs %d checks %d stale %d vpn %d ssh %d", h.syncs, h.checks, h.stale, h.vpn, h.ssh)
	}
	dir.OnEvaluated()
	if h.syncs != 1 || h.checks != 2 || h.stale != 1 || h.ssh != 2 {
		t.Errorf("OnEvaluated: syncs %d checks %d ssh %d", h.syncs, h.checks, h.ssh)
	}
}

// TestMCPListenerFromEnv (contract §15.7): defaults :8890 and core's
// mount; a missing secret file = no listener (no error); under 32
// characters refuses the start without quoting the value.
func TestMCPListenerFromEnv(t *testing.T) {
	dir := t.TempDir()
	envOf := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	l, err := mcpListenerFromEnv(envOf(map[string]string{"HUB_MCP_GATE_SECRET_FILE": filepath.Join(dir, "missing")}))
	if err != nil || l.on || l.secret != "" || l.addr != ":8890" {
		t.Errorf("missing = %+v %v", l, err)
	}
	if l, _ := mcpListenerFromEnv(envOf(nil)); l.file != "/run/portcullis/mcp-gate/hub-secret" {
		t.Errorf("default file = %q", l.file)
	}
	short := filepath.Join(dir, "short")
	os.WriteFile(short, []byte(strings.Repeat("q", 31)+"\n"), 0o600)
	if _, err := mcpListenerFromEnv(envOf(map[string]string{"HUB_MCP_GATE_SECRET_FILE": short})); err == nil || strings.Contains(err.Error(), "qqqq") {
		t.Errorf("short = %v", err)
	}
	good := filepath.Join(dir, "good")
	os.WriteFile(good, []byte(strings.Repeat("q", 48)+"\n"), 0o600)
	l, err = mcpListenerFromEnv(envOf(map[string]string{"HUB_MCP_GATE_SECRET_FILE": good, "HUB_MCP_ADDR": ":9999"}))
	if err != nil || !l.on || l.secret != strings.Repeat("q", 48) || l.addr != ":9999" {
		t.Errorf("good = %v %v %q", l.on, err, l.addr)
	}
}

// TestHubRefusesBadClientCertTTL (contract §8.1 "Limits"): the ceiling of
// browser certificate lifetimes is HUB_CLIENT_CERT_TTL in whole days, in
// core's grammar (a bare number is seconds); unset, unparsable or under a
// day refuses the start.
func TestHubRefusesBadClientCertTTL(t *testing.T) {
	for _, v := range []string{"", "abc", "3600", "23h", "1439m", "0d", "1.5d", "-1d", "30 d", "720H", "99999999999999999999d"} {
		if _, err := clientCertTTLFromEnv(func(k string) string {
			if k == "HUB_CLIENT_CERT_TTL" {
				return v
			}
			return ""
		}); err == nil {
			t.Errorf("HUB_CLIENT_CERT_TTL %q accepted", v)
		}
	}
	for v, days := range map[string]int{"2592000": 30, "720h": 30, "30d": 30, "86400s": 1, "1d": 1, "2160h": 90, "43201m": 30} {
		d, err := clientCertTTLFromEnv(func(k string) string {
			if k == "HUB_CLIENT_CERT_TTL" {
				return v
			}
			return ""
		})
		if err != nil || int(d/(24*time.Hour)) != days {
			t.Errorf("HUB_CLIENT_CERT_TTL %q = %v, %v; want %d days", v, d, err, days)
		}
	}
}

// TestMaxMinutes (D36): unset is 30, "2" is 2; "0", "31", "x", "-1",
// " 5" and "05x" refuse the start.
func TestMaxMinutes(t *testing.T) {
	for v, want := range map[string]int{"": 30, "2": 2, "30": 30, "1": 1} {
		got, err := impersonationMaxMinutesFromEnv(func(k string) string {
			if k == "HUB_IMPERSONATION_MAX_MINUTES" {
				return v
			}
			return ""
		})
		if err != nil || got != want {
			t.Errorf("%q = %d, %v; want %d", v, got, err, want)
		}
	}
	for _, v := range []string{"0", "31", "x", "-1", " 5", "05x", "999999999999999999999"} {
		if _, err := impersonationMaxMinutesFromEnv(func(string) string { return v }); err == nil {
			t.Errorf("%q accepted", v)
		}
	}
}

// TestRuntimeFromEnv: HUB_CONTAINER_RUNTIME is required, docker or podman
// (contract §6, P0: no default).
func TestRuntimeFromEnv(t *testing.T) {
	for v, want := range map[string]runtime.Kind{"docker": runtime.KindDocker, "podman": runtime.KindPodman, "kubernetes": runtime.KindKubernetes} {
		got, err := runtimeFromEnv(func(k string) string { return map[string]string{"HUB_CONTAINER_RUNTIME": v}[k] })
		if err != nil || got != want {
			t.Errorf("%q: %q, %v", v, got, err)
		}
	}
	for _, v := range []string{"", "rkt", "Docker", "podman ", "Kubernetes", "k8s"} {
		if _, err := runtimeFromEnv(func(k string) string { return map[string]string{"HUB_CONTAINER_RUNTIME": v}[k] }); err == nil || !strings.Contains(err.Error(), "HUB_CONTAINER_RUNTIME") {
			t.Errorf("%q accepted or unnamed: %v", v, err)
		}
	}
}

// HUB_VPN_DOC_GID: default 10007; never the Hub's own 10001, never junk.
func TestVPNDocGIDFromEnv(t *testing.T) {
	envOf := func(v string) func(string) string { return func(string) string { return v } }
	if g, err := vpnDocGIDFromEnv(envOf("")); err != nil || g != 10007 {
		t.Fatalf("default %d %v", g, err)
	}
	if g, err := vpnDocGIDFromEnv(envOf("10020")); err != nil || g != 10020 {
		t.Fatalf("10020: %d %v", g, err)
	}
	for _, bad := range []string{"10001", "0", "-1", "65536", "x", "010007", " 10007"} {
		if _, err := vpnDocGIDFromEnv(envOf(bad)); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
}

// TestHubVPNSubcommand (contract §16): the public key comes on stdin and
// goes in the POST body (never argv), the config JSON goes to stdout; a
// missing socket exits 1 with "the Hub isn't running".
func TestHubVPNSubcommand(t *testing.T) {
	dir, err := os.MkdirTemp("", "hv")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	var stdout, stderr bytes.Buffer
	if code := vpnMain([]string{"host-info"}, strings.NewReader(""), &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "the Hub isn't running") {
		t.Fatalf("no socket: %d %q", code, stderr.String())
	}
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	var body string
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		got = append(got, r.Method+" "+r.URL.RequestURI())
		body = string(b)
		switch {
		case r.Method == "POST":
			w.WriteHeader(201)
			io.WriteString(w, `{"address":"10.213.0.2"}`)
		case strings.HasPrefix(r.URL.Path, "/host/vpn/devices/nope"):
			http.Error(w, "no such device", 404)
		default:
			io.WriteString(w, `[]`)
		}
	})}
	go srv.Serve(l)
	defer srv.Close()
	stdout.Reset()
	key := "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="
	if code := vpnMain([]string{"add-device", "--user", "alice", "--name", "laptop"}, strings.NewReader(key+"\n"), &stdout, &stderr, sock); code != 0 || stdout.String() != `{"address":"10.213.0.2"}` {
		t.Fatalf("add-device: %d %q %q", code, stdout.String(), stderr.String())
	}
	if !strings.Contains(body, `"public_key":"`+key+`"`) || !strings.Contains(body, `"user":"alice"`) {
		t.Fatalf("body %s", body)
	}
	stderr.Reset()
	if code := vpnMain([]string{"revoke", "nope"}, nil, &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "no such device") {
		t.Fatalf("revoke: %d %q", code, stderr.String())
	}
	vpnMain([]string{"devices", "--user", "bob"}, nil, &stdout, &stderr, sock)
	vpnMain([]string{"host-info"}, nil, &stdout, &stderr, sock)
	if strings.Join(got, "|") != "POST /host/vpn/devices|DELETE /host/vpn/devices/nope|GET /host/vpn/devices?user=bob|GET /host/vpn/info" {
		t.Fatalf("requests %v", got)
	}
	for _, bad := range [][]string{{}, {"add-device", "--user", "a"}, {"revoke"}, {"frob"}} {
		if code := vpnMain(bad, nil, &stdout, &stderr, sock); code != 2 {
			t.Errorf("%v: exit %d", bad, code)
		}
	}
}

// HUB_SELF_IMAGE: required under Kubernetes, pinned by digest.
func TestSelfImageFromEnv(t *testing.T) {
	img := "ghcr.io/porelli/portcullis-hub@sha256:" + strings.Repeat("a", 64)
	if got, err := selfImageFromEnv(func(string) string { return img }); err != nil || got != img {
		t.Errorf("%q %v", got, err)
	}
	for _, v := range []string{"", "ghcr.io/porelli/portcullis-hub:edge", "ghcr.io/porelli/portcullis-hub@sha256:abc"} {
		if _, err := selfImageFromEnv(func(string) string { return v }); err == nil {
			t.Errorf("%q accepted", v)
		}
	}
}

// TestLinkFromEnv: HUB_LINK_DOC_DIR / _GID / HUB_LINK_PROXY /
// HUB_RELAY_IMAGE defaults and refusals (contract §17.2).
func TestLinkFromEnv(t *testing.T) {
	envOf := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	never := func(string) bool { return false }
	always := func(string) bool { return true }
	dir, gid, proxy, relay, err := linkFromEnv(envOf(nil), never, 10007)
	if err != nil || dir != "/link-doc" || gid != 10009 || proxy != "172.31.254.83:3128" || relay != "" {
		t.Fatalf("defaults %q %d %q %q %v", dir, gid, proxy, relay, err)
	}
	// The link_doc directory exists: the relay image is required.
	if _, _, _, _, err := linkFromEnv(envOf(nil), always, 10007); err == nil || !strings.Contains(err.Error(), "HUB_RELAY_IMAGE") {
		t.Errorf("no relay image: %v", err)
	}
	for _, img := range []string{"ghcr.io/porelli/portcullis-relay:edge", "ghcr.io/porelli/portcullis-relay@sha256:" + strings.Repeat("a", 64)} {
		if _, _, _, r, err := linkFromEnv(envOf(map[string]string{"HUB_RELAY_IMAGE": img}), always, 10007); err != nil || r != img {
			t.Errorf("%s: %v", img, err)
		}
	}
	for k, v := range map[string]string{
		"HUB_LINK_DOC_GID": "10001", "HUB_RELAY_IMAGE": "ghcr.io/porelli/portcullis-relay:latest",
	} {
		if _, _, _, _, err := linkFromEnv(envOf(map[string]string{k: v}), always, 10007); err == nil {
			t.Errorf("%s=%s accepted", k, v)
		}
	}
	for k, v := range map[string]string{
		"HUB_LINK_DOC_GID": "0", "HUB_LINK_PROXY": "proxy:3128", "HUB_LINK_DOC_DIR": "link-doc",
	} {
		if _, _, _, _, err := linkFromEnv(envOf(map[string]string{k: v}), never, 10007); err == nil {
			t.Errorf("%s=%s accepted", k, v)
		}
	}
	// Review B-I2: an unclean dir; the VPN doc's group.
	if _, _, _, _, err := linkFromEnv(envOf(map[string]string{"HUB_LINK_DOC_DIR": "/link-doc/../x"}), never, 10007); err == nil {
		t.Error("an unclean HUB_LINK_DOC_DIR accepted")
	}
	if _, _, _, _, err := linkFromEnv(envOf(map[string]string{"HUB_LINK_DOC_GID": "10007"}), never, 10007); err == nil {
		t.Error("the VPN doc's gid accepted")
	}
	for _, bad := range []string{"65536", "x", "010009"} {
		if _, _, _, _, err := linkFromEnv(envOf(map[string]string{"HUB_LINK_DOC_GID": bad}), never, 10007); err == nil {
			t.Errorf("gid %s accepted", bad)
		}
	}
	for _, bad := range []string{"[::1]:3128", "172.31.254.83", "172.31.254.83:0"} {
		if _, _, _, _, err := linkFromEnv(envOf(map[string]string{"HUB_LINK_PROXY": bad}), never, 10007); err == nil {
			t.Errorf("proxy %s accepted", bad)
		}
	}
}

// TestHubMailSubcommand (contract §19.10): `hub mail drain` POSTs
// /host/mail/drain, `hub mail domains` GETs /host/mail/domains, the
// answer on stdout; usage 2; no socket 1.
func TestHubMailSubcommand(t *testing.T) {
	dir, err := os.MkdirTemp("", "hm")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	var stdout, stderr bytes.Buffer
	if code := mailMain([]string{"domains"}, nil, &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "the Hub isn't running") {
		t.Fatalf("no socket: %d %q", code, stderr.String())
	}
	for _, bad := range [][]string{nil, {"nope"}, {"drain", "x"}} {
		if code := mailMain(bad, nil, &stdout, &stderr, sock); code != 2 {
			t.Errorf("%v: %d", bad, code)
		}
	}
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.Method+" "+r.URL.Path)
		w.Write([]byte(`[{"name":"example.org","state":"draining"}]`))
	})}
	go srv.Serve(l)
	defer srv.Close()
	stdout.Reset()
	if code := mailMain([]string{"drain"}, nil, &stdout, &stderr, sock); code != 0 || !strings.Contains(stdout.String(), "draining") {
		t.Fatalf("drain: %d %q %q", code, stdout.String(), stderr.String())
	}
	if code := mailMain([]string{"domains"}, nil, &stdout, &stderr, sock); code != 0 {
		t.Fatalf("domains: %d", code)
	}
	if strings.Join(got, ",") != "POST /host/mail/drain,GET /host/mail/domains" {
		t.Fatalf("requests %v", got)
	}
}

// TestHubMailCLIExitCodes (contract §19.10, core interface items 2 and
// H6): a body is one JSON object on stdin (else 2); a 2xx prints the JSON
// and exits 0, a refusal 1 with the text on stderr; install answers the
// op at once and `op` reads {instance, op_id}.
func TestHubMailCLIExitCodes(t *testing.T) {
	dir, err := os.MkdirTemp("", "hmc")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	var bodies []string
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		bodies = append(bodies, r.Method+" "+r.URL.RequestURI()+" "+string(b))
		switch r.URL.Path {
		case "/host/mail/install":
			w.WriteHeader(202)
			w.Write([]byte(`{"op_id":"o1","op":"mail_wire","instance":"stalwart","poll":"p","warning":"w"}`))
		case "/host/mail/op":
			w.Write([]byte(`{"op":"mail_wire","op_id":"o1","instance":"stalwart","running":false,"ok":true,"error":"","status":0}`))
		case "/host/mail/test":
			http.Error(w, "no postmaster account", 409)
		default:
			w.Write([]byte(`{"slot":"open"}`))
		}
	})}
	go srv.Serve(l)
	defer srv.Close()
	var stdout, stderr bytes.Buffer
	for _, bad := range []string{"not json", "[]", "null"} {
		if code := mailMain([]string{"install"}, strings.NewReader(bad), &stdout, &stderr, sock); code != 2 {
			t.Fatalf("bad body %q: %d", bad, code)
		}
	}
	if code := mailMain([]string{"op"}, strings.NewReader(`{"instance":"stalwart"}`), &stdout, &stderr, sock); code != 2 {
		t.Fatalf("op without op_id: %d", code)
	}
	if code := mailMain([]string{"install"}, strings.NewReader(`{"template":"stalwart","source":"","confirm":"stalwart"}`), &stdout, &stderr, sock); code != 0 || !strings.Contains(stdout.String(), `"op_id":"o1"`) {
		t.Fatalf("install: %d %q %q", code, stdout.String(), stderr.String())
	}
	stdout.Reset()
	if code := mailMain([]string{"op"}, strings.NewReader(`{"instance":"stalwart","op_id":"o1"}`), &stdout, &stderr, sock); code != 0 || !strings.Contains(stdout.String(), `"running":false`) {
		t.Fatalf("op: %d %q", code, stdout.String())
	}
	stderr.Reset()
	if code := mailMain([]string{"test"}, strings.NewReader(`{"to":"a@example.org"}`), &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "no postmaster account") {
		t.Fatalf("refusal: %d %q", code, stderr.String())
	}
	stdout.Reset()
	if code := mailMain([]string{"status"}, nil, &stdout, &stderr, sock); code != 0 || !strings.Contains(stdout.String(), `"slot":"open"`) {
		t.Fatalf("status: %d %q", code, stdout.String())
	}
	all := strings.Join(bodies, "\n")
	if !strings.Contains(all, `POST /host/mail/install {"template":"stalwart"`) || !strings.Contains(all, "GET /host/mail/op?instance=stalwart&op_id=o1 ") {
		t.Fatalf("bodies %q", bodies)
	}
}

// TestHubSSHSubcommand: `hub ssh status` GETs /host/ssh/status, the answer
// on stdout; usage 2; no socket 1.
func TestHubSSHSubcommand(t *testing.T) {
	dir, err := os.MkdirTemp("", "hs")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	var stdout, stderr bytes.Buffer
	if code := sshMain([]string{"status"}, &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "the Hub isn't running") {
		t.Fatalf("no socket: %d %q", code, stderr.String())
	}
	for _, bad := range [][]string{nil, {"nope"}, {"status", "x"}} {
		if code := sshMain(bad, &stdout, &stderr, sock); code != 2 {
			t.Errorf("%v: %d", bad, code)
		}
	}
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = append(got, r.Method+" "+r.URL.Path)
		w.Write([]byte(`{"enabled":true}`))
	})}
	go srv.Serve(l)
	defer srv.Close()
	stdout.Reset()
	if code := sshMain([]string{"status"}, &stdout, &stderr, sock); code != 0 || !strings.Contains(stdout.String(), `"enabled":true`) {
		t.Fatalf("status: %d %q %q", code, stdout.String(), stderr.String())
	}
	if strings.Join(got, ",") != "GET /host/ssh/status" {
		t.Fatalf("requests %v", got)
	}
}

// TestMailClientOutwaitsTheLock (final cross review M4): the host ops
// that wait for the instance's app lock outwait it on the client side
// (else core reports a failure while the Hub starts the op later).
func TestMailClientOutwaitsTheLock(t *testing.T) {
	for _, c := range []string{"restore", "backup"} {
		if mailCommands[c].timeout <= hub.HostLockWait+time.Minute {
			t.Errorf("%s: client timeout %v, the lock wait %v", c, mailCommands[c].timeout, hub.HostLockWait)
		}
	}
}

// TestGateLogSourcesFromEnv (contract §20.10): unset or files = the
// files; http only under Kubernetes; anything else refuses the start.
// wireGateLogs clears the file settings and needs the kube lister.
func TestGateLogSourcesFromEnv(t *testing.T) {
	for _, c := range []struct {
		v    string
		kind runtime.Kind
		http bool
		bad  bool
	}{
		{"", runtime.KindDocker, false, false},
		{"files", runtime.KindKubernetes, false, false},
		{"http", runtime.KindKubernetes, true, false},
		{"http", runtime.KindDocker, false, true},
		{"http", runtime.KindPodman, false, true},
		{"HTTP", runtime.KindKubernetes, false, true},
	} {
		got, err := gateLogSourcesFromEnv(func(k string) string {
			if k == "HUB_GATE_LOG_SOURCES" {
				return c.v
			}
			return ""
		}, c.kind)
		if got != c.http || (err != nil) != c.bad {
			t.Errorf("%q on %s = %v, %v", c.v, c.kind, got, err)
		}
	}
	cfg := hub.Config{GroupGateDataDir: "/group-gate-data", MCPGateDataDir: "/mcp-gate-data", VPNStatusFile: "/wg-data/status.json"}
	none := func(string) string { return "" }
	if err := wireGateLogs(&cfg, nil, none); err == nil || cfg.GateLogs != nil {
		t.Errorf("no kube runtime: %v %+v", err, cfg.GateLogs)
	}
	// With the kube backend: the three sources, and the file settings
	// cleared (the Hub neither reads nor prunes group-gate-data on HA).
	b, err := kube.New(kube.Config{Client: fake.NewSimpleClientset(), Dynamic: dynamicfake.NewSimpleDynamicClient(k8sruntime.NewScheme()), Namespace: "portcullis-apps", CoreNamespace: "portcullis"})
	if err != nil {
		t.Fatal(err)
	}
	if err := wireGateLogs(&cfg, b, none); err != nil {
		t.Fatal(err)
	}
	if cfg.GroupGateDataDir != "" || cfg.MCPGateDataDir != "" || cfg.VPNStatusFile != "" || cfg.GateLogs == nil ||
		cfg.GateLogs.Opened == nil || cfg.GateLogs.Access == nil || cfg.GateLogs.WGStatus == nil {
		t.Errorf("wired: %+v", cfg)
	}
	for _, v := range []string{"0", "17", "02", "x"} {
		if err := wireGateLogs(&cfg, b, func(k string) string {
			if k == "HUB_GATE_REPLICAS" {
				return v
			}
			return ""
		}); err == nil {
			t.Errorf("HUB_GATE_REPLICAS=%q accepted", v)
		}
	}
}
