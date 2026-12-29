package kube

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/compose-spec/compose-go/v2/cli"
	"github.com/compose-spec/compose-go/v2/types"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	"github.com/portcullis/hub/internal/templates"
)

var update = flag.Bool("update", false, "rewrite the translator goldens")

const hubImage = "ghcr.io/porelli/portcullis-hub@sha256:1111111111111111111111111111111111111111111111111111111111111111"

// loadModel loads dir/compose.yml with dir/env (if any) as the hub does.
func loadModel(t *testing.T, dir, instance string) *types.Project {
	t.Helper()
	p, err := loadModelErr(dir, instance)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func loadModelErr(dir, instance string) (*types.Project, error) {
	opts := []cli.ProjectOptionsFn{cli.WithName("portcullis-" + instance), cli.WithWorkingDirectory(dir),
		cli.WithEnv([]string{}), cli.WithProfiles([]string{"*"}), cli.WithConsistency(false), cli.WithResolvedPaths(false), cli.WithoutEnvironmentResolution}
	if _, err := os.Stat(filepath.Join(dir, "env")); err == nil {
		opts = append(opts, cli.WithEnvFiles(filepath.Join(dir, "env")), cli.WithDotEnv)
	}
	po, err := cli.NewProjectOptions([]string{filepath.Join(dir, "compose.yml")}, opts...)
	if err != nil {
		return nil, err
	}
	return po.LoadProject(context.Background())
}

// digests resolves every image of m to a fake digest.
func digests(m *types.Project) map[string]string {
	d := map[string]string{}
	for _, s := range m.Services {
		name, _, _ := strings.Cut(s.Image, "@")
		d[s.Image] = name + "@sha256:" + strings.Repeat("ab", 32)
	}
	return d
}

func baseInput(t *testing.T, dir, instance string) Input {
	m := loadModel(t, dir, instance)
	in := Input{Instance: instance, Template: "echo", Namespace: "portcullis-apps", Model: m, Digests: digests(m), HubImage: hubImage,
		BindRoots: []string{"/srv", "/mnt", "/media"},
		Settings: Settings{PodCIDR: "10.42.0.0/16", ServiceCIDR: "10.43.0.0/16", TraefikServiceIP: "10.43.0.20", WGEdgeServiceIP: "10.43.0.22", Domain: "example.org",
			LocalNetworks: []string{"192.168.1.0/24", "fd00::/8"}, NodeAddresses: []string{"192.0.2.10"}}}
	if b, err := os.ReadFile(filepath.Join(dir, "case.json")); err == nil {
		if err := json.Unmarshal(b, &in); err != nil {
			t.Fatal(err)
		}
	}
	tf := filepath.Join(dir, "templates")
	filepath.WalkDir(tf, func(p string, d os.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			b, _ := os.ReadFile(p)
			rel, _ := filepath.Rel(tf, p)
			if in.TemplateFiles == nil {
				in.TemplateFiles = map[string][]byte{}
			}
			in.TemplateFiles[filepath.ToSlash(rel)] = b
		}
		return nil
	})
	return in
}

func TestTranslateGoldens(t *testing.T) {
	cases, _ := filepath.Glob("testdata/translate/*")
	if len(cases) < 6 {
		t.Fatalf("%d golden cases", len(cases))
	}
	for _, dir := range cases {
		t.Run(filepath.Base(dir), func(t *testing.T) {
			in := baseInput(t, dir, filepath.Base(dir))
			p, err := Translate(in)
			var got []byte
			if err != nil {
				got = []byte("refused: " + err.Error() + "\n")
			} else if got, err = PlanYAML(p); err != nil {
				t.Fatal(err)
			}
			want := filepath.Join(dir, "want.yaml")
			if *update {
				os.WriteFile(want, got, 0o644)
				return
			}
			w, err := os.ReadFile(want)
			if err != nil {
				t.Fatal(err)
			}
			if string(w) != string(got) {
				t.Errorf("golden %s differs (go test -run TranslateGoldens -update):\n%s", want, got)
			}
		})
	}
}

func modelOf(t *testing.T, compose, instance string) *types.Project {
	t.Helper()
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "compose.yml"), []byte(compose), 0o644)
	return loadModel(t, dir, instance)
}

func inputOf(t *testing.T, compose, instance string) Input {
	m := modelOf(t, compose, instance)
	return Input{Instance: instance, Template: "x", Namespace: "portcullis-apps", Model: m, Digests: digests(m), HubImage: hubImage, BindRoots: []string{"/srv"},
		Settings: Settings{PodCIDR: "10.42.0.0/16", ServiceCIDR: "10.43.0.0/16", NodeAddresses: []string{"192.0.2.10"}}}
}

func TestTranslateNameCollisionRefused(t *testing.T) {
	// Two compose names giving one object name can't happen any more on
	// Kubernetes (names must be DNS labels without "--"): the refusal.
	_, err := Translate(inputOf(t, "services:\n  my_db:\n    image: docker.io/library/postgres:17\n  my-db:\n    image: docker.io/library/postgres:17\n", "app"))
	if !strings.Contains(refusedErr(err), "my_db") {
		t.Fatalf("collision: %v", err)
	}
	inst, svc := strings.Repeat("i", 40), strings.Repeat("s", 30)
	a, b := ObjectName(inst, svc), ObjectName(inst, svc+"x")
	if len(a) > 63 || len(b) > 63 || a == b {
		t.Errorf("hashed names %q %q", a, b)
	}
	if ObjectName("App_1", "web.front") != "app-1--web-front" {
		t.Errorf("ObjectName = %q", ObjectName("App_1", "web.front"))
	}
	// The "--" separator keeps instance a-b's service c apart from
	// instance a's service b-c.
	if ObjectName("a-b", "c") == ObjectName("a", "b-c") {
		t.Error("names collide across instances")
	}
}

func TestTranslateObjectTooLargeRefused(t *testing.T) {
	in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    volumes:\n      - ./templates/x/big:/big:ro\n", "app")
	in.TemplateFiles = map[string][]byte{"big": make([]byte, 1<<20+1)}
	_, err := Translate(in)
	if err == nil || err.Error() != "template files for x exceed 1 MiB" {
		t.Fatalf("err = %v", err)
	}
}

func objectsOf(t *testing.T, in Input) []*unstructured.Unstructured {
	t.Helper()
	p, err := Translate(in)
	if err != nil {
		t.Fatal(err)
	}
	return p.Objects()
}

func TestTranslateLabelsOnlyFromTranslator(t *testing.T) {
	in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    labels:\n      portcullis.io/net-portcullis: \"true\"\n      portcullis.io/instance: other\n", "app")
	for _, o := range objectsOf(t, in) {
		if o.GetKind() != "Deployment" {
			continue
		}
		l, _, _ := unstructured.NestedStringMap(o.Object, "spec", "template", "metadata", "labels")
		if _, ok := l["portcullis.io/net-portcullis"]; ok || l[LabelInstance] != "app" {
			t.Errorf("pod labels %v", l)
		}
		ann, _, _ := unstructured.NestedStringMap(o.Object, "spec", "template", "metadata", "annotations")
		if !strings.Contains(ann[AnnotationComposeLabels], "portcullis.io/net-portcullis") {
			t.Errorf("annotations %v", ann)
		}
	}
}

func TestTranslateNoSecretInPodSpec(t *testing.T) {
	in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    environment:\n      DB_PASSWORD: s3cr3t-value-0123\n      PLAIN: also-hidden-4567\n  worker:\n    image: docker.io/library/alpine:3.24.3\n    environment:\n      TOKEN: tok-89ab\n", "app")
	found := false
	for _, o := range objectsOf(t, in) {
		b, _ := json.Marshal(o.Object)
		switch o.GetKind() {
		case "Deployment", "Job":
			for _, v := range []string{"s3cr3t-value-0123", "also-hidden-4567", "tok-89ab"} {
				if strings.Contains(string(b), v) {
					t.Errorf("%s %s carries %s", o.GetKind(), o.GetName(), v)
				}
			}
			if strings.Contains(o.GetName(), "worker") && strings.Contains(string(b), "DB_PASSWORD") {
				t.Error("worker gets web's variables")
			}
		case "Secret":
			found = found || strings.Contains(string(b), "czNjcjN0")
		}
	}
	if !found {
		t.Error("the env Secret doesn't hold the values")
	}
}

func TestTranslateStartPeriodIsStartupProbe(t *testing.T) {
	in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    healthcheck:\n      test: [\"CMD-SHELL\", \"wget -qO- localhost\"]\n      interval: 10s\n      timeout: 5s\n      retries: 3\n      start_period: 300s\n", "app")
	for _, o := range objectsOf(t, in) {
		if o.GetKind() != "Deployment" {
			continue
		}
		cs, _, _ := unstructured.NestedSlice(o.Object, "spec", "template", "spec", "containers")
		c := cs[0].(map[string]any)
		sp := c["startupProbe"].(map[string]any)
		if sp["failureThreshold"] != int64(33) || sp["periodSeconds"] != int64(10) {
			t.Errorf("startupProbe %v", sp)
		}
		if c["livenessProbe"].(map[string]any)["failureThreshold"] != int64(6) || c["readinessProbe"].(map[string]any)["failureThreshold"] != int64(3) {
			t.Errorf("probes %v", c)
		}
		b, _ := json.Marshal(o.Object)
		if strings.Contains(string(b), "initialDelaySeconds") {
			t.Error("initialDelaySeconds set")
		}
		ex := sp["exec"].(map[string]any)["command"].([]any)
		if len(ex) != 3 || ex[0] != "sh" || ex[2] != "wget -qO- localhost" {
			t.Errorf("exec %v", ex)
		}
	}
}

// start_interval is the startup probe's period: failureThreshold
// ceil(start_period / period) + ceil(retries × interval / period);
// readiness and liveness run every min(interval, 10s) (K17: kubelet keeps
// the fast cadence, no slower failure detection). Without start_period:
// no startup probe.
func TestTranslateStartIntervalIsStartupPeriod(t *testing.T) {
	for _, tc := range []struct {
		name, hc            string
		period, fail, ready int64
		retries             int64
	}{
		{"30s/2s", "      interval: 30s\n      retries: 3\n      start_period: 60s\n      start_interval: 2s\n", 2, 30 + 45, 10, 3},
		{"defaults", "      start_period: 61s\n      start_interval: 2s\n", 2, 31 + 45, 10, 3},
		{"uneven", "      interval: 10s\n      retries: 2\n      start_period: 20s\n      start_interval: 3s\n", 3, 7 + 7, 10, 2},
		{"sub-second", "      interval: 10s\n      retries: 3\n      start_period: 5s\n      start_interval: 500ms\n", 1, 5 + 30, 10, 3},
		{"zero", "      interval: 10s\n      retries: 3\n      start_period: 300s\n      start_interval: 0s\n", 10, 33, 10, 3},
		{"fast", "      interval: 5s\n      retries: 4\n      start_period: 10s\n", 5, 2 + 4, 5, 4},
		{"60s no start_interval", "      interval: 60s\n      retries: 3\n      start_period: 30s\n", 10, 3 + 18, 10, 3},
		{"no start_period", "      interval: 30s\n      start_interval: 2s\n", 0, 0, 10, 3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    healthcheck:\n      test: [\"CMD\", \"true\"]\n      timeout: 5s\n"+tc.hc, "app")
			for _, o := range objectsOf(t, in) {
				if o.GetKind() != "Deployment" {
					continue
				}
				cs, _, _ := unstructured.NestedSlice(o.Object, "spec", "template", "spec", "containers")
				c := cs[0].(map[string]any)
				for p, fail := range map[string]int64{"readinessProbe": tc.retries, "livenessProbe": tc.retries * 2} {
					pr := c[p].(map[string]any)
					if got := pr["periodSeconds"]; got != tc.ready {
						t.Errorf("%s periodSeconds %v, want %d", p, got, tc.ready)
					}
					if got := pr["failureThreshold"]; got != fail {
						t.Errorf("%s failureThreshold %v, want %d", p, got, fail)
					}
				}
				sp, ok := c["startupProbe"].(map[string]any)
				if tc.period == 0 {
					if ok {
						t.Errorf("startupProbe %v without start_period", sp)
					}
					continue
				}
				if !ok || sp["periodSeconds"] != tc.period || sp["failureThreshold"] != tc.fail {
					t.Errorf("startupProbe %v, want period %d failureThreshold %d", sp, tc.period, tc.fail)
				}
			}
		})
	}
}

// An exec-form wget / curl of a loopback URL is an httpGet (no exec per
// probe), Host = the URL's own host:port; anything else stays the exec.
// core's chart helper and tests/k8s_parity.py follow the same rule.
func TestHTTPProbe(t *testing.T) {
	type get struct {
		path, host string
		port       int32
	}
	for _, tc := range []struct {
		argv []string
		want *get
	}{
		{[]string{"wget", "-q", "-O", "/dev/null", "http://127.0.0.1:9090/-/ready"}, &get{"/-/ready", "127.0.0.1:9090", 9090}},
		{[]string{"wget", "-q", "-T", "2", "-O", "/dev/null", "http://127.0.0.1:8200/v1/sys/health?standbyok=true&perfstandbyok=true"}, &get{"/v1/sys/health?standbyok=true&perfstandbyok=true", "127.0.0.1:8200", 8200}},
		{[]string{"wget", "--spider", "-q", "http://localhost:80"}, &get{"/", "localhost:80", 80}},
		{[]string{"curl", "--silent", "--show-error", "--fail", "-o", "/dev/null", "http://localhost:8080/healthcheck"}, &get{"/healthcheck", "localhost:8080", 8080}},
		{[]string{"curl", "-fsSL", "--max-time", "5", "-o", "/dev/null", "http://localhost:8000/accounts/login/"}, &get{"/accounts/login/", "localhost:8000", 8000}},
		{[]string{"curl", "-sf", "-o", "/dev/null", "http://localhost:8000/__heartbeat__"}, &get{"/__heartbeat__", "localhost:8000", 8000}},
		{[]string{"curl", "-s", "-o", "/dev/null", "http://localhost:8000/"}, nil},                  // no fail flag: passes on 5xx
		{[]string{"wget", "-q", "http://127.0.0.1:8080/"}, nil},                                     // writes a file
		{[]string{"wget", "-q", "-O", "/tmp/x", "http://127.0.0.1:8080/"}, nil},                     // a file
		{[]string{"wget", "-q", "-O", "/dev/null", "https://127.0.0.1:8443/"}, nil},                 // TLS
		{[]string{"wget", "-q", "-O", "/dev/null", "http://db:5432/"}, nil},                         // not loopback
		{[]string{"wget", "-q", "-O", "/dev/null", "http://127.0.0.1/"}, nil},                       // no port
		{[]string{"wget", "-q", "-O", "/dev/null", "http://127.0.0.1:70000/"}, nil},                 // port range
		{[]string{"wget", "-q", "--header", "X: y", "-O", "/dev/null", "http://127.0.0.1:1/"}, nil}, // unknown flag
		{[]string{"curl", "-fk", "-o", "/dev/null", "http://127.0.0.1:1/"}, nil},
		{[]string{"curl", "-f", "-m", "x", "http://127.0.0.1:1/"}, nil},
		// The timeout range (the chart and k8s_parity.py take the same):
		// 1–5 digits, at most 65535.
		{[]string{"wget", "-q", "-T", "0", "-O", "/dev/null", "http://127.0.0.1:1/"}, &get{"/", "127.0.0.1:1", 1}},
		{[]string{"wget", "-q", "-T", "65535", "-O", "/dev/null", "http://127.0.0.1:1/"}, &get{"/", "127.0.0.1:1", 1}},
		{[]string{"wget", "-q", "-T", "65536", "-O", "/dev/null", "http://127.0.0.1:1/"}, nil},
		{[]string{"wget", "-q", "-T", "000005", "-O", "/dev/null", "http://127.0.0.1:1/"}, nil},
		{[]string{"curl", "-f", "-m", "+5", "http://127.0.0.1:1/"}, nil},
		{[]string{"wget", "-q", "-O", "/dev/null", "http://127.0.0.1:9999/"}, nil}, // a port the service doesn't serve to others
		{[]string{"wget", "-O"}, nil},
		{[]string{"true"}, nil},
	} {
		served := map[int]bool{1: true, 80: true, 5432: true, 8000: true, 8080: true, 8200: true, 8443: true, 9090: true}
		g, ok := httpProbe(tc.argv, served)
		if tc.want == nil {
			if ok {
				t.Errorf("%q: mapped to %+v", tc.argv, g)
			}
			continue
		}
		if !ok || g.Path != tc.want.path || g.Port.IntVal != tc.want.port || g.Scheme != corev1.URISchemeHTTP ||
			len(g.HTTPHeaders) != 1 || g.HTTPHeaders[0].Name != "Host" || g.HTTPHeaders[0].Value != tc.want.host {
			t.Errorf("%q: got %+v (%v), want %+v", tc.argv, g, ok, tc.want)
		}
	}
	// In a translated pod: every probe the httpGet when the port is one the
	// service serves to others (web: expose); the same check on a port it
	// doesn't serve (lo: a loopback-only health endpoint) and CMD-SHELL stay
	// an exec.
	check := "    healthcheck:\n      test: [\"CMD\", \"wget\", \"-q\", \"-O\", \"/dev/null\", \"http://127.0.0.1:8080/h\"]\n      start_period: 10s\n      start_interval: 2s\n"
	in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    expose: [\"8080\"]\n"+check+
		"  lo:\n    image: docker.io/library/nginx:1.29\n    expose: [\"80\"]\n"+check+
		"  sh:\n    image: docker.io/library/nginx:1.29\n    expose: [\"8080\"]\n    healthcheck:\n      test: [\"CMD-SHELL\", \"wget -q -O /dev/null http://127.0.0.1:8080/h\"]\n", "app")
	seen := 0
	for _, o := range objectsOf(t, in) {
		if o.GetKind() != "Deployment" {
			continue
		}
		cs, _, _ := unstructured.NestedSlice(o.Object, "spec", "template", "spec", "containers")
		c := cs[0].(map[string]any)
		for _, p := range []string{"readinessProbe", "livenessProbe", "startupProbe"} {
			pr, ok := c[p].(map[string]any)
			if !ok {
				if !strings.HasSuffix(o.GetName(), "--sh") || p != "startupProbe" {
					t.Errorf("%s: no %s", o.GetName(), p)
				}
				continue
			}
			_, hasGet := pr["httpGet"]
			_, hasExec := pr["exec"]
			if web := strings.HasSuffix(o.GetName(), "--web"); hasGet != web || hasExec == web {
				t.Errorf("%s %s: %v", o.GetName(), p, pr)
			}
		}
		seen++
	}
	if seen != 3 {
		t.Errorf("%d deployments", seen)
	}
}

// runtimeVector is one entry of templates' testdata/runtime_vectors.json.
type runtimeVector struct {
	Name     string            `json:"name"`
	Runtime  string            `json:"runtime"`
	Compose  string            `json:"compose"`
	Env      map[string]string `json:"env"`
	Settings map[string]string `json:"settings"`
	Ports    []struct {
		Key      string `json:"key"`
		Port     int    `json:"port"`
		Protocol string `json:"protocol"`
		Service  string `json:"service"`
	} `json:"ports"`
	Want templates.Compat `json:"want"`
}

// TestTranslatorRefusesWhatCompatRefuses: every Kubernetes vector goes
// through RuntimeCompat and the translator; a refused verdict is a
// translator refusal with one of its reasons, ok/degraded translate.
func TestTranslatorRefusesWhatCompatRefuses(t *testing.T) {
	b, err := os.ReadFile("../../templates/testdata/runtime_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vs []runtimeVector
	if err := json.Unmarshal(b, &vs); err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, v := range vs {
		if v.Runtime != "kubernetes" {
			continue
		}
		n++
		var m templates.Manifest
		env := map[string]string{}
		for k, val := range v.Env {
			env[k] = val
		}
		for _, p := range v.Ports {
			m.Ports = append(m.Ports, templates.Port{Key: p.Key, Container: p.Port, Default: p.Port, Protocol: p.Protocol, Service: p.Service})
		}
		got := templates.RuntimeCompat("kubernetes", []byte(v.Compose), m, env, 80)
		// The compose the translator sees: the vector's, with the
		// manifest ports published as the Hub's compose would.
		compose := v.Compose
		dir := t.TempDir()
		var envLines []string
		for k, val := range v.Env {
			envLines = append(envLines, k+"="+val)
		}
		os.WriteFile(filepath.Join(dir, "env"), []byte(strings.Join(envLines, "\n")+"\n"), 0o644)
		os.WriteFile(filepath.Join(dir, "compose.yml"), []byte(compose), 0o644)
		model := loadModel(t, dir, "vec")
		for _, p := range v.Ports {
			svc := p.Service
			if svc == "" {
				for _, name := range model.ServiceNames() {
					svc = name
					break
				}
			}
			s := model.Services[svc]
			s.Ports = append(s.Ports, types.ServicePortConfig{Target: uint32(p.Port), Published: itoa(p.Port), Protocol: p.Protocol})
			model.Services[svc] = s
		}
		in := Input{Instance: "vec", Template: "echo", Namespace: "portcullis-apps", Model: model, Digests: digests(model), HubImage: hubImage, BindRoots: templates.DefaultKubeBindRoots,
			TemplateFiles: map[string][]byte{"conf/x": []byte("x")}, Settings: Settings{PodCIDR: "10.42.0.0/16", ServiceCIDR: "10.43.0.0/16", NodeAddresses: []string{"192.0.2.10"}}}
		_, terr := Translate(in)
		switch got.Status {
		case templates.CompatRefused:
			var r *ErrRefused
			if !errors.As(terr, &r) {
				t.Errorf("%s: compat refused (%v), the translator didn't: %v", v.Name, got.Reasons, terr)
				continue
			}
			ok := false
			for _, reason := range got.Reasons {
				ok = ok || reason == r.Reason
			}
			if !ok {
				t.Errorf("%s: the translator refused %q, compat %q", v.Name, r.Reason, got.Reasons)
			}
		default:
			if terr != nil && !strings.Contains(terr.Error(), "template file") {
				t.Errorf("%s: compat %s, the translator refused: %v", v.Name, got.Status, terr)
			}
		}
	}
	if n < 10 {
		t.Fatalf("%d kubernetes vectors", n)
	}
}

// A published port keeps its binding: the wildcard is a LoadBalancer,
// loopback no Service, a specific address refused; a lan_only port with
// no Local networks is refused.
func TestTranslatePortBindings(t *testing.T) {
	in := inputOf(t, "services:\n  app:\n    image: docker.io/library/nginx:1.29\n    ports:\n      - \"127.0.0.1:9081:80\"\n      - \"9083:80\"\n", "pb")
	var svcs []string
	for _, o := range objectsOf(t, in) {
		if typ, _, _ := unstructured.NestedString(o.Object, "spec", "type"); o.GetKind() == "Service" && typ == "LoadBalancer" {
			svcs = append(svcs, o.GetName())
		}
	}
	if len(svcs) != 1 || svcs[0] != "pb--app-9083-tcp" {
		t.Errorf("services %v", svcs)
	}
	in = inputOf(t, "services:\n  app:\n    image: docker.io/library/nginx:1.29\n    ports:\n      - \"192.168.1.5:9080:80\"\n", "pb")
	if _, err := Translate(in); refusedErr(err) != "service app publishes 9080 on a specific address (not on Kubernetes)" {
		t.Errorf("specific address: %v", err)
	}
	in = inputOf(t, "services:\n  app:\n    image: docker.io/library/nginx:1.29\n    ports:\n      - \"445:445\"\n", "pb")
	in.LanOnly = map[int]bool{445: true}
	if _, err := Translate(in); !strings.Contains(refusedErr(err), "for the local networks only") {
		t.Errorf("lan_only without networks: %v", err)
	}
	in.Settings.LocalNetworks = []string{"fd00::/8"}
	if _, err := Translate(in); !strings.Contains(refusedErr(err), "for the local networks only") {
		t.Errorf("lan_only with IPv6 networks only: %v", err)
	}
}

// TestTranslateRootRefused: a long-running service running as uid 0 is
// refused (core's admission lets only the Hub's helpers and the one-shot
// shape run as root); a gid 0 alone is not root.
func TestTranslateRootRefused(t *testing.T) {
	for _, u := range []string{"0:0", "0", "00:1000"} {
		in := inputOf(t, "services:\n  samba:\n    image: docker.io/library/nginx:1.29\n    user: \""+u+"\"\n", "rr")
		if _, err := Translate(in); refusedErr(err) != "service samba runs as root (user 0)" {
			t.Errorf("%s: %v", u, err)
		}
	}
	in := inputOf(t, "services:\n  app:\n    image: docker.io/library/nginx:1.29\n    user: \"1000:0\"\n", "rr")
	if _, err := Translate(in); err != nil {
		t.Errorf("1000:0: %v", err)
	}
}

// oneShotCompose: app waits for perms, a root one-shot chown job.
func oneShotCompose(perms string) string {
	return "services:\n  app:\n    image: docker.io/library/nginx:1.29\n    depends_on:\n      perms:\n        condition: service_completed_successfully\n" +
		"  perms:\n    image: docker.io/library/alpine:3.24\n    user: \"0:1000\"\n    restart: \"no\"\n    read_only: true\n" + perms
}

// TestTranslateOneShotRoot: a one-shot job may run as uid 0 only in the
// ruled shape — restart no/on-failure, a Job, no ports, no routes,
// cap_drop ALL, cap_add within CHOWN, DAC_OVERRIDE, FOWNER — and its
// pod template is labelled portcullis.io/one-shot: "true", no privilege
// escalation, its read_only kept, no token.
func TestTranslateOneShotRoot(t *testing.T) {
	ok := "    cap_drop: [ALL]\n    cap_add: [CHOWN, DAC_OVERRIDE, FOWNER]\n"
	var job *unstructured.Unstructured
	for _, o := range objectsOf(t, inputOf(t, oneShotCompose(ok), "os")) {
		if o.GetKind() == "Job" {
			job = o
		}
		if o.GetKind() == "Deployment" {
			if l, _, _ := unstructured.NestedStringMap(o.Object, "spec", "template", "metadata", "labels"); l[LabelOneShot] != "" {
				t.Errorf("deployment labelled one-shot: %v", l)
			}
		}
	}
	if job == nil || job.GetName() != "os--perms" {
		t.Fatalf("no job: %v", job)
	}
	l, _, _ := unstructured.NestedStringMap(job.Object, "spec", "template", "metadata", "labels")
	if l[LabelOneShot] != "true" {
		t.Errorf("labels %v", l)
	}
	if v, _, _ := unstructured.NestedBool(job.Object, "spec", "template", "spec", "automountServiceAccountToken"); v {
		t.Error("token")
	}
	cs, _, _ := unstructured.NestedSlice(job.Object, "spec", "template", "spec", "containers")
	sc := cs[0].(map[string]any)["securityContext"].(map[string]any)
	if sc["runAsUser"] != int64(0) || sc["allowPrivilegeEscalation"] != false || sc["readOnlyRootFilesystem"] != true || sc["privileged"] != nil {
		t.Errorf("security context %v", sc)
	}
	caps := sc["capabilities"].(map[string]any)
	if fmt.Sprint(caps["drop"]) != "[ALL]" || fmt.Sprint(caps["add"]) != "[CHOWN DAC_OVERRIDE FOWNER]" {
		t.Errorf("caps %v", caps)
	}
	why := "service perms runs as root (user 0): only a one-shot job (restart no or on-failure) with cap_drop [ALL], cap_add within CHOWN, DAC_OVERRIDE, FOWNER, no ports and no routes may"
	for name, c := range map[string]string{
		"no cap_drop":      "    cap_add: [CHOWN]\n",
		"cap_drop not ALL": "    cap_drop: [NET_RAW]\n",
		"SETUID":           "    cap_drop: [ALL]\n    cap_add: [CHOWN, SETUID]\n",
		"a port":           ok + "    ports: [\"8080:80\"]\n",
		"a route":          ok + "    labels:\n      traefik.enable: \"true\"\n      traefik.http.routers.p.rule: Host(`p.example.org`)\n",
		"restart always":   strings.Replace(ok, "    cap_drop", "    restart: always\n    cap_drop", 1),
	} {
		compose := oneShotCompose(c)
		if name == "restart always" {
			compose = strings.Replace(compose, "    restart: \"no\"\n", "", 1)
		}
		if _, err := Translate(inputOf(t, compose, "os")); refusedErr(err) != why && refusedErr(err) != "service perms runs as root (user 0)" {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// TestTranslateClusterIPServices: every pod with a port gets its
// ClusterIP Service <instance>--<pod> (contract §11.2): Traefik's
// loadbalancer ports, the AI companion ports, expose and the published
// ports' targets; a route's Service ref names an existing Service port;
// a pod without any port gets none.
func TestTranslateClusterIPServices(t *testing.T) {
	in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    expose: [\"9000\"]\n    labels:\n"+
		"      traefik.enable: \"true\"\n      traefik.http.routers.web.rule: Host(`a.example.org`)\n      traefik.http.services.web.loadbalancer.server.port: \"8080\"\n"+
		"  db:\n    image: docker.io/library/postgres:17\n    expose: [\"5432\"]\n    ports: [\"127.0.0.1:15432:5432\"]\n"+
		"  tools:\n    image: docker.io/library/nginx:1.29\n"+
		"  job:\n    image: docker.io/library/alpine:3.24\n", "cs")
	in.CompanionPorts = map[string][]int{"tools": {7000}}
	got := map[string][]int64{}
	var routeRef map[string]any
	for _, o := range objectsOf(t, in) {
		if o.GetKind() == "IngressRoute" {
			routeRef = o.Object["spec"].(map[string]any)["routes"].([]any)[0].(map[string]any)["services"].([]any)[0].(map[string]any)
		}
		if o.GetKind() != "Service" {
			continue
		}
		typ, _, _ := unstructured.NestedString(o.Object, "spec", "type")
		if typ == "LoadBalancer" || o.GetName() == "cs--pods" || o.GetNamespace() == EdgeNamespace {
			continue
		}
		if typ != "" && typ != "ClusterIP" {
			t.Errorf("%s: type %s", o.GetName(), typ)
		}
		if ip, ok, _ := unstructured.NestedString(o.Object, "spec", "clusterIP"); ok && ip != "" {
			t.Errorf("%s: clusterIP %s", o.GetName(), ip)
		}
		sel, _, _ := unstructured.NestedStringMap(o.Object, "spec", "selector")
		if sel[LabelInstance] != "cs" {
			t.Errorf("%s: selector %v", o.GetName(), sel)
		}
		ports, _, _ := unstructured.NestedSlice(o.Object, "spec", "ports")
		for _, p := range ports {
			got[o.GetName()] = append(got[o.GetName()], p.(map[string]any)["port"].(int64))
		}
	}
	want := map[string][]int64{"cs--web": {8080, 9000}, "cs--db": {5432}, "cs--tools": {7000}}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("services %v, want %v", got, want)
	}
	if routeRef["name"] != "cs--web" || routeRef["port"] != int64(8080) {
		t.Errorf("route ref %v", routeRef)
	}
}

// TestTranslateCompanionAliasService: a rendered AI companion gets a
// ClusterIP Service named its gate alias portcullis-mcp-<id>--<c> (the
// name mcp-gate's upstream must carry) on its port, selecting its pod;
// mcp-gate is admitted on that port; a foreign alias or an unknown
// service is refused.
func TestTranslateCompanionAliasService(t *testing.T) {
	compose := "services:\n  app:\n    image: docker.io/library/nginx:1.29\n  tools:\n    image: docker.io/library/nginx:1.29\n    network_mode: service:app\n"
	in := inputOf(t, compose, "ca")
	in.Companions = []Companion{{Service: "tools", Alias: "portcullis-mcp-ca--tools", Port: 7000}}
	var alias *unstructured.Unstructured
	mcpIngress := false
	for _, o := range objectsOf(t, in) {
		if o.GetKind() == "Service" && o.GetName() == "portcullis-mcp-ca--tools" {
			alias = o
		}
		if o.GetKind() == "NetworkPolicy" && strings.Contains(fmt.Sprint(o.Object), "mcp-gate") && strings.Contains(fmt.Sprint(o.Object), "7000") {
			mcpIngress = true
		}
	}
	if alias == nil {
		t.Fatal("no alias Service")
	}
	sel, _, _ := unstructured.NestedStringMap(alias.Object, "spec", "selector")
	ports, _, _ := unstructured.NestedSlice(alias.Object, "spec", "ports")
	if sel[LabelInstance] != "ca" || sel[LabelService] != "app" || len(ports) != 1 || ports[0].(map[string]any)["port"] != int64(7000) {
		t.Errorf("alias Service %v", alias.Object["spec"])
	}
	if alias.GetLabels()[LabelInstance] != "ca" {
		t.Errorf("labels %v", alias.GetLabels())
	}
	if !mcpIngress {
		t.Error("no mcp-gate ingress on 7000")
	}
	// The companion's pod carries portcullis.io/mcp-companion (core's
	// mcp-gate egress selects it); no other pod does.
	in.Companions = []Companion{{Service: "tools", Alias: "portcullis-mcp-ca--tools", Port: 7000}}
	in2 := in
	in2.Model = modelOf(t, compose+"  other:\n    image: docker.io/library/nginx:1.29\n", "ca")
	in2.Digests = digests(in2.Model)
	for _, o := range objectsOf(t, in2) {
		if o.GetKind() != "Deployment" {
			continue
		}
		l, _, _ := unstructured.NestedStringMap(o.Object, "spec", "template", "metadata", "labels")
		if want := map[string]string{"ca--app": "true", "ca--other": ""}[o.GetName()]; l[LabelMCPCompanion] != want {
			t.Errorf("%s: mcp-companion %q", o.GetName(), l[LabelMCPCompanion])
		}
	}
	for _, c := range []Companion{{Service: "tools", Alias: "portcullis-mcp-other--tools", Port: 7000}, {Service: "nope", Alias: "portcullis-mcp-ca--nope", Port: 7000},
		{Service: "tools", Alias: "portcullis-mcp-ca--tools", Port: 0}, {Service: "tools", Alias: "portcullis-mcp-ca--Tools", Port: 7000}} {
		in.Companions = []Companion{c}
		if _, err := Translate(in); refusedErr(err) == "" {
			t.Errorf("%+v: %v", c, err)
		}
	}
}

// TestTranslatePodDNS: compose service names resolve to the instance's
// pods: a headless Service <instance>--pods (publishNotReadyAddresses),
// each pod hostname = its compose service, subdomain = that Service, the
// instance's search domain first; the vpn gateway's netns members share
// their owner's pod (no name of their own, as on Docker). Names that
// can't be pod DNS names are refused.
func TestTranslatePodDNS(t *testing.T) {
	compose := "services:\n  web:\n    image: docker.io/library/nginx:1.29\n  db:\n    image: docker.io/library/postgres:17\n" +
		"  side:\n    image: docker.io/library/nginx:1.29\n    network_mode: service:web\n"
	var headless *unstructured.Unstructured
	pods := map[string]map[string]any{}
	for _, o := range objectsOf(t, inputOf(t, compose, "dn")) {
		switch o.GetKind() {
		case "Service":
			if o.GetName() == "dn--pods" {
				headless = o
			}
		case "Deployment", "Job":
			spec, _, _ := unstructured.NestedMap(o.Object, "spec", "template", "spec")
			pods[o.GetName()] = spec
		}
	}
	if headless == nil {
		t.Fatal("no headless Service")
	}
	spec := headless.Object["spec"].(map[string]any)
	if spec["clusterIP"] != "None" || spec["publishNotReadyAddresses"] != true || fmt.Sprint(spec["selector"]) != "map[portcullis.io/instance:dn]" {
		t.Errorf("headless %v", spec)
	}
	if len(pods) != 2 {
		t.Fatalf("pods %v", slices.Sorted(mapKeys(pods)))
	}
	for name, svc := range map[string]string{"dn--web": "web", "dn--db": "db"} {
		p := pods[name]
		if p["hostname"] != svc || p["subdomain"] != "dn--pods" {
			t.Errorf("%s: hostname %v subdomain %v", name, p["hostname"], p["subdomain"])
		}
		if s := fmt.Sprint(p["dnsConfig"]); s != "map[searches:[dn--pods.portcullis-apps.svc.cluster.local]]" {
			t.Errorf("%s: dnsConfig %s", name, s)
		}
	}
	for c, why := range map[string]string{
		"services:\n  my_db:\n    image: docker.io/library/postgres:17\n": "service my_db: its name isn't a DNS label without \"--\" (not on Kubernetes)",
		"services:\n  Web:\n    image: docker.io/library/nginx:1.29\n":    "service Web: its name isn't a DNS label without \"--\" (not on Kubernetes)",
		"services:\n  a--b:\n    image: docker.io/library/nginx:1.29\n":   "service a--b: its name isn't a DNS label without \"--\" (not on Kubernetes)",
	} {
		if _, err := Translate(inputOf(t, c, "dn")); refusedErr(err) != why {
			t.Errorf("%q: %v", c, err)
		}
	}
	// The Hub's own companion alias is the alias Service, not refused.
	in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    networks:\n      default:\n        aliases: [portcullis-mcp-dn--tok]\n", "dn")
	in.Companions = []Companion{{Service: "web", Alias: "portcullis-mcp-dn--tok", Port: 80}}
	if _, err := Translate(in); err != nil {
		t.Errorf("companion alias: %v", err)
	}
}

// TestTranslateOneShotRootMounts: a root one-shot job mounts no host path
// (on Kubernetes a host bind is a shared folder), writable or not; its
// own PVC and emptyDir are fine; a root group
// is refused; no fsGroup 0 is ever
// emitted.
func TestTranslateOneShotRootMounts(t *testing.T) {
	ok := "    cap_drop: [ALL]\n    cap_add: [CHOWN]\n"
	for vols, why := range map[string]string{
		"    volumes: [\"/srv/share:/data\"]\n":    "service perms runs as root with a host bind",
		"    volumes: [\"/srv/share:/data:ro\"]\n": "service perms runs as root with a host bind",
	} {
		if _, err := Translate(inputOf(t, oneShotCompose(ok+vols), "os")); refusedErr(err) != why {
			t.Errorf("%q: %v", vols, err)
		}
	}
	compose := strings.Replace(oneShotCompose(ok+"    volumes: [\"data:/data\", \"/scratch\"]\n"),
		"  app:\n    image: docker.io/library/nginx:1.29\n", "  app:\n    image: docker.io/library/nginx:1.29\n    user: \"1000:1000\"\n    volumes: [\"data:/srv/data\"]\n", 1)
	in := inputOf(t, compose+"volumes:\n  data: {}\n", "os")
	for _, o := range objectsOf(t, in) {
		if g, ok, _ := unstructured.NestedInt64(o.Object, "spec", "template", "spec", "securityContext", "fsGroup"); ok && g == 0 {
			t.Errorf("%s: fsGroup 0", o.GetName())
		}
	}
	// A root job's volume must be owned by a non-root service.
	if _, err := Translate(inputOf(t, oneShotCompose(ok+"    volumes: [\"data:/data\"]\n")+"volumes:\n  data: {}\n", "os")); !strings.Contains(refusedErr(err), "no non-root service mounts") {
		t.Errorf("unowned root volume: %v", err)
	}
	for _, u := range []string{"0:0\"", "0\"", "0:1000\"\n    group_add: [\"0\"]"} {
		in := inputOf(t, "services:\n  app:\n    image: docker.io/library/nginx:1.29\n    user: \""+u+"\n    restart: \"no\"\n    cap_drop: [ALL]\n", "fg")
		if _, err := Translate(in); !strings.Contains(refusedErr(err), "runs as root with group 0") {
			t.Errorf("%q: %v", u, err)
		}
	}
	for _, u := range []string{"1000:0", "0:1000"} {
		in := inputOf(t, "services:\n  app:\n    image: docker.io/library/nginx:1.29\n    user: \""+u+"\"\n    restart: \"no\"\n    cap_drop: [ALL]\n", "fg")
		for _, o := range objectsOf(t, in) {
			if g, ok, _ := unstructured.NestedInt64(o.Object, "spec", "template", "spec", "securityContext", "fsGroup"); ok && g == 0 {
				t.Errorf("%s: fsGroup 0", u)
			}
		}
	}
}

// TestTranslateAliases: a network alias or container_name gets a
// ClusterIP Service <instance>--<alias> on the aliased pod's ports, in
// the first step (before any pod), and Plan.Aliases names it; refused:
// an alias that isn't a DNS label, is a compose name, names two
// services, or whose pod declares no port.
func TestTranslateAliases(t *testing.T) {
	compose := "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    expose: [\"8080\"]\n    container_name: www\n    networks:\n      default:\n        aliases: [web-internal]\n" +
		"  side:\n    image: docker.io/library/nginx:1.29\n    network_mode: service:web\n"
	p, err := Translate(inputOf(t, compose, "al"))
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(p.Aliases) != "map[web-internal:al--web-internal www:al--www]" {
		t.Errorf("aliases %v", p.Aliases)
	}
	found := 0
	for _, o := range p.Steps[0].Objects {
		if o.GetKind() == "Service" && (o.GetName() == "al--web-internal" || o.GetName() == "al--www") {
			found++
			sel, _, _ := unstructured.NestedStringMap(o.Object, "spec", "selector")
			ports, _, _ := unstructured.NestedSlice(o.Object, "spec", "ports")
			if sel[LabelService] != "web" || len(ports) != 1 || ports[0].(map[string]any)["port"] != int64(8080) {
				t.Errorf("%s: %v", o.GetName(), o.Object["spec"])
			}
		}
	}
	if found != 2 {
		t.Errorf("%d alias Services in the first step", found)
	}
	img := "    image: docker.io/library/nginx:1.29\n"
	for c, why := range map[string]string{
		"services:\n  web:\n" + img + "    expose: [\"80\"]\n    networks:\n      default:\n        aliases: [Web_1]\n":                                                                                                         "service web answers to alias Web_1, not a DNS label without \"--\" (not on Kubernetes)",
		"services:\n  web:\n" + img + "    expose: [\"80\"]\n    networks:\n      default:\n        aliases: [db]\n  db:\n" + img:                                                                                               "service web answers to alias db, also a compose service name",
		"services:\n  a:\n" + img + "    expose: [\"80\"]\n    networks:\n      default:\n        aliases: [x-internal]\n  b:\n" + img + "    expose: [\"80\"]\n    networks:\n      default:\n        aliases: [x-internal]\n": "alias x-internal names two services (a, b)",
		"services:\n  web:\n" + img + "    networks:\n      default:\n        aliases: [web-internal]\n":                                                                                                                        "service web answers to alias web-internal but serves no declared port (expose it)",
	} {
		if _, err := Translate(inputOf(t, c, "al")); refusedErr(err) != why {
			t.Errorf("%q: %v", c, err)
		}
	}
}

// TestTemplateFilesInstanceOwned: the template-folder binds of any pod
// come from one ConfigMap the instance owns, <instance>--tpl-<hash10>
// (labelled with the instance), mounted read-only; two instances of one
// template never share it; a root one-shot job may mount it.
func TestTemplateFilesInstanceOwned(t *testing.T) {
	compose := oneShotCompose("    cap_drop: [ALL]\n    cap_add: [CHOWN]\n    volumes: [\"./templates/x/fetch.sh:/fetch.sh:ro\"]\n")
	names := map[string]bool{}
	for _, inst := range []string{"a1", "a2"} {
		in := inputOf(t, compose, inst)
		in.TemplateFiles = map[string][]byte{"fetch.sh": []byte("echo")}
		var cm string
		for _, o := range objectsOf(t, in) {
			if o.GetKind() == "ConfigMap" && strings.HasPrefix(o.GetName(), inst+"--tpl-") {
				cm = o.GetName()
				if o.GetLabels()[LabelInstance] != inst || len(cm) != len(inst)+len("--tpl-")+10 {
					t.Errorf("%s labels %v", cm, o.GetLabels())
				}
			}
			if o.GetKind() == "Job" {
				vs, _, _ := unstructured.NestedSlice(o.Object, "spec", "template", "spec", "volumes")
				if !strings.Contains(fmt.Sprint(vs), "name:"+inst+"--tpl-") {
					t.Errorf("job volumes %v", vs)
				}
			}
		}
		if cm == "" {
			t.Fatalf("%s: no instance-owned template ConfigMap", inst)
		}
		names[cm] = true
	}
	if len(names) != 2 {
		t.Errorf("shared: %v", names)
	}
}

// TestTranslateHostPathNonRoot: a service binding a host path needs a
// numeric user (else refused, as kubeCompat does); every container of a
// pod with a hostPath volume (init containers included) runs with
// runAsNonRoot and no privilege escalation.
func TestTranslateHostPathNonRoot(t *testing.T) {
	if _, err := Translate(inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    volumes: [\"/srv/share:/data\"]\n", "hp")); refusedErr(err) != "service web binds a host path but has no numeric user" {
		t.Errorf("no user: %v", err)
	}
	in := inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    user: \"1000:1000\"\n    volumes: [\"/srv/share:/data\", \"data:/var/lib/x\"]\n"+
		"  side:\n    image: docker.io/library/nginx:1.29\n    user: \"1001:1001\"\n    network_mode: service:web\nvolumes:\n  data: {}\n", "hp")
	for _, o := range objectsOf(t, in) {
		if o.GetKind() != "Deployment" {
			continue
		}
		spec, _, _ := unstructured.NestedMap(o.Object, "spec", "template", "spec")
		var all []any
		for _, k := range []string{"containers", "initContainers"} {
			if cs, ok := spec[k].([]any); ok {
				all = append(all, cs...)
			}
		}
		if len(all) < 3 {
			t.Fatalf("containers %d", len(all))
		}
		for _, c := range all {
			cm := c.(map[string]any)
			sc, _ := cm["securityContext"].(map[string]any)
			if sc["runAsNonRoot"] != true || sc["allowPrivilegeEscalation"] != false {
				t.Errorf("%s: %v", cm["name"], sc)
			}
		}
	}
	for _, o := range objectsOf(t, in) {
		if o.GetKind() == "Deployment" {
			if v, _, _ := unstructured.NestedString(o.Object, "spec", "template", "spec", "securityContext", "supplementalGroupsPolicy"); v != "Strict" {
				t.Errorf("supplementalGroupsPolicy %q, want Strict", v)
			}
		}
	}
	// Without a hostPath nothing is forced.
	for _, o := range objectsOf(t, inputOf(t, "services:\n  web:\n    image: docker.io/library/nginx:1.29\n    user: \"1000:1000\"\n", "np")) {
		if o.GetKind() == "Deployment" {
			cs, _, _ := unstructured.NestedSlice(o.Object, "spec", "template", "spec", "containers")
			if sc, _ := cs[0].(map[string]any)["securityContext"].(map[string]any); sc["runAsNonRoot"] != nil {
				t.Errorf("forced without a hostPath: %v", sc)
			}
		}
	}
}

// TestOwnedObjectsLabelled: every Service, Secret and NetworkPolicy the
// Hub creates carries portcullis.io/owner: hub (core's admission lets a
// non-CLI identity update or delete only those), in both namespaces;
// the probe's policies too.
func TestOwnedObjectsLabelled(t *testing.T) {
	for _, c := range []string{"basic", "jobs", "sidecar", "ports", "vpn-gateway", "person-secret", "datafile"} {
		in := baseInput(t, "testdata/translate/"+c, c)
		p, err := Translate(in)
		if err != nil {
			t.Fatalf("%s: %v", c, err)
		}
		for _, o := range p.Objects() {
			if ownedKinds[o.GetKind()] && o.GetLabels()[LabelOwner] != OwnerHub {
				t.Errorf("%s: %s %s labels %v", c, o.GetKind(), o.GetName(), o.GetLabels())
			}
		}
	}
	// PVCs too (core judges a PVC update or delete by its old object).
	for _, o := range objectsOf(t, baseInput(t, "testdata/translate/jobs", "jobs")) {
		if o.GetKind() == "PersistentVolumeClaim" && (o.GetLabels()[LabelOwner] != OwnerHub || o.GetLabels()[LabelInstance] != "jobs") {
			t.Errorf("pvc %s labels %v", o.GetName(), o.GetLabels())
		}
	}
	for _, np := range probePolicies(ns) {
		if np.Labels[LabelOwner] != OwnerHub {
			t.Errorf("probe policy %s: %v", np.Name, np.Labels)
		}
	}
}

// TestRoutesNeverAttachElsewhere: no IngressRoute the Hub renders sets
// parentRefs (multi-layer routing under another route), ingressClassName
// or a route syntax other than the default.
func TestRoutesNeverAttachElsewhere(t *testing.T) {
	for name, labels := range ingressCases {
		objs, err := IngressObjects("app", EdgeNamespace, ns, labels)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		for _, o := range objs {
			if o.GetKind() != "IngressRoute" {
				continue
			}
			spec := o.Object["spec"].(map[string]any)
			for _, k := range []string{"parentRefs", "ingressClassName"} {
				if _, ok := spec[k]; ok {
					t.Errorf("%s: %s sets %s", name, o.GetName(), k)
				}
			}
			for _, r := range spec["routes"].([]any) {
				if s, ok := r.(map[string]any)["syntax"]; ok && s != "v3" {
					t.Errorf("%s: route syntax %v", name, s)
				}
			}
		}
	}
	// A label asking for them is refused, never passed through.
	for _, f := range []string{"parentrefs", "ingressclassname", "rulesyntax"} {
		_, err := IngressObjects("app", EdgeNamespace, ns, map[string]map[string]string{"web": {"traefik.http.routers.r.rule": "Host(`a.example.org`)", "traefik.http.routers.r." + f: "x",
			"traefik.http.services.web.loadbalancer.server.port": "80"}})
		if refusedErr(err) == "" {
			t.Errorf("router %s accepted: %v", f, err)
		}
	}
}
