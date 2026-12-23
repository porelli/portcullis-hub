package hub

import (
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
)

// TestBackupStepVolumes: mid-copy, step volume:<key> has one volumes entry
// (the engine volume, done_bytes > 0, total_bytes = the storage cache's
// alloc_bytes, 0 for an unmeasured volume) and its detail is still
// "<n> MB copied"; percent stays absent.
func TestBackupStepVolumes(t *testing.T) {
	f, _, _ := grafanaB(t)
	const data, cache = "portcullis_grafana-b-grafana-data", "portcullis_grafana-b-cache"
	putFiles(f, data, fakeFile{Name: "big", Mode: 0640, UID: 472, Body: strings.Repeat("x", 64<<10)})
	f.engine.addVolume(cache, "portcullis-grafana-b", "cache", 0, fakeFile{Name: "c", Mode: 0644, Body: strings.Repeat("y", 16<<10)})
	// Only the data volume is measured.
	alloc := int64(300 << 20)
	f.h.usage.storeMu.Lock()
	f.h.storageLoadLocked().Entries["volume:"+data] = storageEntry{Kind: "volume", Target: data, AllocBytes: &alloc}
	f.h.usage.storeMu.Unlock()
	// Every throttled write is due: the record on disk is current.
	clk := &testClock{t: time.Date(2026, 12, 23, 10, 0, 0, 0, time.UTC)}
	f.h.progressNow = func() time.Time { clk.add(time.Second); return clk.now() }

	var mu sync.Mutex
	seen := map[string]Step{} // volume → its step as written mid-copy
	reads := map[string]int{}
	f.engine.vol().copyFromRead = func(vol string) {
		mu.Lock()
		defer mu.Unlock()
		reads[vol]++
		if reads[vol] < 2 {
			return // nothing counted before the first read
		}
		key := StepVolumePrefix + strings.TrimPrefix(vol, "portcullis_grafana-b-")
		if s := stepOf(opFile(t, f.h, "grafana-b"), key); s.State == StepRunning && len(s.Volumes) > 0 {
			seen[vol] = s
		}
	}
	if _, err := f.h.BackupInstance("grafana-b", directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	for vol, total := range map[string]int64{data: alloc, cache: 0} {
		s, ok := seen[vol]
		if !ok {
			t.Fatalf("%s: no running step with volumes seen mid-copy (reads %d)", vol, reads[vol])
		}
		if len(s.Volumes) != 1 {
			t.Fatalf("%s: volumes = %+v", vol, s.Volumes)
		}
		v := s.Volumes[0]
		if v.Volume != vol || v.DoneBytes <= 0 || v.TotalBytes != total {
			t.Errorf("%s: entry = %+v, want done > 0, total %d", vol, v, total)
		}
		if s.Detail != mib(v.DoneBytes)+" copied" {
			t.Errorf("%s: detail %q, want %q", vol, s.Detail, mib(v.DoneBytes)+" copied")
		}
		if s.Percent != nil {
			t.Errorf("%s: percent %d, want none", vol, *s.Percent)
		}
	}
	// The final record keeps the last entry, the step done.
	s := stepOf(*f.h.LastOp("grafana-b"), StepVolumePrefix+"grafana-data")
	if s.State != StepDone || len(s.Volumes) != 1 || s.Volumes[0].TotalBytes != alloc || s.Volumes[0].DoneBytes <= 0 || s.Percent != nil {
		t.Errorf("final step = %+v", s)
	}
}
