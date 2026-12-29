package doctor

import (
	"slices"
	"strings"
	"testing"
)

// engine_api_old: a Docker engine below Engine API 1.44, on the primary
// or a worker; never Podman (its compat API is always 1.41), an unknown
// API, a worker without /v1/info or a revoked one.
func TestEngineAPIOld(t *testing.T) {
	run := func(in *Inputs) []Finding { return engineAPICheck{}.Run(in) }
	if !slices.Contains(Kinds(), KindEngineAPIOld) {
		t.Fatalf("%s not registered", KindEngineAPIOld)
	}
	for _, e := range []*EngineIn{nil, {Runtime: "docker"}, {Runtime: "docker", APIVersion: "1.44"}, {Runtime: "docker", APIVersion: "1.51"},
		{Runtime: "docker", APIVersion: "unknown"}, {Runtime: "podman", APIVersion: "1.41"}, {Runtime: "kubernetes", APIVersion: "1.20"}} {
		if f := run(&Inputs{Engine: e}); len(f) != 0 {
			t.Errorf("%+v fired: %+v", e, f)
		}
	}
	f := run(&Inputs{Engine: &EngineIn{Runtime: "docker", APIVersion: "1.43"}})
	if len(f) != 1 || f[0].Severity != Warning || f[0].Class != FixExplain || f[0].Kind != KindEngineAPIOld ||
		!strings.Contains(f[0].Title, "the primary") || !strings.Contains(f[0].Title, "API 1.43") || !strings.Contains(f[0].Title, "Docker Engine 25") ||
		len(f[0].Steps) == 0 || !strings.Contains(f[0].Steps[0], "Docker Engine 25 or later") {
		t.Fatalf("primary 1.43: %+v", f)
	}
	srv := &ServersIn{Servers: []ServerIn{
		{ID: "w1", Name: "nas", State: "online", Info: true, Runtime: "docker", EngineAPI: "1.41", Instances: []string{"a", "b"}},
		{ID: "w2", State: "online", Info: true, Runtime: "docker", EngineAPI: "1.47"},
		{ID: "w3", State: "online", Info: true, Runtime: "podman", EngineAPI: "1.41"},
		{ID: "w4", State: "online", Info: false, Runtime: "docker", EngineAPI: "1.20"},
		{ID: "w5", State: "revoked", Info: true, Runtime: "docker", EngineAPI: "1.20"},
		{ID: "w6", State: "offline", Info: true, Runtime: "docker", EngineAPI: "1.43"},
	}}
	f = run(&Inputs{Engine: &EngineIn{Runtime: "docker", APIVersion: "1.48"}, Servers: srv})
	if len(f) != 2 || !strings.Contains(f[0].Title, "server nas (w1)") || !slices.Equal(f[0].Instances, []string{"a", "b"}) ||
		!strings.Contains(f[1].Title, "server w6") || f[0].FP == f[1].FP {
		t.Fatalf("servers: %+v", f)
	}
	// The fingerprint follows the subject, not the version text.
	g := run(&Inputs{Servers: &ServersIn{Servers: []ServerIn{{ID: "w1", Name: "nas", State: "online", Info: true, Runtime: "docker", EngineAPI: "1.40"}}}})
	if len(g) != 1 || g[0].FP != f[0].FP || g[0].Inputs == f[0].Inputs {
		t.Fatalf("fingerprint / inputs: %+v vs %+v", g, f[0])
	}
}
