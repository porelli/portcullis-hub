package doctor

import (
	"fmt"
	"slices"
	"sort"
)

// Records (contract §13.19, §14.5): a stored record that is incomplete
// or invalid is not delivered (record_invalid, the Hub's own judgement);
// the template's script refusing a record (record_refused) and a share's
// IP filter that can't tell clients apart (share_filter_ineffective,
// ruling R4) come from the hook report (hookReportCheck).

// RecordIn is a stored record the Hub doesn't deliver: its instance and
// app, its records option (Key), its id, how messages name it
// ("Share 2 (Scans)") and why.
type RecordIn struct {
	Instance, App, Key, ID, Name, Why string
}

// Kinds of this file.
const (
	KindRecordInvalid          = "record_invalid"
	KindRecordRefused          = "record_refused"
	KindShareFilterIneffective = "share_filter_ineffective"
)

func init() {
	Register(recordInvalidCheck{})
	Register(hookReportCheck{KindRecordRefused})
	Register(hookReportCheck{KindShareFilterIneffective})
}

type recordInvalidCheck struct{}

func (recordInvalidCheck) Kind() string { return KindRecordInvalid }

func (recordInvalidCheck) Run(in *Inputs) []Finding {
	rs := slices.Clone(in.Records)
	sort.Slice(rs, func(i, j int) bool {
		if rs[i].Instance != rs[j].Instance {
			return rs[i].Instance < rs[j].Instance
		}
		return rs[i].Key+rs[i].ID < rs[j].Key+rs[j].ID
	})
	var out []Finding
	for _, r := range rs {
		out = append(out, Finding{
			FP:        Fingerprint(KindRecordInvalid, "instance:"+r.Instance, "record:"+r.Key+"/"+r.ID),
			Kind:      KindRecordInvalid,
			Severity:  Warning,
			Title:     fmt.Sprintf("%s: %s isn't served.", r.App, r.Name),
			Why:       fmt.Sprintf("%s (%s/%s) is incomplete or no longer valid (%s), so the Hub leaves it out of what %s gets; nothing is repaired with defaults.", r.Name, r.Key, r.ID, reportText(r.Why), r.App),
			Class:     FixExplain,
			Steps:     []string{"Open the app's settings and complete or fix the record, or remove it."},
			Link:      &Link{Instance: r.Instance, Option: r.Key},
			Instances: []string{r.Instance},
			Inputs:    Digest([]string{r.Why}),
		})
	}
	return out
}
