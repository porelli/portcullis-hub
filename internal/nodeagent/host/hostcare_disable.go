package host

import (
	"context"
	"strings"
)

// The disable procedure on a Kubernetes node (contract §21.15, plan 02
// Task 4's steps 3–6 with the nodeagent as the carrier; S =
// /var/lib/portcullis-hostcare, P = S/prior.json, the tree =
// HostCareDir), run by a local disable, an off order and the loop's
// finish of an incomplete node alike. The caller holds the nodeagent
// host-care lock.

// disableResult is how the procedure ended: code (0 done, 1 failed or
// the not-restored warning, 6 hostcare busy) and done (step 6 completed:
// host care is off, the warning branch included).
type disableResult struct {
	code int
	done bool
}

// hcDisable runs the procedure. haveState: nodeagent's state.json is
// readable (without it, a step 1 that would need it refuses before
// anything changes). say prints a line for the operator (the loop logs).
func (a *Agent) hcDisable(ctx context.Context, haveState bool, say func(string)) disableResult {
	pPresent := a.present(hcPrior)
	binMissing, cfgMissing := !a.present(HostCareBinary), !a.present(hcConfig)
	if !haveState && pPresent && (binMissing || cfgMissing) {
		say("the nodeagent state (state.json) is unreadable and hostcare's binary or config is missing: nothing was changed")
		return disableResult{code: 1}
	}
	// R18 M4: already off (no marker either): nothing is created.
	if !a.present(HostCareDir) && !a.present(hcStateDir) && cfgMissing && binMissing && !a.present(hcDisabling) {
		return disableResult{done: true}
	}
	// R48 m2 (as enable's R19 check): a hostcare unit still running is
	// busy and an unreadable unit state fails, both before step 0 —
	// no marker, no download, no removal (every caller).
	switch st := a.hcUnitState(); {
	case st == "inactive" || st == "failed":
	case hcUnitBusy[st]:
		say(msgHostcareBusy)
		return disableResult{code: 6}
	default:
		say("the hostcare unit's state is unreadable: nothing was changed")
		return disableResult{code: 1}
	}
	// Step 0: the disable-in-progress marker, kept until step 6 is done.
	if err := a.writeMarker(hcDisabling); err != nil {
		say(err.Error())
		return disableResult{code: 1}
	}
	rewrote := false
	stop := func(code int) disableResult {
		if rewrote {
			if err := a.removeConfig(); err != nil {
				say(err.Error())
			}
		}
		return disableResult{code: code}
	}
	warn := false
	if pPresent {
		// Step 1: what hostcare disable needs.
		if binMissing {
			if err := a.redownloadHostcare(ctx); err != nil {
				say("hostcare's binary is missing and couldn't be downloaded again: " + err.Error())
				return stop(1)
			}
		}
		if cfgMissing {
			st, _ := a.readNodeState()
			b, err := ownConfig(st.ID)
			if err == nil {
				err = a.writeConfig(b)
			}
			if err != nil {
				say("hostcare's config is missing and couldn't be written again: " + err.Error())
				return stop(1)
			}
			rewrote = true
		}
		// Step 2.
		res := a.hcUnitCall(ctx, nil, "disable")
		if res.background {
			// R64: `hostcare disable` runs on: everything stays as it is
			// (the marker, a rewritten config: hostcare reads it). The
			// node reads incomplete; a later disable waits for the unit.
			say(string(trimNL(res.out)))
			return disableResult{code: 6}
		}
		out, code := res.out, res.code
		if code != 0 {
			if code == 6 {
				say(msgHostcareBusy)
				return stop(6)
			}
			if s := strings.TrimSpace(string(out)); s != "" {
				say(s)
			}
			return stop(1)
		}
	} else {
		// Step 3: P absent; S says whether an earlier disable finished.
		warn = a.present(hcStateDir)
		// Step 4: the leftovers.
		for _, p := range []string{HostCareDir, hcStateDir} {
			if err := a.removeLeftover(p, say); err != nil {
				say(err.Error())
				return stop(1)
			}
		}
	}
	// Step 5: the gone-check.
	for _, p := range []string{HostCareDir, hcStateDir} {
		if a.present(p) {
			say(p + " is still there: host care isn't off (nothing more was removed)")
			return stop(1)
		}
	}
	// Step 6: the config (whatever its holds_core), its directory when
	// empty, the binary (a symlink only unlinked).
	if err := a.removeConfig(); err != nil {
		say(err.Error())
		return disableResult{code: 1}
	}
	if err := a.fs.remove(HostCareBinary); err != nil {
		say(err.Error())
		return disableResult{code: 1}
	}
	// Step 7.
	if err := a.fs.remove(hcDisabling); err != nil {
		say(err.Error())
		return disableResult{code: 1}
	}
	if warn {
		say(msgPriorNotRestore)
		return disableResult{code: 1, done: true}
	}
	return disableResult{done: true}
}

// redownloadHostcare is step 1's re-download: the signed GET for the sum,
// then the binary as enable installs it.
func (a *Agent) redownloadHostcare(ctx context.Context) error {
	ans, err := a.hcGet(ctx)
	if err != nil {
		return err
	}
	sum, err := archSum(ans.HostcareSHA256)
	if err != nil {
		return err
	}
	return a.installHostcare(ctx, sum, "")
}
