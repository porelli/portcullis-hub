package doctor

import (
	"strings"
	"testing"
)

func TestDoctorDBKinds(t *testing.T) {
	in := &Inputs{Databases: []DatabaseIn{
		{Instance: "vik", Service: "vik-db", Engine: "PostgreSQL", From: 17, To: 18, Kind: KindDBUpgradePending, Reason: "database upgrade available"},
		{Instance: "gitea", Service: "gitea-db", Engine: "PostgreSQL", From: 16, To: 18, Kind: KindDBUpgradeKept, Reason: "kept"},
		{Instance: "wiki", Service: "wiki-db", Engine: "PostgreSQL", From: 19, To: 18, Kind: KindDBUpgradeHeld, Reason: "never lowered"},
		{Instance: "mm", Service: "mm-db", Engine: "PostgreSQL", From: 17, To: 18, Kind: KindDBUpgradeFailed, Reason: "restore backup mm/x.tar"},
		{Instance: "ok", Service: "ok-db", Kind: ""},
	}}
	r := Run(in, nil)
	want := map[string]Severity{KindDBUpgradePending: Warning, KindDBUpgradeKept: Warning, KindDBUpgradeHeld: Problem, KindDBUpgradeFailed: Problem}
	seen := map[string]bool{}
	for _, f := range r.Findings {
		sev, ok := want[f.Kind]
		if !ok {
			continue
		}
		seen[f.Kind] = true
		if f.Severity != sev || len(f.Instances) != 1 || f.Link == nil || f.Link.Instance != f.Instances[0] || f.Why == "" || len(f.Steps) != 1 {
			t.Errorf("%s: %+v", f.Kind, f)
		}
		if f.Kind == KindDBUpgradePending && !strings.Contains(f.Title, "PostgreSQL 17 → 18") {
			t.Errorf("title %q", f.Title)
		}
	}
	if len(seen) != 4 {
		t.Fatalf("kinds seen %v", seen)
	}
}
