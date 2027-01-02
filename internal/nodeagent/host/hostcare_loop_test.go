package host

import (
	"context"
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
)

// The host-care loop and the post-boot check. Each test names the brief's
// test it is.

func (r *hcRig) settingsDoc() string {
	b, err := hostcare.EncodeSettings(hostcare.Settings{V: 1, Seq: 3, Mode: "A",
		Window: hostcare.Window{Days: []string{"sat", "sun"}, Start: "02:00", Minutes: 180}, GraceDays: 7,
		Updates: "security", WrittenAt: r.clk.Now(), Actor: "admin"})
	if err != nil {
		r.t.Fatal(err)
	}
	return string(b)
}

func (r *hcRig) requestDoc(id string) string {
	b, err := hostcare.EncodeRequest(hostcare.Request{V: 1, ID: id, Kind: "reboot_now", At: r.clk.Now(), Actor: "admin"})
	if err != nil {
		r.t.Fatal(err)
	}
	return string(b)
}

// ranRecently marks the last run as just now (no run due).
func (r *hcRig) ranRecently() {
	r.a.hc.mu.Lock()
	r.a.hc.lastRun = r.clk.Now()
	r.a.hc.mu.Unlock()
}

func (r *hcRig) ops() hostcare.RunningOps {
	r.t.Helper()
	o, err := hostcare.DecodeRunningOps([]byte(r.read(HostCareDir+"/"+hcRunningOpsFile)), r.clk.Now())
	if err != nil {
		r.t.Fatalf("running-ops: %v", err)
	}
	return o
}

func (r *hcRig) maintenance() hostcare.MaintenanceFile {
	r.t.Helper()
	m, err := hostcare.DecodeMaintenanceFile([]byte(r.read(HostCareDir+"/"+hcMaintenanceFile)), r.clk.Now())
	if err != nil {
		r.t.Fatalf("maintenance.json: %v", err)
	}
	return m
}

// writes_files_when_on.
func TestHostCareWritesFilesWhenOn(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.nodeadm.set(func(f *hcNodeadm) { f.settings, f.request = r.settingsDoc(), r.requestDoc("00000000000000a1") })
	r.round()
	if got := r.read(HostCareDir + "/" + hcSettingsFile); got != r.settingsDoc() {
		t.Fatalf("settings %q", got)
	}
	if got := r.read(HostCareDir + "/" + hcRequestFile); got != r.requestDoc("00000000000000a1") {
		t.Fatalf("request %q", got)
	}
	for _, f := range []string{hcSettingsFile, hcRequestFile, hcRunningOpsFile} {
		if m := modeOf(t, r.p(HostCareDir+"/"+f)).Perm(); m != 0o600 {
			t.Fatalf("%s mode %v", f, m)
		}
	}
	r.ops()
	if r.hc.ran("run") != 1 || r.nodeadm.count("POST /v1/hostcare/status") != 1 {
		t.Fatalf("hostcare %v, nodeadm %v", r.hc.subs(), r.nodeadm.paths())
	}
	// Only signed calls to the node routes.
	r.nodeadm.mu.Lock()
	for _, c := range r.nodeadm.calls {
		if strings.HasPrefix(c.path, "/node/v1/") && !c.signed {
			t.Errorf("unsigned %s %s", c.method, c.path)
		}
	}
	r.nodeadm.mu.Unlock()
	// A new request runs hostcare at once; the same one again doesn't.
	r.clk.add(5 * time.Minute)
	r.round()
	if r.hc.ran("run") != 1 {
		t.Fatalf("the same request ran again: %v", r.hc.subs())
	}
	r.nodeadm.set(func(f *hcNodeadm) { f.request = r.requestDoc("00000000000000a2") })
	r.round()
	if r.hc.ran("run") != 2 {
		t.Fatalf("a new request didn't run: %v", r.hc.subs())
	}
}

// relays_documents_unchanged (§21.18 rule 6): the settings and the
// request nodeadm sent, with a crit nodeagent knows and keys it doesn't,
// are written byte for byte; settings whose crit names a key it doesn't
// know aren't written (the previous file stays).
func TestHostCareRelaysDocumentsUnchanged(t *testing.T) {
	r := newHCRig(t)
	r.on()
	at := r.clk.Now().UTC().Format(time.RFC3339)
	set := `{"v":1,"seq":3,"mode":"A","window":{"days":["sat","sun"],"start":"02:00","minutes":180,"tz":"Europe/Rome"},"grace_days":7,` +
		`"updates":"security","written_at":"` + at + `","actor":"admin","crit":["window.start","mode"],"x_new":{"a":[1,null]}}`
	req := `{"v":1,"id":"00000000000000b1","kind":"reboot_now","at":"` + at + `","actor":"admin","crit":["kind"],"x_why":"kept"}`
	r.nodeadm.set(func(f *hcNodeadm) { f.settings, f.request = set, req })
	r.round()
	if got := r.read(HostCareDir + "/" + hcSettingsFile); got != set {
		t.Fatalf("settings\n got %s\nwant %s", got, set)
	}
	if got := r.read(HostCareDir + "/" + hcRequestFile); got != req {
		t.Fatalf("request\n got %s\nwant %s", got, req)
	}
	bad := strings.Replace(strings.Replace(set, `["window.start","mode"]`, `["window.tz"]`, 1), `"seq":3`, `"seq":4`, 1)
	r.nodeadm.set(func(f *hcNodeadm) { f.settings = bad })
	r.clk.add(5 * time.Minute)
	r.round()
	if got := r.read(HostCareDir + "/" + hcSettingsFile); got != set {
		t.Fatalf("settings with an unknown crit were written: %s", got)
	}
}

// off_dir_missing_runs_nothing_writes_nothing (U3).
func TestHostCareOffDirMissingRunsNothingWritesNothing(t *testing.T) {
	r := newHCRig(t)
	before := r.snapshot()
	r.round()
	r.round()
	if r.nodeadm.paths() != nil || r.hc.subs() != nil || r.snapshot() != before {
		t.Fatalf("an off node: %v %v", r.nodeadm.paths(), r.hc.subs())
	}
}

// busy_false_writes_empty_ops.
func TestHostCareBusyFalseWritesEmptyOps(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.round()
	if o := r.ops(); len(o.Ops) != 0 || !o.WrittenAt.Equal(r.clk.Now()) {
		t.Fatalf("ops %+v", o)
	}
	if got := r.read(HostCareDir + "/" + hcRunningOpsFile); !strings.Contains(got, `"ops":[]`) {
		t.Fatalf("ops %q", got)
	}
}

// busy_true_writes_cluster_busy_op (U4).
func TestHostCareBusyTrueWritesClusterBusyOp(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.nodeadm.set(func(f *hcNodeadm) { f.busy = true })
	r.round()
	o := r.ops()
	want := []hostcare.Op{{OpID: "0000000000000000", Op: "cluster_busy", Key: "_nodeadm", StartedAt: r.clk.Now()}}
	if !slices.Equal(o.Ops, want) {
		t.Fatalf("ops %+v", o.Ops)
	}
}

// nodeadm_unreachable_leaves_ops_file.
func TestHostCareNodeadmUnreachableLeavesOpsFile(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.round()
	before := r.read(HostCareDir + "/" + hcRunningOpsFile)
	r.clk.add(5 * time.Minute)
	r.nodeadm.set(func(f *hcNodeadm) { f.down = true })
	r.round()
	if got := r.read(HostCareDir + "/" + hcRunningOpsFile); got != before {
		t.Fatalf("ops rewritten while nodeadm is down: %q", got)
	}
}

// off_order_runs_disable_once: the procedure, then the window ended right
// after step 6; the directory with off-seen, the config and the binary
// gone; later polls make no GET.
func TestHostCareOffOrderRunsDisableOnce(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.granted()
	r.offOrder("0123456789abcdef")
	r.round()
	if r.hc.ran("disable") != 1 || !r.gone() || r.state() != HostCareOff {
		t.Fatalf("hostcare %v, state %q", r.hc.subs(), r.state())
	}
	if got := r.nodeadm.paths(); !slices.Equal(got, []string{"GET /v1/hostcare", "POST /v1/hostcare/maintenance"}) {
		t.Fatalf("calls %v", got)
	}
	r.nodeadm.reset()
	r.round()
	r.round()
	if r.nodeadm.paths() != nil || r.hc.ran("disable") != 1 {
		t.Fatalf("later polls: %v", r.nodeadm.paths())
	}
}

// off_order_no_prior_branch_counts_done (U-round): P gone by the time the
// order runs, S left → the warning branch completes step 6 → done, off,
// no retry.
func TestHostCareOffOrderNoPriorBranchCountsDone(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.offOrder("0123456789abcdef")
	r.nodeadm.set(func(f *hcNodeadm) {
		f.hook = func(path string) {
			if path == "/node/v1/hostcare" {
				os.Remove(r.p(hcPrior))
			}
		}
	})
	r.round()
	if r.state() != HostCareOff || r.hc.ran("disable") != 0 || !strings.Contains(r.log.String(), "prior.json") {
		t.Fatalf("state %q, hostcare %v", r.state(), r.hc.subs())
	}
	r.nodeadm.reset()
	r.round()
	if r.nodeadm.paths() != nil {
		t.Fatalf("retried: %v", r.nodeadm.paths())
	}
}

// off_order_while_off_noop (T-round), and the later enable records it.
func TestHostCareOffOrderWhileOffNoop(t *testing.T) {
	r := newHCRig(t)
	r.offOrder("0123456789abcdef")
	before := r.snapshot()
	r.round()
	if r.nodeadm.paths() != nil || r.snapshot() != before {
		t.Fatalf("an off node: %v", r.nodeadm.paths())
	}
	if code, _ := r.enable(EnableOptions{}); code != 0 || r.a.readOffSeen() != "0123456789abcdef" {
		t.Fatalf("enable: %d %q", code, r.a.readOffSeen())
	}
	r.round()
	if r.hc.ran("disable") != 0 || r.state() != HostCareOn {
		t.Fatalf("undone: %v", r.hc.subs())
	}
}

// reenable_after_off_order_not_undone (contract 34a2cf4).
func TestHostCareReenableAfterOffOrderNotUndone(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.offOrder("0123456789abcdef")
	r.round()
	if r.state() != HostCareOff || r.exists(HostCareDir) {
		t.Fatalf("the order: %q", r.state())
	}
	if code, _ := r.enable(EnableOptions{}); code != 0 || r.a.readOffSeen() != "0123456789abcdef" {
		t.Fatalf("enable: %d", code)
	}
	for i := 0; i < 3; i++ {
		r.clk.add(5 * time.Minute)
		r.round()
	}
	if r.hc.ran("disable") != 1 || r.state() != HostCareOn {
		t.Fatalf("undone: %v %q", r.hc.subs(), r.state())
	}
}

// loop_hostcare_busy_skips_status_post.
func TestHostCareLoopHostcareBusySkipsStatusPost(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.setCodes("run", 6)
	r.round()
	if r.hc.ran("run") != 1 || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("hostcare %v, nodeadm %v", r.hc.subs(), r.nodeadm.paths())
	}
	r.round() // retried
	if r.hc.ran("run") != 2 || r.nodeadm.count("POST /v1/hostcare/status") != 1 {
		t.Fatalf("the retry: %v %v", r.hc.subs(), r.nodeadm.paths())
	}
}

// off_order_sends_no_notice.
func TestHostCareOffOrderSendsNoNotice(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.offOrder("0123456789abcdef")
	r.round()
	if r.nodeadm.count("POST /v1/hostcare/off") != 0 || r.exists(hcOffPending) || r.state() != HostCareOff {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
}

// off_order_failed_not_recorded_retried.
func TestHostCareOffOrderFailedNotRecordedRetried(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.offOrder("0123456789abcdef")
	r.hc.setCodes("disable", 1)
	r.round()
	if !r.exists(HostCareDir) || r.exists(HostCareDir+"/"+hcOffSeenName) || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("the failed order: %v", r.nodeadm.paths())
	}
	if r.state() != HostCareIncomplete {
		t.Fatalf("state %q", r.state())
	}
	r.round()
	if r.exists(HostCareDir) || r.hc.ran("disable") != 2 || r.state() != HostCareOff {
		t.Fatalf("the retry: %v %q", r.hc.subs(), r.state())
	}
}

// off_order_removes_binary_and_ends_window (P2 / P5); a procedure stopped
// before step 6 sends no {"on": false}.
func TestHostCareOffOrderRemovesBinaryAndEndsWindow(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.granted()
	r.offOrder("0123456789abcdef")
	r.round()
	if r.exists(HostCareBinary) || !slices.Equal(r.nodeadm.bodies("POST /v1/hostcare/maintenance"), []string{`{"on":false}`}) {
		t.Fatalf("binary %v, calls %v", r.exists(HostCareBinary), r.nodeadm.paths())
	}
	r = newHCRig(t)
	r.on()
	r.granted()
	r.offOrder("0123456789abcdef")
	r.hc.setCodes("disable", 1)
	r.round()
	if r.nodeadm.count("POST /v1/hostcare/maintenance") != 0 {
		t.Fatalf("a stopped procedure ended the window: %v", r.nodeadm.paths())
	}
}

// wanted_reposts_on_every_poll (P2).
func TestHostCareWantedRepostsOnEveryPoll(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.maint = "wanted" })
	for i := 0; i < 3; i++ {
		r.round()
		r.clk.add(5 * time.Minute)
	}
	if b := r.nodeadm.bodies("POST /v1/hostcare/maintenance"); !slices.Equal(b, []string{`{"on":true}`, `{"on":true}`, `{"on":true}`}) {
		t.Fatalf("on posts %q", b)
	}
	r.clk.add(-5 * time.Minute)
	if m := r.maintenance(); m.State != "granted" || m.Until == nil || !m.Until.Equal(time.Date(2099, 1, 1, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("maintenance %+v", m)
	}
	// One run for the round, one at once after the grant; the same window
	// again only refreshes the file.
	if r.hc.ran("run") != 2 {
		t.Fatalf("runs %v", r.hc.subs())
	}
}

// admin_end_makes_maintenance_refused (P2).
func TestHostCareAdminEndMakesMaintenanceRefused(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.maint = "granted" })
	r.round()
	if r.maintenance().State != "granted" {
		t.Fatal("no grant")
	}
	r.nodeadm.set(func(f *hcNodeadm) {
		f.maintOn = func() (int, string) {
			return 409, `{"error":"n2 asked for a window too often: rate limited","kind":"rate_limited"}`
		}
	})
	r.clk.add(5 * time.Minute)
	runs := r.hc.ran("run")
	r.round()
	m := r.maintenance()
	if m.State != "refused" || m.Why == nil || *m.Why != "n2 asked for a window too often: rate limited" || m.Until != nil {
		t.Fatalf("maintenance %+v", m)
	}
	if r.hc.ran("run") != runs+1 {
		t.Fatalf("no run after the change: %v", r.hc.subs())
	}
}

// R18 M5: a refusal whose file can't be written removes maintenance.json:
// what was there never outlives nodeadm's refusal. The write is made to
// fail by turning maintenance.json into an empty directory while nodeadm
// answers (the rename onto it fails; the removal takes it).
func TestHostCareRefusedWriteFailsRemovesGrant(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.maint = "granted" })
	r.round()
	if r.maintenance().State != "granted" {
		t.Fatal("no grant")
	}
	mf := r.p(HostCareDir + "/" + hcMaintenanceFile)
	r.nodeadm.set(func(f *hcNodeadm) {
		f.maintOn = func() (int, string) { return 409, `{"error":"refused","kind":"rate_limited"}` }
		f.hook = func(path string) {
			if path == "/node/v1/hostcare/maintenance" {
				os.Remove(mf)
				os.Mkdir(mf, 0o700)
			}
		}
	})
	r.clk.add(5 * time.Minute)
	r.round()
	if r.exists(HostCareDir + "/" + hcMaintenanceFile) {
		t.Fatalf("maintenance.json left: %s", r.read(HostCareDir+"/"+hcMaintenanceFile))
	}
	if !strings.Contains(r.log.String(), "maintenance.json isn't written") {
		t.Fatalf("log %q", r.log.String())
	}
}

// refused_writes_refused_file: outside_window and rate_limited, strict
// §21.7 (until null, the text in why, no kind key).
func TestHostCareRefusedWritesRefusedFile(t *testing.T) {
	for _, kind := range []string{"outside_window", "rate_limited", "last_server"} {
		r := newHCRig(t)
		r.on()
		r.hc.set(func(h *fakeHC) { h.maint = "wanted" })
		text := "refused because " + kind
		r.nodeadm.set(func(f *hcNodeadm) {
			f.maintOn = func() (int, string) { return 409, `{"error":"` + text + `","kind":"` + kind + `"}` }
		})
		r.round()
		raw := r.read(HostCareDir + "/" + hcMaintenanceFile)
		m := r.maintenance()
		if m.State != "refused" || m.Until != nil || m.Why == nil || *m.Why != text || strings.Contains(raw, "kind") {
			t.Fatalf("%s: %s", kind, raw)
		}
		var keys map[string]json.RawMessage
		json.Unmarshal([]byte(raw), &keys)
		if len(keys) != 6 {
			t.Fatalf("%s: keys %v", kind, keys)
		}
	}
}

// maintenance_file_refreshed_each_poll_while_granted (R49): while
// hostcare holds its window it re-asks every poll, and each 200 rewrites
// the file with a fresh at; once it no longer asks, nothing rewrites it
// (no grant from memory: hostcare's freshness rule ages it out).
func TestHostCareMaintenanceFileRefreshedEachPollWhileGranted(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.maint = "wanted" })
	r.round()
	first := r.maintenance().At
	r.hc.set(func(h *fakeHC) { h.maint = "granted" })
	r.writeStatus(r.hc.status())
	for i := 0; i < 3; i++ {
		r.clk.add(5 * time.Minute)
		r.ranRecently()
		r.round()
		if m := r.maintenance(); m.State != "granted" || !m.At.Equal(r.clk.Now()) || !m.At.After(first) {
			t.Fatalf("poll %d: %+v", i, m)
		}
	}
	if n := r.nodeadm.count("POST /v1/hostcare/maintenance"); n != 4 {
		t.Fatalf("on posts %d", n)
	}
	last := r.read(HostCareDir + "/" + hcMaintenanceFile)
	r.hc.set(func(h *fakeHC) { h.maint = "none" })
	r.writeStatus(r.hc.status())
	r.clk.add(5 * time.Minute)
	r.ranRecently()
	r.round()
	if got := r.read(HostCareDir + "/" + hcMaintenanceFile); got != last || r.nodeadm.count("POST /v1/hostcare/maintenance") != 4 {
		t.Fatalf("rewritten without a 200: %s", got)
	}
}

// holdGrant runs a round that gets nodeadm's grant and returns what the
// service holds (the CLI runs in its own process: the test restores it).
func (r *hcRig) holdGrant() *hcHeld {
	r.t.Helper()
	r.hc.set(func(h *fakeHC) { h.maint = "wanted" })
	r.writeStatus(r.hc.status()) // wanted, whether a run is due or not
	r.round()
	r.a.hc.mu.Lock()
	g := r.a.hc.grant
	r.a.hc.mu.Unlock()
	if g == nil || r.maintenance().State != "granted" {
		r.t.Fatal("no grant held")
	}
	// hostcare no longer asks: only memory could write granted again.
	r.hc.set(func(h *fakeHC) { h.maint = "none" })
	r.writeStatus(r.hc.status())
	return g
}

// restoreGrant puts the service's memory back after a CLI call in the
// same test process (a separate process never touches it).
func (r *hcRig) restoreGrant(g *hcHeld) {
	r.a.hc.mu.Lock()
	r.a.hc.grant, r.a.hc.maint = g, "granted"
	r.a.hc.mu.Unlock()
}

// R46/R49: a grant held by the service never survives a separate-process
// disable and enable between two polls. The re-enabled node starts with
// no maintenance.json, and a round whose on POST fails (an error answer
// or no answer) writes no granted, whatever the service's memory holds.
func TestHostCareReenableWritesNoGrantedFromMemory(t *testing.T) {
	for _, fail := range []string{"503", "unreachable"} {
		r := newHCRig(t)
		r.on()
		g := r.holdGrant()
		if code, out := r.disable(); code != 0 {
			t.Fatalf("%s: disable: %d %q", fail, code, out)
		}
		if code, out := r.enable(EnableOptions{}); code != 0 {
			t.Fatalf("%s: enable: %d %q", fail, code, out)
		}
		if r.exists(HostCareDir + "/" + hcMaintenanceFile) {
			t.Fatalf("%s: the re-enabled node has a maintenance.json", fail)
		}
		r.restoreGrant(g) // the service process never saw the CLI's calls
		r.hc.set(func(h *fakeHC) { h.maint = "wanted" })
		r.writeStatus(r.hc.status())
		r.nodeadm.reset()
		r.nodeadm.set(func(f *hcNodeadm) {
			if fail == "503" {
				f.maintOn = func() (int, string) { return 503, `{"error":"nodeadm is busy","kind":"unavailable"}` }
			} else {
				f.down = true
			}
		})
		r.clk.add(5 * time.Minute)
		r.ranRecently()
		r.round()
		if r.nodeadm.count("POST /v1/hostcare/maintenance") != 1 {
			t.Fatalf("%s: calls %v", fail, r.nodeadm.paths())
		}
		if r.exists(HostCareDir + "/" + hcMaintenanceFile) {
			t.Fatalf("%s: maintenance.json written from memory: %s", fail, r.read(HostCareDir+"/"+hcMaintenanceFile))
		}
	}
}

// R49: granted comes only from this round's 200, with that answer's
// until and solo; a later failed POST leaves the file as it was (its at
// ages, so hostcare's freshness rule postpones).
func TestHostCareGrantedOnlyFromThisRounds200(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.maint = "wanted" })
	r.nodeadm.set(func(f *hcNodeadm) {
		f.maintOn = func() (int, string) { return 200, `{"until":"2098-05-06T07:08:09Z","solo":true}` }
	})
	r.round()
	m := r.maintenance()
	if m.State != "granted" || m.Until == nil || !m.Until.Equal(time.Date(2098, 5, 6, 7, 8, 9, 0, time.UTC)) || !m.Solo || !m.At.Equal(r.clk.Now()) {
		t.Fatalf("maintenance %+v", m)
	}
	before := r.read(HostCareDir + "/" + hcMaintenanceFile)
	r.nodeadm.set(func(f *hcNodeadm) {
		f.maintOn = func() (int, string) { return 500, `{"error":"boom","kind":"internal"}` }
	})
	r.clk.add(5 * time.Minute)
	r.ranRecently()
	r.round()
	if got := r.read(HostCareDir + "/" + hcMaintenanceFile); got != before {
		t.Fatalf("a failed POST rewrote the file: %s", got)
	}
}

// R46: a round that reads anything but on forgets the grant, so a
// disable seen between two polls never leaves one for a later enable;
// an incomplete round forgets it too.
func TestHostCareNotOnRoundForgetsGrant(t *testing.T) {
	r := newHCRig(t)
	r.on()
	g := r.holdGrant()
	if code, out := r.disable(); code != 0 {
		t.Fatalf("disable: %d %q", code, out)
	}
	r.restoreGrant(g)
	r.round() // off
	r.a.hc.mu.Lock()
	held, maint := r.a.hc.grant, r.a.hc.maint
	r.a.hc.mu.Unlock()
	if held != nil || maint != "" {
		t.Fatalf("the off round kept %+v %q", held, maint)
	}
	if code, out := r.enable(EnableOptions{}); code != 0 {
		t.Fatalf("enable: %d %q", code, out)
	}
	r.clk.add(5 * time.Minute)
	r.ranRecently()
	r.round()
	if r.exists(HostCareDir + "/" + hcMaintenanceFile) {
		t.Fatalf("maintenance.json written from memory: %s", r.read(HostCareDir+"/"+hcMaintenanceFile))
	}
	// An incomplete round forgets it too.
	g = r.holdGrant()
	r.write(hcDisabling, "", 0o600)
	r.hc.setCodes("disable", 1) // the finish stops: the node stays incomplete
	r.round()
	r.a.hc.mu.Lock()
	held = r.a.hc.grant
	r.a.hc.mu.Unlock()
	if held != nil {
		t.Fatalf("the incomplete round kept %+v", held)
	}
}

// R48 m6: a round whose GET failed posts no status, even after a run.
func TestHostCareGetFailedPostsNoStatus(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.nodeadm.set(func(f *hcNodeadm) { f.down = true })
	r.hc.set(func(h *fakeHC) { h.maint = "wanted" })
	r.round()
	if r.hc.ran("run") != 1 || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("hostcare %v, nodeadm %v", r.hc.subs(), r.nodeadm.paths())
	}
}

// R48 m7 (U3): an off node's round creates no lock file; with a pending
// notice it sends only the notice.
func TestHostCareOffRoundCreatesNoLockFile(t *testing.T) {
	r := newHCRig(t)
	r.round()
	if r.exists(hcLockFile) || r.exists("/run") {
		t.Fatal("an off round made the lock file")
	}
	r.write(hcOffPending, "", 0o600)
	r.round()
	if r.exists(hcLockFile) || !slices.Equal(r.nodeadm.paths(), []string{"POST /v1/hostcare/off"}) || r.exists(hcOffPending) {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
}

// R48 m8: status.json is read bounded, as a regular file and never
// through a symlink: anything else is no status (nothing posted).
func TestHostCareStatusReadNoSymlink(t *testing.T) {
	r := newHCRig(t)
	r.on()
	sf := r.p(HostCareDir + "/" + hcStatusFile)
	real := r.p("/elsewhere-status.json")
	if err := os.Rename(sf, real); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, sf); err != nil {
		t.Fatal(err)
	}
	r.ranRecently()
	r.round()
	if r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("a symlinked status was posted: %v", r.nodeadm.paths())
	}
	os.Remove(sf)
	big := strings.Repeat(" ", hostcare.MaxStatus+1)
	r.write(HostCareDir+"/"+hcStatusFile, big, 0o600)
	r.clk.add(time.Minute)
	r.round()
	if r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("an oversized status was posted: %v", r.nodeadm.paths())
	}
}

// wanted_requests_window_then_runs.
func TestHostCareWantedRequestsWindowThenRuns(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.maint = "wanted" })
	r.round()
	got := r.nodeadm.paths()
	want := []string{"GET /v1/hostcare", "POST /v1/hostcare/status", "POST /v1/hostcare/maintenance", "POST /v1/hostcare/status"}
	if !slices.Equal(got, want) || !slices.Equal(r.hc.subs(), []string{"run", "run"}) {
		t.Fatalf("calls %v, hostcare %v", got, r.hc.subs())
	}
	if m := r.maintenance(); m.State != "granted" {
		t.Fatalf("maintenance %+v", m)
	}
}

// loop_sends_pending_notice_before_status (Z-round).
func TestHostCareLoopSendsPendingNoticeBeforeStatus(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.write(hcOffPending, "", 0o600)
	r.nodeadm.set(func(f *hcNodeadm) { f.offCodes = []int{500} })
	r.round()
	got := r.nodeadm.paths()
	if len(got) < 3 || got[0] != "POST /v1/hostcare/off" || got[1] != "GET /v1/hostcare" || !slices.Contains(got, "POST /v1/hostcare/status") {
		t.Fatalf("calls %v", got)
	}
	// A round with no run still sends it first.
	r.nodeadm.reset()
	r.ranRecently()
	r.clk.add(time.Minute)
	r.round()
	if got := r.nodeadm.paths(); len(got) == 0 || got[0] != "POST /v1/hostcare/off" || r.exists(hcOffPending) {
		t.Fatalf("no-run round: %v, marker %v", got, r.exists(hcOffPending))
	}
	r.nodeadm.reset()
	r.round()
	if r.nodeadm.count("POST /v1/hostcare/off") != 0 {
		t.Fatalf("sent again after the 204: %v", r.nodeadm.paths())
	}
	// An incomplete round with the marker resends it before the procedure.
	r = newHCRig(t)
	r.on()
	os.Remove(r.p(HostCareBinary))
	r.write(hcOffPending, "", 0o600)
	var noticeFirst bool
	r.hc.set(func(h *fakeHC) {
		h.hook = func(sub string) { noticeFirst = r.nodeadm.count("POST /v1/hostcare/off") == 1 }
	})
	r.round()
	if !noticeFirst || r.state() != HostCareOff {
		t.Fatalf("incomplete: %v %q", r.nodeadm.paths(), r.state())
	}
}

// crash_mid_disable_joined_node_finished (Y-round).
func TestHostCareCrashMidDisableJoinedNodeFinished(t *testing.T) {
	r := newHCRig(t)
	r.write(hcDisabling, "", 0o600)
	if r.state() != HostCareIncomplete {
		t.Fatalf("state %q", r.state())
	}
	r.round()
	if r.exists(hcDisabling) || r.state() != HostCareOff || r.nodeadm.count("POST /v1/hostcare/off") != 1 {
		t.Fatalf("calls %v, state %q", r.nodeadm.paths(), r.state())
	}
}

// loop_never_enables (V-round).
func TestHostCareLoopNeverEnables(t *testing.T) {
	r := newHCRig(t)
	os.MkdirAll(r.p(HostCareDir), 0o700)
	r.a.cfg.HostCare.Mountinfo = r.mountinfo
	// Keep it incomplete round after round: a mount under the dir.
	os.WriteFile(r.mountinfo, []byte("22 1 8:1 / "+r.p(HostCareDir)+" rw - ext4 /dev/sda1 rw\n"), 0o600)
	for i := 0; i < 3; i++ {
		r.round()
	}
	if r.hc.ran("enable") != 0 {
		t.Fatalf("the loop enabled: %v", r.hc.subs())
	}
	os.WriteFile(r.mountinfo, nil, 0o600)
	r.round()
	if r.hc.ran("enable") != 0 || r.state() != HostCareOff {
		t.Fatalf("hostcare %v, state %q", r.hc.subs(), r.state())
	}
}

// loop_never_writes_config (W-round): an on node whose config was
// removed by hand reads incomplete; the round finishes the off (step 1
// rewrites the config only for hostcare disable, step 6 removes it) and
// leaves no config.
func TestHostCareLoopNeverWritesConfig(t *testing.T) {
	r := newHCRig(t)
	r.on()
	os.Remove(r.p(hcConfig))
	r.round()
	if r.exists(hcConfig) || r.state() != HostCareOff || r.hc.ran("run") != 0 || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("config %v, state %q, hostcare %v", r.exists(hcConfig), r.state(), r.hc.subs())
	}
}

// nodeagent_keeps_existing_config: rounds never rewrite the config.
func TestHostCareNodeagentKeepsExistingConfig(t *testing.T) {
	r := newHCRig(t)
	r.setAdopted(true)
	r.on()
	before := r.read(hcConfig)
	fi0 := modeOf(t, r.p(hcConfig))
	st0, _ := os.Stat(r.p(hcConfig))
	for i := 0; i < 3; i++ {
		r.round()
		r.clk.add(time.Hour)
	}
	st1, _ := os.Stat(r.p(hcConfig))
	if r.read(hcConfig) != before || modeOf(t, r.p(hcConfig)) != fi0 || !st1.ModTime().Equal(st0.ModTime()) || !os.SameFile(st0, st1) {
		t.Fatal("the config was rewritten")
	}
}

// loop_finishes_dir_gone_leftovers (V-round).
func TestHostCareLoopFinishesDirGoneLeftovers(t *testing.T) {
	for _, down := range []bool{false, true} {
		r := newHCRig(t)
		os.MkdirAll(r.p(hcStateDir), 0o700)
		r.write(hcConfig, string(r.config(false)), 0o644)
		r.write(HostCareBinary, "bin", 0o755)
		r.nodeadm.set(func(f *hcNodeadm) { f.down = down })
		r.round()
		if r.state() != HostCareOff || !r.gone() {
			t.Fatalf("down %v: state %q", down, r.state())
		}
		// R16: the window's end first, always.
		if got := r.nodeadm.paths(); !slices.Equal(got, []string{"POST /v1/hostcare/maintenance", "POST /v1/hostcare/off"}) {
			t.Fatalf("down %v: calls %v", down, got)
		}
		if r.exists(hcOffPending) != down {
			t.Fatalf("down %v: marker %v", down, r.exists(hcOffPending))
		}
	}
}

// loop_finishes_crashed_enable (V-round).
func TestHostCareLoopFinishesCrashedEnable(t *testing.T) {
	r := newHCRig(t)
	os.MkdirAll(r.p(HostCareDir), 0o700)
	os.MkdirAll(r.p(hcStateDir), 0o700)
	r.write(hcConfig, string(r.config(false)), 0o644)
	r.write(HostCareBinary, "bin", 0o755)
	r.a.hc.mu.Lock()
	r.a.hc.grant = &hcHeld{until: r.clk.Now().Add(time.Hour)}
	r.a.hc.mu.Unlock()
	r.round()
	if !r.gone() || r.hc.subs() != nil || r.nodeadm.count("POST /v1/hostcare/status") != 0 {
		t.Fatalf("hostcare %v, calls %v", r.hc.subs(), r.nodeadm.paths())
	}
	if got := r.nodeadm.paths(); !slices.Equal(got, []string{"POST /v1/hostcare/maintenance", "POST /v1/hostcare/off"}) {
		t.Fatalf("calls %v", got)
	}
}

// loop_incomplete_procedure_stops_retries.
func TestHostCareLoopIncompleteProcedureStopsRetries(t *testing.T) {
	r := newHCRig(t)
	os.MkdirAll(r.p(HostCareDir+"/m"), 0o700)
	r.write(hcConfig, string(r.config(false)), 0o644)
	os.WriteFile(r.mountinfo, []byte("99 1 0:50 / "+r.p(HostCareDir+"/m")+" rw - tmpfs tmpfs rw\n"), 0o600)
	r.round()
	if r.nodeadm.paths() != nil || r.state() != HostCareIncomplete || !r.exists(hcConfig) {
		t.Fatalf("calls %v, state %q", r.nodeadm.paths(), r.state())
	}
	r.round()
	if r.state() != HostCareIncomplete {
		t.Fatal("not retried")
	}
	os.WriteFile(r.mountinfo, nil, 0o600)
	r.round()
	if r.state() != HostCareOff || r.nodeadm.count("POST /v1/hostcare/off") != 1 {
		t.Fatalf("the last try: %q %v", r.state(), r.nodeadm.paths())
	}
}

// status_reposted_every_10min.
func TestHostCareStatusRepostedEvery10min(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.ranRecently()
	posts := func() int { return r.nodeadm.count("POST /v1/hostcare/status") }
	r.round() // never posted: due
	if posts() != 1 {
		t.Fatalf("t0: %d", posts())
	}
	r.clk.add(5 * time.Minute)
	r.round()
	if posts() != 1 {
		t.Fatalf("t5: %d", posts())
	}
	r.clk.add(5 * time.Minute)
	r.round()
	if posts() != 2 || r.hc.ran("run") != 0 {
		t.Fatalf("t10: %d, runs %v", posts(), r.hc.subs())
	}
}

// status_409_hostcare_off_not_retried: logged once, not posted again
// until the next GET.
func TestHostCareStatus409HostcareOffNotRetried(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.maint = "wanted" }) // a round that would post twice
	r.nodeadm.set(func(f *hcNodeadm) { f.statusCode, f.statusKind = 409, "hostcare_off" })
	r.round()
	if n := r.nodeadm.count("POST /v1/hostcare/status"); n != 1 {
		t.Fatalf("posts %d: %v", n, r.nodeadm.paths())
	}
	if n := strings.Count(r.log.String(), "hasn't read yet"); n != 1 {
		t.Fatalf("logged %d times", n)
	}
	// The next round's GET: posted again (the order it waits for comes
	// there).
	r.clk.add(10 * time.Minute)
	r.round()
	if n := r.nodeadm.count("POST /v1/hostcare/status"); n != 2 {
		t.Fatalf("after the next GET: %d", n)
	}
}

// post_boot_healthy_ends_window.
func TestHostCarePostBootHealthyEndsWindow(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.lastResult = "pending" })
	r.a.PostBoot(context.Background())
	if !slices.Equal(r.hc.subs(), []string{"status --json", "post-boot --health ok", "status --json"}) {
		t.Fatalf("hostcare %v", r.hc.subs())
	}
	if b := r.nodeadm.bodies("POST /v1/hostcare/maintenance"); !slices.Equal(b, []string{`{"on":false}`}) {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
	// R18 M3: post-boot exits 0 but the status doesn't say this reboot
	// was healthy (still pending, or unhealthy): the window stays.
	for _, res := range []string{"pending", "unhealthy"} {
		r = newHCRig(t)
		r.on()
		r.hc.set(func(h *fakeHC) { h.lastResult, h.postBootResult = "pending", res })
		r.a.PostBoot(context.Background())
		if r.hc.ran("post-boot --health ok") != 1 || r.nodeadm.count("POST /v1/hostcare/maintenance") != 0 {
			t.Fatalf("%s: %v %v", res, r.hc.subs(), r.nodeadm.paths())
		}
		if !strings.Contains(r.log.String(), "didn't record this reboot as healthy") {
			t.Fatalf("%s: log %q", res, r.log.String())
		}
	}
	// Healthy, but another reboot's (reboot.last.at moved): the window stays.
	r = newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) {
		h.lastResult = "pending"
		h.hook = func(sub string) {
			if sub == "post-boot --health ok" {
				h.mu.Lock()
				h.lastAtShift = -time.Hour
				h.mu.Unlock()
			}
		}
	})
	r.a.PostBoot(context.Background())
	if r.hc.ran("post-boot --health ok") != 1 || r.nodeadm.count("POST /v1/hostcare/maintenance") != 0 {
		t.Fatalf("another reboot: %v %v", r.hc.subs(), r.nodeadm.paths())
	}
	// No reboot marker: nothing.
	r = newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.lastResult = "healthy" })
	r.a.PostBoot(context.Background())
	if !slices.Equal(r.hc.subs(), []string{"status --json"}) || r.nodeadm.paths() != nil {
		t.Fatalf("no marker: %v %v", r.hc.subs(), r.nodeadm.paths())
	}
	// Off: nothing at all.
	r = newHCRig(t)
	r.a.PostBoot(context.Background())
	if r.hc.subs() != nil || r.nodeadm.paths() != nil {
		t.Fatal("PostBoot on an off node")
	}
}

// unhealthy_keeps_window_until_maintmax (no off call).
func TestHostCareUnhealthyKeepsWindowUntilMaintmax(t *testing.T) {
	r := newHCRig(t)
	r.on()
	r.hc.set(func(h *fakeHC) { h.lastResult = "pending" })
	r.nodeadm.set(func(f *hcNodeadm) { f.ready = false })
	r.a.PostBoot(context.Background())
	if !slices.Equal(r.hc.subs(), []string{"status --json", "post-boot --health unhealthy"}) {
		t.Fatalf("hostcare %v", r.hc.subs())
	}
	if r.nodeadm.count("POST /v1/hostcare/maintenance") != 0 || r.nodeadm.count("GET /v1/hostcare") < 2 {
		t.Fatalf("calls %v", r.nodeadm.paths())
	}
}
