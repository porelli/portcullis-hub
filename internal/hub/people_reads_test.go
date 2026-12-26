package hub

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/state"
)

// TestGroupUsesMatchesPurge: GroupUses lists exactly the rows and records
// PurgeGroupSettings drops — the exact name, another case only when bound
// to the group's id — and the privileged use (App.PrivilegedGroups).
func TestGroupUsesMatchesPurge(t *testing.T) {
	f, audit, people := privFixture(t)
	if _, err := f.h.EnableAs("privapp", directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	if _, err := f.h.SaveSettings("privapp", SettingsUpdate{Person: map[string]PersonChange{
		"role": {Default: raw("user"), Rows: rows("office_milan", "admin")},
		"tier": {Default: raw("basic"), Rows: rows("office_milan", "pro")},
	}}, directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	id := people.id("office_milan")
	f.h.mu.Lock()
	s := f.h.st.Settings["privapp"]
	s.Groups = map[string][]state.GroupValue{"libraries": {
		{Group: "OFFICE_MILAN", GroupID: id, Value: []any{"/a"}},       // another case, same id: named
		{Group: "Office_Milan", GroupID: id + 999, Value: []any{"/b"}}, // another case, another id: not
		{Group: "office_rome", GroupID: id + 1, Value: []any{"/c"}},
	}}
	f.h.st.Settings["privapp"] = s
	f.h.mu.Unlock()

	v, err := f.h.GroupUses(context.Background(), "office_milan")
	if err != nil {
		t.Fatal(err)
	}
	if len(v.Apps) != 1 || v.Apps[0].Role != "privileged" || v.Apps[0].Instance != "privapp" {
		t.Errorf("apps = %+v", v.Apps)
	}
	var listed []string
	for _, r := range v.Settings {
		listed = append(listed, r.Instance+"/"+r.Key+" "+r.Scope+" "+r.Value)
	}
	slices.Sort(listed)
	if want := "privapp/libraries group /a|privapp/role person Administrator|privapp/tier person Pro"; strings.Join(listed, "|") != want {
		t.Errorf("settings = %q\nwant %q", strings.Join(listed, "|"), want)
	}
	if v.Permissions == nil || len(v.Permissions) != 0 {
		t.Errorf("permissions = %#v", v.Permissions)
	}
	// Admin and access groups.
	if v, _ := f.h.GroupUses(context.Background(), "admin_privapp"); len(v.Apps) < 1 || v.Apps[0].Role != "admin" {
		t.Errorf("admin_privapp = %+v", v)
	}
	if v, _ := f.h.GroupUses(context.Background(), "users_privapp"); len(v.Apps) != 1 || v.Apps[0].Role != "access" {
		t.Errorf("users_privapp = %+v", v)
	}
	if _, err := f.h.GroupUses(context.Background(), "nosuch"); statusOf(err) != 404 {
		t.Errorf("unknown = %v", err)
	}
	if _, err := f.h.GroupUses(context.Background(), "bad name"); statusOf(err) != 400 {
		t.Errorf("malformed = %v", err)
	}

	// The purge drops exactly those.
	before := len(auditsOf(audit, "settings.purge"))
	f.h.PurgeGroupSettings(context.Background(), directory.Human("root"), "office_milan", id)
	var purged []string
	for _, a := range auditsOf(audit, "settings.purge")[before:] {
		purged = append(purged, a.Target)
	}
	slices.Sort(purged)
	if want := "privapp/libraries privapp/role privapp/tier"; strings.Join(purged, " ") != want {
		t.Errorf("purged %v, want %s", purged, want)
	}
	if recs := storedSettings(f, "privapp").Groups["libraries"]; len(recs) != 2 {
		t.Errorf("records left = %+v", recs)
	}
	if v, _ := f.h.GroupUses(context.Background(), "office_milan"); len(v.Settings) != 0 || len(v.Apps) != 0 {
		t.Errorf("after the purge = %+v", v)
	}
}

// TestPersonAppsDirectoryDown: any directory failure (502 unreachable
// too) is 503; an unknown person 404.
func TestPersonAppsDirectoryDown(t *testing.T) {
	f, _, people := privFixture(t)
	if _, err := f.h.EnableAs("privapp", directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	v, err := f.h.PersonApps(context.Background(), "Alice")
	if err != nil || len(v.Apps) != 1 || v.Apps[0].Via[0].Group != "users_privapp" {
		t.Fatalf("alice = %+v %v", v, err)
	}
	if _, err := f.h.PersonApps(context.Background(), "zed"); statusOf(err) != 404 {
		t.Errorf("unknown = %v", err)
	}
	people.set(func(p *fakePeople) { p.err = &directory.Error{Status: 502, Msg: "LLDAP unreachable"} })
	if _, err := f.h.PersonApps(context.Background(), "alice"); statusOf(err) != 503 {
		t.Errorf("unreachable = %v", err)
	}
	if _, err := f.h.GroupUses(context.Background(), "office_milan"); statusOf(err) != 503 {
		t.Errorf("GroupUses unreachable = %v", err)
	}
}

// accessEnd: no end when some group has none, else the latest.
func TestAccessEnd(t *testing.T) {
	a, b := time.Unix(100, 0), time.Unix(200, 0)
	if accessEnd(nil) != nil || accessEnd([]PersonVia{{Until: &a}, {}}) != nil {
		t.Error("an endless membership ends")
	}
	if e := accessEnd([]PersonVia{{Until: &b}, {Until: &a}}); e == nil || !e.Equal(b) {
		t.Errorf("end = %v", e)
	}
}

// TestGroupUsesTemplateMissing (fix round 1): a row of an instance whose
// template is gone is listed, its value never printed raw.
func TestGroupUsesTemplateMissing(t *testing.T) {
	f, _, people := privFixture(t)
	f.h.mu.Lock()
	f.h.st.Settings["ghost"] = state.InstanceSettings{Person: map[string]state.PersonSetting{
		"token": {Default: "x", Rows: []state.GroupValue{{Group: "office_milan", GroupID: people.id("office_milan"), Value: "s3cr3t-looking"}}},
	}}
	f.h.mu.Unlock()
	v, err := f.h.GroupUses(context.Background(), "office_milan")
	if err != nil {
		t.Fatal(err)
	}
	if len(v.Settings) != 1 || v.Settings[0] != (GroupSetting{Instance: "ghost", App: "ghost", Key: "token", Label: "token", Scope: "person", Value: "(template missing)"}) {
		t.Errorf("settings = %+v", v.Settings)
	}
}

// TestPersonAppsEntryOnlyVia (fix round 1): an app listed for a person's
// entry only (entryapp: custom sign-in, the entry population is its
// access group) names that group in via, with the membership's end.
func TestPersonAppsEntryOnlyVia(t *testing.T) {
	f, people, _, _ := entryFixture(t)
	mustSetEntry(t, f, entryID, "ext_id", "alice", aliceExt, "alice")
	end := time.Date(2099, 5, 6, 7, 8, 9, 0, time.UTC)
	people.set(func(p *fakePeople) { p.pending = map[string]map[string]time.Time{"alice": {entryID: end}} })
	v, err := f.h.PersonApps(context.Background(), "alice")
	if err != nil {
		t.Fatal(err)
	}
	var app *PersonApp
	for i := range v.Apps {
		if v.Apps[i].Instance == entryID {
			app = &v.Apps[i]
		}
	}
	if app == nil || len(app.Via) != 1 || app.Via[0].Group != entryID || app.Via[0].Until == nil || !app.Via[0].Until.Equal(end) || app.Until == nil || !app.Until.Equal(end) {
		t.Fatalf("entryapp = %+v (apps %+v)", app, v.Apps)
	}
	found := false
	for _, val := range v.Values {
		found = found || val.Instance == entryID && val.Key == "ext_id" && val.From == "own entry"
	}
	if !found {
		t.Errorf("values = %+v", v.Values)
	}
}

// TestGroupUsesOptionRemoved (final review M2): a row whose key the
// template no longer declares is listed as "(option removed)", never its
// stored value (its type, secret or not, is unknown).
func TestGroupUsesOptionRemoved(t *testing.T) {
	f, _, people := privFixture(t)
	f.h.mu.Lock()
	ps := f.h.st.Settings["privapp"]
	if ps.Person == nil {
		ps.Person = map[string]state.PersonSetting{}
	}
	ps.Person["gone_key"] = state.PersonSetting{Default: "x", Rows: []state.GroupValue{{Group: "office_milan", GroupID: people.id("office_milan"), Value: "s3cr3t-looking"}}}
	f.h.st.Settings["privapp"] = ps
	f.h.mu.Unlock()
	v, err := f.h.GroupUses(context.Background(), "office_milan")
	if err != nil {
		t.Fatal(err)
	}
	var got *GroupSetting
	for i := range v.Settings {
		if v.Settings[i].Key == "gone_key" {
			got = &v.Settings[i]
		}
		if strings.Contains(v.Settings[i].Value, "s3cr3t") {
			t.Errorf("stored value shown: %+v", v.Settings[i])
		}
	}
	if got == nil || got.Value != "(option removed)" || got.Label != "gone_key" {
		t.Errorf("removed option = %+v (settings %+v)", got, v.Settings)
	}
}

// TestPersonValueFrom: from_groups and from_note say what from says,
// without anyone splitting from (a group name may hold ", ").
func TestPersonValueFrom(t *testing.T) {
	for _, c := range []struct {
		r      settings.Reason
		from   string
		groups []string
		note   string
	}{
		{settings.Reason{Source: settings.ReasonGroup, Group: "kids"}, "kids", []string{"kids"}, ""},
		{settings.Reason{Source: settings.ReasonCombined, Groups: []string{"a, b", "kids"}}, "a, b, kids", []string{"a, b", "kids"}, ""},
		{settings.Reason{Source: settings.ReasonDefault}, "default", []string{}, FromNoteDefault},
		{settings.Reason{Source: settings.ReasonFailClosed}, "fail-closed", []string{}, FromNoteFailClosed},
	} {
		groups, note := valueFromParts(c.r)
		if from := valueFrom(c.r); from != c.from || !slices.Equal(groups, c.groups) || groups == nil || note != c.note {
			t.Errorf("%+v: from %q, parts %q %q", c.r, from, groups, note)
		}
	}
	f, _, _, _ := entryFixture(t)
	value := func() PersonValue {
		t.Helper()
		v, err := f.h.PersonApps(context.Background(), "alice")
		if err != nil {
			t.Fatal(err)
		}
		for _, val := range v.Values {
			if val.Instance == entryID && val.Key == "ext_id" {
				return val
			}
		}
		t.Fatalf("no ext_id value: %+v", v.Values)
		return PersonValue{}
	}
	mustSetEntry(t, f, entryID, "ext_id", "alice", aliceExt, "alice")
	if v := value(); v.From != "own entry" || v.FromNote != FromNoteOwnEntry || v.FromGroups == nil || len(v.FromGroups) != 0 || v.SetBy != "" {
		t.Errorf("own entry = %+v", v)
	}
	mustSetEntry(t, f, entryID, "ext_id", "alice", aliceExt, "root")
	if v := value(); v.From != "set by root" || v.FromNote != FromNoteSetBy || v.SetBy != "root" {
		t.Errorf("set by = %+v", v)
	}
}
