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
	b, err := os.ReadFile(filepath.Join("testdata", "contract", "metrics", "v1", name))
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

// TestRenderMetricsExactKeys: keys that differ from known ones only in
// case (REBOOT, CHECKS, Carrier, Updates after the real ones) are unknown
// keys: the full case's metrics, as hostcare and nodeadm render them.
func TestRenderMetricsExactKeys(t *testing.T) {
	got := RenderMetrics(goldenStatus(t, "compat: keys differing from known ones only in case are unknown keys (ignored)"), "")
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

// TestMetricsUnknownValues (§21.18): an informational value the Hub doesn't
// know keeps its raw label, and an unknown severity counts as a warning (2),
// never as ok.
func TestMetricsUnknownValues(t *testing.T) {
	s := goldenStatus(t, goldenFullName)
	s.Checks[1].Severity = "info"
	s.Checks = append(s.Checks, Check{ID: "raid", Severity: "ok", Text: "ok"})
	s.Kernel.Groups[0].Category, s.Kernel.Groups[0].Severity = "gpu_error", "fatal"
	if err := s.Validate(); err != nil {
		t.Fatalf("a status with unknown tokens: %v", err)
	}
	got := string(RenderMetrics(s, ""))
	for _, want := range []string{
		`portcullis_host_check_severity{check="disk_root"} 2` + "\n",
		`portcullis_host_check_severity{check="raid"} 0` + "\n",
		`category="gpu_error",severity="fatal"}`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("no %q in\n%s", want, got)
		}
	}
}
