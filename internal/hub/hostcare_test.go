package hub

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
)

type hostCareFixture struct {
	*fixture
	dir   string // HostCareDir, not made
	clock atomic.Int64
}

func newHostCareFixture(t *testing.T) *hostCareFixture {
	t.Helper()
	f := &hostCareFixture{}
	f.fixture = newFixtureExtra(t, nil, func(root string, c *Config) {
		f.dir = filepath.Join(root, "hostcare-data", "hub")
		c.HostCareDir = f.dir
	})
	f.clock.Store(time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC).Unix())
	f.h.srvT.now = f.now
	return f
}

func (f *hostCareFixture) now() time.Time { return time.Unix(f.clock.Load(), 0).UTC() }

func (f *hostCareFixture) mount(t *testing.T) {
	t.Helper()
	if err := os.MkdirAll(f.dir, 0o750); err != nil {
		t.Fatal(err)
	}
}

// loop runs the publisher with a ticker the test drives. tick returns once
// the loop took it, so a second tick proves the first pass ended.
func (f *hostCareFixture) loop(t *testing.T) (tick func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	ch := make(chan time.Time)
	done := make(chan struct{})
	go func() {
		defer close(done)
		f.h.runHostCareOps(ctx, ch)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	return func() {
		t.Helper()
		select {
		case ch <- time.Time{}:
		case <-time.After(5 * time.Second):
			t.Fatal("the loop takes no tick")
		}
	}
}

// waitOps polls running-ops.json for up to 1 s until ok accepts it.
func (f *hostCareFixture) waitOps(t *testing.T, ok func(hostcare.RunningOps) bool) hostcare.RunningOps {
	t.Helper()
	var last string
	for end := time.Now().Add(time.Second); time.Now().Before(end); time.Sleep(2 * time.Millisecond) {
		b, err := os.ReadFile(filepath.Join(f.dir, "running-ops.json"))
		if err != nil {
			last = err.Error()
			continue
		}
		o, err := hostcare.DecodeRunningOps(b, f.now())
		if err != nil {
			last = err.Error()
			continue
		}
		if ok(o) {
			return o
		}
		last = string(b)
	}
	t.Fatalf("running-ops.json not as wanted within 1 s: %s", last)
	return hostcare.RunningOps{}
}

func runningRec(opID string, at time.Time) OpRecord {
	return OpRecord{Op: OpBackup, OpID: opID, At: at, Running: true}
}

func TestRunningOpsListsOnlyRunning(t *testing.T) {
	f := newHostCareFixture(t)
	at := time.Date(2026, 12, 28, 10, 58, 0, 999e6, time.FixedZone("x", 3600))
	f.h.PutOpForTest("grafana", runningRec("a1b2c3d4e5f60718", at))
	f.h.PutOpForTest("_doctor", runningRec("b1b2c3d4e5f60718", at))
	f.h.PutOpForTest("other", OpRecord{Op: OpBackup, OpID: "c1b2c3d4e5f60718", At: at})
	f.h.PutOpForTest("noid", runningRec("", at))
	o := f.h.RunningOps()
	want := []hostcare.Op{
		{OpID: "b1b2c3d4e5f60718", Op: "backup", Key: "_doctor", StartedAt: time.Date(2026, 12, 28, 9, 58, 0, 0, time.UTC)},
		{OpID: "a1b2c3d4e5f60718", Op: "backup", Key: "grafana", StartedAt: time.Date(2026, 12, 28, 9, 58, 0, 0, time.UTC)},
		// An id the readers refuse is replaced, never left out.
		{OpID: "0000000000000000", Op: "backup", Key: "noid", StartedAt: time.Date(2026, 12, 28, 9, 58, 0, 0, time.UTC)},
	}
	if o.V != 1 || !o.WrittenAt.Equal(f.now()) || fmt.Sprint(o.Ops) != fmt.Sprint(want) {
		t.Fatalf("RunningOps = %+v", o)
	}
	if _, err := hostcare.EncodeRunningOps(o); err != nil {
		t.Fatal(err)
	}
}

// A record the readers would refuse still reads as running: the document
// always encodes and lists it.
func TestRunningOpsSubstitutesBadFields(t *testing.T) {
	f := newHostCareFixture(t)
	f.h.PutOpForTest("bad key", OpRecord{Op: "Bad Op!", OpID: "XYZ", At: time.Date(20000, 1, 1, 0, 0, 0, 0, time.UTC), Running: true})
	o := f.h.RunningOps()
	want := []hostcare.Op{{OpID: "0000000000000000", Op: "hub_op", Key: "_hub", StartedAt: f.now()}}
	if fmt.Sprint(o.Ops) != fmt.Sprint(want) {
		t.Fatalf("ops = %+v", o.Ops)
	}
	if _, err := hostcare.EncodeRunningOps(o); err != nil {
		t.Fatal(err)
	}
}

func TestRunningOpsCapped256(t *testing.T) {
	f := newHostCareFixture(t)
	for i := range 300 {
		f.h.PutOpForTest(fmt.Sprintf("app-%03d", i), runningRec(fmt.Sprintf("%016x", i), f.now()))
	}
	o := f.h.RunningOps()
	if len(o.Ops) != 256 || o.Ops[0].Key != "app-000" || o.Ops[255].Key != "app-255" {
		t.Fatalf("%d ops", len(o.Ops))
	}
	if _, err := hostcare.EncodeRunningOps(o); err != nil {
		t.Fatal(err)
	}
}

func TestRunHostCareOpsWritesWithin1sOfChange(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.loop(t)
	f.waitOps(t, func(o hostcare.RunningOps) bool { return len(o.Ops) == 0 })
	// A saved record; no tick.
	f.h.recordOp("grafana", runningRec("a1b2c3d4e5f60718", f.now()))
	f.waitOps(t, func(o hostcare.RunningOps) bool { return len(o.Ops) == 1 && o.Ops[0].Key == "grafana" })
	// finishOp's save.
	f.h.finishOp("grafana", OpRestart, nil, false)
	f.waitOps(t, func(o hostcare.RunningOps) bool { return len(o.Ops) == 0 })
}

func TestRunningOpsEmptyIsFreshEveryMinute(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	tick := f.loop(t)
	f.waitOps(t, func(o hostcare.RunningOps) bool { return o.WrittenAt.Equal(f.now()) })
	for range 3 {
		f.clock.Add(60)
		tick()
		o := f.waitOps(t, func(o hostcare.RunningOps) bool { return o.WrittenAt.Equal(f.now()) })
		if o.Ops == nil || len(o.Ops) != 0 {
			t.Fatalf("ops = %#v", o.Ops)
		}
	}
}

func TestRunHostCareOpsNeverCreatesDir(t *testing.T) {
	f := newHostCareFixture(t)
	logs := captureLog(t)
	tick := f.loop(t)
	for range 5 {
		tick()
	}
	if _, err := os.Lstat(filepath.Dir(f.dir)); !os.IsNotExist(err) {
		t.Fatalf("the directory was made: %v", err)
	}
	if n := strings.Count(logs.String(), "host care"); n != 0 {
		t.Fatalf("%d log lines while off", n)
	}
}

func TestRunHostCareOpsWritesOnceMounted(t *testing.T) {
	f := newHostCareFixture(t)
	tick := f.loop(t)
	tick()
	f.mount(t)
	f.clock.Add(60)
	tick()
	f.waitOps(t, func(o hostcare.RunningOps) bool { return o.WrittenAt.Equal(f.now()) })
}

func TestRunHostCareOpsLogsWriteErrorOnce(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	// The rename onto a directory fails, with a new temporary name each time.
	if err := os.Mkdir(filepath.Join(f.dir, "running-ops.json"), 0o750); err != nil {
		t.Fatal(err)
	}
	logs := captureLog(t)
	tick := f.loop(t)
	for range 5 {
		tick()
	}
	if n := strings.Count(logs.String(), "host care"); n != 1 {
		t.Fatalf("%d log lines, want 1", n)
	}
}

func TestRunHostCareOpsLogsAgainAfterRecovery(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	path := filepath.Join(f.dir, "running-ops.json")
	block := func() {
		if err := os.Mkdir(path, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	block()
	logs := captureLog(t)
	tick := f.loop(t)
	tick()
	tick() // the first pass after the start has ended
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	tick()
	f.waitOps(t, func(hostcare.RunningOps) bool { return true })
	tick() // that pass has ended: nothing is writing
	tick()
	// A pass still running may put the file back before the mkdir: retry.
	for end := time.Now().Add(time.Second); ; {
		os.Remove(path)
		err := os.Mkdir(path, 0o750)
		if err == nil {
			break
		}
		if time.Now().After(end) {
			t.Fatal(err)
		}
	}
	tick()
	tick()
	if n := strings.Count(logs.String(), "host care"); n != 2 {
		t.Fatalf("%d log lines, want 2", n)
	}
}
