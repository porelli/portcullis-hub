package doctor

import (
	"github.com/portcullis/hub/internal/templates"
	"strings"
	"testing"
)

func TestDoctorDBKinds(t *testing.T) {
	in := &Inputs{Databases: []DatabaseIn{
		{Instance: "vik", Service: "vik-db", Engine: "PostgreSQL", From: templates.PG(17), To: templates.PG(18), Kind: KindDBUpgradePending, Reason: "database upgrade available"},
		{Instance: "gitea", Service: "gitea-db", Engine: "PostgreSQL", From: templates.PG(16), To: templates.PG(18), Kind: KindDBUpgradeKept, Reason: "kept"},
		{Instance: "wiki", Service: "wiki-db", Engine: "PostgreSQL", From: templates.PG(19), To: templates.PG(18), Kind: KindDBUpgradeHeld, Reason: "never lowered"},
		{Instance: "mm", Service: "mm-db", Engine: "PostgreSQL", From: templates.PG(17), To: templates.PG(18), Kind: KindDBUpgradeFailed, Reason: "restore backup mm/x.tar"},
		{Instance: "ok", Service: "ok-db", Kind: ""},
		{Instance: "old", Service: "old-db", Engine: "PostgreSQL", From: templates.PG(15), To: templates.PG(18), Kind: KindDBUpgradePending, Reason: "pending", PatchesStopped: true},
	}}
	r := Run(in, nil)
	want := map[string]Severity{KindDBUpgradePending: Warning, KindDBUpgradeKept: Warning, KindDBUpgradeHeld: Problem, KindDBUpgradeFailed: Problem, KindDBPatchesStopped: Warning}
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
		if f.Kind == KindDBUpgradePending && f.Instances[0] == "vik" && !strings.Contains(f.Title, "PostgreSQL 17 → 18") {
			t.Errorf("title %q", f.Title)
		}
		if f.Kind == KindDBPatchesStopped && (f.Instances[0] != "old" || f.Title != "old: security updates stopped for PostgreSQL 15: upgrade recommended") {
			t.Errorf("patches stopped: %+v", f)
		}
	}
	if len(seen) != 5 {
		t.Fatalf("kinds seen %v", seen)
	}
}
