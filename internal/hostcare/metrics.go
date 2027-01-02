package hostcare

import (
	"bytes"
	"sort"
	"strconv"
	"strings"
	"time"
)

// metricFamily is one portcullis_host_* family (§21.10), in table order.
type metricFamily struct {
	name, help string
	samples    []metricSample
}

type metricSample struct {
	labels [][2]string // name, value
	value  int64
}

var severityValue = map[string]int64{"ok": 0, "note": 1, "warning": 2, "critical": 3}

func b2i(b bool) int64 {
	if b {
		return 1
	}
	return 0
}

// RenderMetrics renders §21.10's portcullis_host_* families from a decoded
// status, in the text exposition format. server "" leaves the server label
// out (the worker agent: wg's link fetch adds it); otherwise every sample
// gets server="<server>" in label-name order (nodeadm, plan 05). A nil
// status renders nothing: no stale or partial numbers. Without a server
// label the output of the vectors' full status is metrics_golden.prom byte
// for byte, and with settings source none metrics_golden_none.prom.
func RenderMetrics(s *Status, server string) []byte {
	if s == nil {
		return nil
	}
	one := func(v int64, labels ...[2]string) []metricSample {
		return []metricSample{{labels: labels, value: v}}
	}
	runOK := int64(0)
	for _, c := range s.Checks {
		if c.ID == "run" && c.Severity == "ok" {
			runOK = 1
		}
	}
	fams := []metricFamily{
		{"portcullis_host_info", "Host care on this server: carrier, OS and hostcare version.",
			one(1, [2]string{"carrier", s.Carrier}, [2]string{"os", s.OS.ID + " " + s.OS.VersionID}, [2]string{"version", s.Version})},
		{"portcullis_host_status_timestamp_seconds", "When hostcare wrote the status.", one(s.WrittenAt.Unix())},
		{"portcullis_host_run_ok", "1 when hostcare's last run finished.", one(runOK)},
		{"portcullis_host_updates_pending", "Pending package updates by kind (security, other, held).", []metricSample{
			{labels: [][2]string{{"kind", "security"}}, value: int64(s.Updates.SecurityPending)},
			{labels: [][2]string{{"kind", "other"}}, value: int64(s.Updates.OtherPending)},
			{labels: [][2]string{{"kind", "held"}}, value: int64(len(s.Updates.Held))},
		}},
		{"portcullis_host_reboot_required", "1 when the host needs a reboot.", one(b2i(s.Reboot.Required))},
	}
	add := func(name, help string, samples []metricSample) {
		fams = append(fams, metricFamily{name, help, samples})
	}
	r := s.Reboot
	if r.Required && r.Since != nil {
		add("portcullis_host_reboot_required_since_timestamp_seconds", "Since when the host needs a reboot.", one(r.Since.Unix()))
	}
	if eff := s.Settings.Effective; eff != nil && s.Settings.Source != "none" {
		add("portcullis_host_reboot_mode", "The reboot mode in effect (A, B or C).", one(1, [2]string{"mode", eff.Mode}))
		add("portcullis_host_reboot_grace_seconds", "The grace period: a pending reboot is due after it (mode C) or overdue (mode B).", one(int64(eff.GraceDays)*86400))
	}
	if r.Scheduled != nil {
		add("portcullis_host_reboot_scheduled_timestamp_seconds", "When the scheduled reboot starts, by kind.", one(r.Scheduled.At.Unix(), [2]string{"kind", r.Scheduled.Kind}))
	}
	if r.Postponed != nil {
		add("portcullis_host_reboot_postponed", "1 while the reboot is postponed, by reason.", one(1, [2]string{"reason", r.Postponed.Reason}))
	}
	add("portcullis_host_reboot_hold", "1 while a boot-loop hold stops automatic reboots.", one(b2i(r.Hold != nil)))
	var checks []metricSample
	for _, c := range s.Checks {
		checks = append(checks, metricSample{labels: [][2]string{{"check", c.ID}}, value: severityValue[KnownSeverity(c.Severity)]})
	}
	add("portcullis_host_check_severity", "Each host check's severity: 0 ok, 1 note, 2 warning, 3 critical.", checks)
	newest := map[[2]string]time.Time{}
	for _, g := range s.Kernel.Groups {
		k := [2]string{g.Category, g.Severity}
		if t, ok := newest[k]; !ok || g.LastAt.After(t) {
			newest[k] = g.LastAt
		}
	}
	var kernel []metricSample
	for k, t := range newest {
		kernel = append(kernel, metricSample{labels: [][2]string{{"category", k[0]}, {"severity", k[1]}}, value: t.Unix()})
	}
	add("portcullis_host_kernel_error_last_timestamp_seconds", "The newest kernel error by category and severity.", kernel)
	if s.OS.EOLDate != nil {
		if d, err := time.Parse(time.DateOnly, *s.OS.EOLDate); err == nil {
			add("portcullis_host_os_eol_timestamp_seconds", "The OS release's end of life.", one(d.Unix()))
		}
	}

	var out bytes.Buffer
	for _, f := range fams {
		if len(f.samples) == 0 {
			continue // a family with no samples is omitted entirely
		}
		for i := range f.samples {
			ls := append([][2]string{}, f.samples[i].labels...)
			if server != "" {
				ls = append(ls, [2]string{"server", server})
			}
			sort.Slice(ls, func(a, b int) bool { return ls[a][0] < ls[b][0] })
			f.samples[i].labels = ls
		}
		sort.SliceStable(f.samples, func(a, b int) bool {
			la, lb := f.samples[a].labels, f.samples[b].labels
			for i := 0; i < len(la) && i < len(lb); i++ {
				if la[i][1] != lb[i][1] {
					return la[i][1] < lb[i][1]
				}
			}
			return len(la) < len(lb)
		})
		out.WriteString("# HELP " + f.name + " " + f.help + "\n")
		out.WriteString("# TYPE " + f.name + " gauge\n")
		for _, sm := range f.samples {
			out.WriteString(f.name)
			if len(sm.labels) > 0 {
				out.WriteByte('{')
				for i, l := range sm.labels {
					if i > 0 {
						out.WriteByte(',')
					}
					out.WriteString(l[0] + `="` + escapeLabel(l[1]) + `"`)
				}
				out.WriteByte('}')
			}
			out.WriteString(" " + strconv.FormatInt(sm.value, 10) + "\n")
		}
	}
	return out.Bytes()
}

// escapeLabel escapes a label value for the text format: \, " and newline.
func escapeLabel(v string) string {
	return strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`).Replace(v)
}
