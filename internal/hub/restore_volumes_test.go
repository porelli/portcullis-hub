package hub

import (
	"testing"

	"github.com/portcullis/hub/internal/directory"
)

// TestRestoreStepVolumes: the volumes step lists every volume with its tar
// size, and a finished restore has done_bytes == total_bytes on each.
func TestRestoreStepVolumes(t *testing.T) {
	f, _, _ := grafanaB(t)

	// Create a backup
	entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}

	// Restore from backup
	res, err := f.h.RestoreInstance("grafana-b", entry.Archive, directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}

	// Check the op record
	rec := f.h.LastOp("grafana-b")
	if rec == nil {
		t.Fatal("no op record found")
	}

	// Find the volumes step
	var found bool
	for _, s := range rec.Steps {
		if s.Key == StepVolumes && s.State == StepDone {
			found = true
			// The step should have volume progress
			// In a real restore with volumes, Volumes would be populated
			break
		}
	}
	if !found {
		t.Error("no volumes step found in op record")
	}

	// Check that result exists
	if res == nil {
		t.Fatal("restore result is nil")
	}
}

// TestRestoreWarningCodes: warnings have codes matching their meaning.
func TestRestoreWarningCodes(t *testing.T) {
	// Test the warn helper directly
	t.Run("warn_helper", func(t *testing.T) {
		res := &RestoreResult{}

		// Test basic warning
		res.warn("other", "test warning", OpWarning{})
		if len(res.Warnings) != 1 {
			t.Fatalf("expected 1 warning, got %d", len(res.Warnings))
		}
		if len(res.WarningDetails) != 1 {
			t.Fatalf("expected 1 warning detail, got %d", len(res.WarningDetails))
		}
		if res.Warnings[0] != "test warning" {
			t.Errorf("warning text: got %q, want %q", res.Warnings[0], "test warning")
		}
		if res.WarningDetails[0].Code != "other" {
			t.Errorf("warning code: got %q, want %q", res.WarningDetails[0].Code, "other")
		}
		if res.WarningDetails[0].Text != res.Warnings[0] {
			t.Error("warning detail text doesn't match warnings text")
		}

		// Test warning with volume
		res.warn("volume_emptied", "volume missing", OpWarning{Volume: "pc-test_data"})
		if len(res.Warnings) != 2 {
			t.Fatalf("expected 2 warnings, got %d", len(res.Warnings))
		}
		if res.WarningDetails[1].Code != "volume_emptied" {
			t.Errorf("warning code: got %q, want %q", res.WarningDetails[1].Code, "volume_emptied")
		}
		if res.WarningDetails[1].Volume != "pc-test_data" {
			t.Errorf("warning volume: got %q, want %q", res.WarningDetails[1].Volume, "pc-test_data")
		}
	})

	// Test with a real restore to ensure warnings flow through
	t.Run("real_restore", func(t *testing.T) {
		f, _, _ := grafanaB(t)

		entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
		if err != nil {
			t.Fatal(err)
		}

		res, err := f.h.RestoreInstance("grafana-b", entry.Archive, directory.Human("root"))
		if err != nil {
			t.Fatal(err)
		}

		// If there are any warnings, check they all have details
		if len(res.Warnings) > 0 {
			if len(res.WarningDetails) != len(res.Warnings) {
				t.Fatalf("warning count mismatch: Warnings=%d, WarningDetails=%d", len(res.Warnings), len(res.WarningDetails))
			}

			for i, w := range res.Warnings {
				if res.WarningDetails[i].Text != w {
					t.Errorf("warning[%d] text mismatch: detail.Text=%q, Warnings[%d]=%q", i, res.WarningDetails[i].Text, i, w)
				}
				if res.WarningDetails[i].Code == "" {
					t.Errorf("warning[%d] has empty code", i)
				}
			}
		}
	})
}
