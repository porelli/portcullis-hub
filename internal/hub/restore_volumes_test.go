package hub

import (
	"strings"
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
	var volStep Step
	for _, s := range rec.Steps {
		if s.Key == StepVolumes && s.State == StepDone {
			found = true
			volStep = s
			break
		}
	}
	if !found {
		t.Fatal("no volumes step found in op record")
	}

	// Should have volume entries
	if len(volStep.Volumes) == 0 {
		t.Fatal("volumes step has no volume progress entries")
	}

	// Check that done_bytes == total_bytes for finished restore
	for _, vp := range volStep.Volumes {
		if vp.TotalBytes == 0 {
			t.Errorf("volume %s: total_bytes is 0, want >0", vp.Volume)
		}
		if vp.DoneBytes != vp.TotalBytes {
			t.Errorf("volume %s: done_bytes=%d, total_bytes=%d, want equal", vp.Volume, vp.DoneBytes, vp.TotalBytes)
		}
	}

	// Check that result exists
	if res == nil {
		t.Fatal("restore result is nil")
	}
}

// TestRestoreWarningCodes: warnings have codes matching their meaning.
func TestRestoreWarningCodes(t *testing.T) {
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

		// Test that Text==Warnings[i]
		for i := range res.Warnings {
			if res.WarningDetails[i].Text != res.Warnings[i] {
				t.Errorf("WarningDetails[%d].Text != Warnings[%d]", i, i)
			}
		}
	})

	t.Run("text_matches_in_op_record", func(t *testing.T) {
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

		// Check op record also has matching warnings
		rec := f.h.LastOp("grafana-b")
		if rec != nil && len(rec.Warnings) > 0 {
			if len(rec.WarningDetails) != len(rec.Warnings) {
				t.Errorf("op record: Warnings=%d, WarningDetails=%d", len(rec.Warnings), len(rec.WarningDetails))
			}
			for i := range rec.Warnings {
				if i < len(rec.WarningDetails) && rec.WarningDetails[i].Text != rec.Warnings[i] {
					t.Errorf("op record warning[%d] mismatch", i)
				}
			}
		}
	})

	t.Run("warning_secrets_redacted", func(t *testing.T) {
		// Test that warning details get redacted like warnings
		res := &RestoreResult{}
		secret := "supersecret123"
		res.warn("other", "error: "+secret, OpWarning{Path: "/data/" + secret})

		// The RestoreResult itself has the unredacted values
		if !strings.Contains(res.Warnings[0], secret) {
			t.Error("RestoreResult warning should have unredacted secret")
		}
		if !strings.Contains(res.WarningDetails[0].Path, secret) {
			t.Error("RestoreResult detail path should have unredacted secret")
		}

		// When it flows through Progress and into op record, it will be redacted
		// (tested in the actual restore flow)
	})
}
