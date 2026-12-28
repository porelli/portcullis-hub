package doctor

import "testing"

// The findings judged from the cached disk scans (FromScan) only change
// after the next scan; the Hub's op note says so.
func TestScanBasedChecks(t *testing.T) {
	for _, c := range []struct {
		check Check
		want  bool
	}{
		{folderOwnerCheck{}, true},
		{sharedPathDiskCheck{}, true},
		{filesystemCheck{}, true},
		{freeSpaceCheck{}, true},
		{noACLCheck{}, true},
		{skippedEntriesCheck{}, true},
		{scanFailedCheck{}, true},
		{engineCheck{kind: KindUnmappedOwner}, true},
		{engineCheck{kind: KindSELinuxLabelMissing}, true},
		// The live container check and the engine's own aren't scans.
		{runtimeGIDCheck{}, false},
		{engineCheck{kind: KindRuntimeMismatch}, false},
		{engineCheck{kind: KindLimitsNotEnforced}, false},
		{engineCheck{kind: KindUDPSourceRewritten}, false},
	} {
		if got := scanBased(c.check); got != c.want {
			t.Errorf("%T(%s): scanBased = %v, want %v", c.check, c.check.Kind(), got, c.want)
		}
	}
}

// Run keeps the more severe of two same-fp findings (the first on a tie)
// and marks it FromScan when either was.
func TestKeepFoldsFromScan(t *testing.T) {
	cfg := Finding{FP: "x", Severity: Warning, Title: "config"}
	disk := Finding{FP: "x", Severity: Problem, Title: "disk", FromScan: true}
	if got := keep(Finding{}, false, cfg); got.Title != "config" || got.FromScan {
		t.Errorf("first finding: %+v", got)
	}
	if got := keep(cfg, true, disk); got.Title != "disk" || !got.FromScan {
		t.Errorf("a more severe disk finding: %+v, want it kept with FromScan", got)
	}
	weak := disk
	weak.Severity = Info
	if got := keep(cfg, true, weak); got.Title != "config" || !got.FromScan {
		t.Errorf("a less severe disk finding: %+v, want the config one kept with FromScan", got)
	}
	if got := keep(cfg, true, Finding{FP: "x", Severity: Warning, Title: "tie"}); got.Title != "config" || got.FromScan {
		t.Errorf("a tie: %+v, want the first kept", got)
	}
}
