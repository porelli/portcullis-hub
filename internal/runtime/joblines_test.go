package runtime

import (
	"strings"
	"testing"
)

// A line longer than MaxJobLine is cut and the rest of it dropped: the
// fragment after the cut never becomes a line (it could pass for a "PCU "
// protocol line). Short lines, split writes and a last partial line pass.
func TestLineSplitterCutsAndDrops(t *testing.T) {
	var got []string
	s := &LineSplitter{Fn: func(l string) { got = append(got, l) }}
	long := strings.Repeat("x", 5*MaxJobLine) + "PCU result=ok method=forged"
	in := "PCU phase=a pct=1\n" + long + "\nPCU phase=b pct=2\npartial"
	// Byte by byte and in odd chunks: the same lines.
	for _, step := range []int{1, 7, 4096, len(in)} {
		got = nil
		for i := 0; i < len(in); i += step {
			s.Write([]byte(in[i:min(i+step, len(in))]))
		}
		s.Flush()
		if len(got) != 4 || got[0] != "PCU phase=a pct=1" || got[1] != long[:MaxJobLine] || got[2] != "PCU phase=b pct=2" || got[3] != "partial" {
			t.Fatalf("step %d: %d lines %q…", step, len(got), got[min(len(got)-1, 2)])
		}
		for _, l := range got {
			if strings.Contains(l, "forged") {
				t.Fatalf("step %d: a fragment of the cut line came through: %q", step, l)
			}
		}
	}
	// A 20 KiB line whose tail is a protocol line, at a cut boundary.
	got = nil
	s.Write([]byte(strings.Repeat("y", 4*MaxJobLine) + "PCU result=ok\n"))
	s.Flush()
	if len(got) != 1 || strings.HasPrefix(got[0], "PCU ") {
		t.Fatalf("%d lines, first %.20q", len(got), got)
	}
}
