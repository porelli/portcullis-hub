package host

import (
	"context"
	"fmt"
	"io"
	"os"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
)

// The local switch (user ruling U2): `nodeagent hostcare enable|disable`,
// root only. Exit codes: 0 done, 1 failed, 6 busy (the nodeagent
// host-care lock or hostcare's own lock held).

// EnableOptions are `nodeagent hostcare enable`'s options.
type EnableOptions struct {
	// BinaryFile is --binary-file (join.sh --hostcare's staged copy).
	BinaryFile string
	// Config is --config-stdin's document (nil: none; the install host's
	// CLI hands its own in).
	Config []byte
	// Progress gets the "waiting …" lines as they happen (the CLI: stderr;
	// nil: the out writer).
	Progress io.Writer
}

// DisableOptions are `nodeagent hostcare disable`'s options.
type DisableOptions struct {
	// Progress gets the "waiting …" lines as they happen (the CLI: stderr;
	// nil: the out writer).
	Progress io.Writer
}

// progressFunc prints a progress line to w, or to out when w is nil.
func progressFunc(w, out io.Writer) func(string) {
	if w == nil {
		w = out
	}
	return func(s string) { fmt.Fprintln(w, s) }
}

// HostCareEnable is `nodeagent hostcare enable`: host care turned on from
// off (on: "already on", exit 0; incomplete: exit 1; nothing changed).
func (a *Agent) HostCareEnable(ctx context.Context, o EnableOptions, out io.Writer) int {
	say := func(s string) { fmt.Fprintln(out, s) }
	progress := progressFunc(o.Progress, out)
	rel, err := a.hcLock(ctx, 0)
	if err != nil && err.Error() == msgRoundRunning {
		progress(fmt.Sprintf("waiting for the running host-care round to finish (at most %d s)", secsUp(a.cfg.HostCare.LockWait)))
		rel, err = a.hcLock(ctx, a.cfg.HostCare.LockWait)
	}
	if err != nil && ctx.Err() != nil {
		say(msgEnableInterrupted)
		return 1
	}
	if err != nil {
		say(err.Error())
		if err.Error() == msgRoundRunning {
			return 6
		}
		return 1
	}
	defer rel()
	// R19 / R48 m2 (as hcDisable): an earlier hostcare unit still running
	// (a killed CLI, a restarted nodeagent) is busy and an unreadable unit
	// state fails, both before anything changes or is installed, so the
	// cleanup of a failed enable never runs under a unit.
	switch st := a.hcUnitState(); {
	case st == "inactive" || st == "failed":
	case hcUnitBusy[st]:
		say(msgHostcareBusy)
		return 6
	default:
		say("the state of " + hcUnit + ".service is unreadable: nothing was changed")
		return 1
	}
	state, err := a.hostCareState()
	if err != nil {
		say(err.Error())
		return 1
	}
	switch state {
	case HostCareOn:
		say(msgAlreadyOn)
		return 0
	case HostCareIncomplete:
		say(msgIncomplete)
		return 1
	}
	st, err := a.readNodeState()
	if err != nil {
		say(err.Error())
		return 1
	}
	cfgBytes := o.Config
	if cfgBytes == nil {
		if st.Adopted {
			say(msgInstallHost)
			return 1
		}
		if cfgBytes, err = ownConfig(st.ID); err != nil {
			say("the nodeagent's own config: " + err.Error())
			return 1
		}
	} else if err := checkConfigStdin(cfgBytes, st); err != nil {
		say(err.Error())
		return 1
	}
	// An owed local-off notice first (a 204 removes the marker; anything
	// else keeps it and the enable goes on).
	a.hcPendingNotice(ctx)
	ans, err := a.hcGet(ctx)
	if err != nil {
		say("nodeadm can't be reached, nothing was changed: " + err.Error())
		return 1
	}
	sum, err := archSum(ans.HostcareSHA256)
	if err != nil {
		say(err.Error())
		return 1
	}
	if err := a.installHostcare(ctx, sum, o.BinaryFile); err != nil {
		say(err.Error())
		return 1
	}
	// From here, a failure removes what the enable made (I2).
	cleanup := func() {
		if err := a.removeLeftover(HostCareDir, func(string) {}); err != nil {
			say(err.Error())
		}
		if err := a.removeConfig(); err != nil {
			say(err.Error())
		}
		if err := a.fs.remove(HostCareBinary); err != nil {
			say(err.Error())
		}
	}
	if err := a.makeHostCareDir(); err != nil {
		say(err.Error())
		cleanup()
		return 1
	}
	if ans.Off.Valid {
		if err := a.writeOffSeen(ans.Off.V.ID); err != nil {
			say(err.Error())
			cleanup()
			return 1
		}
	}
	if err := a.writeConfig(cfgBytes); err != nil {
		say(err.Error())
		cleanup()
		return 1
	}
	res := a.hcUnitCall(ctx, nil, "enable")
	if res.background {
		// R64: `hostcare enable` runs on (a Ctrl-C, CallTimeout): nothing is
		// removed under it. The state then reads on or incomplete (a
		// later disable, or the loop, finishes an incomplete node).
		say(string(trimNL(res.out)))
		return 6
	}
	if res.interrupted {
		// R66: interrupted before `hostcare enable` started: nothing ran,
		// so the enable's own files are removed (the node reads off, not
		// incomplete). cleanup needs no ctx (local removals only).
		say(string(trimNL(res.out)))
		cleanup()
		return 1
	}
	if outb, code := res.out, res.code; code != 0 {
		if code == 6 {
			say(msgHostcareBusy)
		} else if len(outb) > 0 {
			say(string(trimNL(outb)))
		}
		cleanup()
		return code
	}
	// Host care is on: one run, then the status (which makes the node on
	// in nodeadm). A run that fails leaves host care on (the loop goes on).
	now := a.cfg.Now()
	a.hcWriteInputs(ans, now)
	if res := a.hcUnitCall(ctx, nil, "run"); res.code != 0 {
		outb, code := res.out, res.code
		if res.background {
			// R64: the first run goes on; host care is on, the call busy.
			say(string(trimNL(outb)))
			say("host care is on")
			return 6
		}
		if res.interrupted {
			// Interrupted before the first run started: host care is on,
			// the loop runs it.
			say(string(trimNL(outb)))
			say("host care is on")
			return 1
		}
		if code == 6 {
			say(msgHostcareBusy + " (host care is on; the nodeagent runs it again)")
			say("host care is on")
			return 0
		}
		say("hostcare run: " + string(trimNL(outb)))
	} else {
		a.hc.mu.Lock()
		a.hc.lastRun = now
		a.hc.mu.Unlock()
	}
	if err := a.hcPostStatus(ctx); err != nil {
		say("the status isn't posted yet (the nodeagent posts it): " + err.Error())
	}
	say("host care is on")
	return 0
}

// checkConfigStdin checks --config-stdin's document: hostcare's strict
// reader, then the pins (contract §20.3).
func checkConfigStdin(b []byte, st State) error {
	if len(b) > hostcare.MaxConfig {
		return fmt.Errorf("--config-stdin: the config is larger than %d bytes: nothing was changed", hostcare.MaxConfig)
	}
	c, err := hostcare.DecodeConfig(b)
	if err != nil {
		return fmt.Errorf("--config-stdin: the config is invalid (%v): nothing was changed", err)
	}
	pin := func(field string, ok bool) error {
		if ok {
			return nil
		}
		return fmt.Errorf("--config-stdin: %s doesn't match this node: nothing was changed", field)
	}
	for _, e := range []error{
		pin("carrier", c.Carrier == "kubernetes"),
		pin("runtime", c.Runtime == "kubernetes"),
		pin("server", c.Server == st.ID),
		pin("in_dir", c.InDir == HostCareDir),
		pin("out_dir", c.OutDir == HostCareDir),
		pin("holds_core", c.HoldsCore == st.Adopted),
	} {
		if e != nil {
			return e
		}
	}
	return nil
}

// HostCareDisable is `nodeagent hostcare disable`: the disable procedure,
// then (step 6 done, state.json readable) the window ended and the
// local-off notice sent. R58 (core #282's rule for `host disable`): a
// running host-care run is never stopped. The disable takes the host-care
// lock (a running round waited for) and then waits for the hostcare unit
// to be idle, both within DisableWait; past it (exit 6), on Ctrl-C or on a
// unit state it can't read (exit 1) it refuses with nothing changed.
// nodeagent stops nothing while it waits (the lock keeps rounds out), so
// nothing needs putting back. The "waiting …" lines go to o.Progress as
// they happen; the result to out.
func (a *Agent) HostCareDisable(ctx context.Context, o DisableOptions, out io.Writer) int {
	say := func(s string) { fmt.Fprintln(out, s) }
	progress := progressFunc(o.Progress, out)
	deadline := time.Now().Add(a.cfg.HostCare.DisableWait)
	rel, code := a.hcDisableLock(ctx, deadline, say, progress)
	if rel == nil {
		return code
	}
	defer rel()
	_, serr := a.readNodeState()
	haveState := serr == nil
	if haveState {
		if state, err := a.hostCareState(); err == nil && state == HostCareOff {
			a.hcPendingNotice(ctx)
			say(msgAlreadyOff)
			return 0
		}
	}
	if code := a.hcDisableWaitIdle(ctx, deadline, say, progress); code != 0 {
		return code
	}
	r := a.hcDisable(ctx, haveState, say)
	if !r.done {
		return r.code
	}
	if haveState {
		// R16: always, held window or not (off without a host-care
		// window is a no-op on nodeadm, §20.2).
		a.hcEndWindow(ctx)
		if !a.hcNotice(ctx) {
			say(msgNoticePending)
		}
	}
	say("host care is off")
	return r.code
}

// secsUp is d in whole seconds (rounded up), for the messages.
func secsUp(d time.Duration) int { return int((d + time.Second - 1) / time.Second) }

// disableWaitSecs is DisableWait in whole seconds (rounded up).
func (a *Agent) disableWaitSecs() int { return secsUp(a.cfg.HostCare.DisableWait) }

// disableStillGoing is the refusal past DisableWait (core #282's wording).
func (a *Agent) disableStillGoing(what string) string {
	return fmt.Sprintf("a host-care run is still going (%s) after %d s: nothing was changed; wait for it to finish (journalctl -u %s) and run sudo %s hostcare disable again",
		what, a.disableWaitSecs(), hcUnit, AgentBinary)
}

// hcDisableLock takes the host-care lock for a disable, waiting for a
// running round until deadline: the release, or nil and the exit code
// (6 past the bound, 1 interrupted or a lock error; nothing changed).
func (a *Agent) hcDisableLock(ctx context.Context, deadline time.Time, say, progress func(string)) (func(), int) {
	rel, err := a.hcLock(ctx, 0)
	if err == nil {
		return rel, 0
	}
	if err.Error() != msgRoundRunning {
		say(err.Error())
		return nil, 1
	}
	progress(fmt.Sprintf("waiting for the running host-care round to finish (at most %d s; a run is never stopped mid-way)", a.disableWaitSecs()))
	rel, err = a.hcLock(ctx, time.Until(deadline))
	switch {
	case err == nil:
		return rel, 0
	case ctx.Err() != nil:
		say(msgDisableInterrupted)
		return nil, 1
	case err.Error() != msgRoundRunning:
		say(err.Error())
		return nil, 1
	}
	say(a.disableStillGoing("a host-care round"))
	return nil, 6
}

// hcDisableWaitIdle waits until the hostcare unit is idle (inactive or
// failed), polling every DisablePoll until deadline; the unit is never
// stopped. 0 idle; 6 past the bound; 1 interrupted or an unreadable
// state (never taken for idle). Nothing is changed on any of them. The
// state reads end with ctx too: a Ctrl-C during a hung `systemctl show`
// takes effect at once (interrupted, not unreadable).
func (a *Agent) hcDisableWaitIdle(ctx context.Context, deadline time.Time, say, progress func(string)) int {
	said := false
	for {
		st := a.hcUnitStateCtx(ctx)
		if ctx.Err() != nil {
			say(msgDisableInterrupted)
			return 1
		}
		switch {
		case st == "inactive" || st == "failed":
			return 0
		case hcUnitBusy[st]:
		default:
			say("the state of " + hcUnit + ".service is unreadable: nothing was changed; run sudo " + AgentBinary + " hostcare disable again")
			return 1
		}
		if !said {
			progress(fmt.Sprintf("waiting for the running %s.service to finish (at most %d s; a run is never stopped mid-way)", hcUnit, a.disableWaitSecs()))
			said = true
		}
		left := time.Until(deadline)
		if left <= 0 {
			say(a.disableStillGoing(hcUnit + ".service"))
			return 6
		}
		select {
		case <-ctx.Done():
			say(msgDisableInterrupted)
			return 1
		case <-time.After(min(left, a.cfg.HostCare.DisablePoll)):
		}
	}
}

// makeHostCareDir creates HostCareDir (0700; the nodeagent's state dir
// made 0700 when missing).
func (a *Agent) makeHostCareDir() error {
	if err := os.MkdirAll(a.fs.p(StateDir), 0o700); err != nil {
		return fmt.Errorf("creating %s: %w", StateDir, unwrapPath(err))
	}
	if err := os.Mkdir(a.fs.p(HostCareDir), 0o700); err != nil {
		return fmt.Errorf("creating %s: %w", HostCareDir, unwrapPath(err))
	}
	return os.Chmod(a.fs.p(HostCareDir), 0o700) // whatever the umask
}

func trimNL(b []byte) []byte {
	for len(b) > 0 && (b[len(b)-1] == '\n' || b[len(b)-1] == '\r') {
		b = b[:len(b)-1]
	}
	return b
}
