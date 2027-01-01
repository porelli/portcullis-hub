package host

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"time"

	"golang.org/x/sys/unix"

	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/hostcare"
)

// Host care on a Kubernetes node (host-care plan 05 Task 4; contract
// §20.3, §21.15): the nodeagent is hostcare's writer and carrier there.
// It reads the node's host-care state from disk only (never from
// nodeadm), turns host care on and off locally (`nodeagent hostcare
// enable|disable`), runs the loop (RunHostCare) and the post-boot check
// (PostBoot). The code is split by responsibility:
//
//	hostcare.go          paths, deps, the state reader, the seen off id, the lock
//	hostcare_client.go   the signed calls to nodeadm's node routes, the binary install
//	hostcare_switch.go   the local enable and disable, the off notice
//	hostcare_disable.go  the disable procedure (§21.15 steps 0–7)
//	hostcare_remove.go   the leftover removal through directory descriptors
//	hostcare_loop.go     RunHostCare and PostBoot
//
// The nodeagent never passes hostcare an argument built from nodeadm's
// answer: only fixed subcommands.

// Host-care paths (under Config.Root in tests).
// HostCareBinary and HostCareDir are in agent.go.
const (
	// hcStateDir is hostcare's own state dir S, hcPrior its prior.json P.
	hcStateDir = "/var/lib/portcullis-hostcare"
	hcPrior    = hcStateDir + "/prior.json"
	// hcConfigDir / hcConfig: hostcare's config (§21.1: 0644, dir 0755).
	hcConfigDir = "/etc/portcullis-hostcare"
	hcConfig    = hcConfigDir + "/config.json"
	// hcDisabling: the disable-in-progress marker (0:0 0600, empty).
	hcDisabling = StateDir + "/hostcare-disabling"
	// hcOffPending: the pending local-off notice marker (0:0 0600, empty).
	hcOffPending = StateDir + "/hostcare-off-pending"
	// hcLockFile: the nodeagent host-care lock (flock).
	hcLockFile = "/run/portcullis-nodeagent-hostcare.lock"
	// hcOffSeenName: the seen off-order id, in HostCareDir.
	hcOffSeenName = "off-seen"
	// The input and output files in HostCareDir.
	hcSettingsFile    = "settings.json"
	hcRequestFile     = "request.json"
	hcRunningOpsFile  = "running-ops.json"
	hcMaintenanceFile = "maintenance.json"
	hcStatusFile      = "status.json"
	// maxHostcareBinary bounds a hostcare download or copy.
	maxHostcareBinary = 256 << 20
)

// The nodeagent's host-care messages.
const (
	msgAlreadyOn          = "host care is already on"
	msgAlreadyOff         = "host care is already off"
	msgIncomplete         = "an earlier enable or disable didn't finish; run sudo " + AgentBinary + " hostcare disable"
	msgInstallHost        = "this is the install host: turn host care on with ./portcullis host enable"
	msgHostcareBusy       = "hostcare is busy (another run holds its lock); try again"
	msgRoundRunning       = "a host-care round is running; try again"
	msgPriorNotRestore    = "no prior.json: the package-manager configuration was not restored; check it by hand"
	msgNoticePending      = "nodeadm didn't take the local-off notice: it is pending, and the nodeagent sends it again"
	msgDisableInterrupted = "disable interrupted: nothing was changed"
	msgNothingRun         = "interrupted: nothing was run"
	msgEnableInterrupted  = "enable interrupted: nothing was changed"
	msgBackground         = "the host-care run continues in the background; check with sudo " + AgentBinary + " hostcare state"
)

// HostCareState is the node's host-care state (contract §20.3).
type HostCareState string

const (
	HostCareOn         HostCareState = "on"
	HostCareOff        HostCareState = "off"
	HostCareIncomplete HostCareState = "incomplete"
)

// HostCareDeps are the host-care timings and the mount table (tests make
// them short or point them at a temp file). Every zero field has the
// real default (New fills them).
type HostCareDeps struct {
	// Poll is the loop's round interval (5 min), Repost the status
	// re-post interval (10 min), RunEvery the longest gap between two
	// `hostcare run`s (1 h).
	Poll, Repost, RunEvery time.Duration
	// LockWait is how long enable waits for a loop round (60 s; disable
	// waits up to DisableWait).
	LockWait time.Duration
	// BootWait bounds the post-boot wait for node_ready (15 min), BootPoll
	// its GET interval (10 s).
	BootWait, BootPoll time.Duration
	// CallTimeout bounds the wait for one hostcare call (2 h; hostcare caps
	// a package install at 30 min itself): past it nodeagent stops waiting
	// and the unit runs on in the background, never stopped (R19, R64).
	CallTimeout time.Duration
	// DisableWait bounds how long a local disable waits for a running
	// round and a running hostcare unit (1 h, core's HOST_DISABLE_WAIT),
	// DisablePoll its unit-state reads (5 s).
	DisableWait, DisablePoll time.Duration
	// Mountinfo is the mount table the leftover removal reads
	// (/proc/self/mountinfo; never under Config.Root).
	Mountinfo string
}

func (d *HostCareDeps) defaults() {
	def := func(v *time.Duration, x time.Duration) {
		if *v == 0 {
			*v = x
		}
	}
	def(&d.Poll, 5*time.Minute)
	def(&d.Repost, 10*time.Minute)
	def(&d.RunEvery, time.Hour)
	def(&d.LockWait, 60*time.Second)
	def(&d.BootWait, 15*time.Minute)
	def(&d.BootPoll, 10*time.Second)
	def(&d.CallTimeout, 2*time.Hour)
	def(&d.DisableWait, time.Hour)
	def(&d.DisablePoll, 5*time.Second)
	if d.Mountinfo == "" {
		d.Mountinfo = "/proc/self/mountinfo"
	}
}

// errNoState: nodeagent's state.json is missing or unreadable (the node
// isn't joined): no state, no loop, no enable.
var errNoState = errors.New("the nodeagent state (state.json) is missing or unreadable: this machine hasn't joined a cluster")

// readNodeState reads state.json from disk (each call: never the loaded
// copy, so a CLI process and the service read the same file). A missing
// or false adopted is a joined node.
func (a *Agent) readNodeState() (State, error) {
	b, err := a.fs.read(stateFile)
	if err != nil {
		return State{}, errNoState
	}
	var st State
	if err := json.Unmarshal(b, &st); err != nil || st.V != 1 || !idRe.MatchString(st.ID) {
		return State{}, errNoState
	}
	return st, nil
}

// present is `-e || -L`: anything at path, a dangling symlink included.
func (a *Agent) present(path string) bool {
	_, err := os.Lstat(a.fs.p(path))
	return err == nil
}

// HostCareState is the one state reader (exported for the CLI).
func (a *Agent) HostCareState() (HostCareState, error) { return a.hostCareState() }

// hostCareState reads the node's host-care state from disk (contract
// §20.3): on, off or incomplete; an error (and no state) without a
// readable state.json.
func (a *Agent) hostCareState() (HostCareState, error) {
	st, err := a.readNodeState()
	if err != nil {
		return "", err
	}
	if a.present(hcDisabling) {
		return HostCareIncomplete, nil
	}
	d, s, p, c, b := a.present(HostCareDir), a.present(hcStateDir), a.present(hcPrior), a.present(hcConfig), a.present(HostCareBinary)
	if !d && !s && !c && !b {
		return HostCareOff, nil
	}
	if d && p && c && b {
		if raw, err := a.readBounded(hcConfig, hostcare.MaxConfig); err == nil {
			if cfg, err := hostcare.DecodeConfig(raw); err == nil && cfg.HoldsCore == st.Adopted {
				return HostCareOn, nil
			}
		}
	}
	return HostCareIncomplete, nil
}

// readBounded reads a regular file of at most max bytes (R18 M6: never
// more than max+1 read), never through a symlink at path itself.
func (a *Agent) readBounded(path string, max int) ([]byte, error) {
	f, err := os.OpenFile(a.fs.p(path), os.O_RDONLY|unix.O_NONBLOCK|unix.O_NOFOLLOW, 0) // a FIFO never blocks
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if fi, err := f.Stat(); err != nil || !fi.Mode().IsRegular() {
		return nil, fmt.Errorf("%s isn't a regular file", path)
	}
	b, err := io.ReadAll(io.LimitReader(f, int64(max)+1))
	if err != nil {
		return nil, err
	}
	if len(b) > max {
		return nil, fmt.Errorf("%s is too large", path)
	}
	return b, nil
}

var offIDRe = regexp.MustCompile(`^[0-9a-f]{16}\n$`)

// readOffSeen is the seen off-order id ("" for none): HostCareDir/off-seen
// opened without following a symlink (the directory too), a regular file
// of exactly 16 lowercase hex characters and a newline; anything else is
// no seen id.
func (a *Agent) readOffSeen() string {
	dfd, err := unix.Open(a.fs.p(HostCareDir), unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return ""
	}
	defer unix.Close(dfd)
	fd, err := unix.Openat(dfd, hcOffSeenName, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return ""
	}
	f := os.NewFile(uintptr(fd), hcOffSeenName)
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || !fi.Mode().IsRegular() {
		return ""
	}
	b, err := io.ReadAll(io.LimitReader(f, 18))
	if err != nil || !offIDRe.Match(b) {
		return ""
	}
	return string(b[:16])
}

// writeOffSeen records id as seen (only enable, once HostCareDir exists).
func (a *Agent) writeOffSeen(id string) error {
	if !offIDRe.MatchString(id + "\n") {
		return fmt.Errorf("the off order's id is malformed: not recorded")
	}
	return fsutil.WriteFileAtomic(a.fs.p(HostCareDir+"/"+hcOffSeenName), []byte(id+"\n"), 0o600)
}

// writeMarker writes an empty marker (0600), its directory made 0700.
func (a *Agent) writeMarker(path string) error {
	if a.present(path) {
		return nil
	}
	if err := os.MkdirAll(a.fs.p(StateDir), 0o700); err != nil {
		return fmt.Errorf("creating %s: %w", StateDir, unwrapPath(err))
	}
	if err := fsutil.WriteFileAtomic(a.fs.p(path), nil, 0o600); err != nil {
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	return nil
}

// hcLock takes the nodeagent host-care lock, waiting up to wait (0: one
// try). The error is msgRoundRunning when it stays held.
func (a *Agent) hcLock(ctx context.Context, wait time.Duration) (func(), error) {
	p := a.fs.p(hcLockFile)
	if err := os.MkdirAll(a.fs.p("/run"), 0o755); err != nil {
		return nil, fmt.Errorf("the host-care lock: %w", unwrapPath(err))
	}
	deadline := time.Now().Add(wait)
	for {
		rel, err := fsutil.TryLock(p)
		if err == nil {
			return rel, nil
		}
		if !errors.Is(err, fsutil.ErrLocked) {
			return nil, fmt.Errorf("the host-care lock: %w", unwrapPath(err))
		}
		if !time.Now().Before(deadline) {
			return nil, errors.New(msgRoundRunning)
		}
		select {
		case <-ctx.Done():
			return nil, errors.New(msgRoundRunning)
		case <-time.After(50 * time.Millisecond):
		}
	}
}

// hcUnit is the fixed transient unit every hostcare call runs as (R17).
const hcUnit = "portcullis-nodeagent-hostcare"

// hcUnitCtlWait bounds the systemctl calls around a hostcare unit (the
// ActiveState read, reset-failed).
const hcUnitCtlWait = 2 * time.Minute

// errHCCallTimeout is the per-call timeout's cause.
var errHCCallTimeout = errors.New("the hostcare call took longer than its limit")

// hcRunFailPrefixes are systemd-run's own failure lines (hostcare didn't
// run): told apart from hostcare's exit 1 in the log (R19 N3).
var hcRunFailPrefixes = []string{"Failed to start transient service unit", "Failed to connect to bus", "Failed to create bus connection"}

// hcCmd runs `hostcare <sub> [args]` (fixed subcommands only, nothing
// secret) as the transient systemd unit hcUnit (R17): hostcare gets the
// same unsandboxed root environment a Docker-host timer gives it, not the
// nodeagent unit's sandbox. The unit can outlive the process that started
// it (a nodeagent restarted mid-run, a killed CLI), so it is never stopped
// before a run (R19): its ActiveState decides — active, activating,
// deactivating, reloading (or maintenance, refreshing) is busy: exit 6,
// nothing run, hostcare's own lock rule; failed is reset first; inactive
// runs; anything else or an unreadable state runs nothing (exit 1).
// `systemd-run --wait` exits with the unit's exit code (6 busy comes
// through); its "already exists" refusal is 6 too. nodeagent never stops
// or kills the unit (R19, R64): only the systemd-run client is ever
// killed — by nodeagent (SIGKILL, ExecRunner) past CallTimeout or on a
// CLI's Ctrl-C, or by systemd's stop of the nodeagent service — and
// either way the unit lives on in its own cgroup. The call is then busy
// (exit 6, msgBackground); the next call sees the unit through its
// ActiveState (busy, 6). A ctx that ended before systemd-run started is
// exit 1, msgNothingRun (nothing ran).
func (a *Agent) hcCmd(ctx context.Context, args ...string) ([]byte, int) {
	r := a.hcUnitCall(ctx, nil, args...)
	return r.out, r.code
}

// hcCmdIn is hcCmd with stdin (passed through by --pipe).
func (a *Agent) hcCmdIn(ctx context.Context, stdin []byte, args ...string) ([]byte, int) {
	r := a.hcUnitCall(ctx, stdin, args...)
	return r.out, r.code
}

// hcResult is how one hostcare call ended: its output and exit code;
// background: the wait ended early and the unit runs on (code 6, out
// msgBackground). A caller that changes the host after a call (enable's
// cleanup, disable's config removal) leaves everything as it is then.
// interrupted: ctx had ended before systemd-run started (code 1, out
// msgNothingRun, or the client's Start failed with ctx ended): nothing
// ran; enable removes its own files (R66).
type hcResult struct {
	out         []byte
	code        int
	background  bool
	interrupted bool
}

// hcUnitCall is hcCmdIn with the background flag.
func (a *Agent) hcUnitCall(ctx context.Context, stdin []byte, args ...string) hcResult {
	switch st := a.hcUnitState(); {
	case st == "inactive":
	case st == "failed":
		a.hcUnitCtl("reset-failed")
	case hcUnitBusy[st]:
		a.log.Info("host care: a hostcare unit is still running (started before): it runs on, nothing more is started", "state", st)
		return hcResult{out: []byte("hostcare is busy: an earlier run is still going\n"), code: 6}
	default:
		a.log.Warn("host care: the hostcare unit's state is unreadable: nothing was run", "state", st)
		return hcResult{out: []byte("the hostcare unit's state is unreadable: nothing was run\n"), code: 1}
	}
	// Interrupted before systemd-run starts: nothing ran, nothing runs on.
	if ctx.Err() != nil {
		a.log.Warn("host care: interrupted before hostcare started: nothing was run", "sub", args[0])
		return hcResult{out: []byte(msgNothingRun + "\n"), code: 1, interrupted: true}
	}
	cctx, cancel := context.WithTimeoutCause(ctx, a.cfg.HostCare.CallTimeout, errHCCallTimeout)
	defer cancel()
	argv := append([]string{"--wait", "--pipe", "--collect", "--quiet", "--unit=" + hcUnit, "--", a.fs.p(HostCareBinary)}, args...)
	out, err := a.cfg.Run.Run(cctx, Cmd{Name: "systemd-run", Args: argv, Stdin: stdin})
	if cctx.Err() != nil {
		// The ctx ended between the check above and Start: systemd-run
		// never started (ExecRunner's *StartError, only from a failed
		// Start), so no unit exists and nothing runs on.
		var se *StartError
		if errors.As(err, &se) {
			a.log.Warn("host care: interrupted before hostcare started: nothing was run", "sub", args[0])
			return hcResult{out: []byte(msgNothingRun + "\n"), code: 1, interrupted: true}
		}
		// R64: the wait ended once the client had started, whatever err
		// says (a run that finished just then is busy too: fail closed).
		// The unit is never stopped.
		a.log.Warn("host care: stopped waiting for hostcare: its unit runs on in the background (never stopped)",
			"sub", args[0], "timeout", errors.Is(context.Cause(cctx), errHCCallTimeout))
		return hcResult{out: []byte(msgBackground + "\n"), code: 6, background: true}
	}
	var ee *ExitError
	if err != nil && !errors.As(err, &ee) {
		a.log.Warn("host care: systemd-run itself failed (hostcare didn't run)", "err", err.Error())
		return hcResult{out: out, code: 1}
	}
	// R48 m1: systemd-run's own failure is its exit 1 with its message on
	// the first line; hostcare's own output (any exit) never matches.
	if err != nil && ee.Code == 1 {
		first, _, _ := bytes.Cut(out, []byte("\n"))
		for _, p := range hcRunFailPrefixes {
			if !bytes.HasPrefix(first, []byte(p)) {
				continue
			}
			if bytes.Contains(first, []byte("already exists")) || bytes.Contains(first, []byte("already loaded")) {
				a.log.Info("host care: a hostcare unit started meanwhile: busy")
				return hcResult{out: out, code: 6}
			}
			a.log.Warn("host care: systemd-run itself failed (hostcare didn't run)", "exit", ee.Code, "out", string(trimNL(out)))
			return hcResult{out: out, code: 1}
		}
	}
	return hcResult{out: out, code: exitCode(err)}
}

// hcUnitBusy are the ActiveStates of a unit still running.
var hcUnitBusy = map[string]bool{"active": true, "activating": true, "deactivating": true, "reloading": true, "maintenance": true, "refreshing": true}

// hcUnitState is the unit's ActiveState ("" when systemctl fails): a
// unit that was never loaded is inactive. Its own deadline (the caller's
// ctx may have ended); hcUnitStateCtx for a read that ends with ctx.
func (a *Agent) hcUnitState() string { return a.hcUnitStateCtx(context.Background()) }

// hcUnitStateCtx is hcUnitState ending with ctx too (a disable's wait:
// Ctrl-C takes effect at once; the caller tells that from unreadable).
func (a *Agent) hcUnitStateCtx(ctx context.Context) string {
	ctx, cancel := context.WithTimeout(ctx, hcUnitCtlWait)
	defer cancel()
	out, err := a.cfg.Run.Run(ctx, Cmd{Name: "systemctl", Args: []string{"show", "-p", "ActiveState", "--value", hcUnit + ".service"}})
	if err != nil {
		return ""
	}
	return string(bytes.TrimSpace(out))
}

// hcUnitCtl runs `systemctl <verb> hcUnit.service` on its own deadline
// (ctx may have ended); a unit that isn't loaded is no error. Only
// reset-failed: nodeagent never stops or kills the unit (R19, R64).
func (a *Agent) hcUnitCtl(verb string) {
	ctx, cancel := context.WithTimeout(context.Background(), hcUnitCtlWait)
	defer cancel()
	a.cfg.Run.Run(ctx, Cmd{Name: "systemctl", Args: []string{verb, hcUnit + ".service"}})
}

// ownConfig is the config the nodeagent writes itself (holds_core false:
// a joined node, or the disable's step-1 rewrite on any node).
func ownConfig(id string) ([]byte, error) {
	return hostcare.EncodeConfig(hostcare.Config{V: 1, Carrier: "kubernetes", Server: id, HoldsCore: false,
		InDir: HostCareDir, OutDir: HostCareDir, Runtime: "kubernetes"})
}

// writeConfig writes config.json (0644, its directory 0755: §21.1).
func (a *Agent) writeConfig(b []byte) error {
	if err := os.MkdirAll(a.fs.p(hcConfigDir), 0o755); err != nil {
		return fmt.Errorf("creating %s: %w", hcConfigDir, unwrapPath(err))
	}
	if err := fsutil.WriteFileAtomic(a.fs.p(hcConfig), b, 0o644); err != nil {
		return fmt.Errorf("writing %s: %w", hcConfig, unwrapPath(err))
	}
	return nil
}

// removeConfig removes config.json, and its directory when empty.
func (a *Agent) removeConfig() error {
	if err := a.fs.remove(hcConfig); err != nil {
		return err
	}
	if err := os.Remove(a.fs.p(hcConfigDir)); err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, unix.ENOTEMPTY) && !errors.Is(err, unix.EEXIST) {
		return fmt.Errorf("removing %s: %w", hcConfigDir, unwrapPath(err))
	}
	return nil
}

// writeInput writes one of HostCareDir's input files (0600).
func (a *Agent) writeInput(name string, b []byte) error {
	if err := fsutil.WriteFileAtomic(a.fs.p(HostCareDir+"/"+name), b, 0o600); err != nil {
		return fmt.Errorf("writing %s: %w", name, unwrapPath(err))
	}
	return nil
}
