package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/agentapi"
	"github.com/portcullis/hub/internal/hostcare"
	agentrt "github.com/portcullis/hub/internal/runtime/agent"
	"github.com/portcullis/hub/internal/runtime/runtimetest"
	"github.com/portcullis/hub/internal/state"
)

// hcWorker is a worker runtime with the agent's host care routes.
type hcWorker struct {
	*runtimetest.Fake
	hmu       sync.Mutex
	status    []byte
	statusErr error
	putErr    error
	attempts  int // running-ops pushes tried
	settings  []hostcare.Settings
	requests  []hostcare.Request
	pushes    []hostcare.RunningOps
	// entered and hold, when set, make a settings PUT hang: it sends its
	// seq on entered, then waits for hold to close.
	entered chan uint64
	hold    chan struct{}
}

func (w *hcWorker) HostCareStatus(context.Context) ([]byte, error) {
	w.hmu.Lock()
	defer w.hmu.Unlock()
	return w.status, w.statusErr
}

func (w *hcWorker) HostCarePutSettings(_ context.Context, s hostcare.Settings) error {
	w.hmu.Lock()
	entered, hold := w.entered, w.hold
	w.hmu.Unlock()
	if entered != nil {
		entered <- s.Seq
		<-hold // a hung worker, until the test lets it go
	}
	w.hmu.Lock()
	defer w.hmu.Unlock()
	if w.putErr == nil {
		w.settings = append(w.settings, s)
	}
	return w.putErr
}

func (w *hcWorker) HostCarePutRequest(_ context.Context, r hostcare.Request) error {
	w.hmu.Lock()
	defer w.hmu.Unlock()
	if w.putErr == nil {
		w.requests = append(w.requests, r)
	}
	return w.putErr
}

func (w *hcWorker) HostCarePutRunningOps(_ context.Context, o hostcare.RunningOps) error {
	w.hmu.Lock()
	defer w.hmu.Unlock()
	w.attempts++
	if w.putErr == nil {
		w.pushes = append(w.pushes, o)
	}
	return w.putErr
}

func (w *hcWorker) set(f func(*hcWorker)) {
	w.hmu.Lock()
	defer w.hmu.Unlock()
	f(w)
}

func (w *hcWorker) counts() (attempts, pushes int) {
	w.hmu.Lock()
	defer w.hmu.Unlock()
	return w.attempts, len(w.pushes)
}

// addWorker puts a ready worker id in state and the registry.
func (f *hostCareFixture) addWorker(t *testing.T, id string) *hcWorker {
	t.Helper()
	w := &hcWorker{Fake: &runtimetest.Fake{}}
	f.h.mu.Lock()
	if f.h.st.Servers == nil {
		f.h.st.Servers = map[string]state.Server{}
	}
	f.h.st.Servers[id] = state.Server{Name: strings.ToUpper(id), State: ServerReady}
	f.h.mu.Unlock()
	f.h.setServer(id, &serverRT{Name: strings.ToUpper(id), State: ServerReady, RT: w})
	return w
}

// workerStatus is the vectors' full status as worker id's, written at at
// with settings.seq seq.
func (f *hostCareFixture) workerStatus(t *testing.T, id string, at time.Time, seq uint64) []byte {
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
	s.Carrier, s.Server, s.WrittenAt, s.Settings.Seq, s.Settings.Refused = "worker", id, at, &seq, nil
	b, err := hostcare.EncodeStatus(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func opKeys(o hostcare.RunningOps) []string {
	var keys []string
	for _, op := range o.Ops {
		keys = append(keys, op.Key)
	}
	return keys
}

func (f *hostCareFixture) placeInstances(t *testing.T, insts map[string]state.Instance, folders map[string]state.Folder) {
	t.Helper()
	f.h.mu.Lock()
	defer f.h.mu.Unlock()
	if f.h.st.Instances == nil {
		f.h.st.Instances = map[string]state.Instance{}
	}
	for id, in := range insts {
		f.h.st.Instances[id] = in
	}
	if f.h.st.Folders == nil {
		f.h.st.Folders = map[string]state.Folder{}
	}
	for id, fo := range folders {
		f.h.st.Folders[id] = fo
	}
}

// TestRunningOpsForWorkerFilters (running_ops_for_worker_filters): a
// worker gets the running ops of its instances, its _server.<id>, its
// folders and every op whose placement can't be told; never another
// server's or a primary-only one. The primary gets every running op.
func TestRunningOpsForWorkerFilters(t *testing.T) {
	f := newHostCareFixture(t)
	f.placeInstances(t, map[string]state.Instance{
		"onnas":   {Server: "nas"},
		"onprim":  {},
		"onpi":    {Server: "pi"},
		"copynas": {MovedFrom: &state.MovedFrom{Server: "nas", Volumes: []string{"portcullis-copynas_data"}}},
		"idle":    {Server: "nas"},
	}, map[string]state.Folder{"fnas": {Server: "nas"}, "fprim": {}})
	for i, key := range []string{"onnas", "onprim", "onpi", "copynas", "ghost", "_server.nas", "_server.pi",
		"_mail", "_domain.example.com", "_doctor", "_updates", "_usage", "_folder.fnas", "_folder.fprim", "_folder.gone"} {
		f.h.PutOpForTest(key, runningRec(fmt.Sprintf("%016x", i+1), f.now()))
	}
	f.h.PutOpForTest("idle", OpRecord{Op: OpBackup, OpID: "00000000000000ff", At: f.now()})
	want := []string{"_doctor", "_folder.fnas", "_folder.gone", "_server.nas", "_updates", "_usage", "copynas", "ghost", "onnas"}
	o := f.h.RunningOpsFor("nas")
	if got := opKeys(o); !slices.Equal(got, want) || o.V != 1 || !o.WrittenAt.Equal(f.now()) {
		t.Fatalf("nas: %v", got)
	}
	if _, err := hostcare.EncodeRunningOps(o); err != nil {
		t.Fatal(err)
	}
	if got := opKeys(f.h.RunningOpsFor("primary")); len(got) != 15 || slices.Contains(got, "idle") {
		t.Fatalf("primary: %v", got)
	}
	if got := opKeys(f.h.RunningOpsFor("pi")); !slices.Contains(got, "onpi") || !slices.Contains(got, "_server.pi") || slices.Contains(got, "onnas") {
		t.Fatalf("pi: %v", got)
	}
}

// TestRunningOpsForWorkerIncludesIncomingMove
// (running_ops_for_worker_includes_incoming_move): a move onto the worker
// runs under the instance's key while the instance is still elsewhere;
// the destination (and the source) get it.
func TestRunningOpsForWorkerIncludesIncomingMove(t *testing.T) {
	f := newHostCareFixture(t)
	f.placeInstances(t, map[string]state.Instance{
		"grafana": {State: state.InstanceMoving, Move: &state.Move{From: "", To: "nas", StartedAt: f.now(), Phase: MoveBackup}},
		"away":    {Server: "nas", State: state.InstanceMoving, Move: &state.Move{From: "nas", To: "pi", StartedAt: f.now(), Phase: MoveBackup}},
	}, nil)
	f.h.PutOpForTest("grafana", OpRecord{Op: OpMove, OpID: "a1b2c3d4e5f60718", At: f.now(), Running: true})
	f.h.PutOpForTest("away", OpRecord{Op: OpMove, OpID: "b1b2c3d4e5f60718", At: f.now(), Running: true})
	if got := opKeys(f.h.RunningOpsFor("nas")); !slices.Equal(got, []string{"away", "grafana"}) {
		t.Fatalf("nas: %v", got)
	}
	if got := opKeys(f.h.RunningOpsFor("pi")); !slices.Equal(got, []string{"away"}) {
		t.Fatalf("pi: %v", got)
	}
}

func TestRunningOpsForWorkerCapped256(t *testing.T) {
	f := newHostCareFixture(t)
	insts := map[string]state.Instance{}
	for i := range 300 {
		id := fmt.Sprintf("app-%03d", i)
		insts[id] = state.Instance{Server: "nas"}
		f.h.PutOpForTest(id, runningRec(fmt.Sprintf("%016x", i), f.now()))
	}
	f.placeInstances(t, insts, nil)
	o := f.h.RunningOpsFor("nas")
	if len(o.Ops) != 256 || o.Ops[0].Key != "app-000" || o.Ops[255].Key != "app-255" {
		t.Fatalf("%d ops", len(o.Ops))
	}
	if _, err := hostcare.EncodeRunningOps(o); err != nil {
		t.Fatal(err)
	}
}

// TestHostCareWorkerPushesItsOps: a ready worker whose status says on gets
// its running ops at every tick; one with host care off, or offline,
// gets nothing.
func TestHostCareWorkerPushesItsOps(t *testing.T) {
	f := newHostCareFixture(t)
	w := f.addWorker(t, "nas")
	f.placeInstances(t, map[string]state.Instance{"onnas": {Server: "nas"}, "onprim": {}}, nil)
	f.h.PutOpForTest("onnas", runningRec("a1b2c3d4e5f60718", f.now()))
	f.h.PutOpForTest("onprim", runningRec("b1b2c3d4e5f60718", f.now()))
	ctx := context.Background()
	f.h.hostCareWorkerTick(ctx, "nas") // 204: off
	if a, _ := w.counts(); a != 0 {
		t.Fatalf("pushed while off: %d", a)
	}
	w.set(func(w *hcWorker) { w.status = f.workerStatus(t, "nas", f.now(), 7) })
	f.h.hostCareWorkerTick(ctx, "nas")
	f.h.hostCareWorkerTick(ctx, "nas")
	if a, p := w.counts(); a != 2 || p != 2 || !slices.Equal(opKeys(w.pushes[1]), []string{"onnas"}) {
		t.Fatalf("attempts %d pushes %d", a, p)
	}
	f.h.setServer("nas", &serverRT{Name: "NAS", State: ServerOffline, RT: w})
	f.h.hostCareWorkerTick(ctx, "nas")
	if a, _ := w.counts(); a != 2 {
		t.Fatalf("pushed while offline: %d", a)
	}
}

// TestHostCarePushStopsOn409Off (push_stops_on_409_off): a push answered
// 409 "off" stops the pushes; the same status read again doesn't restart
// them, a later status that says on does. Never a tight retry.
func TestHostCarePushStopsOn409Off(t *testing.T) {
	f := newHostCareFixture(t)
	w := f.addWorker(t, "nas")
	ctx := context.Background()
	w.set(func(w *hcWorker) { w.status = f.workerStatus(t, "nas", f.now(), 7) })
	f.h.hostCareWorkerTick(ctx, "nas")
	w.set(func(w *hcWorker) { w.putErr = fmt.Errorf("409: %w", hostcare.ErrOff) })
	logs := captureLog(t)
	f.h.hostCareWorkerTick(ctx, "nas") // 409
	if a, p := w.counts(); a != 2 || p != 1 {
		t.Fatalf("attempts %d pushes %d", a, p)
	}
	for range 3 {
		f.h.hostCareWorkerTick(ctx, "nas")
	}
	if a, _ := w.counts(); a != 2 {
		t.Fatalf("pushed after the 409: %d attempts", a)
	}
	if strings.Contains(logs.String(), "host care") {
		t.Fatalf("off logged: %s", logs.String())
	}
	// Turned on again: a later status.
	f.clock.Add(30)
	w.set(func(w *hcWorker) { w.putErr, w.status = nil, f.workerStatus(t, "nas", f.now(), 7) })
	f.h.hostCareWorkerTick(ctx, "nas")
	if a, p := w.counts(); a != 3 || p != 2 {
		t.Fatalf("not resumed: attempts %d pushes %d", a, p)
	}
}

// TestHostCareWorkerOlderAgentGetsNoPush: an older agent (catch-all 404)
// shows older_agent, gets no push, and a save is refused with the upgrade
// hint.
func TestHostCareWorkerOlderAgentGetsNoPush(t *testing.T) {
	f := newHostCareFixture(t)
	w := f.addWorker(t, "nas")
	w.set(func(w *hcWorker) { w.statusErr = hostcare.ErrOlderAgent })
	ctx := context.Background()
	f.h.hostCareWorkerTick(ctx, "nas")
	if a, _ := w.counts(); a != 0 {
		t.Fatalf("pushed: %d", a)
	}
	v, err := f.h.HostCare(ctx, "nas")
	if err != nil || v.State != hostcare.OlderAgent || v.Server != "nas" {
		t.Fatalf("view %+v %v", v, err)
	}
	_, err = f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput())
	if statusOf(err) != 409 || !strings.Contains(err.Error(), "./portcullis worker upgrade") {
		t.Fatalf("save: %v", err)
	}
	if len(w.settings) != 0 {
		t.Fatal("settings pushed to an older agent")
	}
}

// TestHostCareWorkerSettingsAndReboot: a worker's save takes the worker
// status's seq + 1 and goes to its agent (pending until the status shows
// it); a reboot request too; an offline worker refuses with 409.
func TestHostCareWorkerSettingsAndReboot(t *testing.T) {
	f := newHostCareFixture(t)
	w := f.addWorker(t, "nas")
	w.set(func(w *hcWorker) { w.status = f.workerStatus(t, "nas", f.now(), 7) })
	a := f.audit()
	ctx := context.Background()
	seq, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput())
	if err != nil || seq != 8 || len(w.settings) != 1 || w.settings[0].Seq != 8 {
		t.Fatalf("save: %d %v %+v", seq, err, w.settings)
	}
	if e := a.last(); e.Action != "host.settings" || e.Target != "nas" || e.Result != "ok" {
		t.Fatalf("audit %+v", e)
	}
	// The primary's memory is its own.
	if f.h.hostcare.seq != 0 {
		t.Fatalf("primary seq %d", f.h.hostcare.seq)
	}
	// The status is behind: the next save is above the Hub's own push.
	if seq, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput()); err != nil || seq != 9 {
		t.Fatalf("second save: %d %v", seq, err)
	}
	v, err := f.h.HostCare(ctx, "nas")
	if err != nil || v.State != hostcare.On || v.PendingSettings == nil || v.PendingSettings.Seq != 9 {
		t.Fatalf("view %+v %v", v, err)
	}
	id, err := f.h.RequestHostReboot(ctx, hostCareAdmin, "nas", "now")
	if err != nil || len(w.requests) != 1 || w.requests[0].ID != id {
		t.Fatalf("reboot: %v %+v", err, w.requests)
	}
	f.h.setServer("nas", &serverRT{Name: "NAS", State: ServerOffline, RT: w})
	_, err = f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput())
	if statusOf(err) != 409 || !strings.Contains(err.Error(), "offline") {
		t.Fatalf("offline save: %v", err)
	}
	v, err = f.h.HostCare(ctx, "nas")
	if err != nil || v.State != hostcare.Stale || v.Status == nil || v.Err != "server offline" {
		t.Fatalf("offline view %+v %v", v, err)
	}
	// Off on the worker: 409 with the enable hint.
	f.h.setServer("nas", &serverRT{Name: "NAS", State: ServerReady, RT: w})
	w.set(func(w *hcWorker) { w.status = nil })
	_, err = f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput())
	if statusOf(err) != 409 || !errors.Is(err, hostcare.ErrOff) || !strings.Contains(err.Error(), "off on nas") {
		t.Fatalf("off save: %v", err)
	}
}

// TestHostCareWorkerRefusalKindReachesAPI (final review I1): an agent's
// refusal of a document (400 with a reader id) is a 502 naming the id and,
// for a clock check, the clocks; never the agent's own words. A refused
// push logs the id as its class.
func TestHostCareWorkerRefusalKindReachesAPI(t *testing.T) {
	f := newHostCareFixture(t)
	w := f.addWorker(t, "nas")
	refused := func(kind string) error {
		return &agentrt.Error{Status: 400, AgentStatus: 400, Msg: "secret agent words", DocKind: kind}
	}
	w.set(func(w *hcWorker) { w.status, w.putErr = f.workerStatus(t, "nas", f.now(), 7), refused("future") })
	ctx := context.Background()
	_, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput())
	want := "server nas's agent refused host care's input: the agent answered 400 (future); check that the primary's and this server's clocks agree"
	if statusOf(err) != http.StatusBadGateway || err == nil || err.Error() != want {
		t.Fatalf("future: %v", err)
	}
	w.set(func(w *hcWorker) { w.putErr = refused("too_large") })
	_, err = f.h.RequestHostReboot(ctx, hostCareAdmin, "nas", "now")
	if statusOf(err) != http.StatusBadGateway || err == nil || err.Error() != "server nas's agent refused host care's input: the agent answered 400 (too_large)" {
		t.Fatalf("too_large: %v", err)
	}
	w.set(func(w *hcWorker) { w.putErr = refused("stale") })
	logs := captureLog(t)
	f.h.hostCareWorkerTick(ctx, "nas")
	if out := logs.String(); !strings.Contains(out, "cannot push the running operations to nas: the agent answered 400 (stale)") || strings.Contains(out, "secret") {
		t.Fatalf("log = %s", out)
	}
}

// TestHostCareSaveLockPerServer (final review M-a): a worker whose settings
// PUT hangs holds only its own save lock: another worker's save and the
// primary's go through; a second save to the hung worker waits for the
// first and takes the next seq.
func TestHostCareSaveLockPerServer(t *testing.T) {
	f := newHostCareFixture(t)
	nas := f.addWorker(t, "nas")
	pi := f.addWorker(t, "pi")
	entered, hold := make(chan uint64, 2), make(chan struct{})
	nas.set(func(w *hcWorker) { w.status, w.entered, w.hold = f.workerStatus(t, "nas", f.now(), 7), entered, hold })
	pi.set(func(w *hcWorker) { w.status = f.workerStatus(t, "pi", f.now(), 3) })
	f.mount(t)
	f.writeStatus(t, 4)
	ctx := context.Background()
	type result struct {
		seq uint64
		err error
	}
	first, second := make(chan result, 1), make(chan result, 1)
	go func() {
		seq, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput())
		first <- result{seq, err}
	}()
	if seq := <-entered; seq != 8 {
		t.Fatalf("first nas seq %d", seq)
	}
	go func() {
		seq, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput())
		second <- result{seq, err}
	}()
	done := make(chan struct{})
	go func() {
		defer close(done)
		if seq, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "pi", settingsInput()); err != nil || seq != 4 {
			t.Errorf("pi: %d %v", seq, err)
		}
		if seq, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "primary", settingsInput()); err != nil || seq != 5 {
			t.Errorf("primary: %d %v", seq, err)
		}
	}()
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("another server's save waited for the hung worker")
	}
	select {
	case <-entered:
		t.Fatal("a second save to the hung worker didn't wait for the first")
	case r := <-second:
		t.Fatalf("a second save to the hung worker didn't wait: %+v", r)
	case <-time.After(100 * time.Millisecond):
	}
	close(hold)
	if r := <-first; r.err != nil || r.seq != 8 {
		t.Fatalf("first nas: %+v", r)
	}
	if seq := <-entered; seq != 9 {
		t.Fatalf("second nas seq %d", seq)
	}
	if r := <-second; r.err != nil || r.seq != 9 {
		t.Fatalf("second nas: %+v", r)
	}
}

// TestHostCareWorkerSourceForgottenOnRemoval: a removed server's id is
// unknown again, and an id enrolled again starts without memory.
func TestHostCareWorkerSourceForgottenOnRemoval(t *testing.T) {
	f := newHostCareFixture(t)
	w := f.addWorker(t, "nas")
	w.set(func(w *hcWorker) { w.status = f.workerStatus(t, "nas", f.now(), 7) })
	ctx := context.Background()
	if v, err := f.h.HostCare(ctx, "nas"); err != nil || v.State != hostcare.On {
		t.Fatalf("view %+v %v", v, err)
	}
	f.h.mu.Lock()
	delete(f.h.st.Servers, "nas")
	f.h.mu.Unlock()
	f.h.setServer("nas", nil)
	if _, err := f.h.HostCare(ctx, "nas"); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("removed: %v", err)
	}
	f.addWorker(t, "nas")
	f.h.setServer("nas", &serverRT{Name: "NAS", State: ServerOffline, RT: w})
	if v, err := f.h.HostCare(ctx, "nas"); err != nil || v.State != hostcare.Unreadable || v.Status != nil {
		t.Fatalf("enrolled again: %+v %v", v, err)
	}
}

// TestServersTickPushesHostCareOps: the servers loop's own per-server pass
// reads a ready worker's host care status through the agent and, while it
// says on, pushes the worker's running ops; a worker whose poll fails gets
// no host care call that tick.
func TestServersTickPushesHostCareOps(t *testing.T) {
	sf := newServersFixture(t)
	sf.enrol(t, "nas")
	var mu sync.Mutex
	var pushed []hostcare.RunningOps
	var statusReads int
	hf := &hostCareFixture{fixture: sf.fixture}
	sf.agent.mu.Lock()
	sf.agent.hostCare = func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/hostcare/status":
			statusReads++
			w.Write(hf.workerStatus(t, "nas", time.Now().UTC().Truncate(time.Second), 7))
		case "PUT /v1/hostcare/running-ops":
			b, _ := io.ReadAll(r.Body)
			o, err := hostcare.DecodeRunningOps(b, time.Now())
			if err != nil {
				writeAgentJSON(w, 400, agentapi.Error{Error: err.Error()})
				return
			}
			pushed = append(pushed, o)
			w.WriteHeader(http.StatusNoContent)
		default:
			writeAgentJSON(w, 404, agentapi.Error{Error: "not found"})
		}
	}
	sf.agent.mu.Unlock()
	sf.place("onnas", "nas")
	sf.place("onprim", "")
	sf.h.PutOpForTest("onnas", runningRec("a1b2c3d4e5f60718", time.Now()))
	sf.h.PutOpForTest("onprim", runningRec("b1b2c3d4e5f60718", time.Now()))
	sf.link.handshake("nas", time.Now())
	sf.h.serversTick(context.Background())
	mu.Lock()
	if statusReads != 1 || len(pushed) != 1 || !slices.Equal(opKeys(pushed[0]), []string{"onnas"}) {
		t.Fatalf("reads %d pushes %+v", statusReads, pushed)
	}
	mu.Unlock()
	// The poll fails (no handshake for 3 minutes): no host care call.
	sf.link.drop("nas")
	sf.h.serversTick(context.Background())
	mu.Lock()
	defer mu.Unlock()
	if statusReads != 1 || len(pushed) != 1 {
		t.Fatalf("after a failed poll: reads %d pushes %d", statusReads, len(pushed))
	}
}

// TestHostCareWorkerPushFailureLoggedByClassOnce: a failed push is logged
// once per class, with the class only.
func TestHostCareWorkerPushFailureLoggedByClassOnce(t *testing.T) {
	f := newHostCareFixture(t)
	w := f.addWorker(t, "nas")
	w.set(func(w *hcWorker) {
		w.status = f.workerStatus(t, "nas", f.now(), 7)
		w.putErr = errors.New("/worker-data/hostcare/running-ops.json: secret body")
	})
	logs := captureLog(t)
	for range 3 {
		f.h.hostCareWorkerTick(context.Background(), "nas")
	}
	out := logs.String()
	if n := strings.Count(out, "cannot push the running operations to nas: failed"); n != 1 || strings.Contains(out, "secret") || strings.Contains(out, "/worker-data") {
		t.Fatalf("log = %s", out)
	}
	if a, _ := w.counts(); a != 3 {
		t.Fatalf("attempts %d (one per tick)", a)
	}
}

// TestHostCareWorkerIDRefusedOnKubernetes: on a Kubernetes Hub the ids are
// the cluster's nodes (through nodeadm): a worker id in state is never
// reached through its agent. Its reads and writes are 404 (nodeadm lists no
// such node), the servers-loop tick calls nothing and no worker source is
// made.
func TestHostCareWorkerIDRefusedOnKubernetes(t *testing.T) {
	f := newKubeHostCareFixture(t)
	w := f.addWorker(t, "nas")
	w.set(func(w *hcWorker) { w.status = f.workerStatus(t, "nas", f.now(), 7) })
	ctx := context.Background()
	if _, err := f.h.HostCare(ctx, "nas"); !errors.Is(err, ErrUnknownServer) || statusOf(err) != 404 {
		t.Fatalf("get: %v", err)
	}
	if _, err := f.h.SetHostCareSettings(ctx, hostCareAdmin, "nas", settingsInput()); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("put: %v", err)
	}
	if _, err := f.h.RequestHostReboot(ctx, hostCareAdmin, "nas", "now"); !errors.Is(err, ErrUnknownServer) {
		t.Fatalf("reboot: %v", err)
	}
	f.h.hostCareWorkerTick(ctx, "nas")
	if a, _ := w.counts(); a != 0 || len(w.settings) != 0 || len(w.requests) != 0 {
		t.Fatalf("the agent was called: pushes %d settings %d requests %d", a, len(w.settings), len(w.requests))
	}
	if ws := f.h.hostCareWorker("nas"); ws != nil {
		t.Fatal("a worker source on Kubernetes")
	}
	f.h.hostcare.workersMu.Lock()
	defer f.h.hostcare.workersMu.Unlock()
	if len(f.h.hostcare.workers) != 0 {
		t.Fatalf("worker sources %v", f.h.hostcare.workers)
	}
}
