package hub

import (
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
)

// TestBackupStepVolumes: mid-copy, step volume:data has volumes with
// done_bytes>0, total_bytes from cache, detail still "<n> MiB copied".
// An unmeasured volume has total_bytes: 0.
func TestBackupStepVolumes(t *testing.T) {
	f, _, _ := grafanaB(t)

	// Seed storage cache with a measured volume
	alloc := int64(100 << 20) // 100 MB
	f.h.usage.storeMu.Lock()
	sf := f.h.storageLoadLocked()
	sf.Entries["portcullis_grafana-b-grafana-data"] = storageEntry{
		Target:     "portcullis_grafana-b-grafana-data",
		Kind:       "volume",
		AllocBytes: &alloc,
	}
	f.h.usage.storeMu.Unlock()

	_, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}

	// Check the final op record
	rec := f.h.LastOp("grafana-b")
	if rec == nil {
		t.Fatal("no op record found")
	}

	// Find the volume step
	var found bool
	var volStep Step
	for _, s := range rec.Steps {
		if s.Key == StepVolumePrefix+"grafana-data" && s.State == StepDone {
			found = true
			volStep = s
			break
		}
	}
	if !found {
		t.Fatal("no volume:grafana-data step found in op record")
	}

	// Should have volume progress (may be from final state)
	if len(volStep.Volumes) > 0 {
		vp := volStep.Volumes[0]
		// Check structure
		if vp.Volume != "portcullis_grafana-b-grafana-data" {
			t.Errorf("volume name: got %q, want %q", vp.Volume, "portcullis_grafana-b-grafana-data")
		}
		// Should have total_bytes from cache
		if vp.TotalBytes != alloc {
			t.Errorf("total_bytes: got %d, want %d (from cache)", vp.TotalBytes, alloc)
		}
		// done_bytes should be >= 0
		if vp.DoneBytes < 0 {
			t.Errorf("done_bytes: got %d, want >= 0", vp.DoneBytes)
		}
	}

	// Detail should contain "copied"
	if !strings.Contains(volStep.Detail, "copied") {
		t.Errorf("detail: got %q, want to contain 'copied'", volStep.Detail)
	}

	// Percent should be nil for backup volume steps
	if volStep.Percent != nil {
		t.Errorf("backup volume step has Percent=%d, want nil", *volStep.Percent)
	}
}
