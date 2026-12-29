package hub

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/uiroute"
)

// The doctor's op notes: a finding whose instance, shared folder or
// domain has an operation running carries op_in_progress; its severity,
// token and everything else stay as they are.

func TestDoctorOpNotesMapping(t *testing.T) {
	storage := &uiroute.Link{Route: "/settings/", Params: map[string]string{"section": "storage"}, Label: "Open"}
	network := &uiroute.Link{Route: "/settings/", Params: map[string]string{"section": "network"}, Label: "Open"}
	running := []LiveOp{
		{Key: "nextcloud", Instance: "nextcloud", Name: "Nextcloud", Op: OpUpdate, OpID: "op-nc", TargetLabel: "Nextcloud"},
		{Key: "immich", Instance: "immich", Name: "Immich", Op: OpBackup, OpID: "op-im", TargetLabel: "Immich"},
		{Key: opKeyFolder("media"), Op: OpFolderAssign, OpID: "op-media", TargetLabel: "shared folder Family media", Open: storage},
		{Key: opKeyDomain("example.org"), Op: OpDNSApply, OpID: "op-dns", TargetLabel: "domain example.org", Open: network},
		{Key: opKeyDoctor, Op: OpDoctorScan, OpID: "op-scan", TargetLabel: "the doctor\u2019s scan"},
	}
	findings := []doctor.Finding{
		{FP: "a", Severity: doctor.Problem, Instances: []string{"nextcloud"}, Token: "tok-a"},
		{FP: "b", Severity: doctor.Warning, Instances: []string{"gitea"}},
		// The first listed instance with an op is named, the rest counted.
		{FP: "c", Severity: doctor.Problem, Instances: []string{"gitea", "immich", "nextcloud"}},
		{FP: "d", Severity: doctor.Warning, Folders: []string{"media"}},
		{FP: "e", Severity: doctor.Info, Domains: []string{"Example.ORG."}},
		{FP: "f", Severity: doctor.Info},
		// A config finding with a folder: its instances first, then its folders.
		{FP: "g", Severity: doctor.Warning, Instances: []string{"immich"}, Folders: []string{"media"}},
		{FP: "h", Severity: doctor.Warning, Instances: []string{"immich", "nextcloud"}, Folders: []string{"photos"}},
		// A disk-scan finding never matches its apps; its folder's op adds Rescan.
		{FP: "i", Severity: doctor.Problem, Instances: []string{"immich"}, Paths: []string{"/srv/x"}, FromScan: true},
		{FP: "j", Severity: doctor.Problem, Instances: []string{"immich"}, Folders: []string{"media"}, FromScan: true},
		// Instances before domains, both counted.
		{FP: "k", Severity: doctor.Warning, Instances: []string{"nextcloud"}, Domains: []string{"example.org"}},
	}
	got := opNotes(findings, running)
	nc := doctor.OpInProgress{ID: "op-nc", Kind: OpUpdate, Key: "nextcloud", Instance: "nextcloud", Target: "Nextcloud"}
	im := doctor.OpInProgress{ID: "op-im", Kind: OpBackup, Key: "immich", Instance: "immich", Target: "Immich"}
	media := doctor.OpInProgress{ID: "op-media", Kind: OpFolderAssign, Key: "_folder.media", Target: "shared folder Family media", Open: storage}
	dns := doctor.OpInProgress{ID: "op-dns", Kind: OpDNSApply, Key: "_domain.example.org", Target: "domain example.org", Open: network}
	with := func(o doctor.OpInProgress, others int, rescan bool) *doctor.OpInProgress {
		o.Others, o.Rescan = others, rescan
		return &o
	}
	want := []*doctor.OpInProgress{
		with(nc, 0, false),
		nil,
		with(im, 1, false),
		with(media, 0, false),
		with(dns, 0, false),
		nil,
		with(im, 1, false),
		with(im, 1, false),
		nil,
		with(media, 0, true),
		with(nc, 1, false),
	}
	if len(got) != len(want) {
		t.Fatalf("opNotes gave %d notes for %d findings", len(got), len(findings))
	}
	for i := range want {
		if !reflect.DeepEqual(got[i], want[i]) {
			t.Errorf("finding %s: note %+v, want %+v", findings[i].FP, got[i], want[i])
		}
	}
	// Nothing running: no notes.
	for i, n := range opNotes(findings, nil) {
		if n != nil {
			t.Errorf("finding %s: note %+v with nothing running", findings[i].FP, n)
		}
	}
}

func TestDoctorOpNotesKeepFinding(t *testing.T) {
	f, _, _ := doctorFixture(t)
	enableQuiet(f, "jellyfin")
	h := f.h
	start := time.Date(2026, 12, 28, 9, 0, 0, 0, time.UTC)
	h.opsMu.Lock()
	h.ops["jellyfin"] = OpRecord{Op: OpUpdate, OpID: "op-up", Running: true, At: start}
	h.ops[opKeyUsage] = OpRecord{Op: OpUsageMeasure, OpID: "op-usage", Running: true, At: start}
	h.ops[tmID] = OpRecord{Op: OpBackup, OpID: "op-old", OK: true, At: start} // ended: no note, not counted
	h.opsMu.Unlock()

	r := doctor.Report{Findings: []doctor.Finding{
		{FP: "x", Kind: "k", Severity: doctor.Problem, Title: "jellyfin is unhealthy.", Instances: []string{"jellyfin"}, Token: "tok-x"},
		{FP: "y", Kind: "k", Severity: doctor.Warning, Title: "tm", Instances: []string{tmID}, Token: "tok-y"},
	}, Counts: map[doctor.Severity]int{doctor.Problem: 1, doctor.Warning: 1}}
	before := cloneReport(t, r)
	h.noteRunningOps(&r)

	if r.OpsRunning != 2 {
		t.Errorf("ops_running = %d, want 2 (the update and the storage measure)", r.OpsRunning)
	}
	n := r.Findings[0].OpInProgress
	if n == nil || n.ID != "op-up" || n.Kind != OpUpdate || n.Key != "jellyfin" || n.Instance != "jellyfin" || n.Target == "" || n.Open != nil {
		t.Fatalf("jellyfin's note = %+v, want the running update's (op-up, its progress panel)", n)
	}
	if r.Findings[1].OpInProgress != nil {
		t.Errorf("%s's ended backup gave a note: %+v", tmID, r.Findings[1].OpInProgress)
	}
	// Only the note changed: severity, token, counts are as they were.
	r.Findings[0].OpInProgress, r.OpsRunning = nil, 0
	if !reflect.DeepEqual(r, before) {
		t.Errorf("the notes changed the report beyond op_in_progress / ops_running:\n got %+v\nwant %+v", r, before)
	}
}

// Review #151 item 1: shared folder Media is used by immich and jellyfin;
// immich's backup says nothing about Media's ownership finding, and a
// real assign on Media is what its note names.
func TestDoctorOpNotesFolderFinding(t *testing.T) {
	media := doctor.Finding{FP: "m", Kind: doctor.KindFolderOwner, Severity: doctor.Warning, Title: "Media drifted.",
		Instances: []string{"immich", "jellyfin"}, Folders: []string{"media"}, FromScan: true}
	backup := LiveOp{Key: "immich", Instance: "immich", Name: "Immich", Op: OpBackup, OpID: "op-im", TargetLabel: "Immich"}
	if n := opNotes([]doctor.Finding{media}, []LiveOp{backup})[0]; n != nil {
		t.Errorf("immich's backup noted Media's finding: %+v", n)
	}
	assign := LiveOp{Key: opKeyFolder("media"), Op: OpFolderAssign, OpID: "op-as", TargetLabel: "shared folder Media"}
	n := opNotes([]doctor.Finding{media}, []LiveOp{backup, assign})[0]
	if n == nil || n.ID != "op-as" || n.Kind != OpFolderAssign || !n.Rescan || n.Others != 0 {
		t.Errorf("Media's note = %+v, want the assign (op-as) with rescan and no others", n)
	}
}

// Re-review of #151 item 1: a config finding about one instance that also
// names a folder (gid_collision, primary_gid_conflict, folder_changed, …)
// is noted for that instance's own op.
func TestDoctorOpNotesInstanceFindingWithFolder(t *testing.T) {
	gid := doctor.Finding{FP: "g", Kind: "gid_collision", Severity: doctor.Problem, Title: "nextcloud holds Media's gid.",
		Instances: []string{"nextcloud"}, Folders: []string{"media"}}
	update := LiveOp{Key: "nextcloud", Instance: "nextcloud", Name: "Nextcloud", Op: OpUpdate, OpID: "op-nc", TargetLabel: "Nextcloud"}
	n := opNotes([]doctor.Finding{gid}, []LiveOp{update})[0]
	if n == nil || n.ID != "op-nc" || n.Kind != OpUpdate || n.Instance != "nextcloud" || n.Rescan || n.Others != 0 {
		t.Errorf("gid_collision's note = %+v, want nextcloud's update (op-nc)", n)
	}
}

// A failed op lookup leaves the report exactly as it was.
func TestDoctorOpNotesFailSafe(t *testing.T) {
	f, _, _ := doctorFixture(t)
	old := doctorRunningOps
	t.Cleanup(func() { doctorRunningOps = old })
	doctorRunningOps = func(*Hub) []LiveOp { panic("op lookup broke") }
	r := doctor.Report{Findings: []doctor.Finding{
		{FP: "x", Kind: "k", Severity: doctor.Problem, Title: "t", Instances: []string{"jellyfin"}, Token: "tok"},
	}, Counts: map[doctor.Severity]int{doctor.Problem: 1}}
	before := cloneReport(t, r)
	f.h.noteRunningOps(&r)
	if !reflect.DeepEqual(r, before) {
		t.Errorf("a failed lookup changed the report:\n got %+v\nwant %+v", r, before)
	}
}

// Doctor() carries the notes: a running op on an instance with a finding.
func TestDoctorReportCarriesOpNotes(t *testing.T) {
	f, _, _ := doctorFixture(t)
	enableQuiet(f, "jellyfin")
	h := f.h
	r, err := h.Doctor(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if r.OpsRunning != 0 {
		t.Errorf("ops_running = %d with nothing running", r.OpsRunning)
	}
	for _, x := range r.Findings {
		if x.OpInProgress != nil {
			t.Errorf("finding %s has a note with nothing running: %+v", x.FP, x.OpInProgress)
		}
	}
	h.opsMu.Lock()
	h.ops[opKeyDoctor] = OpRecord{Op: OpDoctorScan, OpID: "op-scan", Running: true, At: time.Now().UTC()}
	h.opsMu.Unlock()
	r, err = h.Doctor(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if r.OpsRunning != 1 {
		t.Errorf("ops_running = %d, want 1 (the scan)", r.OpsRunning)
	}
	b, err := json.Marshal(r)
	if err != nil {
		t.Fatal(err)
	}
	var wire map[string]any
	if err := json.Unmarshal(b, &wire); err != nil {
		t.Fatal(err)
	}
	if wire["ops_running"] != float64(1) {
		t.Errorf("JSON ops_running = %v, want 1", wire["ops_running"])
	}
}

func cloneReport(t *testing.T, r doctor.Report) doctor.Report {
	t.Helper()
	b, err := json.Marshal(r)
	if err != nil {
		t.Fatal(err)
	}
	var out doctor.Report
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatal(err)
	}
	// Inputs is never in JSON: carry it over.
	for i := range out.Findings {
		out.Findings[i].Inputs = r.Findings[i].Inputs
	}
	return out
}
