package doctor

import (
	"strings"
	"testing"
)

func TestDoctorUpdateKinds(t *testing.T) {
	in := &Inputs{Updates: []UpdateIn{
		{Instance: "vik", Failed: "hook check: exit 1", Archive: "vik/20261210T033000Z.tar"},
		{Instance: "wiki", SecurityOverdue: true, Advisories: []string{"CVE-2026-12345"}, Days: 7},
		{Instance: "ok"},
	}}
	r := Run(in, nil)
	seen := map[string]Finding{}
	for _, f := range r.Findings {
		if f.Kind == KindUpdateFailed || f.Kind == KindUpdateSecurityHeld {
			if _, dup := seen[f.Kind]; dup {
				t.Fatalf("two %s findings", f.Kind)
			}
			seen[f.Kind] = f
		}
	}
	f := seen[KindUpdateFailed]
	if f.Severity != Problem || f.Instances[0] != "vik" || !strings.Contains(f.Why, "vik/20261210T033000Z.tar") || f.Link == nil {
		t.Fatalf("failed %+v", f)
	}
	f = seen[KindUpdateSecurityHeld]
	if f.Severity != Warning || f.Instances[0] != "wiki" || !strings.Contains(f.Title, "7 days") || !strings.Contains(f.Why, "CVE-2026-12345") {
		t.Fatalf("security %+v", f)
	}
}
