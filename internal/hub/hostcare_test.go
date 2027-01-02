package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/runtime"
)

type hostCareFixture struct {
	*fixture
	dir    string // HostCareDir, not made
	status string // HostCareStatusFile, not written
	clock  atomic.Int64
}

func newHostCareFixture(t *testing.T) *hostCareFixture {
	t.Helper()
	f := &hostCareFixture{}
	f.fixture = newFixtureExtra(t, nil, func(root string, c *Config) {
		f.dir = filepath.Join(root, "hostcare-data", "hub")
		c.HostCareDir = f.dir
		f.status = filepath.Join(root, "hostcare-data", "host", "status.json")
		c.HostCareStatusFile = f.status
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

// loop runs the publisher with a ticker the test drives and nothing else:
// op record changes start no pass. It returns once the first pass ended,
// and tick returns once the pass its tick started ended, so between calls
// no pass runs and the test may change the files freely.
func (f *hostCareFixture) loop(t *testing.T) (tick func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	ch := make(chan time.Time)
	passes := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		f.h.runHostCareOps(ctx, ch, nil, func() {
			select {
			case passes <- struct{}{}:
			case <-ctx.Done():
			}
		})
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	ended := func() {
		t.Helper()
		select {
		case <-passes:
		case <-time.After(5 * time.Second):
			t.Fatal("the pass doesn't end")
		}
	}
	ended()
	return func() {
		t.Helper()
		select {
		case ch <- time.Time{}:
		case <-time.After(5 * time.Second):
			t.Fatal("the loop takes no tick")
		}
		ended()
	}
}

// loopChanges runs the publisher as RunHostCareOps does: a pass on every op
// record change, no ticks.
func (f *hostCareFixture) loopChanges(t *testing.T) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		f.h.runHostCareOps(ctx, nil, f.h.hostcareOpsChanged, nil)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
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
	f.loopChanges(t)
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
		t.Fatalf("%d log lines while off:\n%s", n, logs.String())
	}
}

func TestRunHostCareOpsWritesOnceMounted(t *testing.T) {
	f := newHostCareFixture(t)
	tick := f.loop(t)
	tick()
	f.mount(t)
	f.clock.Add(60)
	tick()
	b, err := os.ReadFile(filepath.Join(f.dir, "running-ops.json"))
	if err != nil {
		t.Fatal(err)
	}
	if o, err := hostcare.DecodeRunningOps(b, f.now()); err != nil || !o.WrittenAt.Equal(f.now()) {
		t.Fatalf("running-ops.json = %s, %v", b, err)
	}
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
		t.Fatalf("%d log lines, want 1:\n%s", n, logs.String())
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
	// Every change below happens while no pass runs (loop, tick): a pass
	// that saw a half-made change would fail with another class.
	tick := f.loop(t) // failed, logged
	tick()            // failed again, not logged
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	tick() // written: recovered
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := hostcare.DecodeRunningOps(b, f.now()); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	block()
	tick() // failed, logged again
	tick() // failed again, not logged
	if n := strings.Count(logs.String(), "host care"); n != 2 {
		t.Fatalf("%d log lines, want 2:\n%s", n, logs.String())
	}
}

// writeStatus writes the vectors' full primary status with written_at now
// and settings.seq seq.
func (f *hostCareFixture) writeStatus(t *testing.T, seq uint64, edit ...func(*hostcare.Status)) {
	t.Helper()
	raw, err := os.ReadFile("../hostcare/testdata/contract/status/v1/status_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vectors struct {
		Cases []struct {
			Doc json.RawMessage `json:"doc"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &vectors); err != nil {
		t.Fatal(err)
	}
	s, err := hostcare.DecodeStatus(vectors.Cases[0].Doc)
	if err != nil {
		t.Fatal(err)
	}
	s.WrittenAt, s.Settings.Seq, s.Settings.Refused = f.now(), &seq, nil
	for _, e := range edit {
		e(&s)
	}
	b, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(f.status), 0o750); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(f.status, b, 0o640); err != nil {
		t.Fatal(err)
	}
}

func (f *hostCareFixture) onDisk(t *testing.T) hostcare.Settings {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(f.dir, "settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	s, err := hostcare.DecodeSettings(b)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func (f *hostCareFixture) view(t *testing.T) hostcare.View {
	t.Helper()
	v, err := f.h.HostCare(context.Background(), "primary")
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func settingsInput() SettingsInput {
	return SettingsInput{Mode: "C", GraceDays: 14, Updates: "security",
		Window: hostcare.Window{Days: []string{"sun", "wed"}, Start: "03:00", Minutes: 120}}
}

var hostCareAdmin = directory.Actor{User: "alice"}

func (f *hostCareFixture) save(t *testing.T) uint64 {
	t.Helper()
	seq, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "primary", settingsInput())
	if err != nil {
		t.Fatal(err)
	}
	return seq
}

func (f *hostCareFixture) audit() *fakeAudit {
	a := &fakeAudit{}
	f.h.SetAudit(a)
	return a
}

func TestHostCareSettingsSeqFromStatusPlusOne(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	a := f.audit()
	if seq := f.save(t); seq != 8 {
		t.Fatalf("seq = %d, want 8", seq)
	}
	s := f.onDisk(t)
	if s.Seq != 8 || s.Actor != "alice" || !s.WrittenAt.Equal(f.now()) || !slices.Equal(s.Window.Days, []string{"wed", "sun"}) {
		t.Fatalf("settings.json = %+v", s)
	}
	e := a.last()
	want := "server=primary seq=8 mode=C window=wed,sun@03:00+120 grace=14 updates=security"
	if e.Action != "host.settings" || e.Actor != "alice" || e.Target != "primary" || e.Result != "ok" || e.Detail != want {
		t.Fatalf("audit = %+v", e)
	}
}

func TestHostCareSettingsSeqAboveOwnFileAndMemory(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	f.save(t)
	// Memory: the file is gone and the status is behind.
	if err := os.Remove(filepath.Join(f.dir, "settings.json")); err != nil {
		t.Fatal(err)
	}
	if seq := f.save(t); seq != 9 {
		t.Fatalf("seq from memory = %d, want 9", seq)
	}
	// File: a restarted Hub, the status unreadable.
	f.h.hostcare.seq = 0
	if err := os.WriteFile(f.status, []byte("{"), 0o640); err != nil {
		t.Fatal(err)
	}
	if seq := f.save(t); seq != 10 {
		t.Fatalf("seq from file = %d, want 10", seq)
	}
}

func TestHostCareSettingsConcurrentSavesGetDistinctSeq(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	for round := range 20 {
		n := uint64(100 * (round + 1))
		f.writeStatus(t, n)
		seqs := make([]uint64, 2)
		var wg sync.WaitGroup
		for i := range seqs {
			wg.Go(func() {
				seq, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "primary", settingsInput())
				if err != nil {
					t.Error(err)
				}
				seqs[i] = seq
			})
		}
		wg.Wait()
		slices.Sort(seqs)
		if !slices.Equal(seqs, []uint64{n + 1, n + 2}) {
			t.Fatalf("seqs = %v, want %d and %d", seqs, n+1, n+2)
		}
		if got := f.onDisk(t).Seq; got != n+2 {
			t.Fatalf("on disk = %d, want %d", got, n+2)
		}
	}
}

func TestHostCarePendingUntilStatusSeqCatchesUp(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	f.save(t)
	if p := f.view(t).PendingSettings; p == nil || p.Seq != 8 {
		t.Fatalf("pending = %+v, want seq 8", p)
	}
	f.writeStatus(t, 8)
	if p := f.view(t).PendingSettings; p != nil {
		t.Fatalf("pending = %+v, want none", p)
	}
}

func TestHostCareSettingsOffIs409AndAuditedRefused(t *testing.T) {
	f := newHostCareFixture(t)
	a := f.audit()
	seq, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "primary", settingsInput())
	want := "host care is off on primary: enable it on the host with ./portcullis host enable"
	if seq != 0 || statusOf(err) != 409 || err.Error() != want || !errors.Is(err, hostcare.ErrOff) {
		t.Fatalf("seq %d, err %v", seq, err)
	}
	if _, err := os.Lstat(f.dir); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("the directory was made: %v", err)
	}
	e := a.last()
	if e.Action != "host.settings" || e.Result != "refused" || e.Error != want {
		t.Fatalf("audit = %+v", e)
	}
	if _, err := f.h.RequestHostReboot(context.Background(), hostCareAdmin, "primary", "now"); statusOf(err) != 409 || err.Error() != want {
		t.Fatalf("reboot while off: %v", err)
	}
	if e := a.last(); e.Action != "host.reboot_request" || e.Result != "refused" {
		t.Fatalf("audit = %+v", e)
	}
}

func TestHostCareSettingsInvalidWindow400Reason(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	a := f.audit()
	for _, c := range []struct {
		reason string
		actor  string
		edit   func(*SettingsInput)
	}{
		{"bad_minutes", "alice", func(in *SettingsInput) { in.Window.Minutes = 30 }},
		{"bad_days", "alice", func(in *SettingsInput) { in.Window.Days = nil }},
		{"bad_start", "alice", func(in *SettingsInput) { in.Window.Start = "24:00" }},
		{"bad_actor", "Alice", func(*SettingsInput) {}},
	} {
		in := settingsInput()
		c.edit(&in)
		_, err := f.h.SetHostCareSettings(context.Background(), directory.Actor{User: c.actor}, "primary", in)
		var de *hostcare.DocError
		if statusOf(err) != 400 || !errors.As(err, &de) || de.ID != c.reason || !strings.Contains(err.Error(), c.reason) {
			t.Fatalf("%s: err %v", c.reason, err)
		}
		if e := a.last(); e.Action != "host.settings" || e.Result != "refused" || !strings.Contains(e.Error, c.reason) {
			t.Fatalf("%s: audit %+v", c.reason, e)
		}
	}
	if _, err := os.Lstat(filepath.Join(f.dir, "settings.json")); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("settings.json written: %v", err)
	}
}

func TestHostCareUnknownServer(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	a := f.audit()
	ctx := context.Background()
	if _, err := f.h.HostCare(ctx, "nope"); !errors.Is(err, ErrUnknownServer) || statusOf(err) != 404 {
		t.Fatalf("get: %v", err)
	}
	if _, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "nope", settingsInput()); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("put: %v", err)
	}
	if e := a.last(); e.Action != "host.settings" || e.Result != "refused" || e.Target != "nope" {
		t.Fatalf("audit = %+v", e)
	}
	if _, err := f.h.RequestHostReboot(ctx, hostCareAdmin, "nope", "now"); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("reboot: %v", err)
	}
	if e := a.last(); e.Action != "host.reboot_request" || e.Result != "refused" || e.Target != "nope" {
		t.Fatalf("audit = %+v", e)
	}
}

func TestHostCareRebootRequestIDsUniqueAndAudited(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	a := f.audit()
	seen := map[string]bool{}
	for when, kind := range map[string]string{"now": "reboot_now", "window": "reboot_window"} {
		id, err := f.h.RequestHostReboot(context.Background(), hostCareAdmin, "primary", when)
		if err != nil || seen[id] {
			t.Fatalf("id %q, err %v", id, err)
		}
		seen[id] = true
		b, err := os.ReadFile(filepath.Join(f.dir, "request.json"))
		if err != nil {
			t.Fatal(err)
		}
		r, err := hostcare.DecodeRequest(b, f.now())
		if err != nil || r.ID != id || r.Kind != kind || r.Actor != "alice" || !r.At.Equal(f.now()) {
			t.Fatalf("request.json = %+v, %v", r, err)
		}
		e := a.last()
		if e.Action != "host.reboot_request" || e.Result != "ok" || e.Target != "primary" ||
			e.Detail != "server=primary when="+when+" id="+id {
			t.Fatalf("audit = %+v", e)
		}
	}
	for when, actor := range map[string]string{"later": "alice", "now": "Alice"} {
		reason := map[string]string{"later": "bad_kind", "now": "bad_actor"}[when]
		id, err := f.h.RequestHostReboot(context.Background(), directory.Actor{User: actor}, "primary", when)
		if id != "" || statusOf(err) != 400 || !strings.Contains(err.Error(), reason) {
			t.Fatalf("%s: id %q, err %v", reason, id, err)
		}
		if e := a.last(); e.Result != "refused" {
			t.Fatalf("%s: audit %+v", reason, e)
		}
	}
}

func TestHostCareGetKeysExact(t *testing.T) {
	f := newHostCareFixture(t)
	b, err := json.Marshal(f.view(t))
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	want := []string{"last_off", "pending_request", "pending_settings", "read_at", "server", "state", "status", "windows", "zone"}
	if got := slices.Sorted(maps.Keys(m)); !slices.Equal(got, want) {
		t.Fatalf("keys = %v", got)
	}
	if string(m["last_off"]) != "null" || string(m["zone"]) != "null" || string(m["windows"]) != "[]" {
		t.Fatalf("view = %s", b)
	}
}

func TestHostCareKernelGroupContainerIDPassedRaw(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	var want string
	f.writeStatus(t, 7, func(s *hostcare.Status) {
		// No such container on the runtime.
		id := strings.Repeat("ab", 32)
		s.Kernel.Groups[0].ContainerID = &id
		want = mustJSON(t, s.Kernel)
	})
	v := f.view(t)
	if v.Status == nil || mustJSON(t, v.Status.Kernel) != want {
		t.Fatalf("kernel = %+v", v.Status)
	}
}

// §21.16: no status file is off, even with the input directory mounted.
func TestHostCareNoStatusFileIsOff(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	a := f.audit()
	ctx := context.Background()
	want := "host care is off on primary: enable it on the host with ./portcullis host enable"
	refused := func(action string, err error) {
		t.Helper()
		if statusOf(err) != 409 || err.Error() != want || !errors.Is(err, hostcare.ErrOff) {
			t.Fatalf("%s: err %v", action, err)
		}
		if e := a.last(); e.Action != action || e.Result != "refused" || e.Error != want {
			t.Fatalf("audit = %+v", e)
		}
	}
	_, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "primary", settingsInput())
	refused("host.settings", err)
	_, err = f.h.RequestHostReboot(ctx, hostCareAdmin, "primary", "now")
	refused("host.reboot_request", err)
	if got, err := os.ReadDir(f.dir); err != nil || len(got) != 0 {
		t.Fatalf("written while off: %v, %v", got, err)
	}
}

// A stale or unreadable status is not off.
func TestHostCareStaleOrUnreadableStatusStillWrites(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	f.clock.Add(int64((3 * time.Hour).Seconds()))
	if v := f.view(t); v.State != hostcare.Stale {
		t.Fatalf("state = %s", v.State)
	}
	f.save(t)
	if err := os.WriteFile(f.status, []byte("{"), 0o640); err != nil {
		t.Fatal(err)
	}
	if v := f.view(t); v.State != hostcare.Unreadable {
		t.Fatalf("state = %s", v.State)
	}
	f.save(t)
	if _, err := f.h.RequestHostReboot(context.Background(), hostCareAdmin, "primary", "now"); err != nil {
		t.Fatal(err)
	}
}

// An unreadable status with no seq known anywhere (no own file, nothing
// written by this process) refuses the save: enable's seq 1 would win.
func TestHostCareSettingsUnreadableWithNoSeqIs409(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	if err := os.WriteFile(f.status, []byte("{"), 0o640); err != nil {
		t.Fatal(err)
	}
	a := f.audit()
	seq, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "primary", settingsInput())
	want := "can't read host care's status on primary: the next settings number is unknown; try again once host care reports"
	if seq != 0 || statusOf(err) != 409 || err == nil || err.Error() != want {
		t.Fatalf("seq %d, err %v", seq, err)
	}
	if e := a.last(); e.Action != "host.settings" || e.Result != "refused" || e.Error != want {
		t.Fatalf("audit = %+v", e)
	}
	if _, err := os.Lstat(filepath.Join(f.dir, "settings.json")); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("settings.json written: %v", err)
	}
	// Once host care reports, the save goes through.
	f.writeStatus(t, 7)
	if seq := f.save(t); seq != 8 {
		t.Fatalf("seq = %d, want 8", seq)
	}
}

// On a Kubernetes Hub the primary's files are not this host's: no card
// (404); the install host is one of the nodes (hostcare_kube_test.go).
func TestHostCarePrimaryUnknownOnKubernetes(t *testing.T) {
	f := newHostCareFixture(t)
	f.mount(t)
	f.writeStatus(t, 7)
	f.h.cfg.Runtime = runtime.KindKubernetes
	if _, err := f.h.HostCare(context.Background(), "primary"); !errors.Is(err, ErrUnknownServer) || statusOf(err) != 404 {
		t.Fatalf("get: %v", err)
	}
	if _, err := f.h.SetHostCareSettings(context.Background(), hostCareAdmin, "primary", settingsInput()); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("put: %v", err)
	}
	if _, err := f.h.RequestHostReboot(context.Background(), hostCareAdmin, "primary", "now"); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("reboot: %v", err)
	}
}

// The primary's source reads only a status the primary's host care wrote.
func TestHostCarePrimaryRefusesAnotherServersStatus(t *testing.T) {
	f := newHostCareFixture(t)
	f.writeStatus(t, 7, func(s *hostcare.Status) { s.Carrier, s.Server = "worker", "nas" })
	if v := f.view(t); v.State != hostcare.Unreadable || v.Status != nil || v.Err != "wrong_server" {
		t.Fatalf("view = %+v", v)
	}
}

// An unreadable class is logged once while it stays the same, again when
// it changes, and again after the status read in between.
func TestHostCareUnreadableClassLoggedOncePerChange(t *testing.T) {
	f := newHostCareFixture(t)
	f.writeStatus(t, 7)
	logs := captureLog(t)
	count := func(want int) {
		t.Helper()
		if n := strings.Count(logs.String(), "host care: can't read the status"); n != want {
			t.Fatalf("%d log lines, want %d: %s", n, want, logs.String())
		}
	}
	bad := func(b []byte) {
		t.Helper()
		if err := os.WriteFile(f.status, b, 0o640); err != nil {
			t.Fatal(err)
		}
	}
	f.view(t)
	count(0)
	bad([]byte("{"))
	for range 3 {
		f.view(t)
	}
	count(1)
	bad(make([]byte, hostcare.MaxStatus+1))
	f.view(t)
	f.view(t)
	count(2)
	f.writeStatus(t, 7)
	f.view(t)
	bad(make([]byte, hostcare.MaxStatus+1))
	f.view(t)
	count(3)
	if out := logs.String(); strings.Contains(out, f.status) || !strings.Contains(out, "on primary: too_large") {
		t.Fatalf("log = %s", out)
	}
}
