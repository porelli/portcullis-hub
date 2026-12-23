package httpapi

import (
	"context"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/portcullis/hub/internal/docker"
	dockerrt "github.com/portcullis/hub/internal/runtime/docker"
)

// countingEngine counts the engine reads GET /api/templates/status/{id}
// and /api/templates/logs/{id} make.
type countingEngine struct {
	*fakeEngine
	reads atomic.Int64
}

func (e *countingEngine) ListContainers(ctx context.Context, f docker.Filters) ([]docker.Container, error) {
	e.reads.Add(1)
	return e.fakeEngine.ListContainers(ctx, f)
}

func (e *countingEngine) Logs(ctx context.Context, id string, n int, ts bool) ([]byte, error) {
	e.reads.Add(1)
	return e.fakeEngine.Logs(ctx, id, n, ts)
}

// TestReadOnlyPrefixHandlersAreGETOnly: the read-only routes registered
// without a method (GET /api/sources, /api/status, /api/templates,
// /api/templates/logs/{id}, /api/templates/status/{id}) answer any other
// method 405 "GET only" before reaching the Hub or the engine, and still
// answer GET.
func TestReadOnlyPrefixHandlersAreGETOnly(t *testing.T) {
	var eng *countingEngine
	e := newInstEnvWith(t, t.TempDir(), nil, func(f *fakeEngine) dockerrt.Engine {
		eng = &countingEngine{fakeEngine: f}
		return eng
	})
	var hubCalls atomic.Int64
	e.s.callHook = func(string, ...any) { hubCalls.Add(1) }
	paths := []string{"/api/sources", "/api/status", "/api/templates", "/api/templates/logs/grafana", "/api/templates/status/grafana"}
	before := eng.reads.Load()
	for _, p := range paths {
		for _, m := range []string{"POST", "PUT", "DELETE", "HEAD"} {
			code, body := e.do(t, "root", m, p, "{}")
			if m == "HEAD" { // no body on a HEAD answer
				if code != 405 {
					t.Errorf("HEAD %s = %d, want 405", p, code)
				}
				continue
			}
			if code != 405 || strings.TrimSpace(body) != "GET only" {
				t.Errorf("%s %s = %d %q, want 405 \"GET only\"", m, p, code, body)
			}
		}
	}
	if n := eng.reads.Load() - before; n != 0 || hubCalls.Load() != 0 {
		t.Errorf("refused methods reached the Hub: %d engine reads, %d recorded Hub calls", n, hubCalls.Load())
	}
	for _, p := range paths {
		if code, body := e.do(t, "root", "GET", p, ""); code != 200 {
			t.Errorf("GET %s = %d %q, want 200", p, code, body)
		}
	}
	// The GETs do read the engine: the count above can see a leak.
	if eng.reads.Load() == before {
		t.Error("GET status/logs made no engine read: the refused-method check proves nothing")
	}
}
