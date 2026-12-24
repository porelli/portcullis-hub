package directory

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// TestRecentMatching: entries newest first across many chunks (lines
// cut by a chunk boundary are joined), at most n, keep applied, nothing
// older than maxScan bytes, the line cut by the scan limit skipped; Recent
// is RecentMatching over its 256 KiB tail.
func TestRecentMatching(t *testing.T) {
	l := &AuditLog{Path: filepath.Join(t.TempDir(), "audit.jsonl")}
	if got, err := l.RecentMatching(10, AuditScan, nil); err != nil || len(got) != 0 || got == nil {
		t.Fatalf("missing file = %v %v", got, err)
	}
	const total = 6000 // ~1 MiB: four chunks
	pad := strings.Repeat("x", 120)
	for i := range total {
		g := "even"
		if i%2 == 1 {
			g = "odd"
		}
		if err := l.Append(AuditEntry{Actor: "root", Action: "group.rule", Target: fmt.Sprintf("%s:%d", g, i), Detail: pad, Result: "ok"}); err != nil {
			t.Fatal(err)
		}
	}
	all, err := l.RecentMatching(total+10, AuditScan, nil)
	if err != nil || len(all) != total {
		t.Fatalf("all = %d %v", len(all), err)
	}
	for i, e := range all {
		if want := total - 1 - i; !strings.HasSuffix(e.Target, fmt.Sprintf(":%d", want)) {
			t.Fatalf("entry %d = %s, want #%d", i, e.Target, want)
		}
	}
	odd, _ := l.RecentMatching(3, AuditScan, ForGroup("odd"))
	if len(odd) != 3 || odd[0].Target != fmt.Sprintf("odd:%d", total-1) || odd[2].Target != fmt.Sprintf("odd:%d", total-5) {
		t.Errorf("odd = %+v", odd)
	}
	// Beyond Recent's 256 KiB: the oldest entry, about 1 MiB back.
	if first, _ := l.RecentMatching(1, AuditScan, func(e AuditEntry) bool { return e.Target == "even:0" }); len(first) != 1 {
		t.Errorf("even:0 not found within %d bytes", AuditScan)
	}
	// The scan limit: only whole lines of the last maxScan bytes.
	st, _ := os.Stat(l.Path)
	line := st.Size() / total
	limited, _ := l.RecentMatching(total, 10*line+line/2, nil)
	if len(limited) != 10 {
		t.Errorf("limited = %d entries, want 10", len(limited))
	}
	// RecentMatchingScan: whole only when the scan reached the file's start.
	if _, whole, err := l.RecentMatchingScan(total+10, AuditScan, nil); err != nil || !whole {
		t.Errorf("full scan whole = %v, %v", whole, err)
	}
	if _, whole, _ := l.RecentMatchingScan(total, 10*line+line/2, nil); whole {
		t.Error("a scan cut by maxScan read as whole")
	}
	if _, whole, _ := l.RecentMatchingScan(5, AuditScan, nil); whole {
		t.Error("a scan cut by n read as whole")
	}
	if _, whole, _ := (&AuditLog{Path: filepath.Join(t.TempDir(), "none")}).RecentMatchingScan(5, AuditScan, nil); !whole {
		t.Error("a missing file read as cut")
	}
	recent, _ := l.Recent(total)
	if want := int(auditTail / line); len(recent) < want-10 || len(recent) > want {
		t.Errorf("Recent = %d entries, want about %d", len(recent), want)
	}
}

// TestRecentMatchingBefore (GET /api/audit's paging): pages of n end
// where the last one's next said, with no gap or duplicate, across chunk
// boundaries; next -1 once the scan reached the file's start; keep
// applied; maxScan bounds each page (the line its limit cuts is the next
// page's); n 0 pins the end (next = the file's size).
func TestRecentMatchingBefore(t *testing.T) {
	l := &AuditLog{Path: filepath.Join(t.TempDir(), "audit.jsonl")}
	if got, next, err := l.RecentMatchingBefore(10, AuditScan, -1, nil); err != nil || len(got) != 0 || got == nil || next != -1 {
		t.Fatalf("missing file = %v %d %v", got, next, err)
	}
	const total = 250
	pad := strings.Repeat("x", 2000) // ~500 KiB: the pages cross chunk boundaries
	for i := range total {
		if err := l.Append(AuditEntry{Actor: "root", Action: "group.rule", Target: fmt.Sprintf("g:%d", i), Detail: pad, Result: "ok"}); err != nil {
			t.Fatal(err)
		}
	}
	// pages follows next from the file's end until -1: the targets' numbers.
	pages := func(n int, maxScan int64, keep func(AuditEntry) bool) (sizes []int, seen []int) {
		t.Helper()
		end := int64(-1)
		for range total + 2 {
			got, next, err := l.RecentMatchingBefore(n, maxScan, end, keep)
			if err != nil {
				t.Fatal(err)
			}
			sizes = append(sizes, len(got))
			for _, e := range got {
				var k int
				fmt.Sscanf(e.Target, "g:%d", &k)
				seen = append(seen, k)
			}
			if next == -1 {
				return sizes, seen
			}
			if next < 0 || (end >= 0 && next >= end) {
				t.Fatalf("next = %d after end %d", next, end)
			}
			end = next
		}
		t.Fatal("paging never reached the file's start")
		return nil, nil
	}
	wantDown := func(seen []int, step int) {
		t.Helper()
		if len(seen) != total/step {
			t.Fatalf("seen %d entries, want %d", len(seen), total/step)
		}
		for i, k := range seen {
			if k != total-1-i*step {
				t.Fatalf("entry %d = #%d (a gap or a duplicate)", i, k)
			}
		}
	}
	sizes, seen := pages(100, AuditScan, nil)
	if !slices.Equal(sizes, []int{100, 100, 50}) {
		t.Errorf("pages = %v, want [100 100 50]", sizes)
	}
	wantDown(seen, 1)
	// Every 10th entry (#9, #19, …): pages of 10, still reaching -1.
	tenth := func(e AuditEntry) bool { return strings.HasSuffix(e.Target, "9") }
	sizes, seen = pages(10, AuditScan, tenth)
	if !slices.Equal(sizes, []int{10, 10, 5}) {
		t.Errorf("every 10th: pages = %v, want [10 10 5]", sizes)
	}
	wantDown(seen, 10)
	// maxScan bounds each page: about 10 lines a page, every entry once.
	st, _ := os.Stat(l.Path)
	line := st.Size() / total
	sizes, seen = pages(total, 10*line+line/2, nil)
	for i, n := range sizes[:len(sizes)-1] {
		if n < 10 || n > 11 {
			t.Errorf("page %d of a 10.5-line scan = %d entries", i, n)
		}
	}
	wantDown(seen, 1)
	// n 0 reads nothing: next is the end it was given (-1: the file's size).
	if got, next, _ := l.RecentMatchingBefore(0, AuditScan, -1, nil); len(got) != 0 || next != st.Size() {
		t.Errorf("n 0 = %d entries, next %d, want the size %d", len(got), next, st.Size())
	}
	if _, next, _ := l.RecentMatchingBefore(0, AuditScan, 5*line, nil); next != 5*line {
		t.Errorf("n 0 at %d: next %d", 5*line, next)
	}
	// An end past the file is its end; RecentMatchingScan is the -1 read.
	if got, _, _ := l.RecentMatchingBefore(1, AuditScan, st.Size()+1000, nil); len(got) != 1 || got[0].Target != fmt.Sprintf("g:%d", total-1) {
		t.Errorf("end past the file = %+v", got)
	}
	if _, whole, _ := l.RecentMatchingScan(total, AuditScan, nil); !whole {
		t.Error("RecentMatchingScan of every entry read as cut")
	}
	if _, whole, _ := l.RecentMatchingScan(total-1, AuditScan, nil); whole {
		t.Error("RecentMatchingScan cut by n (in the file's first chunk) read as whole")
	}
}

// TestAuditFilters: ForGroup is exact or "g:" prefixed; ForUser matches
// the target, the part after the last ':' or a user=<u> token, lowercased.
func TestAuditFilters(t *testing.T) {
	g := ForGroup("eng")
	for target, want := range map[string]bool{"eng": true, "eng:dave": true, "engineering": false, "Eng": false, "x:eng": false} {
		if g(AuditEntry{Target: target}) != want {
			t.Errorf("ForGroup(eng) %q = %v", target, !want)
		}
	}
	u := ForUser("Dave")
	for _, c := range []struct {
		target, detail string
		want           bool
	}{
		{"dave", "", true}, {"DAVE", "", true}, {"eng:dave", "", true}, {"a:b:dave", "", true},
		{"davey", "", false}, {"eng:davey", "", false},
		{"eng", "user=dave", true}, {"eng", "add user=Dave include=true", true}, {"eng", "user=davey", false},
		{"eng", "xuser=dave", false}, {"eng", "user=dave,x", false}, {"eng", "user=davey user=dave", true},
	} {
		if u(AuditEntry{Action: "group.exception", Target: c.target, Detail: c.detail}) != c.want {
			t.Errorf("ForUser(Dave) %q %q = %v", c.target, c.detail, !c.want)
		}
	}
	// A manual group's add / remove: target the group, detail the bare
	// username first (other actions don't match on a first field).
	for _, c := range []struct {
		action, detail string
		want           bool
	}{
		{"group.add_member", "dave", true}, {"group.add_member", "Dave", true}, {"group.remove_member", "dave expiry_dropped=true", true},
		{"group.remove_member", "dave; confirmation remove dave", true}, {"group.add_member", "davey", false},
		{"group.add_member", "", false}, {"group.delete", "dave", false}, {"group.rule", "dave", false},
	} {
		if u(AuditEntry{Action: c.action, Target: "ops", Detail: c.detail}) != c.want {
			t.Errorf("ForUser(Dave) %s %q = %v", c.action, c.detail, !c.want)
		}
	}
}
