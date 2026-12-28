package hub

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/runtime/kube"

	"gopkg.in/yaml.v3"

	"github.com/portcullis/hub/internal/agentapi"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// dnsManifest is pihole-like: host port 53 over TCP and UDP.
const dnsManifest = `name: DNS
description: x
version: "1.0"
category: x
instances: multi
ai: {unsupported: "test fixture"}
auth:
  method: custom
ports:
  - key: DNS_TCP
    container: 53
    protocol: tcp
    default: 53
    service: dns
  - key: DNS_UDP
    container: 53
    protocol: udp
    default: 53
    service: dns
`

const dnsCompose = "services:\n  dns:\n    image: x\n    ports:\n      - \"${DNS_TCP:-53}:53/tcp\"\n      - \"${DNS_UDP:-53}:53/udp\"\n"

// espManifest has a device slot set through a setting.
const espManifest = `name: ESP
description: x
version: "1.0"
category: x
ai: {unsupported: "test fixture"}
auth:
  method: custom
settings:
  options:
    - key: serial
      label: Serial device
      type: string
      default: ""
      applies: restart
      delivery: [{env: ESP_DEVICE}]
`

const espCompose = "services:\n  esp:\n    image: x\n    devices:\n      - ${ESP_DEVICE:-/dev/null}:/dev/ttyUSB0\n"

func podmanAt(t *testing.T, f *fixture, portStart string) {
	t.Helper()
	f.h.cfg.Runtime = runtime.KindPodman
	writeFile(t, filepath.Join(f.project, ".env"), "CORE_VAR=core-value\nPORTCULLIS_UNPRIVILEGED_PORT_START="+portStart+"\n")
}

func TestCreateRefusedUnderPodman(t *testing.T) {
	extra := map[string][2]string{"dns": {dnsManifest, dnsCompose}}
	f := newInstanceFixtureExtra(t, nil, nil, extra)
	if f.h.Template("dns") == nil {
		t.Fatal("dns fixture not loaded (see the log)")
	}
	podmanAt(t, f, "80")
	_, err := f.h.CreateInstanceAs(CreateRequest{Template: "dns", ID: "dns-b", Label: "B"}, directory.Human("alice"))
	want := "dns-b can't run under rootless Podman: host port 53/tcp is below net.ipv4.ip_unprivileged_port_start (80): lower it to 53 on the host to allow it (any local user can then bind ports from 53); " +
		"host port 53/udp is below net.ipv4.ip_unprivileged_port_start (80): lower it to 53 on the host to allow it (any local user can then bind ports from 53)"
	if statusOf(err) != 409 || err.Error() != want {
		t.Fatalf("create = %v (%d)\nwant %s", err, statusOf(err), want)
	}
	f.h.mu.RLock()
	_, made := f.h.st.Instances["dns-b"]
	f.h.mu.RUnlock()
	if made {
		t.Error("a refused create stored the instance")
	}
	// Lowered to 53: degraded (UDP), created.
	podmanAt(t, f, "53")
	if err := f.h.CreateInstance("dns", "dns-c", nil); err != nil {
		t.Fatalf("at 53: %v", err)
	}
	// Under Docker nothing is judged.
	f2 := newInstanceFixtureExtra(t, nil, nil, extra)
	f2.h.cfg.Runtime = runtime.KindDocker
	if err := f2.h.CreateInstance("dns", "dns-b", nil); err != nil {
		t.Fatalf("docker: %v", err)
	}
}

func TestEnableRefusedUnderPodman(t *testing.T) {
	seed := func(st *state.AppState) {
		st.Settings = map[string]state.InstanceSettings{"esp": {Values: map[string]any{"serial": "/dev/ttyUSB0"}, Types: map[string]string{"serial": "string"}}}
	}
	f := newInstanceFixtureExtra(t, seed, nil, map[string][2]string{"esp": {espManifest, espCompose}})
	if f.h.Template("esp") == nil {
		t.Fatal("esp fixture not loaded (see the log)")
	}
	podmanAt(t, f, "80")
	simulateCompose(f, 0)
	err := f.h.Enable("esp")
	want := "esp can't run under rootless Podman: service esp passes the host device /dev/ttyUSB0: device access needs host root"
	if statusOf(err) != 409 || !strings.Contains(err.Error(), want) {
		t.Fatalf("enable = %v (%d)", err, statusOf(err))
	}
	for _, c := range f.runner.Calls() {
		if strings.HasPrefix(c, "up:") || strings.HasPrefix(c, "create:") {
			t.Errorf("compose ran: %v", f.runner.Calls())
		}
	}
	// The slot unset: degraded, enabled.
	f.h.mu.Lock()
	s := f.h.st.Settings["esp"]
	s.Values = map[string]any{"serial": ""}
	f.h.st.Settings["esp"] = s
	f.h.mu.Unlock()
	if err := f.h.Enable("esp"); err != nil {
		t.Fatalf("slot unset: %v", err)
	}
	if v := f.h.Instances(); !hasRootless(v, "esp", templates.CompatDegraded) {
		t.Errorf("instance view: %+v", v)
	}
}

func hasRootless(vs []InstanceView, id, status string) bool {
	for _, v := range vs {
		if v.ID == id {
			return v.Compat != nil && v.Compat.Status == status && v.Compat.Runtime == runtime.KindPodman
		}
	}
	return false
}

// P13: restore into a new id creates through createEntry: refused too.
func TestRestoreAsRefusedUnderPodman(t *testing.T) {
	f, _, _ := grafanaB(t)
	entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	podmanAt(t, f, "5000") // grafana publishes 3300
	_, err = f.h.RestoreInstanceAs(entry.Archive, "grafana-c", directory.Human("root"))
	if statusOf(err) != 409 || !strings.Contains(err.Error(), "grafana-c can't run under rootless Podman: host port 3300/tcp is below") {
		t.Fatalf("restore as = %v (%d)", err, statusOf(err))
	}
	f.h.mu.RLock()
	_, made := f.h.st.Instances["grafana-c"]
	f.h.mu.RUnlock()
	if made {
		t.Error("a refused restore stored the instance")
	}
}

func TestTemplateViewRootless(t *testing.T) {
	f := newInstanceFixtureExtra(t, nil, nil, map[string][2]string{"dns": {dnsManifest, dnsCompose}})
	for _, tv := range f.h.Templates() {
		if tv.Compat != nil {
			t.Fatalf("%s: compat under docker", tv.ID)
		}
	}
	for _, v := range f.h.Instances() {
		if v.Compat != nil {
			t.Fatalf("%s: compat under docker", v.ID)
		}
	}
	podmanAt(t, f, "80")
	seen := false
	for _, tv := range f.h.Templates() {
		if tv.Compat == nil || tv.Compat.Runtime != runtime.KindPodman {
			t.Errorf("%s: no podman compat under podman", tv.ID)
			continue
		}
		if tv.ID == "dns" {
			seen = tv.Compat.Status == templates.CompatRefused
		}
	}
	if !seen {
		t.Error("dns not refused at 80")
	}
}

// TestRealTemplatesRuntimeClassification: every real template's verdict
// equals the templates repo's committed classification: tests/runtime.txt
// (<id>\t<runtime>\t<status>\t<reasons joined "; ">, podman at port
// start 80 and kubernetes, sorted) or, before the templates switch,
// tests/rootless.txt (<id>\t<status>\t<reasons>, podman only).
func TestRealTemplatesRuntimeClassification(t *testing.T) {
	dir := os.Getenv("PORTCULLIS_TEMPLATES_DIR")
	if dir == "" {
		dir = filepath.Join("..", "..", "..", "portcullis-templates")
	}
	dir, _ = filepath.Abs(dir)
	file, both := "runtime.txt", true
	want, err := os.ReadFile(filepath.Join(dir, "tests", file))
	if err != nil {
		file, both = "rootless.txt", false
		if want, err = os.ReadFile(filepath.Join(dir, "tests", file)); err != nil {
			t.Skipf("no templates checkout with tests/runtime.txt or rootless.txt at %s", dir)
		}
	}
	entries, _ := os.ReadDir(dir)
	var lines []string
	for _, e := range entries {
		if _, err := os.Stat(filepath.Join(dir, e.Name(), "manifest.yaml")); err != nil {
			continue
		}
		tp, err := templates.Load(dir, e.Name(), "portcullis", "example.org", settings.NewRegistry())
		if err != nil {
			t.Errorf("%s: %v", e.Name(), err)
			continue
		}
		if !both {
			c := templates.RuntimeCompat(runtime.KindPodman, tp.ReadCompose(), tp.Manifest, nil, 80)
			lines = append(lines, e.Name()+"\t"+c.Status+"\t"+strings.Join(c.Reasons, "; "))
			continue
		}
		for _, rt := range []runtime.Kind{runtime.KindKubernetes, runtime.KindPodman} {
			c := templates.RuntimeCompat(rt, tp.ReadCompose(), tp.Manifest, nil, 80)
			lines = append(lines, e.Name()+"\t"+string(rt)+"\t"+c.Status+"\t"+strings.Join(c.Reasons, "; "))
			if rt == runtime.KindKubernetes && c.Status != templates.CompatRefused {
				kubePriorityWithinCap(t, e.Name(), &tp)
			}
		}
	}
	sort.Strings(lines)
	got := strings.Join(lines, "\n") + "\n"
	if got != string(want) {
		t.Errorf("classification differs from %s/tests/%s:\n--- hub\n%s--- templates\n%s", dir, file, got, want)
	}
}

// kubePriorityWithinCap: a template that isn't refused on Kubernetes
// never gets a route above kube.MaxAppPriority — its own routers'
// bounds, and the Hub's public (+1), extra-domain sign-in (+2) and MCP
// (+3) routers above them. IngressObjects
// refuses anything higher, so a template over the cap must be classified
// refused instead.
func kubePriorityWithinCap(t *testing.T, id string, tp *templates.Template) {
	t.Helper()
	routes, err := templates.ParseRoutes(tp.ReadCompose())
	if err != nil {
		t.Errorf("%s: %v", id, err)
		return
	}
	if top := routes.MaxPriorityBound() + 3; top > kube.MaxAppPriority {
		t.Errorf("%s: classified usable on Kubernetes but its routes reach priority %d (> %d)", id, top, kube.MaxAppPriority)
	}
}

const restartCompose = "services:\n  web:\n    image: x\n    restart: unless-stopped\n    depends_on:\n      init:\n        condition: service_completed_successfully\n      job2:\n        condition: service_completed_successfully\n  job2:\n    image: x\n    restart: unless-stopped\n  init:\n    image: x\n    restart: \"no\"\n  worker:\n    image: y\n  retry:\n    image: z\n    restart: on-failure\n  already:\n    image: w\n    restart: always\n"

// Under podman the override sets `restart: always` on the services the
// template runs `unless-stopped` (podman-restart.service starts only
// `always` containers at boot); one-shot jobs, no policy, on-failure and
// always stay as written. Docker: unchanged.
func TestOverridePodmanRestartAlways(t *testing.T) {
	f := newInstanceFixtureExtra(t, nil, nil, map[string][2]string{"rs": {gateManifest, restartCompose}})
	if f.h.Template("rs") == nil {
		t.Fatal("rs fixture not loaded (see the log)")
	}
	render := func(rt runtime.Kind) map[string]map[string]any {
		f.h.cfg.Runtime = rt
		f.h.mu.Lock()
		out, err := f.h.renderOverrideLocked(f.h.findLocked("rs"), state.InstanceSettings{})
		f.h.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
		var doc struct {
			Services map[string]map[string]any `yaml:"services"`
		}
		if err := yaml.Unmarshal([]byte(out), &doc); err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		return doc.Services
	}
	for svc, s := range render(runtime.KindDocker) {
		if _, ok := s["restart"]; ok {
			t.Errorf("docker: %s gets restart %v", svc, s["restart"])
		}
	}
	got := render(runtime.KindPodman)
	if got["web"]["restart"] != "always" {
		t.Errorf("podman: web restart = %v", got["web"]["restart"])
	}
	for _, svc := range []string{"init", "job2", "worker", "retry", "already"} {
		if r, ok := got[svc]["restart"]; ok {
			t.Errorf("podman: %s gets restart %v", svc, r)
		}
	}
}

const healthCompose = "services:\n" +
	"  web:\n    image: x\n    restart: unless-stopped\n    healthcheck:\n      test: [\"CMD\", \"true\"]\n      interval: 30s\n      retries: 3\n      start_period: 60s\n      start_interval: 2s\n" +
	"  db:\n    image: x\n    healthcheck:\n      test: [\"CMD\", \"true\"]\n      start_period: 60s\n      start_interval: 2s\n" +
	"  fast:\n    image: x\n    healthcheck:\n      test: [\"CMD\", \"true\"]\n      interval: 5s\n      retries: 3\n      start_period: 10s\n      start_interval: 1s\n" +
	"  many:\n    image: x\n    healthcheck:\n      test: [\"CMD\", \"true\"]\n      interval: 1m\n      retries: 100\n      start_period: 10s\n      start_interval: 2s\n" +
	"  plain:\n    image: x\n    healthcheck:\n      test: [\"CMD\", \"true\"]\n      interval: 30s\n" +
	"  none:\n    image: x\n"

// On an engine that can't take start_interval (rootless Podman, Docker
// below Engine API 1.44) every service whose healthcheck sets it gets
// `start_interval: !reset null` (compose refuses the key below API 1.44)
// and, above a 15s interval, interval 15s with retries
// max(retries, ceil(interval × retries / 15s)); merged with the service's
// other override keys. Docker 1.44+ (or an unknown API) and Kubernetes:
// nothing.
func TestOverridePodmanStartInterval(t *testing.T) {
	f := newInstanceFixtureExtra(t, nil, nil, map[string][2]string{"hc": {gateManifest, healthCompose}})
	if f.h.Template("hc") == nil {
		t.Fatal("hc fixture not loaded (see the log)")
	}
	render := func(rt runtime.Kind, api string) string {
		f.h.cfg.Runtime = rt
		f.h.selinuxMu.Lock()
		f.h.engineAPI = api
		f.h.selinuxMu.Unlock()
		f.h.mu.Lock()
		out, err := f.h.renderOverrideLocked(f.h.findLocked("hc"), state.InstanceSettings{})
		f.h.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	for _, c := range []struct {
		rt  runtime.Kind
		api string
	}{{runtime.KindDocker, ""}, {runtime.KindDocker, "1.44"}, {runtime.KindDocker, "1.51"}, {runtime.KindDocker, "garbage"}, {runtime.KindKubernetes, "1.43"}} {
		if out := render(c.rt, c.api); strings.Contains(out, "healthcheck") {
			t.Errorf("%s (API %q) render has a healthcheck:\n%s", c.rt, c.api, out)
		}
	}
	for _, c := range []struct {
		rt  runtime.Kind
		api string
	}{{runtime.KindPodman, ""}, {runtime.KindPodman, "1.41"}, {runtime.KindDocker, "1.43"}, {runtime.KindDocker, "1.41"}} {
		out := render(c.rt, c.api)
		restart := "    restart: always\n"
		if c.rt == runtime.KindDocker {
			restart = ""
		}
		for _, want := range []string{
			"  web:\n" + restart + "    healthcheck:\n      start_interval: !reset null\n      interval: 15s\n      retries: 6\n",
			"  db:\n    healthcheck:\n      start_interval: !reset null\n      interval: 15s\n      retries: 6\n",
			"  fast:\n    healthcheck:\n      start_interval: !reset null\n",
			"  many:\n    healthcheck:\n      start_interval: !reset null\n      interval: 15s\n      retries: 400\n",
		} {
			if !strings.Contains(out, want) {
				t.Errorf("%s (API %q) render lacks\n%s\nin\n%s", c.rt, c.api, want, out)
			}
		}
		if strings.Contains(out, "  fast:\n    healthcheck:\n      start_interval: !reset null\n      interval") {
			t.Errorf("fast (interval 5s) gets an interval:\n%s", out)
		}
		if strings.Contains(out, "  plain:") || strings.Contains(out, "  none:") {
			t.Errorf("services without start_interval in the override:\n%s", out)
		}
		var doc struct {
			Services map[string]map[string]any `yaml:"services"`
		}
		if err := yaml.Unmarshal([]byte(out), &doc); err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
	}
}

// A worker's facts come from its /v1/info: the reset follows its engine.
func TestStartIntervalResetFacts(t *testing.T) {
	for _, c := range []struct {
		f    engineFacts
		want bool
	}{
		{engineFacts{Kind: runtime.KindPodman}, true},
		{engineFacts{Kind: runtime.KindPodman, EngineAPI: "1.41"}, true},
		{engineFacts{Kind: runtime.KindDocker, EngineAPI: "1.43"}, true},
		{engineFacts{Kind: runtime.KindDocker, EngineAPI: "1.9"}, true},
		{engineFacts{Kind: runtime.KindDocker, EngineAPI: "1.44"}, false},
		{engineFacts{Kind: runtime.KindDocker, EngineAPI: "1.100"}, false},
		{engineFacts{Kind: runtime.KindDocker}, false},
		{engineFacts{Kind: runtime.KindDocker, EngineAPI: "x"}, false},
		{engineFacts{Kind: runtime.KindKubernetes, EngineAPI: "1.20"}, false},
		{engineFacts{}, false},
	} {
		if got := c.f.startIntervalReset(); got != c.want {
			t.Errorf("%+v: %v, want %v", c.f, got, c.want)
		}
	}
}

func TestPodmanHealthcheckLines(t *testing.T) {
	for hc, want := range map[string]string{
		"interval: 30s\nretries: 3\nstart_interval: 2s":     "start_interval: !reset null|interval: 15s|retries: 6",
		"interval: 1m\nretries: 3\nstart_interval: 2s":      "start_interval: !reset null|interval: 15s|retries: 12",
		"interval: 20s\nretries: 3\nstart_interval: 2s":     "start_interval: !reset null|interval: 15s|retries: 4",
		"interval: 16s\nretries: 1\nstart_interval: 2s":     "start_interval: !reset null|interval: 15s|retries: 2",
		"interval: 1m30s\nretries: 0\nstart_interval: 2s":   "start_interval: !reset null|interval: 15s|retries: 18",
		"interval: 15s\nretries: 5\nstart_interval: 2s":     "start_interval: !reset null",
		"interval: 10s\nretries: 3\nstart_interval: 2s":     "start_interval: !reset null",
		"interval: 2s\nstart_interval: 1s":                  "start_interval: !reset null",
		"interval: ${X:-30s}\nstart_interval: 2s":           "start_interval: !reset null",
		"interval: 30s\nretries: ${R}\nstart_interval: 2s":  "start_interval: !reset null",
		"disable: true\nstart_interval: 2s":                 "start_interval: !reset null",
		"interval: 30s\nstart_interval: null":               "",
		"interval: 30s\nretries: 3":                         "",
		"interval: 30s\nstart_interval: 2s\nretries: three": "start_interval: !reset null",
	} {
		var n yaml.Node
		if err := yaml.Unmarshal([]byte(hc), &n); err != nil {
			t.Fatal(err)
		}
		if got := strings.Join(podmanHealthcheckLines(n.Content[0]), "|"); got != want {
			t.Errorf("%q: got %q, want %q", hc, got, want)
		}
	}
	if podmanHealthcheckLines(nil) != nil {
		t.Error("no healthcheck: lines")
	}
}

// Under Kubernetes: a template with a refused feature is never created
// (409 "on Kubernetes"), the views carry compat with runtime kubernetes,
// and a dns-like app on port 53 is fine (no unprivileged port limit).
func TestCreateRefusedOnKubernetes(t *testing.T) {
	hostCompose := "services:\n  relay:\n    image: x\n    network_mode: host\n"
	relayManifest := "name: Relay\ndescription: x\nversion: \"1.0\"\ncategory: x\nai: {unsupported: \"test fixture\"}\nauth:\n  method: custom\n"
	extra := map[string][2]string{"dns": {dnsManifest, dnsCompose}, "esp": {espManifest, espCompose}, "relay": {relayManifest, hostCompose}}
	f := newInstanceFixtureExtra(t, nil, nil, extra)
	f.h.cfg.Runtime = runtime.KindKubernetes
	_, err := f.h.CreateInstanceAs(CreateRequest{Template: "relay", ID: "relay-b", Label: "B"}, directory.Human("alice"))
	if want := "relay-b can't run on Kubernetes: service relay uses network_mode: host (not on Kubernetes)"; statusOf(err) != 409 || err.Error() != want {
		t.Fatalf("create = %v (%d), want %q", err, statusOf(err), want)
	}
	if _, err := f.h.CreateInstanceAs(CreateRequest{Template: "dns", ID: "dns-b", Label: "B"}, directory.Human("alice")); err != nil {
		t.Fatalf("dns on kubernetes: %v", err)
	}
	for _, tv := range f.h.Templates() {
		if tv.Compat == nil || tv.Compat.Runtime != runtime.KindKubernetes {
			t.Fatalf("%s: compat %+v under kubernetes", tv.ID, tv.Compat)
		}
		switch tv.ID {
		case "esp":
			if tv.Compat.Status != templates.CompatDegraded || tv.Compat.Reasons[0] != "service esp has device slots: host devices can't be passed on Kubernetes" {
				t.Errorf("esp: %+v", tv.Compat)
			}
		case "relay":
			if tv.Compat.Status != templates.CompatRefused {
				t.Errorf("relay: %+v", tv.Compat)
			}
		}
	}
	// The instance's own value: a real device refuses it.
	s := f.h.st.Settings["esp"]
	if s.Values == nil {
		s.Values = map[string]any{}
	}
	writeFile(t, f.h.envPath("esp"), "ESP_DEVICE=/dev/ttyUSB0\n")
	if c := f.h.instanceCompat(f.h.Template("esp"), s); c.Status != templates.CompatRefused || c.Reasons[0] != "service esp passes host devices (not on Kubernetes)" {
		t.Errorf("esp instance: %+v", c)
	}
}

// A worker's engine API from its /v1/info reaches both the override
// (engineFacts) and the doctor (engine_api_old); the primary's from the
// cached engine read.
func TestEngineAPIOldInputs(t *testing.T) {
	f := newFixture(t)
	f.h.mu.Lock()
	if f.h.st.Servers == nil {
		f.h.st.Servers = map[string]state.Server{}
	}
	f.h.st.Servers["w1"] = state.Server{Name: "nas", State: "online"}
	f.h.mu.Unlock()
	f.h.srvMu.Lock()
	if f.h.polls == nil {
		f.h.polls = map[string]*pollState{}
	}
	f.h.polls["w1"] = &pollState{info: &agentapi.Info{Runtime: "docker", EngineAPI: "1.43"}}
	f.h.srvMu.Unlock()
	if !f.h.factsOfServer("w1").startIntervalReset() {
		t.Errorf("worker on API 1.43: no start_interval reset (%+v)", f.h.factsOfServer("w1"))
	}
	in := &doctor.ServersIn{}
	f.h.mu.Lock()
	f.h.serverKindsInLocked(in, nil)
	f.h.mu.Unlock()
	if len(in.Servers) != 1 || in.Servers[0].Runtime != "docker" || in.Servers[0].EngineAPI != "1.43" || !in.Servers[0].Info {
		t.Fatalf("doctor inputs: %+v", in.Servers)
	}
	n := 0
	for _, fd := range doctor.Run(&doctor.Inputs{Servers: in}, nil).Findings {
		if fd.Kind == doctor.KindEngineAPIOld {
			n++
		}
	}
	if n != 1 {
		t.Errorf("engine_api_old fired %d times for the worker", n)
	}
	f.h.cfg.Runtime = runtime.KindDocker
	f.h.selinuxMu.Lock()
	f.h.engineAPI = "1.41"
	f.h.selinuxMu.Unlock()
	if !f.h.factsOfServer("").startIntervalReset() {
		t.Error("primary on API 1.41: no start_interval reset")
	}
}
