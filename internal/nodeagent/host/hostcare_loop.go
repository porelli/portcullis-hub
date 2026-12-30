package host

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"sync"
	"time"

	"golang.org/x/sys/unix"

	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/jsonstrict"
	na "github.com/portcullis/hub/internal/nodeagent"
)

// The host-care loop (RunHostCare) and the post-boot check (PostBoot) on
// a Kubernetes node (host-care plan 05 Task 4). Each round reads the
// node's state from disk first, unlocked: off makes no request but a
// pending notice and takes no lock (no lock file, U3). Otherwise it takes
// the nodeagent host-care lock (a held lock skips the round) and reads the
// state again: incomplete finishes the off, on carries host care. A round
// that reads anything but on forgets the loop's memory (R46).

// hcLoop is the loop's memory (one per process).
type hcLoop struct {
	mu       sync.Mutex
	lastRun  time.Time // the last finished `hostcare run`
	lastPost time.Time // the last status nodeadm took
	lastReq  string    // the last reboot request id written
	off409   bool      // a 409 hostcare_off: no post until the next GET
	grant    *hcHeld   // the window nodeadm granted (nil: none held)
	maint    string    // maintenance.json's last state ("", granted, refused)
}

// hcHeld is a granted window, and the HostCareDir it was granted for
// (R46: its dev and inode when the grant was stored; another directory,
// made by a separate-process disable and enable, drops the grant).
type hcHeld struct {
	until    time.Time
	solo     bool
	dev, ino uint64
}

// hcDirID is HostCareDir's (dev, inode), not following a symlink; false
// when it can't be read.
func (a *Agent) hcDirID() (dev, ino uint64, ok bool) {
	var st unix.Stat_t
	if err := unix.Lstat(a.fs.p(HostCareDir), &st); err != nil || st.Mode&unix.S_IFMT != unix.S_IFDIR {
		return 0, 0, false
	}
	return uint64(st.Dev), uint64(st.Ino), true
}

// RunHostCare runs a round now and then every Poll until ctx ends; nothing
// without a readable state.json.
func (a *Agent) RunHostCare(ctx context.Context) {
	if _, err := a.readNodeState(); err != nil {
		return
	}
	t := time.NewTicker(a.cfg.HostCare.Poll)
	defer t.Stop()
	for {
		a.hostCareRound(ctx)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// hostCareRound is one round of the loop.
func (a *Agent) hostCareRound(ctx context.Context) {
	if _, err := a.readNodeState(); err != nil {
		a.hcReset()
		return
	}
	// R48 m7 (U3): the state is read unlocked first, so an off node's
	// round creates no lock file; it only resends a pending notice.
	if state, err := a.hostCareState(); err != nil || state == HostCareOff {
		a.hcReset() // R46: a round that reads anything but on forgets
		if err == nil {
			a.hcPendingNotice(ctx)
		}
		return
	}
	rel, err := a.hcLock(ctx, 0)
	if err != nil {
		return
	}
	defer rel()
	state, err := a.hostCareState()
	if err != nil || state != HostCareOn {
		a.hcReset() // R46
	}
	if err != nil {
		return
	}
	say := func(s string) { a.log.Info("host care: " + s) }
	switch state {
	case HostCareOff:
		a.hcPendingNotice(ctx)
	case HostCareIncomplete:
		a.hcPendingNotice(ctx)
		r := a.hcDisable(ctx, true, say)
		if !r.done {
			a.log.Warn("host care: finishing the off stopped (the next round tries again)", "exit", r.code)
			return
		}
		a.hcEndWindow(ctx) // R16: always
		a.hcNotice(ctx)
		a.hcReset()
	case HostCareOn:
		a.hostCareOnRound(ctx, say)
	}
}

// hcReset forgets the loop's memory (host care went off).
func (a *Agent) hcReset() {
	a.hc.mu.Lock()
	a.hc.lastRun, a.hc.lastPost, a.hc.lastReq, a.hc.off409, a.hc.grant, a.hc.maint = time.Time{}, time.Time{}, "", false, nil, ""
	a.hc.mu.Unlock()
}

func (a *Agent) hostCareOnRound(ctx context.Context, say func(string)) {
	// 0: a pending notice first.
	a.hcPendingNotice(ctx)
	// 1.
	ans, gerr := a.hcGet(ctx)
	if gerr == nil {
		a.hc.mu.Lock()
		a.hc.off409 = false
		a.hc.mu.Unlock()
	} else {
		a.log.Warn("host care: nodeadm's answer", "err", gerr.Error())
	}
	// 2: an off order not yet seen.
	// R18 M1: an id that isn't 16 lowercase hex is never "seen".
	if gerr == nil && ans.Off.Valid && (!offIDRe.MatchString(ans.Off.V.ID+"\n") || ans.Off.V.ID != a.readOffSeen()) {
		a.log.Info("host care: an off order", "actor", ans.Off.V.Actor)
		r := a.hcDisable(ctx, true, say)
		if !r.done {
			a.log.Warn("host care: the off order's disable stopped (the next round finishes it)", "exit", r.code)
			return
		}
		a.hcEndWindow(ctx) // R16: always
		a.hcReset()
		return
	}
	// 3: the input files, then a run when one is due.
	now := a.cfg.Now()
	newReq := false
	if gerr == nil {
		newReq = a.hcWriteInputs(ans, now)
	}
	// R46: a held grant is rewritten only into the HostCareDir it was
	// granted for; another or an unreadable directory drops it.
	dev, ino, dirOK := a.hcDirID()
	a.hc.mu.Lock()
	g := a.hc.grant
	if g != nil && (!g.until.After(now) || !dirOK || g.dev != dev || g.ino != ino) {
		a.hc.grant, g = nil, nil
	}
	due := now.Sub(a.hc.lastRun) >= a.cfg.HostCare.RunEvery || newReq
	a.hc.mu.Unlock()
	if g != nil {
		a.hcWriteMaintenance(hostcare.MaintenanceFile{V: 1, State: "granted", Until: utcPtr(g.until), At: utcSecond(now), Solo: g.solo})
	}
	ran := false
	if due {
		if !a.hcRunOnce(ctx) {
			return
		}
		ran = true
	}
	// 4: the status, then the window hostcare wants.
	st, err := a.hcReadStatus()
	if err != nil {
		if ran {
			a.log.Warn("host care: the status", "err", err.Error())
		}
		return
	}
	a.hc.mu.Lock()
	repost := now.Sub(a.hc.lastPost) >= a.cfg.HostCare.Repost
	a.hc.mu.Unlock()
	// R48 m6: a round whose GET failed posts no status (it didn't read
	// whether an off order waits).
	if gerr == nil && (ran || repost) {
		if err := a.hcPostStatus(ctx); err != nil {
			a.log.Warn("host care: the status isn't posted", "err", err.Error())
		}
	}
	if m := st.Maintenance; m != nil && (m.State == "wanted" || m.State == "granted") {
		if a.hcMaintenanceOn(ctx) {
			if !a.hcRunOnce(ctx) {
				return
			}
			if gerr == nil {
				if err := a.hcPostStatus(ctx); err != nil {
					a.log.Warn("host care: the status isn't posted", "err", err.Error())
				}
			}
		}
	}
}

// hcRunOnce runs `hostcare run`: false when hostcare is busy (exit 6:
// the round ends, no status post).
func (a *Agent) hcRunOnce(ctx context.Context) bool {
	out, code := a.hcCmd(ctx, "run")
	if code == 6 {
		a.log.Info("host care: hostcare is busy (another run holds its lock): the next round runs it")
		return false
	}
	if code != 0 {
		a.log.Warn("host care: hostcare run failed (its status says why)", "exit", code, "out", string(trimNL(out)))
	}
	a.hc.mu.Lock()
	a.hc.lastRun = a.cfg.Now()
	a.hc.mu.Unlock()
	return true
}

// hcWriteInputs writes the answer's settings and request (each re-read
// strictly) and running-ops from busy; true when a new request arrived.
// Never config.json.
func (a *Agent) hcWriteInputs(ans *na.HostCareAnswer, now time.Time) bool {
	now = utcSecond(now)
	if ans.Settings.Valid {
		s, err := hostcare.DecodeSettings(ans.Settings.V)
		var b []byte
		if err == nil {
			b, err = hostcare.EncodeSettings(s)
		}
		if err == nil {
			err = a.writeInput(hcSettingsFile, b)
		}
		if err != nil {
			a.log.Warn("host care: nodeadm's settings aren't written", "err", err.Error())
		}
	}
	newReq := false
	if ans.Request.Valid {
		r, err := hostcare.DecodeRequest(ans.Request.V, now)
		var b []byte
		if err == nil {
			b, err = hostcare.EncodeRequest(r)
		}
		if err == nil {
			err = a.writeInput(hcRequestFile, b)
		}
		if err != nil {
			a.log.Warn("host care: nodeadm's reboot request isn't written", "err", err.Error())
		} else {
			a.hc.mu.Lock()
			newReq = r.ID != a.hc.lastReq
			a.hc.lastReq = r.ID
			a.hc.mu.Unlock()
		}
	}
	ops := hostcare.RunningOps{V: 1, WrittenAt: now}
	if ans.Busy {
		ops.Ops = []hostcare.Op{{OpID: "0000000000000000", Op: "cluster_busy", Key: "_nodeadm", StartedAt: now}}
	}
	b, err := hostcare.EncodeRunningOps(ops)
	if err == nil {
		err = a.writeInput(hcRunningOpsFile, b)
	}
	if err != nil {
		a.log.Warn("host care: running-ops isn't written", "err", err.Error())
	}
	return newReq
}

// hcReadStatus reads HostCareDir/status.json strictly: this node's,
// carrier kubernetes.
func (a *Agent) hcReadStatus() (hostcare.Status, error) {
	_, s, err := a.hcStatusBytes()
	return s, err
}

func (a *Agent) hcStatusBytes() ([]byte, hostcare.Status, error) {
	// R48 m8: bounded, no symlink, a regular file only.
	b, err := a.readBounded(HostCareDir+"/"+hcStatusFile, hostcare.MaxStatus)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return nil, hostcare.Status{}, errors.New("hostcare wrote no status")
	case err != nil:
		return nil, hostcare.Status{}, fmt.Errorf("hostcare's status can't be read: %v", unwrapPath(err))
	}
	s, err := hostcare.DecodeStatus(b)
	if err != nil {
		return nil, hostcare.Status{}, fmt.Errorf("hostcare's status is invalid: %v", err)
	}
	st, err := a.readNodeState()
	if err != nil {
		return nil, hostcare.Status{}, err
	}
	if s.Server != st.ID || s.Carrier != "kubernetes" {
		return nil, hostcare.Status{}, errors.New("hostcare's status is another server's")
	}
	return b, s, nil
}

// hcPostStatus posts status.json as it is (after the strict read). A
// 409 hostcare_off is logged once and not retried until the next GET.
func (a *Agent) hcPostStatus(ctx context.Context) error {
	a.hc.mu.Lock()
	skip := a.hc.off409
	a.hc.mu.Unlock()
	if skip {
		return nil
	}
	b, _, err := a.hcStatusBytes()
	if err != nil {
		return err
	}
	ans, err := a.hcCall(ctx, http.MethodPost, "/v1/hostcare/status", b)
	if err != nil {
		return err
	}
	switch {
	case ans.status == http.StatusNoContent:
		a.hc.mu.Lock()
		a.hc.lastPost = a.cfg.Now()
		a.hc.mu.Unlock()
		return nil
	case ans.status == http.StatusConflict && ans.kind == "hostcare_off":
		a.hc.mu.Lock()
		a.hc.off409 = true
		a.hc.mu.Unlock()
		a.log.Info("host care: nodeadm holds an off order this node hasn't read yet: the status waits for the next read", "err", ans.text)
		return nil
	}
	return fmt.Errorf("nodeadm refused the status (%d): %s", ans.status, ans.text)
}

// hcMaintenanceOn asks nodeadm for the window (POST …/maintenance
// {"on": true}) and writes maintenance.json from its answer: granted with
// its until, or refused with nodeadm's text (no kind). true when the
// file's state or window changed (hostcare runs again at once).
func (a *Agent) hcMaintenanceOn(ctx context.Context) bool {
	ans, err := a.hcCall(ctx, http.MethodPost, "/v1/hostcare/maintenance", []byte(`{"on":true}`))
	if err != nil {
		a.log.Warn("host care: the window isn't asked for", "err", err.Error())
		return false
	}
	now := utcSecond(a.cfg.Now())
	a.hc.mu.Lock()
	prevState, prev := a.hc.maint, a.hc.grant
	a.hc.mu.Unlock()
	var m hostcare.MaintenanceFile
	switch ans.status {
	case http.StatusOK:
		var g na.HostCareGrant
		until, terr := time.Time{}, error(nil)
		if err := jsonstrict.Decode(ans.body, &g); err == nil {
			until, terr = time.Parse(time.RFC3339, g.Until)
		} else {
			terr = err
		}
		if terr != nil || !until.After(now) {
			a.log.Warn("host care: nodeadm's grant is malformed")
			return false
		}
		until = until.UTC()
		m = hostcare.MaintenanceFile{V: 1, State: "granted", Until: &until, At: now, Solo: g.Solo}
		// R46: held only with the HostCareDir it was granted for.
		var held *hcHeld
		if dev, ino, ok := a.hcDirID(); ok {
			held = &hcHeld{until: until, solo: g.Solo, dev: dev, ino: ino}
		}
		a.hc.mu.Lock()
		a.hc.grant = held
		a.hc.mu.Unlock()
	case http.StatusConflict:
		why := ans.text
		m = hostcare.MaintenanceFile{V: 1, State: "refused", Why: &why, At: now}
		a.hc.mu.Lock()
		a.hc.grant = nil
		a.hc.mu.Unlock()
	default:
		a.log.Warn("host care: nodeadm didn't answer the window", "status", ans.status, "err", ans.text)
		return false
	}
	if !a.hcWriteMaintenance(m) {
		if m.State == "refused" {
			// R18 M5: never leave an older grant behind a failed refusal.
			if err := os.Remove(a.fs.p(HostCareDir + "/" + hcMaintenanceFile)); err != nil && !errors.Is(err, os.ErrNotExist) {
				a.log.Warn("host care: maintenance.json isn't removed", "err", unwrapPath(err).Error())
			}
			a.hc.mu.Lock()
			a.hc.maint = ""
			a.hc.mu.Unlock()
		}
		return false
	}
	changed := prevState != m.State
	if m.State == "granted" && prev != nil && !changed {
		changed = !prev.until.Equal(*m.Until) || prev.solo != m.Solo
	}
	return changed
}

// hcWriteMaintenance writes maintenance.json (§21.7, typed).
func (a *Agent) hcWriteMaintenance(m hostcare.MaintenanceFile) bool {
	b, err := hostcare.EncodeMaintenanceFile(m)
	if err == nil {
		err = a.writeInput(hcMaintenanceFile, b)
	}
	if err != nil {
		a.log.Warn("host care: maintenance.json isn't written", "err", err.Error())
		return false
	}
	a.hc.mu.Lock()
	a.hc.maint = m.State
	a.hc.mu.Unlock()
	return true
}

// PostBoot is the post-boot check (only while host care is on): after a
// reboot hostcare marked pending, wait up to BootWait for node_ready, run
// `hostcare post-boot --health ok|unhealthy` and, healthy, end the
// window. Unhealthy sends nothing: the window ends at maintMax.
func (a *Agent) PostBoot(ctx context.Context) {
	if state, err := a.hostCareState(); err != nil || state != HostCareOn {
		return
	}
	// Every hostcare call runs under the lock (R17: the fixed unit name).
	s, ok := a.hcPendingReboot(ctx)
	if !ok {
		return
	}
	ready := false
	deadline := time.Now().Add(a.cfg.HostCare.BootWait)
	for {
		if ans, err := a.hcGet(ctx); err == nil && ans.NodeReady {
			ready = true
			break
		}
		if !time.Now().Before(deadline) {
			break
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(a.cfg.HostCare.BootPoll):
		}
	}
	rel, err := a.hcLock(ctx, a.cfg.HostCare.LockWait)
	if err != nil {
		a.log.Warn("host care: the post-boot check waits for the lock", "err", err.Error())
		return
	}
	defer rel()
	if state, err := a.hostCareState(); err != nil || state != HostCareOn {
		return
	}
	health := "unhealthy"
	if ready {
		health = "ok"
	}
	if out, code := a.hcCmd(ctx, "post-boot", "--health", health); code != 0 {
		a.log.Warn("host care: hostcare post-boot failed", "exit", code, "out", string(trimNL(out)))
		return
	}
	if !ready {
		a.log.Warn("host care: the node isn't ready after the reboot: the window ends at its maximum")
		return
	}
	// R18 M3: end the window only when post-boot recorded this reboot as
	// healthy (hostcare keeps the marker's at as reboot.last.at).
	if !a.hcPostBootHealthy(ctx, s.Reboot.Last.At) {
		a.log.Warn("host care: post-boot didn't record this reboot as healthy: the window ends at its maximum")
		return
	}
	a.hcEndWindow(ctx)
}

// hcPendingReboot reads `hostcare status --json` under the lock (taken
// and released here): the status when its last reboot is pending.
func (a *Agent) hcPendingReboot(ctx context.Context) (hostcare.Status, bool) {
	rel, err := a.hcLock(ctx, a.cfg.HostCare.LockWait)
	if err != nil {
		a.log.Warn("host care: the post-boot check waits for the lock", "err", err.Error())
		return hostcare.Status{}, false
	}
	defer rel()
	if state, err := a.hostCareState(); err != nil || state != HostCareOn {
		return hostcare.Status{}, false
	}
	out, code := a.hcCmd(ctx, "status", "--json")
	if code != 0 {
		return hostcare.Status{}, false
	}
	s, err := hostcare.DecodeStatus(out)
	if err != nil || s.Reboot.Last == nil || s.Reboot.Last.Result != "pending" {
		return hostcare.Status{}, false
	}
	return s, true
}

// hcPostBootHealthy re-reads the status: reboot.last is the pending
// reboot's (same at), now healthy.
func (a *Agent) hcPostBootHealthy(ctx context.Context, at time.Time) bool {
	out, code := a.hcCmd(ctx, "status", "--json")
	if code != 0 {
		return false
	}
	s, err := hostcare.DecodeStatus(out)
	if err != nil || s.Reboot.Last == nil {
		return false
	}
	return s.Reboot.Last.Result == "healthy" && s.Reboot.Last.At.Equal(at)
}

func utcSecond(t time.Time) time.Time { return t.UTC().Truncate(time.Second) }

func utcPtr(t time.Time) *time.Time {
	u := utcSecond(t)
	return &u
}
