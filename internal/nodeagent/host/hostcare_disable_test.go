package host

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
)

// The local disable and the disable procedure (contract §21.15 on a
// Kubernetes node). Each test names the brief's test it is.

// granted writes a maintenance.json the node holds (until an hour on).
func (r *hcRig) granted() {
	u := r.clk.Now().Add(time.Hour)
	b, err := hostcare.EncodeMaintenanceFile(hostcare.MaintenanceFile{V: 1, State: "granted", Until: &u, At: r.clk.Now()})
	if err != nil {
		r.t.Fatal(err)
	}
	r.write(HostCareDir+"/"+hcMaintenanceFile, string(b), 0o600)
}

// local_disable_hostcare_busy_removes_nothing.
func TestHostCareLocalDisableHostcareBusyRemovesNothing(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.setCodes("disable", 6)
	code, out := r.disable()
	if code != 6 || !strings.Contains(out, msgHostcareBusy) {
		t.Fatalf("disable: %d %q", code, out)
	}
	for _, p := range []string{HostCareDir, hcPrior, hcConfig, HostCareBinary} {
		if !r.exists(p) {
			t.Errorf("%s removed", p)
		}
	}
	if r.nodeadm.count("POST /v1/hostcare/off") != 0 || r.exists(hcOffPending) || r.state() != HostCareIncomplete {
		t.Fatalf("calls %v, state %q", r.nodeadm.paths(), r.state())
	}
}

// local_disable_removes_dir_and_config: whatever the config's holds_core
// (the install host's true one included).
func TestHostCareLocalDisableRemovesDirAndConfig(t *testing.T) {
	for _, adopted := range []bool{false, true} {
		r := newHCRig(t)
		r.setAdopted(adopted)
		r.on()
		if code, out := r.disable(); code != 0 || !strings.Contains(out, "host care is off") {
			t.Fatalf("adopted %v: %d %q", adopted, code, out)
		}
		if !r.gone() || r.state() != HostCareOff {
			t.Fatalf("adopted %v: left %s", adopted, r.snapshot())
		}
	}
}

// local_disable_removes_binary (P5, T-round): hostcare disable leaves its
// binary; step 6 removes it, P present or absent; a symlink is only
// unlinked.
func TestHostCareLocalDisableRemovesBinary(t *testing.T) {
	r := newHCRig(t)
	r.on()
	var binAtDisable bool
	r.hc.set(func(h *fakeHC) { h.hook = func(sub string) { binAtDisable = r.exists(HostCareBinary) } })
	if code, _ := r.disable(); code != 0 || !binAtDisable || r.exists(HostCareBinary) {
		t.Fatalf("P present: %d, binary at disable %v, left %v", code, binAtDisable, r.exists(HostCareBinary))
	}
	// P absent (a crashed enable): step 4, then step 6.
	r = newHCRig(t)
	os.MkdirAll(r.p(HostCareDir), 0o700)
	r.write(hcConfig, string(r.config(false)), 0o644)
	r.write(HostCareBinary, "bin", 0o755)
	if code, _ := r.disable(); code != 0 || !r.gone() || r.hc.ran("disable") != 0 {
		t.Fatalf("P absent: %d %v", code, r.hc.subs())
	}
	// A symlink: only the link.
	r = newHCRig(t)
	r.on()
	target := filepath.Join(t.TempDir(), "hostcare-elsewhere")
	os.WriteFile(target, []byte("x"), 0o755)
	os.Remove(r.p(HostCareBinary))
	os.Symlink(target, r.p(HostCareBinary))
	if code, _ := r.disable(); code != 0 || r.exists(HostCareBinary) {
		t.Fatalf("symlink: %d", code)
	}
	if _, err := os.Stat(target); err != nil {
		t.Fatalf("the link's target was removed: %v", err)
	}
}

// local_disable_removes_seen_id: off-seen goes with HostCareDir.
func TestHostCareLocalDisableRemovesSeenID(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.write(HostCareDir+"/"+hcOffSeenName, "0123456789abcdef\n", 0o600)
	if code, _ := r.disable(); code != 0 || r.exists(HostCareDir) {
		t.Fatalf("by hostcare disable: %d", code)
	}
	r = newHCRig(t)
	os.MkdirAll(r.p(HostCareDir), 0o700)
	r.write(HostCareDir+"/"+hcOffSeenName, "0123456789abcdef\n", 0o600)
	if code, _ := r.disable(); code != 0 || r.exists(HostCareDir) {
		t.Fatalf("by step 4: %d", code)
	}
}

// local_disable_tree_left_after_success_fails.
func TestHostCareLocalDisableTreeLeftAfterSuccessFails(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.leaveTree = true })
	code, out := r.disable()
	if code != 1 || !strings.Contains(out, HostCareDir+" is still there") {
		t.Fatalf("disable: %d %q", code, out)
	}
	if !r.exists(HostCareDir+"/"+hcStatusFile) || !r.exists(hcConfig) || !r.exists(HostCareBinary) {
		t.Fatal("the nodeagent removed the tree, the config or the binary")
	}
	if r.nodeadm.count("POST /v1/hostcare/off") != 0 || r.exists(hcOffPending) {
		t.Fatalf("a notice: %v", r.nodeadm.paths())
	}
}

// local_disable_dangling_prior_goes_to_hostcare.
func TestHostCareLocalDisableDanglingPriorGoesToHostcare(t *testing.T) {
	r := newHCRig(t)
	r.on()
	os.Remove(r.p(hcPrior))
	os.Symlink("/nonexistent/prior.json", r.p(hcPrior))
	code, out := r.disable()
	if code != 1 || r.hc.ran("disable") != 1 || !strings.Contains(out, "invalid") {
		t.Fatalf("disable: %d %q %v", code, out, r.hc.subs())
	}
	for _, p := range []string{HostCareDir, hcPrior, hcConfig, HostCareBinary} {
		if !r.exists(p) {
			t.Errorf("%s removed", p)
		}
	}
}

// local_disable_prior_present_binary_missing_redownloads (S-round).
func TestHostCareLocalDisablePriorPresentBinaryMissingRedownloads(t *testing.T) {
	r := newHCRig(t)
	r.on()
	os.Remove(r.p(HostCareBinary))
	var binAtDisable string
	r.hc.set(func(h *fakeHC) { h.hook = func(sub string) { binAtDisable = r.read(HostCareBinary) } })
	if code, out := r.disable(); code != 0 || binAtDisable != string(r.bin) || !r.gone() {
		t.Fatalf("disable: %d %q (binary at disable %q)", code, out, binAtDisable)
	}
	if !slices.Contains(r.nodeadm.paths(), "GET /hostcare-"+goarch()) {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
	// A bad sha: exit 1, HostCareDir and P untouched, hostcare not run.
	r = newHCRig(t)
	r.on()
	os.Remove(r.p(HostCareBinary))
	r.nodeadm.set(func(f *hcNodeadm) { f.bin = []byte("tampered") })
	if code, _ := r.disable(); code != 1 || r.hc.subs() != nil || !r.exists(HostCareDir) || !r.exists(hcPrior) || r.exists(HostCareBinary) {
		t.Fatalf("a bad sha: %d %v", code, r.hc.subs())
	}
}

// local_disable_config_missing_regenerates.
func TestHostCareLocalDisableConfigMissingRegenerates(t *testing.T) {
	r := newHCRig(t)
	r.setAdopted(true)
	r.on()
	os.Remove(r.p(hcConfig))
	var cfgAtDisable string
	r.hc.set(func(h *fakeHC) { h.hook = func(sub string) { cfgAtDisable = r.read(hcConfig) } })
	if code, out := r.disable(); code != 0 || !r.gone() {
		t.Fatalf("disable: %d %q", code, out)
	}
	// As enable writes its own: holds_core false, on the install host too.
	if cfgAtDisable != string(r.config(false)) {
		t.Fatalf("the rewritten config %q", cfgAtDisable)
	}
}

// local_disable_failed_removes_rewritten_config (W/X-round).
func TestHostCareLocalDisableFailedRemovesRewrittenConfig(t *testing.T) {
	for _, code := range []int{1, 6} {
		r := newHCRig(t)
		r.on()
		os.Remove(r.p(hcConfig))
		r.hc.setCodes("disable", code)
		got, out := r.disable()
		if got != code {
			t.Fatalf("exit %d: %d %q", code, got, out)
		}
		if r.exists(hcConfig) || !r.exists(hcPrior) || !r.exists(HostCareDir) || !r.exists(HostCareBinary) {
			t.Fatalf("exit %d: config %v", code, r.exists(hcConfig))
		}
		if r.state() != HostCareIncomplete {
			t.Fatalf("exit %d: %q", code, r.state())
		}
	}
}

// local_disable_hostcare_fails_changes_nothing.
func TestHostCareLocalDisableHostcareFailsChangesNothing(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.setCodes("disable", 1)
	code, out := r.disable()
	if code != 1 || !strings.Contains(out, "disable failed") {
		t.Fatalf("disable: %d %q", code, out)
	}
	for _, p := range []string{HostCareDir, hcConfig, HostCareBinary} {
		if !r.exists(p) {
			t.Errorf("%s removed", p)
		}
	}
}

// local_disable_state_dir_without_prior_warns.
func TestHostCareLocalDisableStateDirWithoutPriorWarns(t *testing.T) {
	r := newHCRig(t)
	os.MkdirAll(r.p(HostCareDir), 0o700)
	os.MkdirAll(r.p(hcStateDir+"/sub"), 0o700)
	r.write(hcStateDir+"/sub/f", "x", 0o600)
	r.write(hcConfig, string(r.config(false)), 0o644)
	r.write(HostCareBinary, "bin", 0o755)
	code, out := r.disable()
	if code != 1 || !strings.Contains(out, msgPriorNotRestore) || !r.gone() {
		t.Fatalf("S without P: %d %q", code, out)
	}
	r = newHCRig(t)
	os.MkdirAll(r.p(HostCareDir), 0o700)
	r.write(hcConfig, string(r.config(false)), 0o644)
	if code, out := r.disable(); code != 0 || strings.Contains(out, "prior.json") || !r.gone() {
		t.Fatalf("no S: %d %q", code, out)
	}
}

// local_disable_no_prior_warning_sends_notice.
func TestHostCareLocalDisableNoPriorWarningSendsNotice(t *testing.T) {
	for _, down := range []bool{false, true} {
		r := newHCRig(t)
		os.MkdirAll(r.p(hcStateDir), 0o700)
		r.write(hcConfig, string(r.config(false)), 0o644)
		r.nodeadm.set(func(f *hcNodeadm) { f.down = down })
		code, out := r.disable()
		if code != 1 || !strings.Contains(out, msgPriorNotRestore) {
			t.Fatalf("down %v: %d %q", down, code, out)
		}
		if r.nodeadm.count("POST /v1/hostcare/off") != 1 {
			t.Fatalf("down %v: calls %v", down, r.nodeadm.paths())
		}
		if r.exists(hcOffPending) != down {
			t.Fatalf("down %v: the marker %v", down, r.exists(hcOffPending))
		}
	}
}

// local_disable_ends_window_before_notice.
func TestHostCareLocalDisableEndsWindowBeforeNotice(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.granted()
	if code, _ := r.disable(); code != 0 {
		t.Fatalf("disable: %d", code)
	}
	if got := r.nodeadm.paths(); !slices.Equal(got, []string{"POST /v1/hostcare/maintenance", "POST /v1/hostcare/off"}) {
		t.Fatalf("calls %v", got)
	}
	if b := r.nodeadm.bodies("POST /v1/hostcare/maintenance"); b[0] != `{"on":false}` {
		t.Fatalf("body %q", b)
	}
	// R16: no window held: {"on":false} all the same (a no-op on nodeadm).
	r = newHCRig(t)
	r.on()
	if code, _ := r.disable(); code != 0 {
		t.Fatalf("disable without a window: %d", code)
	}
	if got := r.nodeadm.paths(); !slices.Equal(got, []string{"POST /v1/hostcare/maintenance", "POST /v1/hostcare/off"}) {
		t.Fatalf("calls without a window %v", got)
	}
	if b := r.nodeadm.bodies("POST /v1/hostcare/maintenance"); b[0] != `{"on":false}` {
		t.Fatalf("body without a window %q", b)
	}
}

// R16 (fix round 1): a grant whose at is 20 minutes old (the loop's
// refresh stale, until still ahead) still gets {"on":false}.
func TestHostCareLocalDisableStaleGrantEndsWindow(t *testing.T) {
	r := newHCRig(t)
	r.on()
	u, at := r.clk.Now().Add(time.Hour), r.clk.Now().Add(-20*time.Minute)
	b, err := hostcare.EncodeMaintenanceFile(hostcare.MaintenanceFile{V: 1, State: "granted", Until: &u, At: at})
	if err != nil {
		t.Fatal(err)
	}
	r.write(HostCareDir+"/"+hcMaintenanceFile, string(b), 0o600)
	if code, out := r.disable(); code != 0 {
		t.Fatalf("disable: %d %q", code, out)
	}
	if got := r.nodeadm.bodies("POST /v1/hostcare/maintenance"); !slices.Equal(got, []string{`{"on":false}`}) {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
	if !r.gone() || r.nodeadm.count("POST /v1/hostcare/off") != 1 {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
}

// R18 M2: the mount table names resolved paths: a mount on S is refused
// when S's parents are reached through a symlink (here the whole root).
func TestHostCareRemovalResolvesParents(t *testing.T) {
	r := newHCRig(t)
	os.MkdirAll(r.p(hcStateDir+"/sub"), 0o700)
	r.write(hcStateDir+"/sub/f", "x", 0o600)
	r.write(hcConfig, string(r.config(false)), 0o644)
	link := filepath.Join(t.TempDir(), "rootlink")
	if err := os.Symlink(r.root, link); err != nil {
		t.Fatal(err)
	}
	resolved := r.p(hcStateDir)
	r.a.cfg.Root, r.a.fs = link, fsys{link}
	os.WriteFile(r.mountinfo, []byte("22 1 8:1 / / rw - ext4 /dev/sda1 rw\n99 22 0:50 / "+resolved+" rw - tmpfs tmpfs rw\n"), 0o600)
	code, out := r.disable()
	if code != 1 || !strings.Contains(out, "has a mount at or under it") {
		t.Fatalf("disable: %d %q", code, out)
	}
	if _, err := os.Stat(resolved + "/sub/f"); err != nil {
		t.Fatal("removed through the symlinked parent")
	}
}

// R18 M2: removeTree never descends into a directory that is a mount
// point, a bind mount from the same filesystem included (no st_dev
// change; the mount table re-read per directory).
func TestHostCareRemoveTreeStopsAtBindMount(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := root + "/tree"
	os.MkdirAll(dir+"/a/bind", 0o700)
	os.WriteFile(dir+"/a/bind/keep", []byte("x"), 0o600)
	mi := filepath.Join(t.TempDir(), "mountinfo")
	os.WriteFile(mi, []byte("22 1 8:1 / / rw - ext4 /dev/sda1 rw\n99 22 8:1 /data "+dir+"/a/bind rw - ext4 /dev/sda1 rw\n"), 0o600)
	err = removeTree(dir, mi)
	if err == nil || !strings.Contains(err.Error(), "not descended") {
		t.Fatalf("removeTree: %v", err)
	}
	if _, err := os.Stat(dir + "/a/bind/keep"); err != nil {
		t.Fatal("descended into the bind mount")
	}
}

// R16: nodeadm down at the off: nothing ends the window (it ends at
// maintMax), the notice's marker retries as before.
func TestHostCareLocalDisableWindowEndUnreachable(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.granted()
	r.nodeadm.set(func(f *hcNodeadm) { f.down = true })
	code, out := r.disable()
	if code != 0 || !strings.Contains(out, msgNoticePending) || !r.exists(hcOffPending) || !r.gone() {
		t.Fatalf("disable: %d %q", code, out)
	}
	if !strings.Contains(r.log.String(), "the window wasn't ended") {
		t.Fatalf("log %q", r.log.String())
	}
}

// R18 M4: an unjoined, empty machine: disable creates nothing.
func TestHostCareDisableUnjoinedEmptyCreatesNothing(t *testing.T) {
	r := newHCRig(t)
	os.RemoveAll(r.p("/var/lib/portcullis")) // never joined: no nodeagent state dir at all
	before := r.snapshot()
	code, out := r.disable()
	if code != 0 || !strings.Contains(out, "host care is off") {
		t.Fatalf("disable: %d %q", code, out)
	}
	if r.snapshot() != before || r.exists(hcDisabling) || r.exists(StateDir+"/hostcare") {
		t.Fatalf("created something:\n%s\nwas\n%s", r.snapshot(), before)
	}
	if r.nodeadm.paths() != nil || r.hc.subs() != nil {
		t.Fatalf("calls %v %v", r.nodeadm.paths(), r.hc.subs())
	}
}

// local_disable_refuses_mount_under_dir.
func TestHostCareLocalDisableRefusesMountUnderDir(t *testing.T) {
	for _, under := range []string{HostCareDir + "/x", hcStateDir, HostCareDir} {
		r := newHCRig(t)
		os.MkdirAll(r.p(HostCareDir+"/x"), 0o700)
		os.MkdirAll(r.p(hcStateDir), 0o700)
		r.write(hcConfig, string(r.config(false)), 0o644)
		r.write(HostCareBinary, "bin", 0o755)
		mp := strings.ReplaceAll(r.p(under), " ", `\040`)
		os.WriteFile(r.mountinfo, []byte("22 1 8:1 / / rw - ext4 /dev/sda1 rw\n99 22 0:50 / "+mp+" rw - tmpfs tmpfs rw\n"), 0o600)
		code, out := r.disable()
		if code != 1 || !strings.Contains(out, "mount") {
			t.Fatalf("%s: %d %q", under, code, out)
		}
		if !r.exists(hcConfig) || !r.exists(HostCareBinary) || r.exists(hcOffPending) || r.nodeadm.paths() != nil {
			t.Fatalf("%s: more was removed or a notice sent", under)
		}
	}
	// An unreadable mount table refuses too.
	r := newHCRig(t)
	os.MkdirAll(r.p(HostCareDir), 0o700)
	r.a.cfg.HostCare.Mountinfo = filepath.Join(t.TempDir(), "missing")
	if code, out := r.disable(); code != 1 || !r.exists(HostCareDir) {
		t.Fatalf("no mount table: %d %q", code, out)
	}
}

// local_disable_symlinked_dir_unlinks_link_only.
func TestHostCareLocalDisableSymlinkedDirUnlinksLinkOnly(t *testing.T) {
	r := newHCRig(t)
	target := t.TempDir()
	os.WriteFile(filepath.Join(target, "keep"), []byte("x"), 0o600)
	os.MkdirAll(r.p(StateDir), 0o700)
	os.Symlink(target, r.p(HostCareDir))
	r.write(hcConfig, string(r.config(false)), 0o644)
	code, out := r.disable()
	if code != 0 || !strings.Contains(out, "only the link") || r.exists(HostCareDir) {
		t.Fatalf("disable: %d %q", code, out)
	}
	if _, err := os.Stat(filepath.Join(target, "keep")); err != nil {
		t.Fatalf("the link's target was touched: %v", err)
	}
	// A symlink inside the tree is unlinked, never followed.
	r = newHCRig(t)
	os.MkdirAll(r.p(HostCareDir+"/d"), 0o700)
	os.Symlink(target, r.p(HostCareDir+"/d/link"))
	if code, _ := r.disable(); code != 0 || r.exists(HostCareDir) {
		t.Fatalf("a symlink inside: %d", code)
	}
	if _, err := os.Stat(filepath.Join(target, "keep")); err != nil {
		t.Fatalf("followed a symlink inside the tree: %v", err)
	}
}

// local_disable_gone_check_dangling_symlink: hostcare disable succeeds
// but a dangling symlink is left at HostCareDir → the gone-check (-L)
// sees it: exit 1 naming it.
func TestHostCareLocalDisableGoneCheckDanglingSymlink(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) {
		h.leaveTree = true
		h.hook = func(sub string) {
			if sub == "disable" {
				os.RemoveAll(r.p(HostCareDir))
				os.Symlink("/nonexistent/hostcare-dir", r.p(HostCareDir))
			}
		}
	})
	code, out := r.disable()
	if code != 1 || !strings.Contains(out, HostCareDir+" is still there") || !r.exists(hcConfig) {
		t.Fatalf("disable: %d %q", code, out)
	}
}

// local_disable_rerun_after_interrupted_step6.
func TestHostCareLocalDisableRerunAfterInterruptedStep6(t *testing.T) {
	r := newHCRig(t)
	r.write(hcConfig, string(r.config(false)), 0o644)
	r.write(hcDisabling, "", 0o600)
	if code, out := r.disable(); code != 0 || !r.gone() || r.state() != HostCareOff {
		t.Fatalf("disable: %d %q", code, out)
	}
}

// local_disable_sends_off_notice.
func TestHostCareLocalDisableSendsOffNotice(t *testing.T) {
	r := newHCRig(t)
	r.on()
	if code, _ := r.disable(); code != 0 {
		t.Fatalf("disable: %d", code)
	}
	if b := r.nodeadm.bodies("POST /v1/hostcare/off"); !slices.Equal(b, []string{"{}"}) || r.exists(hcOffPending) {
		t.Fatalf("notices %q", b)
	}
	// Already off: nothing to do, no notice.
	r.nodeadm.reset()
	if code, out := r.disable(); code != 0 || strings.TrimSpace(out) != msgAlreadyOff || r.nodeadm.paths() != nil {
		t.Fatalf("again: %d %q %v", code, out, r.nodeadm.paths())
	}
}

// off_notice_unreachable_writes_marker_and_retries.
func TestHostCareOffNoticeUnreachableWritesMarkerAndRetries(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.nodeadm.set(func(f *hcNodeadm) { f.down = true })
	code, out := r.disable()
	if code != 0 || !strings.Contains(out, msgNoticePending) {
		t.Fatalf("disable: %d %q", code, out)
	}
	if m := modeOf(t, r.p(hcOffPending)); m.Perm() != 0o600 || r.read(hcOffPending) != "" {
		t.Fatalf("the marker %v", m)
	}
	r.nodeadm.reset()
	r.round() // still down
	r.nodeadm.set(func(f *hcNodeadm) { f.down = false; f.offCodes = []int{500} })
	r.round() // 500
	if !r.exists(hcOffPending) {
		t.Fatal("the marker went without a 204")
	}
	r.round() // 204
	if r.exists(hcOffPending) {
		t.Fatal("the marker stayed after the 204")
	}
	r.round() // nothing left to send
	if got := r.nodeadm.paths(); !slices.Equal(got, []string{"POST /v1/hostcare/off", "POST /v1/hostcare/off", "POST /v1/hostcare/off"}) {
		t.Fatalf("calls %v", got)
	}
}

// local_disable_failed_sends_no_notice.
func TestHostCareLocalDisableFailedSendsNoNotice(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.setCodes("disable", 1)
	if code, _ := r.disable(); code != 1 {
		t.Fatalf("disable: %d", code)
	}
	if r.nodeadm.count("POST /v1/hostcare/off") != 0 || r.exists(hcOffPending) {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
}

// enable_sends_owed_notice (Z-round).
func TestHostCareEnableSendsOwedNotice(t *testing.T) {
	r := newHCRig(t)
	r.write(hcOffPending, "", 0o600)
	if code, _ := r.enable(EnableOptions{}); code != 0 {
		t.Fatalf("enable: %d", code)
	}
	if got := r.nodeadm.paths(); len(got) < 3 || got[0] != "POST /v1/hostcare/off" || got[1] != "GET /v1/hostcare" || got[2] != "GET /hostcare-"+goarch() {
		t.Fatalf("calls %v", got)
	}
	if r.exists(hcOffPending) {
		t.Fatal("the marker stayed after the 204")
	}
	r = newHCRig(t)
	r.write(hcOffPending, "", 0o600)
	r.nodeadm.set(func(f *hcNodeadm) { f.offCodes = []int{500} })
	if code, _ := r.enable(EnableOptions{}); code != 0 || r.state() != HostCareOn || !r.exists(hcOffPending) {
		t.Fatalf("a refused notice: %d %q marker %v", code, r.state(), r.exists(hcOffPending))
	}
}

// failed_enable_keeps_pending_marker (Z-round).
func TestHostCareFailedEnableKeepsPendingMarker(t *testing.T) {
	r := newHCRig(t)
	r.write(hcOffPending, "", 0o600)
	r.nodeadm.set(func(f *hcNodeadm) { f.offCodes = []int{500} })
	r.hc.setCodes("enable", 1)
	if code, _ := r.enable(EnableOptions{}); code != 1 {
		t.Fatalf("enable: %d", code)
	}
	if !r.gone() || !r.exists(hcOffPending) {
		t.Fatalf("gone %v, marker %v", r.gone(), r.exists(hcOffPending))
	}
}

// disable_marker_written_and_removed (Y-round): from before step 1 to
// after step 6, for a local disable, an off order and the loop's finish.
func TestHostCareDisableMarkerWrittenAndRemoved(t *testing.T) {
	check := func(r *hcRig, name string) func(string) {
		return func(sub string) {
			if sub != "disable" {
				return
			}
			fi, err := os.Lstat(r.p(hcDisabling))
			if err != nil || !fi.Mode().IsRegular() || fi.Mode().Perm() != 0o600 || fi.Size() != 0 {
				t.Errorf("%s: the marker at step 2: %v %v", name, fi, err)
			}
		}
	}
	// A local disable.
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.hook = check(r, "local") })
	r.disable()
	if r.exists(hcDisabling) || r.hc.ran("disable") != 1 {
		t.Fatal("local: the marker stayed")
	}
	// An off order.
	r = newHCRig(t)
	r.on()
	r.offOrder("0123456789abcdef")
	r.hc.set(func(h *fakeHC) { h.hook = check(r, "off order") })
	r.round()
	if r.exists(hcDisabling) || r.hc.ran("disable") != 1 {
		t.Fatal("off order: the marker stayed")
	}
	// The loop's finish (on minus the binary: incomplete).
	r = newHCRig(t)
	r.on()
	os.Remove(r.p(HostCareBinary))
	r.hc.set(func(h *fakeHC) { h.hook = check(r, "finish") })
	r.round()
	if r.exists(hcDisabling) || r.hc.ran("disable") != 1 {
		t.Fatal("finish: the marker stayed")
	}
	// Step 4's branch: the marker is there while the leftovers go.
	r = newHCRig(t)
	os.MkdirAll(r.p(HostCareDir), 0o700)
	r.a.cfg.HostCare.Mountinfo = r.mountinfo
	os.WriteFile(r.mountinfo, []byte("22 1 8:1 / "+r.p(HostCareDir)+" rw - ext4 /dev/sda1 rw\n"), 0o600)
	r.disable()
	if !r.exists(hcDisabling) || r.state() != HostCareIncomplete {
		t.Fatal("a stopped procedure lost its marker")
	}
}

// local_disable_without_state_json (Y-round, contract 60c76bd).
func TestHostCareLocalDisableWithoutStateJSON(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.granted()
	os.Remove(r.p(stateFile))
	if code, out := r.disable(); code != 0 || !r.gone() {
		t.Fatalf("disable: %d %q", code, out)
	}
	if r.nodeadm.paths() != nil || r.exists(hcOffPending) {
		t.Fatalf("calls %v, marker %v", r.nodeadm.paths(), r.exists(hcOffPending))
	}
	for _, missing := range []string{hcConfig, HostCareBinary} {
		r := newHCRig(t)
		r.on()
		os.Remove(r.p(missing))
		os.Remove(r.p(stateFile))
		before := r.snapshot()
		code, _ := r.disable()
		if code != 1 || r.snapshot() != before || r.exists(hcDisabling) || r.hc.subs() != nil || r.nodeadm.paths() != nil {
			t.Fatalf("%s missing: %d", missing, code)
		}
	}
}

// R48 m2: the procedure checks the hostcare unit before step 0, for every
// caller (the local disable, an off order, the loop's finish of an
// incomplete node). A unit still running is 6 and an unreadable unit
// state is 1, with nothing changed: no marker, no download (the binary is
// missing, so step 1 would fetch it), no removal, no hostcare call.
func TestHostCareDisableBusyUnitChangesNothing(t *testing.T) {
	for _, c := range []struct {
		unit string
		code int
	}{{"active", 6}, {"deactivating", 6}, {"weird", 1}} {
		// The local disable.
		r := newHCRig(t)
		r.on()
		os.Remove(r.p(HostCareBinary))
		r.hc.set(func(h *fakeHC) { h.unitState = c.unit })
		before := r.snapshot()
		code, out := r.disable()
		if code != c.code || r.snapshot() != before || r.exists(hcDisabling) || r.hc.subs() != nil || r.nodeadm.paths() != nil {
			t.Fatalf("%s: disable %d %q, calls %v %v", c.unit, code, out, r.hc.subs(), r.nodeadm.paths())
		}
		// R58: the local disable waits DisableWait for the unit first.
		if c.code == 6 && !strings.Contains(out, "a host-care run is still going (portcullis-nodeagent-hostcare.service)") {
			t.Fatalf("%s: %q", c.unit, out)
		}
		// The loop's finish of the incomplete node (the binary is missing).
		r.round()
		if r.snapshot() != before || r.exists(hcDisabling) || r.hc.subs() != nil || r.nodeadm.paths() != nil {
			t.Fatalf("%s: the loop's finish changed something: %v %v", c.unit, r.hc.subs(), r.nodeadm.paths())
		}
		// An off order on an on node: only the GET.
		r = newHCRig(t)
		r.on()
		r.offOrder("0123456789abcdef")
		r.hc.set(func(h *fakeHC) { h.unitState = c.unit })
		before = r.snapshot()
		r.round()
		if r.snapshot() != before || r.exists(hcDisabling) || r.hc.subs() != nil || !slices.Equal(r.nodeadm.paths(), []string{"GET /v1/hostcare"}) {
			t.Fatalf("%s: the off order changed something: %v %v", c.unit, r.hc.subs(), r.nodeadm.paths())
		}
	}
}
