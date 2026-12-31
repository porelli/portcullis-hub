package host

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
)

// Host care on a Kubernetes node (host-care plan 05 Task 4): the state
// reader and the local switch. Each test names the brief's test it is.

// state_on_off_incomplete: the table over HostCareDir, S, P, config,
// binary and the markers; state.json missing or unreadable → an error.
func TestHostCareStateOnOffIncomplete(t *testing.T) {
	type shape struct {
		name                   string
		dir, s, p, cfg, bin    bool
		disabling, pending     bool
		adopted                bool
		cfgBody                string // "" = a valid holds_core false config
		danglingP, danglingBin bool
		danglingCfg            bool
		want                   HostCareState
	}
	shapes := []shape{
		{name: "on", dir: true, s: true, p: true, cfg: true, bin: true, want: HostCareOn},
		{name: "on, P and binary dangling symlinks", dir: true, s: true, cfg: true, danglingP: true, danglingBin: true, want: HostCareOn},
		{name: "on, the install host", dir: true, s: true, p: true, cfg: true, bin: true, adopted: true, cfgBody: "holds", want: HostCareOn},
		{name: "off", want: HostCareOff},
		{name: "off with the pending-notice marker", pending: true, want: HostCareOff},
		{name: "the disable-in-progress marker alone", disabling: true, want: HostCareIncomplete},
		{name: "on with the disable-in-progress marker", dir: true, s: true, p: true, cfg: true, bin: true, disabling: true, want: HostCareIncomplete},
		{name: "on minus the config", dir: true, s: true, p: true, bin: true, want: HostCareIncomplete},
		{name: "on minus the binary", dir: true, s: true, p: true, cfg: true, want: HostCareIncomplete},
		{name: "on minus P", dir: true, s: true, cfg: true, bin: true, want: HostCareIncomplete},
		{name: "a crashed enable (dir without P)", dir: true, want: HostCareIncomplete},
		{name: "a crash after the rewrite (adopted, holds_core false)", dir: true, s: true, p: true, cfg: true, bin: true, adopted: true, want: HostCareIncomplete},
		{name: "holds_core true on a joined node", dir: true, s: true, p: true, cfg: true, bin: true, cfgBody: "holds", want: HostCareIncomplete},
		{name: "an unknown key", dir: true, s: true, p: true, cfg: true, bin: true, cfgBody: "unknown", want: HostCareIncomplete},
		{name: "a bad carrier", dir: true, s: true, p: true, cfg: true, bin: true, cfgBody: "carrier", want: HostCareIncomplete},
		{name: "not JSON", dir: true, s: true, p: true, cfg: true, bin: true, cfgBody: "nojson", want: HostCareIncomplete},
		{name: "a dangling config symlink", dir: true, s: true, p: true, bin: true, danglingCfg: true, want: HostCareIncomplete},
		{name: "a stopped disable (dir gone, S, config, binary left)", s: true, cfg: true, bin: true, want: HostCareIncomplete},
		{name: "S alone", s: true, want: HostCareIncomplete},
		{name: "a config alone", cfg: true, want: HostCareIncomplete},
		{name: "a binary alone", bin: true, want: HostCareIncomplete},
	}
	for _, c := range shapes {
		t.Run(c.name, func(t *testing.T) {
			r := newHCRig(t)
			r.setAdopted(c.adopted)
			if c.dir {
				os.MkdirAll(r.p(HostCareDir), 0o700)
			}
			if c.s {
				os.MkdirAll(r.p(hcStateDir), 0o700)
			}
			if c.p {
				r.write(hcPrior, "{}", 0o600)
			}
			if c.danglingP {
				os.MkdirAll(r.p(hcStateDir), 0o700)
				os.Symlink("/nonexistent/prior", r.p(hcPrior))
			}
			if c.cfg {
				body := string(r.config(false))
				switch c.cfgBody {
				case "holds":
					body = string(r.config(true))
				case "unknown":
					body = strings.Replace(body, `{"v":1,`, `{"v":1,"extra":1,`, 1)
				case "carrier":
					body = strings.Replace(body, `"carrier":"kubernetes"`, `"carrier":"cloud"`, 1)
				case "nojson":
					body = "not json"
				}
				r.write(hcConfig, body, 0o644)
			}
			if c.danglingCfg {
				os.MkdirAll(r.p(hcConfigDir), 0o755)
				os.Symlink("/nonexistent/config.json", r.p(hcConfig))
			}
			if c.bin {
				r.write(HostCareBinary, "bin", 0o755)
			}
			if c.danglingBin {
				os.MkdirAll(filepath.Dir(r.p(HostCareBinary)), 0o755)
				os.Symlink("/nonexistent/hostcare", r.p(HostCareBinary))
			}
			if c.disabling {
				r.write(hcDisabling, "", 0o600)
			}
			if c.pending {
				r.write(hcOffPending, "", 0o600)
			}
			if got := r.state(); got != c.want {
				t.Fatalf("%s: %q, want %q", c.name, got, c.want)
			}
		})
	}
	// A readable state.json without adopted: a joined node.
	r := newHCRig(t)
	r.on()
	b, _ := os.ReadFile(r.p(stateFile))
	if bytes.Contains(b, []byte("adopted")) {
		t.Fatalf("the rig's state.json carries adopted: %s", b)
	}
	// state.json missing or unreadable: an error and no state; no round,
	// no disable, no enable.
	for _, broken := range []string{"", "{not json"} {
		r := newHCRig(t)
		r.on()
		if broken == "" {
			os.Remove(r.p(stateFile))
		} else {
			r.write(stateFile, broken, 0o600)
		}
		if s, err := r.a.hostCareState(); err == nil || s != "" {
			t.Fatalf("state.json %q: %q %v", broken, s, err)
		}
		r.round()
		if r.hc.subs() != nil || r.nodeadm.paths() != nil || !r.exists(HostCareDir) {
			t.Fatalf("a round ran without state.json: %v %v", r.hc.subs(), r.nodeadm.paths())
		}
		code, out := r.enable(EnableOptions{})
		code2, _ := r.enable(EnableOptions{Config: r.config(false)})
		if code != 1 || code2 != 1 || !strings.Contains(out, "state.json") || r.nodeadm.paths() != nil {
			t.Fatalf("enable without state.json: %d %d %q", code, code2, out)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		r.a.RunHostCare(ctx) // returns at once: no loop
		cancel()
		if r.hc.subs() != nil {
			t.Fatalf("the loop ran without state.json: %v", r.hc.subs())
		}
	}
}

// off_needs_marker_gone: only the disable-in-progress marker → incomplete;
// only the pending-notice marker → off.
func TestHostCareOffNeedsMarkerGone(t *testing.T) {
	r := newHCRig(t)
	r.write(hcDisabling, "", 0o600)
	if s := r.state(); s != HostCareIncomplete {
		t.Fatalf("the disable marker alone: %q", s)
	}
	os.Remove(r.p(hcDisabling))
	r.write(hcOffPending, "", 0o600)
	if s := r.state(); s != HostCareOff {
		t.Fatalf("the pending marker alone: %q", s)
	}
}

// local_enable_marks_old_off_order_seen + local_enable_downloads_binary:
// from off, the GET, the binary downloaded and installed 0755 after the
// sha check, HostCareDir 0700, off-seen 0600 with the one id, the own
// config (0644), hostcare enable, one run, the status posted; the node
// then reads on.
func TestHostCareLocalEnableMarksOldOffOrderSeen(t *testing.T) {
	r := newHCRig(t)
	r.offOrder("0123456789abcdef")
	code, out := r.enable(EnableOptions{})
	if code != 0 || !strings.Contains(out, "host care is on") {
		t.Fatalf("enable: %d %q", code, out)
	}
	if got := r.read(HostCareDir + "/" + hcOffSeenName); got != "0123456789abcdef\n" {
		t.Fatalf("off-seen %q", got)
	}
	if m := modeOf(t, r.p(HostCareDir+"/"+hcOffSeenName)).Perm(); m != 0o600 {
		t.Fatalf("off-seen mode %v", m)
	}
	if m := modeOf(t, r.p(HostCareDir)); !m.IsDir() || m.Perm() != 0o700 {
		t.Fatalf("HostCareDir mode %v", m)
	}
	if s := r.state(); s != HostCareOn {
		t.Fatalf("after enable: %q", s)
	}
	// A loop round doesn't undo it: the order is seen.
	r.round()
	if r.hc.ran("disable") != 0 || r.state() != HostCareOn {
		t.Fatalf("the seen order undid the enable: %v", r.hc.subs())
	}
}

// local_enable_downloads_binary (P5).
func TestHostCareLocalEnableDownloadsBinary(t *testing.T) {
	r := newHCRig(t)
	code, out := r.enable(EnableOptions{})
	if code != 0 {
		t.Fatalf("enable: %d %q", code, out)
	}
	if got := r.read(HostCareBinary); got != string(r.bin) {
		t.Fatalf("the binary %q", got)
	}
	if m := modeOf(t, r.p(HostCareBinary)); !m.IsRegular() || m.Perm() != 0o755 {
		t.Fatalf("the binary's mode %v", m)
	}
	if m, _ := filepath.Glob(filepath.Join(filepath.Dir(r.p(HostCareBinary)), ".hostcare*")); len(m) != 0 {
		t.Fatalf("a temp file left: %v", m)
	}
	if r.nodeadm.count("GET /hostcare-"+goarch()) != 1 {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
	if got := r.hc.subs(); !slices.Equal(got, []string{"enable", "run"}) {
		t.Fatalf("hostcare calls %v", got)
	}
	if r.nodeadm.count("POST /v1/hostcare/status") != 1 {
		t.Fatalf("no status post: %v", r.nodeadm.paths())
	}
	if got := r.read(hcConfig); got != string(r.config(false)) {
		t.Fatalf("the config %q", got)
	}
	if m := modeOf(t, r.p(hcConfig)).Perm(); m != 0o644 {
		t.Fatalf("the config's mode %v", m)
	}
	for _, f := range []string{hcRunningOpsFile} {
		if m := modeOf(t, r.p(HostCareDir+"/"+f)).Perm(); m != 0o600 {
			t.Fatalf("%s mode %v", f, m)
		}
	}
}

// local_enable_no_order_writes_no_seen_file.
func TestHostCareLocalEnableNoOrderWritesNoSeenFile(t *testing.T) {
	r := newHCRig(t)
	if code, out := r.enable(EnableOptions{}); code != 0 {
		t.Fatalf("enable: %d %q", code, out)
	}
	if r.exists(HostCareDir + "/" + hcOffSeenName) {
		t.Fatal("off-seen written without an order")
	}
}

// local_enable_already_on_changes_nothing.
func TestHostCareLocalEnableAlreadyOnChangesNothing(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.write(HostCareDir+"/"+hcOffSeenName, "fedcba9876543210\n", 0o600)
	before := r.snapshot()
	code, out := r.enable(EnableOptions{})
	if code != 0 || strings.TrimSpace(out) != msgAlreadyOn {
		t.Fatalf("enable on: %d %q", code, out)
	}
	if r.nodeadm.paths() != nil || r.hc.subs() != nil {
		t.Fatalf("calls %v %v", r.nodeadm.paths(), r.hc.subs())
	}
	if after := r.snapshot(); after != before {
		t.Fatalf("files changed:\n%s\n%s", before, after)
	}
}

// already_on_enable_pending_order_still_runs.
func TestHostCareAlreadyOnEnablePendingOrderStillRuns(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.offOrder("0123456789abcdef")
	if code, out := r.enable(EnableOptions{}); code != 0 || !strings.Contains(out, msgAlreadyOn) {
		t.Fatalf("enable: %d %q", code, out)
	}
	r.round()
	if r.hc.ran("disable") != 1 || r.state() != HostCareOff {
		t.Fatalf("the order didn't run: %v %q", r.hc.subs(), r.state())
	}
}

// local_enable_failure_leaves_no_seen_file: the bad-sha exit and the I2
// cleanup leave nothing under the nodeagent's state dir but its own state.
func TestHostCareLocalEnableFailureLeavesNoSeenFile(t *testing.T) {
	// own: what the enable added under the state dir (the nodeagent's own
	// state, there before, aside).
	var before []string
	own := func(r *hcRig) []string {
		var out []string
		for _, e := range r.stateDirEntries() {
			if !slices.Contains(before, e) {
				out = append(out, e)
			}
		}
		return out
	}
	// The bad sha.
	r := newHCRig(t)
	before = r.stateDirEntries()
	r.offOrder("0123456789abcdef")
	r.nodeadm.set(func(f *hcNodeadm) { f.sum = strings.Repeat("e", 64) })
	if code, _ := r.enable(EnableOptions{}); code != 1 {
		t.Fatalf("a bad sha: %d", code)
	}
	if e := own(r); e != nil || !r.gone() {
		t.Fatalf("left after a bad sha: %v", e)
	}
	// hostcare enable fails.
	r = newHCRig(t)
	before = r.stateDirEntries()
	r.offOrder("0123456789abcdef")
	r.hc.setCodes("enable", 1)
	if code, _ := r.enable(EnableOptions{}); code != 1 {
		t.Fatalf("a failing enable: %d", code)
	}
	if e := own(r); e != nil || !r.gone() {
		t.Fatalf("left after a failing enable: %v", e)
	}
}

// local_enable_nodeadm_unreachable_creates_nothing.
func TestHostCareLocalEnableNodeadmUnreachableCreatesNothing(t *testing.T) {
	r := newHCRig(t)
	r.nodeadm.set(func(f *hcNodeadm) { f.down = true })
	code, out := r.enable(EnableOptions{})
	if code != 1 || !strings.Contains(out, "can't be reached") {
		t.Fatalf("enable: %d %q", code, out)
	}
	if !r.gone() || r.hc.subs() != nil {
		t.Fatalf("created %v", r.hc.subs())
	}
}

// local_enable_bad_sha_installs_nothing (P5).
func TestHostCareLocalEnableBadShaInstallsNothing(t *testing.T) {
	r := newHCRig(t)
	r.nodeadm.set(func(f *hcNodeadm) { f.bin = []byte("another binary") })
	code, out := r.enable(EnableOptions{})
	if code != 1 || !strings.Contains(out, "sha256") {
		t.Fatalf("enable: %d %q", code, out)
	}
	if !r.gone() || r.hc.subs() != nil {
		t.Fatal("something was installed")
	}
	if m, _ := filepath.Glob(filepath.Join(filepath.Dir(r.p(HostCareBinary)), ".hostcare*")); len(m) != 0 {
		t.Fatalf("a temp file left: %v", m)
	}
}

// local_enable_holds_lock_loop_skips: during a slow hostcare enable a loop
// tick makes no request and posts no status.
func TestHostCareLocalEnableHoldsLockLoopSkips(t *testing.T) {
	r := newHCRig(t)
	gate, entered := make(chan struct{}), make(chan string, 4)
	r.hc.set(func(h *fakeHC) { h.gate = map[string]chan struct{}{"enable": gate}; h.entered = entered })
	done := make(chan int)
	go func() {
		code, _ := r.enable(EnableOptions{})
		done <- code
	}()
	if s := <-entered; s != "enable" {
		t.Fatalf("entered %q", s)
	}
	r.nodeadm.reset()
	r.round()
	if p := r.nodeadm.paths(); p != nil {
		t.Fatalf("the loop made requests during the enable: %v", p)
	}
	r.hc.set(func(h *fakeHC) { h.entered = nil })
	close(gate)
	if code := <-done; code != 0 {
		t.Fatalf("enable: %d", code)
	}
}

// loop_round_holds_lock_local_waits: a slow round → enable waits, then
// runs; past the wait → exit 6, nothing created.
func TestHostCareLoopRoundHoldsLockLocalWaits(t *testing.T) {
	r := newHCRig(t)
	rel, err := r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		time.Sleep(300 * time.Millisecond)
		rel()
	}()
	start := time.Now()
	if code, out := r.enable(EnableOptions{}); code != 0 || time.Since(start) < 250*time.Millisecond {
		t.Fatalf("enable after the round: %d %q (%v)", code, out, time.Since(start))
	}
	r = newHCRig(t)
	r.a.cfg.HostCare.LockWait = 200 * time.Millisecond
	rel, err = r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	defer rel()
	code, out := r.enable(EnableOptions{})
	if code != 6 || strings.TrimSpace(out) != msgRoundRunning || !r.gone() || r.nodeadm.paths() != nil {
		t.Fatalf("enable past the wait: %d %q", code, out)
	}
	if code, out := r.disable(); code != 6 || strings.TrimSpace(out) != msgRoundRunning {
		t.Fatalf("disable past the wait: %d %q", code, out)
	}
}

// local_enable_hostcare_busy_cleans_up (Y-round).
func TestHostCareLocalEnableHostcareBusyCleansUp(t *testing.T) {
	r := newHCRig(t)
	r.offOrder("0123456789abcdef")
	r.hc.setCodes("enable", 6)
	code, out := r.enable(EnableOptions{})
	if code != 6 || !strings.Contains(out, msgHostcareBusy) {
		t.Fatalf("enable: %d %q", code, out)
	}
	if !r.gone() || r.state() != HostCareOff || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("not cleaned up: %v", r.nodeadm.paths())
	}
}

// local_enable_hostcare_enable_fails_cleans_up (I2).
func TestHostCareLocalEnableHostcareEnableFailsCleansUp(t *testing.T) {
	r := newHCRig(t)
	r.hc.setCodes("enable", 1)
	if code, _ := r.enable(EnableOptions{}); code != 1 {
		t.Fatalf("enable: %d", code)
	}
	if !r.gone() || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("not cleaned up: %v", r.nodeadm.paths())
	}
	r.nodeadm.reset()
	r.round()
	if p := r.nodeadm.paths(); p != nil {
		t.Fatalf("the next tick made requests: %v", p)
	}
}

// local_enable_install_host_plain_refuses (§20.3).
func TestHostCareLocalEnableInstallHostPlainRefuses(t *testing.T) {
	r := newHCRig(t)
	r.setAdopted(true)
	code, out := r.enable(EnableOptions{})
	if code != 1 || strings.TrimSpace(out) != msgInstallHost || r.nodeadm.paths() != nil || !r.gone() {
		t.Fatalf("plain enable on the install host: %d %q", code, out)
	}
	// adopted false: goes on.
	r = newHCRig(t)
	if code, _ := r.enable(EnableOptions{}); code != 0 {
		t.Fatalf("a joined node: %d", code)
	}
	// A missing state.json is covered by TestHostCareStateOnOffIncomplete.
}

// local_enable_config_stdin_pinned.
func TestHostCareLocalEnableConfigStdinPinned(t *testing.T) {
	base := hostcare.Config{V: 1, Carrier: "kubernetes", Server: "n2", InDir: HostCareDir, OutDir: HostCareDir, Runtime: "kubernetes"}
	tp := "/var/lib/textfile"
	co, lf := "/opt/p", "/opt/p/.portcullis.lock"
	cases := []struct {
		field string
		mod   func(c *hostcare.Config)
		raw   string
	}{
		{field: "carrier", mod: func(c *hostcare.Config) {
			c.Carrier, c.Server, c.HoldsCore, c.TextfileDir, c.WriterUID, c.Runtime = "primary", "primary", true, &tp, 1000, "docker"
			c.Operator = &hostcare.Operator{User: "op", UID: 1000, GID: 1000, Home: "/home/op"}
			c.Checkout, c.LockFile = &co, &lf
		}},
		{field: "server", mod: func(c *hostcare.Config) { c.Server = "n3" }},
		{field: "in_dir", mod: func(c *hostcare.Config) { c.InDir = "/var/lib/other" }},
		{field: "out_dir", mod: func(c *hostcare.Config) { c.OutDir = "/var/lib/other" }},
		{field: "invalid", raw: `{"v":1}`},
		{field: "invalid", raw: "not json"},
	}
	for _, c := range cases {
		r := newHCRig(t)
		b := []byte(c.raw)
		if c.raw == "" {
			cfg := base
			c.mod(&cfg)
			var err error
			if b, err = hostcare.EncodeConfig(cfg); err != nil {
				t.Fatalf("%s: %v", c.field, err)
			}
		}
		code, out := r.enable(EnableOptions{Config: b})
		if code != 1 || !strings.Contains(out, c.field) || r.nodeadm.paths() != nil || !r.gone() {
			t.Errorf("%s: %d %q %v", c.field, code, out, r.nodeadm.paths())
		}
	}
	// runtime: kubernetes is pinned with the carrier by the strict reader;
	// a docker runtime on a kubernetes carrier is refused there.
	r := newHCRig(t)
	bad := strings.Replace(string(r.config(false)), `"runtime":"kubernetes"`, `"runtime":"docker"`, 1)
	if code, out := r.enable(EnableOptions{Config: []byte(bad)}); code != 1 || !strings.Contains(out, "runtime") || !r.gone() {
		t.Errorf("runtime: %d %q", code, out)
	}
}

// local_enable_config_stdin_holds_core_pin.
func TestHostCareLocalEnableConfigStdinHoldsCorePin(t *testing.T) {
	r := newHCRig(t)
	r.setAdopted(true)
	if code, out := r.enable(EnableOptions{Config: r.config(true)}); code != 0 {
		t.Fatalf("holds_core true on the install host: %d %q", code, out)
	}
	if got := r.read(hcConfig); got != string(r.config(true)) || r.state() != HostCareOn {
		t.Fatalf("the config %q", got)
	}
	for _, c := range []struct {
		adopted, holds bool
	}{{false, true}, {true, false}} {
		r := newHCRig(t)
		r.setAdopted(c.adopted)
		code, out := r.enable(EnableOptions{Config: r.config(c.holds)})
		if code != 1 || !strings.Contains(out, "holds_core") || !r.gone() || r.nodeadm.paths() != nil {
			t.Errorf("adopted %v holds_core %v: %d %q", c.adopted, c.holds, code, out)
		}
	}
}

// local_enable_config_stdin_written_after_check: the install host's
// config on stdin is written under the lock after the off check; the
// node never reads incomplete in between (no config before the binary).
func TestHostCareLocalEnableConfigStdinWrittenAfterCheck(t *testing.T) {
	r := newHCRig(t)
	r.setAdopted(true)
	var cfgAtGet []bool
	r.nodeadm.set(func(f *hcNodeadm) {
		f.hook = func(path string) {
			if path == "/node/v1/hostcare" {
				cfgAtGet = append(cfgAtGet, r.exists(hcConfig))
			}
		}
	})
	var cfgAtEnable []bool
	var callsDuring []string
	r.hc.set(func(h *fakeHC) {
		h.hook = func(sub string) {
			if sub == "enable" {
				cfgAtEnable = append(cfgAtEnable, bytes.Equal([]byte(r.read(hcConfig)), r.config(true)))
				// A loop tick meanwhile skips: it never sees the half-made node.
				n := len(r.nodeadm.paths())
				r.round()
				callsDuring = r.nodeadm.paths()[n:]
			}
		}
	})
	if s := r.state(); s != HostCareOff {
		t.Fatalf("before: %q", s)
	}
	if code, out := r.enable(EnableOptions{Config: r.config(true)}); code != 0 {
		t.Fatalf("enable: %d %q", code, out)
	}
	if !slices.Equal(cfgAtGet, []bool{false}) || !slices.Equal(cfgAtEnable, []bool{true}) || len(callsDuring) != 0 {
		t.Fatalf("config at the GET %v, at hostcare enable %v, loop calls %v", cfgAtGet, cfgAtEnable, callsDuring)
	}
	if r.state() != HostCareOn || r.read(hcConfig) != string(r.config(true)) {
		t.Fatalf("after: %q", r.state())
	}
}

// local_enable_binary_file_copied_first: the named file replaced after
// the copy → the copy is what is checked and installed.
func TestHostCareLocalEnableBinaryFileCopiedFirst(t *testing.T) {
	r := newHCRig(t)
	src := filepath.Join(t.TempDir(), "hostcare")
	os.WriteFile(src, r.bin, 0o755)
	r.nodeadm.set(func(f *hcNodeadm) { f.bin = []byte("never downloaded") })
	// The source is replaced between the copy and the hash: the hash is
	// the copy's, so the right binary is installed (and run) all the same.
	replaced := false
	r.a.hcAfterCopy = func() {
		replaced = true
		os.WriteFile(src, []byte("replaced after the copy"), 0o755)
	}
	if code, out := r.enable(EnableOptions{BinaryFile: src}); code != 0 || !replaced {
		t.Fatalf("enable: %d %q", code, out)
	}
	if got := r.read(HostCareBinary); got != string(r.bin) {
		t.Fatalf("installed %q", got)
	}
	if r.nodeadm.count("GET /hostcare-"+goarch()) != 0 {
		t.Fatal("downloaded with --binary-file")
	}
}

// local_enable_binary_file_checked: the right sha → installed 0755, no
// download; a wrong sha or a symlink → exit 1, nothing.
func TestHostCareLocalEnableBinaryFileChecked(t *testing.T) {
	r := newHCRig(t)
	dir := t.TempDir()
	good := filepath.Join(dir, "good")
	os.WriteFile(good, r.bin, 0o700)
	if code, out := r.enable(EnableOptions{BinaryFile: good}); code != 0 {
		t.Fatalf("enable: %d %q", code, out)
	}
	if m := modeOf(t, r.p(HostCareBinary)).Perm(); m != 0o755 || r.nodeadm.count("GET /hostcare-"+goarch()) != 0 {
		t.Fatalf("mode %v, calls %v", m, r.nodeadm.paths())
	}
	bad := filepath.Join(dir, "bad")
	os.WriteFile(bad, []byte("not it"), 0o755)
	link := filepath.Join(dir, "link")
	os.Symlink(good, link)
	fifo := filepath.Join(dir, "fifo")
	syscall.Mkfifo(fifo, 0o600)
	for _, f := range []string{bad, link, fifo, filepath.Join(dir, "missing")} {
		r := newHCRig(t)
		code, out := r.enable(EnableOptions{BinaryFile: f})
		if code != 1 || !r.gone() || r.hc.subs() != nil {
			t.Errorf("%s: %d %q", filepath.Base(f), code, out)
		}
	}
}

// local_enable_incomplete_refuses: each incomplete shape → exit 1, the
// message, no request, nothing changed.
func TestHostCareLocalEnableIncompleteRefuses(t *testing.T) {
	shapes := map[string]func(r *hcRig){
		"a crashed enable":  func(r *hcRig) { os.MkdirAll(r.p(HostCareDir), 0o700) },
		"a config alone":    func(r *hcRig) { r.write(hcConfig, string(r.config(false)), 0o644) },
		"a binary alone":    func(r *hcRig) { r.write(HostCareBinary, "bin", 0o755) },
		"S alone":           func(r *hcRig) { os.MkdirAll(r.p(hcStateDir), 0o700) },
		"a disable crashed": func(r *hcRig) { r.write(hcDisabling, "", 0o600) },
		"on minus config":   func(r *hcRig) { r.on(); os.Remove(r.p(hcConfig)) },
	}
	for name, mk := range shapes {
		r := newHCRig(t)
		mk(r)
		before := r.snapshot()
		code, out := r.enable(EnableOptions{})
		if code != 1 || strings.TrimSpace(out) != msgIncomplete || r.nodeadm.paths() != nil || r.snapshot() != before {
			t.Errorf("%s: %d %q", name, code, out)
		}
	}
}

// off_seen_read_no_follow: a symlink, a directory, a FIFO, 15 hex,
// uppercase, no newline, trailing bytes → no seen id: the order runs.
func TestHostCareOffSeenReadNoFollow(t *testing.T) {
	const id = "0123456789abcdef"
	shapes := map[string]func(r *hcRig, p string){
		"a symlink": func(r *hcRig, p string) {
			f := filepath.Join(r.t.TempDir(), "id")
			os.WriteFile(f, []byte(id+"\n"), 0o600)
			os.Symlink(f, p)
		},
		"a directory":    func(r *hcRig, p string) { os.Mkdir(p, 0o700) },
		"a FIFO":         func(r *hcRig, p string) { syscall.Mkfifo(p, 0o600) },
		"15 hex":         func(r *hcRig, p string) { os.WriteFile(p, []byte(id[:15]+"\n"), 0o600) },
		"uppercase":      func(r *hcRig, p string) { os.WriteFile(p, []byte(strings.ToUpper(id)+"\n"), 0o600) },
		"no newline":     func(r *hcRig, p string) { os.WriteFile(p, []byte(id), 0o600) },
		"trailing bytes": func(r *hcRig, p string) { os.WriteFile(p, []byte(id+"\nx"), 0o600) },
	}
	for name, mk := range shapes {
		r := newHCRig(t)
		r.on()
		mk(r, r.p(HostCareDir+"/"+hcOffSeenName))
		if got := r.a.readOffSeen(); got != "" {
			t.Errorf("%s: read %q", name, got)
		}
		r.offOrder(id)
		r.round()
		if r.hc.ran("disable") != 1 {
			t.Errorf("%s: the order didn't run: %v", name, r.hc.subs())
		}
	}
	// The well-formed one is seen.
	r := newHCRig(t)
	r.on()
	r.write(HostCareDir+"/"+hcOffSeenName, id+"\n", 0o600)
	if got := r.a.readOffSeen(); got != id {
		t.Fatalf("read %q", got)
	}
}

// R18 M1: an off order whose id isn't 16 lowercase hex is never seen
// (an empty id would otherwise match "no off-seen file"): it runs.
func TestHostCareOffOrderMalformedIDIsUnseen(t *testing.T) {
	for _, id := range []string{"", "0123456789ABCDEF", "0123456789abcde", "0123456789abcdef0"} {
		r := newHCRig(t)
		r.on()
		r.offOrder(id)
		r.round()
		if r.hc.ran("disable") != 1 || r.state() != HostCareOff {
			t.Errorf("id %q: the order didn't run: %v", id, r.hc.subs())
		}
	}
}

// unitRec records every command; `systemctl show` answers state
// ("" = inactive; showErr: systemctl fails), systemd-run answers out / err
// (or blocks until ctx ends when block).
type unitRec struct {
	state   string
	showErr bool
	out     string
	err     error
	block   bool
	calls   []Cmd
}

func (u *unitRec) Run(ctx context.Context, c Cmd) ([]byte, error) {
	u.calls = append(u.calls, c)
	if c.Name == "systemctl" && len(c.Args) > 0 && c.Args[0] == "show" {
		if u.showErr {
			return nil, &ExitError{Name: "systemctl", Code: 1}
		}
		if u.state == "" {
			return []byte("inactive\n"), nil
		}
		return []byte(u.state + "\n"), nil
	}
	if c.Name != "systemd-run" {
		return nil, nil
	}
	if u.block {
		<-ctx.Done()
		return nil, errors.New("systemd-run: signal: killed")
	}
	if u.out != "" {
		return []byte(u.out), u.err
	}
	return []byte("out\n"), u.err
}

// hcShow is the ActiveState read's argv.
const hcShow = "systemctl show -p ActiveState --value portcullis-nodeagent-hostcare.service"

func (u *unitRec) argvs() []string {
	var s []string
	for _, c := range u.calls {
		s = append(s, c.Name+" "+strings.Join(c.Args, " "))
	}
	return s
}

// R17 / R19: every hostcare call is the transient unit: the unit's state
// read first (never a stop), the exact systemd-run argv (nothing secret),
// stdin passed through, the exit code unchanged.
func TestHostCareUnitArgvAndExitCodes(t *testing.T) {
	r := newHCRig(t)
	rec := &unitRec{err: &ExitError{Name: "systemd-run", Code: 6}}
	r.a.cfg.Run = rec
	out, code := r.a.hcCmdIn(context.Background(), []byte("doc"), "enable", "--settings-stdin")
	if code != 6 || string(out) != "out\n" {
		t.Fatalf("%d %q", code, out)
	}
	want := []string{
		hcShow,
		"systemd-run --wait --pipe --collect --quiet --unit=portcullis-nodeagent-hostcare -- " + r.p(HostCareBinary) + " enable --settings-stdin",
	}
	if got := rec.argvs(); !slices.Equal(got, want) {
		t.Fatalf("argv\n%q\nwant\n%q", got, want)
	}
	if string(rec.calls[1].Stdin) != "doc" || rec.calls[1].Env != nil {
		t.Fatalf("stdin %q env %q", rec.calls[1].Stdin, rec.calls[1].Env)
	}
	for _, c := range []struct {
		err  error
		code int
	}{
		{nil, 0},
		{&ExitError{Name: "systemd-run", Code: 1}, 1},
		{&ExitError{Name: "systemd-run", Code: 6}, 6},
		{&ExitError{Name: "systemd-run", Code: 255}, 255},
		{errors.New("systemd-run: no such file"), 1},
	} {
		rec := &unitRec{err: c.err}
		r.a.cfg.Run = rec
		if _, code := r.a.hcCmd(context.Background(), "run"); code != c.code {
			t.Errorf("%v: exit %d, want %d", c.err, code, c.code)
		}
	}
}

const hcStop = "systemctl stop portcullis-nodeagent-hostcare.service"

// R19 N1: a leftover unit still running (a nodeagent restarted mid-run,
// a killed CLI) is busy: exit 6, nothing run, never stopped; a failed one
// is reset, then the call runs; an unreadable state runs nothing.
func TestHostCareUnitLeftoverStates(t *testing.T) {
	r := newHCRig(t)
	for _, st := range []string{"active", "activating", "deactivating", "reloading"} {
		rec := &unitRec{state: st}
		r.a.cfg.Run = rec
		if _, code := r.a.hcCmd(context.Background(), "run"); code != 6 {
			t.Errorf("%s: exit %d", st, code)
		}
		if got := rec.argvs(); !slices.Equal(got, []string{hcShow}) {
			t.Errorf("%s: calls %q", st, got)
		}
	}
	rec := &unitRec{state: "failed"}
	r.a.cfg.Run = rec
	if _, code := r.a.hcCmd(context.Background(), "run"); code != 0 {
		t.Fatalf("failed: exit %d", code)
	}
	got := rec.argvs()
	if len(got) != 3 || got[0] != hcShow || got[1] != "systemctl reset-failed portcullis-nodeagent-hostcare.service" || !strings.HasPrefix(got[2], "systemd-run ") {
		t.Fatalf("failed: calls %q", got)
	}
	for _, rec := range []*unitRec{{showErr: true}, {state: "weird"}} {
		r.a.cfg.Run = rec
		if _, code := r.a.hcCmd(context.Background(), "run"); code != 1 || len(rec.calls) != 1 {
			t.Errorf("unreadable %+v: exit %d, calls %q", rec, code, rec.argvs())
		}
	}
	// systemd-run's own "already exists" (a unit started meanwhile) is 6;
	// its other failures are 1 and logged apart from hostcare's (N3).
	rec = &unitRec{out: "Failed to start transient service unit: Unit portcullis-nodeagent-hostcare.service already exists.\n", err: &ExitError{Name: "systemd-run", Code: 1}}
	r.a.cfg.Run = rec
	if _, code := r.a.hcCmd(context.Background(), "run"); code != 6 {
		t.Fatalf("already exists: exit %d", code)
	}
	rec = &unitRec{out: "Failed to connect to bus: No such file or directory\n", err: &ExitError{Name: "systemd-run", Code: 1}}
	r.a.cfg.Run = rec
	if _, code := r.a.hcCmd(context.Background(), "run"); code != 1 {
		t.Fatalf("no bus: exit %d", code)
	}
	if !strings.Contains(r.log.String(), "systemd-run itself failed (hostcare didn't run)") {
		t.Fatalf("log %q", r.log.String())
	}
	n := strings.Count(r.log.String(), "systemd-run itself failed")
	rec = &unitRec{out: "hostcare: prior.json is invalid\n", err: &ExitError{Name: "systemd-run", Code: 1}}
	r.a.cfg.Run = rec
	if _, code := r.a.hcCmd(context.Background(), "run"); code != 1 || strings.Count(r.log.String(), "systemd-run itself failed") != n {
		t.Fatalf("hostcare's own exit 1 logged as systemd-run's: %d", code)
	}
	// R48 m1: only exit 1 and only the first line. hostcare's own busy 6
	// whose later output names a bus or an existing unit stays 6, and
	// hostcare's exit 1 with such a later line stays its own 1.
	for _, c := range []struct {
		out  string
		code int
	}{
		{"hostcare: the package manager is busy\nFailed to connect to bus: No such file or directory\n", 6},
		{"hostcare: step 2\nFailed to start transient service unit: Unit x.service already exists.\n", 6},
		{"hostcare: apt said\nFailed to start transient service unit: Unit x.service already exists.\n", 1},
		{"Failed to connect to bus: No such file or directory\n", 3},
	} {
		rec = &unitRec{out: c.out, err: &ExitError{Name: "systemd-run", Code: c.code}}
		r.a.cfg.Run = rec
		if _, code := r.a.hcCmd(context.Background(), "run"); code != c.code || strings.Count(r.log.String(), "systemd-run itself failed") != n {
			t.Fatalf("%q exit %d: got %d", c.out, c.code, code)
		}
	}
}

// R19 N1 through the callers: an active leftover makes the loop skip
// the round, enable exit 6 before any change and disable exit 6 with
// nothing removed — and nothing is stopped.
func TestHostCareActiveLeftoverIsBusy(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.unitState = "active" })
	before := r.hc.ran("run")
	r.round()
	if r.hc.ran("run") != before || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("the round ran: %v %v", r.hc.subs(), r.nodeadm.paths())
	}
	code, out := r.disable()
	if code != 6 || !strings.Contains(out, msgHostcareBusy) || !r.exists(HostCareDir) || !r.exists(HostCareBinary) {
		t.Fatalf("disable: %d %q", code, out)
	}
	if slices.Contains(r.hc.units(), "stop") {
		t.Fatalf("a live unit was stopped: %q", r.hc.units())
	}
	r = newHCRig(t)
	r.hc.set(func(h *fakeHC) { h.unitState = "activating" })
	snap := r.snapshot()
	code, out = r.enable(EnableOptions{})
	if code != 6 || !strings.Contains(out, msgHostcareBusy) || r.snapshot() != snap || r.nodeadm.paths() != nil {
		t.Fatalf("enable: %d %q %v", code, out, r.nodeadm.paths())
	}
}

// R19 N2: the unit is stopped past the per-call timeout and when a CLI
// enable / disable's own context ends; never when the service's context
// ends (its shutdown), nor after a call that ended in time.
func TestHostCareUnitStopOnlyOnTimeoutOrCLI(t *testing.T) {
	r := newHCRig(t)
	stops := func(rec *unitRec) int {
		n := 0
		for _, s := range rec.argvs() {
			if s == hcStop {
				n++
			}
		}
		return n
	}
	// The per-call timeout.
	r.a.cfg.HostCare.CallTimeout = 50 * time.Millisecond
	rec := &unitRec{block: true}
	r.a.cfg.Run = rec
	if _, code := r.a.hcCmd(context.Background(), "run"); code == 0 || stops(rec) != 1 {
		t.Fatalf("timeout: %d %q", code, rec.argvs())
	}
	r.a.cfg.HostCare.CallTimeout = time.Hour
	// The service's context ends (nodeagent shutting down): left running.
	rec = &unitRec{block: true}
	r.a.cfg.Run = rec
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	if _, code := r.a.hcCmd(ctx, "run"); code == 0 || stops(rec) != 0 {
		t.Fatalf("service shutdown: %d %q", code, rec.argvs())
	}
	cancel()
	// A CLI's own context ends (Ctrl-C): stopped.
	rec = &unitRec{block: true}
	r.a.cfg.Run = rec
	ctx, cancel = context.WithTimeout(withHostCareCLI(context.Background()), 50*time.Millisecond)
	if _, code := r.a.hcCmd(ctx, "run"); code == 0 || stops(rec) != 1 {
		t.Fatalf("CLI cancel: %d %q", code, rec.argvs())
	}
	cancel()
	// In time: nothing after it.
	rec = &unitRec{}
	r.a.cfg.Run = rec
	r.a.hcCmd(context.Background(), "run")
	if stops(rec) != 0 || len(rec.calls) != 2 {
		t.Fatalf("in time: %q", rec.argvs())
	}
	// Through the CLI entry point: Ctrl-C during disable's hostcare
	// stops the unit.
	r = newHCRig(t)
	r.on()
	gate := make(chan struct{})
	r.hc.set(func(h *fakeHC) { h.gate = map[string]chan struct{}{"disable": gate}; h.entered = make(chan string, 4) })
	ctx, cancel = context.WithCancel(context.Background())
	done := make(chan int)
	go func() { done <- r.a.HostCareDisable(ctx, io.Discard) }()
	<-r.hc.entered
	cancel()
	if code := <-done; code == 0 {
		t.Fatal("a cancelled disable answered 0")
	}
	if !slices.Contains(r.hc.units(), "stop") {
		t.Fatalf("units %q", r.hc.units())
	}
	close(gate)
}

// R17 / R19: the loop's calls go through the unit, each after its state
// read; nothing is stopped.
func TestHostCareLoopCallsAreUnits(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.round()
	u := r.hc.units()
	if len(u) == 0 || len(u)%2 != 0 {
		t.Fatalf("units %q", u)
	}
	for i := 0; i < len(u); i += 2 {
		if !slices.Equal(u[i:i+2], []string{"show", "run"}) {
			t.Fatalf("units %q", u)
		}
	}
}

// unitShim stands in for systemd on the Mac: systemd-run's fixed argv
// checked, then the command after `--` run through the real ExecRunner
// (stdin passed, as --pipe does); systemctl on the unit is a no-op.
type unitShim struct{ t *testing.T }

func (s unitShim) Run(ctx context.Context, c Cmd) ([]byte, error) {
	if c.Name == "systemctl" {
		if len(c.Args) > 0 && c.Args[0] == "show" {
			return []byte("inactive\n"), nil
		}
		return nil, nil
	}
	n := len(hcRunPrefix)
	if c.Name != "systemd-run" || len(c.Args) <= n || !slices.Equal(c.Args[:n], hcRunPrefix) {
		s.t.Errorf("not a hostcare unit: %s %q", c.Name, c.Args)
		return nil, errors.New("unexpected")
	}
	return ExecRunner{}.Run(ctx, Cmd{Name: c.Args[n], Args: c.Args[n+1:], Stdin: c.Stdin})
}

// TestHostCareRealExecutable: a real fake hostcare executable (a shell
// script nodeadm serves, run through ExecRunner behind unitShim): its exit
// codes reach the nodeagent's (6 busy on enable, cleaned up; 1 on
// disable, its stderr passed through, nothing removed).
func TestHostCareRealExecutable(t *testing.T) {
	r := newHCRig(t)
	script := "#!/bin/sh\ncase \"$1\" in\nenable) echo 'hostcare: busy' >&2; exit 6;;\ndisable) echo 'hostcare: prior.json is invalid: fix it by hand' >&2; exit 1;;\nesac\nexit 0\n"
	r.bin = []byte(script)
	r.nodeadm.set(func(f *hcNodeadm) { f.bin, f.sum = r.bin, sha256hex(r.bin) })
	r.a.cfg.Run = unitShim{t}
	code, out := r.enable(EnableOptions{})
	if code != 6 || !strings.Contains(out, msgHostcareBusy) || !r.gone() {
		t.Fatalf("enable: %d %q", code, out)
	}
	r.on()
	code, out = r.disable()
	if code != 1 || !strings.Contains(out, "fix it by hand") || !r.exists(HostCareDir) || !r.exists(HostCareBinary) {
		t.Fatalf("disable: %d %q", code, out)
	}
}

// snapshot lists every file under the root with its content (a change
// detector).
func (r *hcRig) snapshot() string {
	var b strings.Builder
	filepath.Walk(r.root, func(p string, fi os.FileInfo, err error) error {
		if err != nil || strings.HasPrefix(p, r.p("/run")) {
			return nil
		}
		rel, _ := filepath.Rel(r.root, p)
		b.WriteString(rel + " " + fi.Mode().String())
		if fi.Mode().IsRegular() {
			c, _ := os.ReadFile(p)
			b.WriteString(" " + string(c))
		}
		b.WriteString("\n")
		return nil
	})
	return b.String()
}
