package host

import (
	"context"
	"fmt"
	"io"
	"os"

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
}

// HostCareEnable is `nodeagent hostcare enable`: host care turned on from
// off (on: "already on", exit 0; incomplete: exit 1; nothing changed).
func (a *Agent) HostCareEnable(ctx context.Context, o EnableOptions, out io.Writer) int {
	say := func(s string) { fmt.Fprintln(out, s) }
	rel, err := a.hcLock(ctx, a.cfg.HostCare.LockWait)
	if err != nil {
		say(err.Error())
		if err.Error() == msgRoundRunning {
			return 6
		}
		return 1
	}
	defer rel()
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
	outb, code := a.hcCmd(ctx, "enable")
	if code != 0 {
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
	if outb, code := a.hcCmd(ctx, "run"); code != 0 {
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
// local-off notice sent.
func (a *Agent) HostCareDisable(ctx context.Context, out io.Writer) int {
	say := func(s string) { fmt.Fprintln(out, s) }
	rel, err := a.hcLock(ctx, a.cfg.HostCare.LockWait)
	if err != nil {
		say(err.Error())
		if err.Error() == msgRoundRunning {
			return 6
		}
		return 1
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
	held := a.hcWindowHeld()
	r := a.hcDisable(ctx, haveState, say)
	if !r.done {
		return r.code
	}
	if haveState {
		if held {
			a.hcEndWindow(ctx)
		}
		if !a.hcNotice(ctx) {
			say(msgNoticePending)
		}
	}
	say("host care is off")
	return r.code
}

// hcWindowHeld: the node holds a host-care window nodeadm granted (the
// loop's last grant, or maintenance.json's granted state with its until
// ahead).
func (a *Agent) hcWindowHeld() bool {
	now := a.cfg.Now()
	a.hc.mu.Lock()
	g := a.hc.grant
	a.hc.mu.Unlock()
	if g != nil && g.until.After(now) {
		return true
	}
	b, err := a.fs.read(HostCareDir + "/" + hcMaintenanceFile)
	if err != nil || len(b) > hostcare.MaxMaintenance {
		return false
	}
	m, err := hostcare.DecodeMaintenanceFile(b, now)
	return err == nil && m.State == "granted" && m.Until != nil && m.Until.After(now)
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
