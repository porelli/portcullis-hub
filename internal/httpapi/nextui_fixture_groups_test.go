package httpapi

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/rules"
)

// rulePreviewAnswer is POST /api/directory/rules/preview's answer
// (handleRulePreview: ruleJSON plus the matching users).
type rulePreviewAnswer struct {
	Text  string      `json:"text"`
	Expr  *rules.Expr `json:"expr"`
	Users []string    `json:"users"`
}

// TestUIFixtureGroupsAgree: Plan 9c's group recordings agree with the
// Hub's own code, so the suite never draws a state the Hub couldn't
// send: every rule's text is rules.Format of its expr (and parses back to
// it), every rule group's matches are the recorded people the rule
// matches (protected accounts left out), bob's view carries the admin
// view's groups without the admin-only parts, the rule preview and
// family's convert review are what the Hub computes from the same
// people, the broken rule's error is rules.Parse's own, and every History
// entry is directory.ParseHistory of its raw fields.
func TestUIFixtureGroupsAgree(t *testing.T) {
	read := func(name string, v any) {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(nextFixtureDir, "people", name))
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(b, v); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	var ov directory.Overview
	read("_api_directory_groups.json", &ov)
	var bob directory.PeopleOverview
	read("_api_directory_groups_bob.json", &bob)

	// The rules' view of the people (ruleDirectory: defined fields only).
	defined := map[string]bool{}
	for _, f := range ov.Fields {
		defined[f.Name] = true
	}
	d := &rules.Directory{People: map[string]rules.Person{}, ManagerField: "manager"}
	protected := map[string]bool{}
	for _, u := range ov.Users {
		p := rules.Person{User: u.Username, Attrs: map[string][]string{}}
		for k, v := range u.Attrs {
			if !defined[k] {
				t.Errorf("%s has attribute %q, not a defined field", u.Username, k)
			}
			p.Attrs[k] = v
		}
		d.People[u.Username] = p
		if u.Protected != "" {
			protected[u.Username] = true
		}
	}
	matching := func(e *rules.Expr) []string {
		out := []string{}
		for u := range d.People {
			if !protected[u] && rules.Eval(e, u, d) {
				out = append(out, u)
			}
		}
		slices.Sort(out)
		return out
	}
	checkRule := func(where string, rv *directory.RuleView) {
		t.Helper()
		if got := rules.Format(rv.Expr); got != rv.Text {
			t.Errorf("%s: text %q, but its expr formats as %q", where, rv.Text, got)
		}
		e, err := rules.Parse(rv.Text)
		if err != nil {
			t.Errorf("%s: %q: %v", where, rv.Text, err)
		} else if !reflect.DeepEqual(e, rv.Expr) {
			t.Errorf("%s: %q parses to another expr", where, rv.Text)
		}
	}

	groups := map[string]directory.GroupView{}
	for _, g := range ov.Groups {
		groups[g.Name] = g
		if g.Rule == nil {
			if g.Matches != nil {
				t.Errorf("%s: a manual group has matches", g.Name)
			}
			continue
		}
		checkRule(g.Name, g.Rule)
		if got := matching(g.Rule.Expr); !slices.Equal(got, g.Matches) {
			t.Errorf("%s: matches %v, the rule matches %v", g.Name, g.Matches, got)
		}
	}
	if len(ov.Groups) != 8 || len(bob.Groups) != len(ov.Groups) {
		t.Fatalf("%d groups as alice, %d as bob (want the mockup's 8)", len(ov.Groups), len(bob.Groups))
	}
	for i, g := range bob.Groups {
		a := ov.Groups[i]
		if g.Name != a.Name || !slices.Equal(g.Members, a.Members) || !reflect.DeepEqual(g.Rule, a.Rule) ||
			!slices.Equal(g.UsedBy, a.UsedBy) || len(g.Exceptions) != len(a.Exceptions) {
			t.Errorf("bob's %s differs from alice's", g.Name)
		}
		for _, e := range g.Exceptions {
			if e.Reason != "" || e.By != "" || !e.At.IsZero() {
				t.Errorf("bob's %s: entry of %s carries admin-only parts", g.Name, e.User)
			}
		}
	}
	adminOnly := map[string]bool{}
	for _, f := range bob.Fields {
		if f.AdminOnly {
			adminOnly[f.Name] = true
		}
	}
	for _, u := range bob.Users {
		for k := range u.Attrs {
			if adminOnly[k] {
				t.Errorf("bob's view of %s carries the admin-only %s", u.Username, k)
			}
		}
	}

	// The rule preview: the nextcloud rule, matching what the group matches.
	var pv rulePreviewAnswer
	read("_api_directory_rules_preview.json", &pv)
	checkRule("rules preview", &directory.RuleView{Text: pv.Text, Expr: pv.Expr})
	if nc := groups["users_nextcloud-family"]; !reflect.DeepEqual(nc.Rule, &directory.RuleView{Text: pv.Text, Expr: pv.Expr}) ||
		!slices.Equal(pv.Users, nc.Matches) {
		t.Errorf("rules preview %v: want users_nextcloud-family's rule and matches %v", pv.Users, nc.Matches)
	}

	// family's convert review for `team in ("family")` (Service.preview).
	var cv directory.ConvertPreview
	read("_api_directory_groups_family_convert-preview.json", &cv)
	conv, err := rules.Parse(`team in ("family")`)
	if err != nil {
		t.Fatal(err)
	}
	fam := groups["family"]
	matched := matching(conv)
	want := directory.ConvertPreview{Matching: matched, KeptAsException: []string{}, Joining: []string{}, ExpiryDropped: []string{}}
	for _, m := range fam.Members {
		switch {
		case protected[m]:
		case !slices.Contains(matched, m):
			want.KeptAsException = append(want.KeptAsException, m)
		case !fam.Expiry[m].IsZero():
			want.ExpiryDropped = append(want.ExpiryDropped, m)
		}
	}
	for _, u := range matched {
		if !slices.Contains(fam.Members, u) {
			want.Joining = append(want.Joining, u)
		}
	}
	slices.Sort(want.KeptAsException)
	slices.Sort(want.ExpiryDropped)
	if !reflect.DeepEqual(cv, want) {
		t.Errorf("family's convert review %+v, the Hub computes %+v", cv, want)
	}

	// The broken rule's error (ruleBody.parse's answer).
	var broken struct {
		Rule   string `json:"rule"`
		Answer struct {
			Error  string `json:"error"`
			Column int    `json:"column"`
			End    int    `json:"end"`
		} `json:"answer"`
	}
	read("rules_preview_error.json", &broken)
	if _, err := rules.Parse(broken.Rule); err == nil {
		t.Errorf("%q parses", broken.Rule)
	} else if col, end := rules.ErrorSpan(err); err.Error() != broken.Answer.Error || col != broken.Answer.Column || end != broken.Answer.End {
		t.Errorf("%q: recorded %+v, the Hub answers {%q %d %d}", broken.Rule, broken.Answer, err.Error(), col, end)
	}

	// History: each entry as ParseHistory reads its raw fields.
	b, err := os.ReadFile(filepath.Join(nextFixtureDir, "people", "_api_directory_audit_group.json"))
	if err != nil {
		t.Fatal(err)
	}
	var raws []json.RawMessage
	if err := json.Unmarshal(b, &raws); err != nil {
		t.Fatal(err)
	}
	for i, raw := range raws {
		var e directory.AuditEntry
		if err := json.Unmarshal(raw, &e); err != nil {
			t.Fatal(err)
		}
		got, err := json.Marshal(directory.ParseHistory(e))
		if err != nil {
			t.Fatal(err)
		}
		var a, w any
		json.Unmarshal(got, &a)
		json.Unmarshal(raw, &w)
		if !reflect.DeepEqual(a, w) {
			t.Errorf("History entry %d: recorded %s, ParseHistory gives %s", i, strings.TrimSpace(string(raw)), got)
		}
	}
}
