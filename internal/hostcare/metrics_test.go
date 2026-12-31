package hostcare

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// goldenStatus is the named status vector, decoded.
func goldenStatus(t *testing.T, name string) *Status {
	t.Helper()
	for _, c := range loadVectors(t, "status") {
		if c.Name == name {
			s, err := DecodeStatus(caseBytes(t, c))
			if err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			return &s
		}
	}
	t.Fatalf("no status vector %q", name)
	return nil
}

func readGolden(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "contract", name))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// The golden statuses (§21.10): the full primary status, and the same with
// settings source none.
const (
	goldenFullName = "full: primary, every nullable field set but maintenance"
	goldenNoneName = "settings source none (never any valid settings)"
)

// TestRenderMetricsGolden: the full status renders exactly
// metrics_golden.prom without a server label (FR7).
func TestRenderMetricsGolden(t *testing.T) {
	got := RenderMetrics(goldenStatus(t, goldenFullName), "")
	if want := readGolden(t, "metrics_golden.prom"); !bytes.Equal(got, want) {
		t.Errorf("rendering differs from metrics_golden.prom:\n got:\n%s\nwant:\n%s", got, want)
	}
}

// TestRenderMetricsGoldenNone: source none renders exactly
// metrics_golden_none.prom (FR7).
func TestRenderMetricsGoldenNone(t *testing.T) {
	got := RenderMetrics(goldenStatus(t, goldenNoneName), "")
	if want := readGolden(t, "metrics_golden_none.prom"); !bytes.Equal(got, want) {
		t.Errorf("rendering differs from metrics_golden_none.prom:\n got:\n%s\nwant:\n%s", got, want)
	}
}

// TestRenderMetricsServerLabel: with a server, every sample gains
// server="<id>" in label-name order and nothing else changes (§21.10).
func TestRenderMetricsServerLabel(t *testing.T) {
	got := string(RenderMetrics(goldenStatus(t, goldenFullName), "w1"))
	for _, want := range []string{
		`portcullis_host_info{carrier="primary",os="debian 12",server="w1",version="0.1.0"} 1`,
		`portcullis_host_status_timestamp_seconds{server="w1"} 1776675612`,
		`portcullis_host_updates_pending{kind="held",server="w1"} 2`,
		`portcullis_host_check_severity{check="boot_space",server="w1"} 0`,
		`portcullis_host_kernel_error_last_timestamp_seconds{category="fs_readonly",server="w1",severity="critical"} 1776567730`,
	} {
		if !strings.Contains(got, want+"\n") {
			t.Errorf("missing %s in:\n%s", want, got)
		}
	}
	stripped := strings.NewReplacer(`{server="w1"}`, "", `,server="w1"`, "").Replace(got)
	if want := string(readGolden(t, "metrics_golden.prom")); stripped != want {
		t.Errorf("with the server label removed it differs from the golden:\n%s", stripped)
	}
}

// TestRenderMetricsNil: no status, no families.
func TestRenderMetricsNil(t *testing.T) {
	if b := RenderMetrics(nil, ""); len(b) != 0 {
		t.Errorf("nil status rendered %q", b)
	}
}

// TestRenderMetricsEscapesLabels: label values are escaped per the text
// format (a reader-valid value can't break a line).
func TestRenderMetricsEscapesLabels(t *testing.T) {
	if got := escapeLabel("a\"b\\c\nd"); got != `a\"b\\c\nd` {
		t.Errorf("escape = %s", got)
	}
}
