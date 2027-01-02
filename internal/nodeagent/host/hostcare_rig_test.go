package host

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
	na "github.com/portcullis/hub/internal/nodeagent"
)

// The host-care test rig: a joined node (newRig) with a fake nodeadm
// (httptest, its §20.2 node routes as core nodeadm/hostcare_node.go
// answers them) and a fake hostcare (a Runner standing in for the binary
// at HostCareBinary, behaving as the merged hostcare does: enable records
// prior.json, run writes status.json, disable removes the tree and S
// with P last and never its binary or config).

// ── a movable clock ──

type testClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *testClock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

// ── the fake nodeadm ──

type hcReq struct {
	method, path, body string
	signed             bool
}

type hcNodeadm struct {
	mu    sync.Mutex
	srv   *httptest.Server
	down  bool
	calls []hcReq
	// The GET answer.
	enabled, busy, ready bool
	settings, request    string // raw documents ("" = null)
	off                  *na.HostCareOff
	sum                  string // the answer's hostcare sum (both arches)
	bin                  []byte // /hostcare-<arch>
	// statusCode / statusKind answer POST …/status (204 default).
	statusCode int
	statusKind string
	// offCodes answer POST …/off in turn (204 when empty).
	offCodes []int
	// maintOn answers {"on": true}: status and body (default: a grant
	// one hour ahead of the clock).
	maintOn func() (int, string)
	// hook runs first on every request (outside the lock).
	hook func(path string)
}

func goarch() string { return runtime.GOARCH }

func (f *hcNodeadm) handler(w http.ResponseWriter, q *http.Request) {
	f.mu.Lock()
	hook := f.hook
	f.mu.Unlock()
	if hook != nil {
		hook(q.URL.Path)
	}
	b, _ := io.ReadAll(q.Body)
	f.mu.Lock()
	defer f.mu.Unlock()
	signed := q.Header.Get("Portcullis-Node-Cert") != "" && q.Header.Get("Portcullis-Node-Signature") != "" &&
		q.Header.Get("Portcullis-Node-Time") != "" && q.Header.Get("Portcullis-Node-Nonce") != ""
	f.calls = append(f.calls, hcReq{q.Method, q.URL.Path, string(b), signed})
	if f.down {
		// Unreachable: the connection dropped without an answer (the
		// attempt is recorded).
		if hj, ok := w.(http.Hijacker); ok {
			if c, _, err := hj.Hijack(); err == nil {
				c.Close()
				return
			}
		}
		w.WriteHeader(http.StatusBadGateway)
		return
	}
	refuse := func(code int, kind, text string) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(code)
		json.NewEncoder(w).Encode(map[string]string{"error": text, "kind": kind})
	}
	if strings.HasPrefix(q.URL.Path, "/node/v1/") && !signed {
		refuse(401, "unsigned", "the request isn't signed")
		return
	}
	switch {
	case q.Method == "GET" && q.URL.Path == "/node/v1/hostcare":
		raw := func(s string) json.RawMessage {
			if s == "" {
				return json.RawMessage("null")
			}
			return json.RawMessage(s)
		}
		var off any
		if f.off != nil {
			off = f.off
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"v": 1, "enabled": f.enabled, "settings": raw(f.settings), "request": raw(f.request),
			"off": off, "busy": f.busy, "node_ready": f.ready, "hostcare_sha256": map[string]string{"amd64": f.sum, "arm64": f.sum}})
	case q.Method == "POST" && q.URL.Path == "/node/v1/hostcare/status":
		if _, err := hostcare.DecodeStatus(b); err != nil {
			refuse(400, "status", "the status is invalid")
			return
		}
		if f.statusCode != 0 && f.statusCode != 204 {
			refuse(f.statusCode, f.statusKind, "host care was turned off for n2: the node hasn't read the order yet")
			return
		}
		w.WriteHeader(204)
	case q.Method == "POST" && q.URL.Path == "/node/v1/hostcare/maintenance":
		switch string(b) {
		case `{"on":false}`:
			w.WriteHeader(204)
		case `{"on":true}`:
			code, body := 200, ""
			if f.maintOn != nil {
				code, body = f.maintOn()
			}
			if body == "" {
				body = `{"until":"2099-01-01T00:00:00Z","solo":false}`
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(code)
			io.WriteString(w, body)
		default:
			refuse(400, "bad_on", "on must be a boolean")
		}
	case q.Method == "POST" && q.URL.Path == "/node/v1/hostcare/off":
		if string(b) != "{}" {
			refuse(400, "body", "the body must be {}")
			return
		}
		code := 204
		if len(f.offCodes) > 0 {
			code, f.offCodes = f.offCodes[0], f.offCodes[1:]
		}
		if code != 204 {
			refuse(code, "unavailable", "nodeadm is unavailable")
			return
		}
		w.WriteHeader(204)
	case q.Method == "GET" && q.URL.Path == "/node/hostcare-"+runtime.GOARCH:
		w.Write(f.bin)
	default:
		http.NotFound(w, q)
	}
}

// paths lists the calls as "METHOD path".
func (f *hcNodeadm) paths() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []string
	for _, c := range f.calls {
		out = append(out, c.method+" "+strings.TrimPrefix(c.path, "/node"))
	}
	return out
}

func (f *hcNodeadm) reset() {
	f.mu.Lock()
	f.calls = nil
	f.mu.Unlock()
}

func (f *hcNodeadm) set(fn func(f *hcNodeadm)) {
	f.mu.Lock()
	fn(f)
	f.mu.Unlock()
}

func (f *hcNodeadm) count(call string) int {
	n := 0
	for _, p := range f.paths() {
		if p == call {
			n++
		}
	}
	return n
}

func (f *hcNodeadm) bodies(call string) []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []string
	for _, c := range f.calls {
		if c.method+" "+strings.TrimPrefix(c.path, "/node") == call {
			out = append(out, c.body)
		}
	}
	return out
}

// ── the fake hostcare ──

type fakeHC struct {
	mu    sync.Mutex
	r     *hcRig
	next  Runner
	calls []string
	codes map[string][]int // exit codes per subcommand, in turn (0 when empty)
	// gate blocks the named subcommand until closed; entered is signalled
	// when it starts.
	gate    map[string]chan struct{}
	entered chan string
	// maint is the status's maintenance.state, lastResult the reboot's
	// last result ("" = no last reboot).
	maint, lastResult string
	postBootResult    string
	lastAtShift       time.Duration // moves reboot.last.at (another reboot's)
	// leaveTree: disable succeeds but leaves HostCareDir.
	leaveTree bool
	// hook runs first on every hostcare call.
	hook func(sub string)
	// unit lists the unit calls in order: systemctl's verb ("show" for
	// the ActiveState read), or "run" for a systemd-run; unitState is what
	// the read answers ("" = inactive), after unitSeq's states in turn;
	// showHang: once unitSeq is used up, the read hangs until its ctx ends.
	unit      []string
	unitState string
	unitSeq   []string
	showHang  bool
	showHook  func() // runs on every ActiveState read

}

func (h *fakeHC) units() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]string(nil), h.unit...)
}

// hcRunPrefix is systemd-run's fixed argv before hostcare's own (R17).
var hcRunPrefix = []string{"--wait", "--pipe", "--collect", "--quiet", "--unit=portcullis-nodeagent-hostcare", "--"}

func (h *fakeHC) Run(ctx context.Context, c Cmd) ([]byte, error) {
	if c.Name == "systemctl" && len(c.Args) == 2 && c.Args[1] == hcUnit+".service" {
		h.mu.Lock()
		h.unit = append(h.unit, c.Args[0])
		h.mu.Unlock()
		return nil, nil
	}
	if c.Name == "systemctl" && slices.Equal(c.Args, []string{"show", "-p", "ActiveState", "--value", hcUnit + ".service"}) {
		h.mu.Lock()
		h.unit = append(h.unit, "show")
		st := h.unitState
		hang := false
		if len(h.unitSeq) > 0 {
			st, h.unitSeq = h.unitSeq[0], h.unitSeq[1:]
		} else {
			hang = h.showHang
		}
		hook := h.showHook
		h.mu.Unlock()
		if hook != nil {
			hook()
		}
		if hang { // a hung systemctl: answers only when its ctx ends
			<-ctx.Done()
			return nil, ctx.Err()
		}
		if st == "" {
			st = "inactive"
		}
		return []byte(st + "\n"), nil
	}
	if c.Name != "systemd-run" {
		return h.next.Run(ctx, c)
	}
	n := len(hcRunPrefix)
	if len(c.Args) < n+2 || !slices.Equal(c.Args[:n], hcRunPrefix) || c.Args[n] != h.r.p(HostCareBinary) {
		h.r.t.Errorf("systemd-run argv %q", c.Args)
		return nil, &ExitError{Name: "systemd-run", Code: 1}
	}
	c.Args = c.Args[n+1:]
	sub := strings.Join(c.Args, " ")
	h.mu.Lock()
	h.unit = append(h.unit, "run")
	h.calls = append(h.calls, sub)
	code := 0
	if q := h.codes[c.Args[0]]; len(q) > 0 {
		code, h.codes[c.Args[0]] = q[0], q[1:]
	}
	gate, hook, entered := h.gate[c.Args[0]], h.hook, h.entered
	h.mu.Unlock()
	if hook != nil {
		hook(sub)
	}
	if entered != nil {
		entered <- c.Args[0]
	}
	if gate != nil {
		select {
		case <-gate:
		case <-ctx.Done(): // systemd-run killed: the unit is left running
			return nil, ctx.Err()
		}
	}
	if code != 0 {
		return []byte("hostcare: " + c.Args[0] + " failed\n"), &ExitError{Name: "hostcare", Code: code}
	}
	r := h.r
	switch c.Args[0] {
	case "enable":
		r.write(hcPrior, "{}", 0o600)
	case "run":
		r.writeStatus(h.status())
	case "disable":
		if fi, err := os.Lstat(r.p(hcPrior)); err == nil && !fi.Mode().IsRegular() {
			return []byte("hostcare: prior.json is invalid: fix the host by hand\n"), &ExitError{Name: "hostcare", Code: 1}
		}
		h.mu.Lock()
		leave := h.leaveTree
		h.mu.Unlock()
		if !leave {
			os.RemoveAll(r.p(HostCareDir))
		}
		os.Remove(r.p(hcPrior))
		os.RemoveAll(r.p(hcStateDir))
	case "status":
		return h.status(), nil
	case "post-boot":
		// hostcare's follow_up: a pending reboot gets the health's result
		// (postBootResult, when set, is recorded instead).
		h.mu.Lock()
		if h.lastResult == "pending" {
			h.lastResult = map[bool]string{true: "healthy", false: "unhealthy"}[c.Args[len(c.Args)-1] == "ok"]
			if h.postBootResult != "" {
				h.lastResult = h.postBootResult
			}
		}
		h.mu.Unlock()
	}
	return nil, nil
}

func (h *fakeHC) subs() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]string(nil), h.calls...)
}

func (h *fakeHC) ran(sub string) int {
	n := 0
	for _, s := range h.subs() {
		if s == sub {
			n++
		}
	}
	return n
}

func (h *fakeHC) setCodes(sub string, codes ...int) {
	h.mu.Lock()
	if h.codes == nil {
		h.codes = map[string][]int{}
	}
	h.codes[sub] = codes
	h.mu.Unlock()
}

func (h *fakeHC) set(fn func(h *fakeHC)) {
	h.mu.Lock()
	fn(h)
	h.mu.Unlock()
}

// status is a valid kubernetes status of n2 at the clock's time.
func (h *fakeHC) status() []byte {
	h.mu.Lock()
	maint, last, shift := h.maint, h.lastResult, h.lastAtShift
	h.mu.Unlock()
	s := h.r.statusTpl
	now := h.r.clk.Now()
	s.Server, s.WrittenAt = "n2", now
	s.Maintenance = &hostcare.Maintenance{State: "none"}
	switch maint {
	case "wanted":
		s.Maintenance = &hostcare.Maintenance{State: "wanted"}
	case "granted":
		u := now.Add(time.Hour)
		s.Maintenance = &hostcare.Maintenance{State: "granted", Until: &u}
	}
	s.Reboot.Last = nil
	if last != "" {
		s.Reboot.Last = &hostcare.LastReboot{At: now.Add(-time.Minute + shift), By: "hostcare", Result: last, Detail: "the reboot"}
	}
	b, err := hostcare.EncodeStatus(s)
	if err != nil {
		h.r.t.Fatalf("the fake status: %v", err)
	}
	return b
}

// ── the rig ──

type hcRig struct {
	*rig
	clk       *testClock
	nodeadm   *hcNodeadm
	hc        *fakeHC
	statusTpl hostcare.Status
	bin       []byte // the hostcare binary nodeadm serves
	mountinfo string
}

func newHCRig(t *testing.T) *hcRig {
	t.Helper()
	r := &hcRig{rig: newRig(t, "agent"), clk: &testClock{t: time.Now().UTC().Truncate(time.Second)}}
	// The mount table names resolved paths (the removal resolves parents):
	// the root resolved too (macOS: /var is /private/var).
	root, err := filepath.EvalSymlinks(r.root)
	if err != nil {
		t.Fatal(err)
	}
	r.root, r.a.cfg.Root, r.a.fs = root, root, fsys{root}
	r.bin = []byte("#!/bin/sh\n# the hostcare nodeadm serves\n")
	r.nodeadm = &hcNodeadm{sum: sha256hex(r.bin), bin: r.bin, ready: true}
	r.nodeadm.srv = httptest.NewTLSServer(http.HandlerFunc(r.nodeadm.handler))
	t.Cleanup(r.nodeadm.srv.Close)
	setEndpoint(t, r.rig, r.nodeadm.srv.URL+"/node")
	r.a.cfg.HTTP = r.nodeadm.srv.Client()
	r.a.cfg.Now = r.clk.Now
	r.mountinfo = filepath.Join(t.TempDir(), "mountinfo")
	os.WriteFile(r.mountinfo, []byte("22 1 8:1 / / rw,relatime shared:1 - ext4 /dev/sda1 rw\n"), 0o600)
	r.a.cfg.HostCare.Mountinfo = r.mountinfo
	r.a.cfg.HostCare.LockWait = 2 * time.Second
	r.a.cfg.HostCare.DisableWait = 300 * time.Millisecond
	r.a.cfg.HostCare.DisablePoll = 10 * time.Millisecond
	r.a.cfg.HostCare.BootWait = 300 * time.Millisecond
	r.a.cfg.HostCare.BootPoll = 20 * time.Millisecond
	r.hc = &fakeHC{r: r, next: r.run}
	r.a.cfg.Run = r.hc
	raw, err := os.ReadFile("../../hostcare/testdata/contract/nodeadm/v1/nodeadm_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Cases []struct {
			State struct {
				Reports map[string]struct {
					Status json.RawMessage `json:"status"`
				} `json:"reports"`
			} `json:"state"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if r.statusTpl, err = hostcare.DecodeStatus(doc.Cases[0].State.Reports["n1"].Status); err != nil {
		t.Fatal(err)
	}
	return r
}

func (r *hcRig) p(path string) string { return r.a.fs.p(path) }

func (r *hcRig) write(path, data string, mode os.FileMode) {
	r.t.Helper()
	if err := os.MkdirAll(filepath.Dir(r.p(path)), 0o755); err != nil {
		r.t.Fatal(err)
	}
	if err := os.WriteFile(r.p(path), []byte(data), mode); err != nil {
		r.t.Fatal(err)
	}
}

func (r *hcRig) writeStatus(b []byte) {
	if err := os.WriteFile(r.p(HostCareDir+"/"+hcStatusFile), b, 0o600); err != nil {
		r.t.Errorf("the fake status: %v", err)
	}
}

func (r *hcRig) exists(path string) bool {
	_, err := os.Lstat(r.p(path))
	return err == nil
}

func (r *hcRig) read(path string) string {
	b, _ := os.ReadFile(r.p(path))
	return string(b)
}

// config is a kubernetes config for n2 (holds_core as given; true adds
// the install host's operator and checkout).
func (r *hcRig) config(holdsCore bool) []byte {
	c := hostcare.Config{V: 1, Carrier: "kubernetes", Server: "n2", HoldsCore: holdsCore, InDir: HostCareDir, OutDir: HostCareDir, Runtime: "kubernetes"}
	if holdsCore {
		co, lf := "/home/op/portcullis", "/home/op/portcullis/.portcullis.lock"
		c.Operator = &hostcare.Operator{User: "op", UID: 1000, GID: 1000, Home: "/home/op"}
		c.Checkout, c.LockFile = &co, &lf
	}
	b, err := hostcare.EncodeConfig(c)
	if err != nil {
		r.t.Fatal(err)
	}
	return b
}

// on puts the node in the full on state (host care enabled earlier, a
// run an hour ago is not yet due: lastRun now).
func (r *hcRig) on() {
	r.t.Helper()
	if err := os.MkdirAll(r.p(HostCareDir), 0o700); err != nil {
		r.t.Fatal(err)
	}
	r.write(hcPrior, "{}", 0o600)
	r.write(hcConfig, string(r.config(r.a.state().Adopted)), 0o644)
	r.write(HostCareBinary, string(r.bin), 0o755)
	r.writeStatus(r.hc.status())
	if s := r.state(); s != HostCareOn {
		r.t.Fatalf("the on rig reads %q", s)
	}
}

// setAdopted rewrites state.json's adopted.
func (r *hcRig) setAdopted(v bool) {
	r.t.Helper()
	b, _ := os.ReadFile(r.p(stateFile))
	var m map[string]any
	json.Unmarshal(b, &m)
	if v {
		m["adopted"] = true
	} else {
		delete(m, "adopted")
	}
	b, _ = json.Marshal(m)
	r.write(stateFile, string(b), 0o600)
	if err := r.a.Load(); err != nil {
		r.t.Fatal(err)
	}
}

func (r *hcRig) state() HostCareState {
	r.t.Helper()
	s, err := r.a.hostCareState()
	if err != nil {
		r.t.Fatalf("the state: %v", err)
	}
	return s
}

func (r *hcRig) enable(o EnableOptions) (int, string) {
	var b strings.Builder
	code := r.a.HostCareEnable(context.Background(), o, &b)
	return code, b.String()
}

func (r *hcRig) disable() (int, string) {
	var b strings.Builder
	code := r.a.HostCareDisable(context.Background(), DisableOptions{}, &b)
	return code, b.String()
}

func (r *hcRig) round() { r.a.hostCareRound(context.Background()) }

// offOrder puts an off order with id in nodeadm's answer.
func (r *hcRig) offOrder(id string) {
	r.nodeadm.set(func(f *hcNodeadm) {
		f.off = &na.HostCareOff{ID: id, Actor: "admin", At: r.clk.Now().Format(time.RFC3339)}
	})
}

// gone: none of host care's paths but the markers is left.
func (r *hcRig) gone() bool {
	for _, p := range []string{HostCareDir, hcStateDir, hcConfig, hcConfigDir, HostCareBinary, hcDisabling} {
		if r.exists(p) {
			return false
		}
	}
	return true
}

// stateDirEntries lists what is under the nodeagent's state dir.
func (r *hcRig) stateDirEntries() []string {
	var out []string
	filepath.Walk(r.p(StateDir), func(p string, fi os.FileInfo, err error) error {
		if err == nil && p != r.p(StateDir) {
			rel, _ := filepath.Rel(r.p(StateDir), p)
			out = append(out, rel)
		}
		return nil
	})
	return out
}

func modeOf(t *testing.T, p string) os.FileMode {
	t.Helper()
	fi, err := os.Lstat(p)
	if err != nil {
		t.Fatal(err)
	}
	return fi.Mode()
}
