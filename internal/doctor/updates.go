package doctor

import (
	"fmt"
	"sort"
	"strings"
)

// App-update kinds (contract §14.5 "App updates", §11.12): judged on the
// Hub's update views (Inputs.Updates).
const (
	KindUpdateFailed       = "update_failed"        // problem: an update failed and was rolled back; automatic updates paused
	KindUpdateSecurityHeld = "update_security_held" // warning: a patch/minor security update held longer than the delay
)

// UpdateKinds are the two kinds, in contract order.
var UpdateKinds = []string{KindUpdateFailed, KindUpdateSecurityHeld}

// UpdateIn is one instance's update state as the Hub judged it.
type UpdateIn struct {
	Instance string
	// Failed: the failure's fixed text ("" = none).
	Failed, Archive string
	// SecurityOverdue: held longer than Days with these advisories.
	SecurityOverdue bool
	Advisories      []string
	Days            int
}

func init() {
	for _, k := range UpdateKinds {
		Register(updCheck{kind: k})
	}
}

type updCheck struct{ kind string }

func (c updCheck) Kind() string { return c.kind }

func (c updCheck) Run(in *Inputs) []Finding {
	ups := append([]UpdateIn(nil), in.Updates...)
	sort.Slice(ups, func(i, j int) bool { return ups[i].Instance < ups[j].Instance })
	var out []Finding
	for _, u := range ups {
		switch {
		case c.kind == KindUpdateFailed && u.Failed != "":
			why := u.Failed
			if u.Archive != "" {
				why += " (backup " + u.Archive + ")"
			}
			out = append(out, Finding{Kind: c.kind, Class: FixExplain, Severity: Problem, Instances: []string{u.Instance},
				FP: Fingerprint(c.kind, u.Instance), Inputs: Digest([]string{u.Failed, u.Archive}), Why: why,
				Title: u.Instance + ": its last update failed and was rolled back — automatic updates are paused",
				Steps: []string{"Open the instance's page: its Updates card shows what failed; resume automatic updates, or update it by hand once it's fixed"}})
		case c.kind == KindUpdateSecurityHeld && u.SecurityOverdue:
			adv := strings.Join(u.Advisories, ", ")
			out = append(out, Finding{Kind: c.kind, Class: FixExplain, Severity: Warning, Instances: []string{u.Instance},
				FP: Fingerprint(c.kind, u.Instance), Inputs: Digest([]string{adv, fmt.Sprint(u.Days)}), Why: "it fixes " + adv,
				Title: fmt.Sprintf("%s: a security update has waited more than %d days", u.Instance, u.Days),
				Steps: []string{"Open the instance's page: its Updates card applies it (backed up first, rolled back on failure)"}})
		}
	}
	return out
}
