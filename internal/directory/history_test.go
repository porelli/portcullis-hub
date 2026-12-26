package directory_test

import (
	"reflect"
	"testing"

	"github.com/portcullis/hub/internal/directory"
)

func bp(b bool) *bool { return &b }

// TestParseHistory: one case per branch of the old historyWords.
func TestParseHistory(t *testing.T) {
	for _, c := range []struct {
		action, target, detail string
		want                   directory.HistoryEntry
	}{
		{"group.exception", "kids", "add user=bob include=true until=2027-01-06T00:00:00Z reason=school trip",
			directory.HistoryEntry{Kind: "group.exception", Subject: "bob", Group: "kids", Include: bp(true), Until: "2027-01-06T00:00:00Z", Reason: "school trip", Op: "add"}},
		{"group.exception", "kids", "add user=bob include=false until=never reason=",
			directory.HistoryEntry{Kind: "group.exception", Subject: "bob", Group: "kids", Include: bp(false), Op: "add"}},
		{"group.exception", "kids", "remove user=bob",
			directory.HistoryEntry{Kind: "group.exception", Subject: "bob", Group: "kids", Op: "remove"}},
		{"group.exception", "kids", "something else", directory.HistoryEntry{Kind: "group.exception", Group: "kids"}},
		{"group.sync", "kids:bob", "+rule", directory.HistoryEntry{Kind: "group.sync", Subject: "bob", Group: "kids", Joined: bp(true), Cause: "rule"}},
		{"group.sync", "kids:bob", "-exception expired", directory.HistoryEntry{Kind: "group.sync", Subject: "bob", Group: "kids", Joined: bp(false), Cause: "exception_expired"}},
		{"group.sync", "kids:bob", "+reverted: outside change", directory.HistoryEntry{Kind: "group.sync", Subject: "bob", Group: "kids", Joined: bp(true), Cause: "reverted"}},
		{"group.sync", "kids:bob", "-membership expired", directory.HistoryEntry{Kind: "group.sync", Subject: "bob", Group: "kids", Joined: bp(false), Cause: "membership_expired"}},
		{"group.rule", "kids", "manual", directory.HistoryEntry{Kind: "group.rule", Group: "kids", Op: "manual"}},
		{"group.rule", "kids", `convert rule=age < 18 keep=a (stale review)`, directory.HistoryEntry{Kind: "group.rule", Group: "kids", Op: "convert", Rule: "age < 18"}},
		{"group.rule", "kids", `rule=city = "Milan"`, directory.HistoryEntry{Kind: "group.rule", Group: "kids", Op: "set", Rule: `city = "Milan"`}},
		{"group.add_member", "family", "user=bob until=never", directory.HistoryEntry{Kind: "group.add_member", Subject: "bob", Group: "family"}},
		{"group.add_member", "family", "user=bob until=2027-01-06T00:00:00Z", directory.HistoryEntry{Kind: "group.add_member", Subject: "bob", Group: "family", Until: "2027-01-06T00:00:00Z"}},
		{"group.add_member", "family", "bob", directory.HistoryEntry{Kind: "group.add_member", Subject: "bob", Group: "family"}},
		{"group.remove_member", "family", "bob", directory.HistoryEntry{Kind: "group.remove_member", Subject: "bob", Group: "family"}},
		// The Hub's own suffixes (service.go, evaluate.go) and an AI change's confirmation.
		{"group.add_member", "family", "bob (account created)", directory.HistoryEntry{Kind: "group.add_member", Subject: "bob", Group: "family", Reason: "account created"}},
		{"group.remove_member", "family", "u-1 (account deleted)", directory.HistoryEntry{Kind: "group.remove_member", Subject: "u-1", Group: "family", Reason: "account deleted"}},
		{"group.remove_member", "family", "bob (membership expired)", directory.HistoryEntry{Kind: "group.remove_member", Subject: "bob", Group: "family", Reason: "membership expired"}},
		{"group.remove_member", "family", "bob carol", directory.HistoryEntry{Kind: "group.remove_member", Group: "family"}},
		{"group.expiry", "kids", "user=bob until=2027-01-06T00:00:00Z", directory.HistoryEntry{Kind: "group.expiry", Subject: "bob", Group: "kids", Until: "2027-01-06T00:00:00Z"}},
		{"group.expiry", "kids", "user=bob until=never", directory.HistoryEntry{Kind: "group.expiry", Subject: "bob", Group: "kids"}},
		{"group.allow_any_field", "kids", "allow=true", directory.HistoryEntry{Kind: "group.allow_any_field", Group: "kids", Op: "on"}},
		{"group.allow_any_field", "kids", "allow=false", directory.HistoryEntry{Kind: "group.allow_any_field", Group: "kids", Op: "off"}},
		{"user.invite", "bob", "authenticator=true", directory.HistoryEntry{Kind: "user.invite", Subject: "bob"}},
		{"user.create", "bob", "", directory.HistoryEntry{Kind: "user.create", Subject: "bob"}},
		{"field.create", "city", "x=y", directory.HistoryEntry{}},
		{"", "", "", directory.HistoryEntry{}},
	} {
		e := directory.AuditEntry{Actor: "alice", Action: c.action, Target: c.target, Detail: c.detail, Result: "ok"}
		got := directory.ParseHistory(e)
		want := c.want
		want.AuditEntry = e
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s %s %q:\n got %+v\nwant %+v", c.action, c.target, c.detail, got, want)
		}
	}
}

// TestParseHistoryConfirmation: the "; confirmation <id>" only an AI change
// appends (Actor.AuditDetail) is dropped on via=ai entries; a person's own
// text holding the same words stays whole.
func TestParseHistoryConfirmation(t *testing.T) {
	for _, c := range []struct {
		via, action, target, detail string
		want                        directory.HistoryEntry
	}{
		{directory.ViaAI, "group.add_member", "family", "bob; confirmation c-123", directory.HistoryEntry{Kind: "group.add_member", Subject: "bob", Group: "family"}},
		{directory.ViaAI, "group.add_member", "family", "user=bob until=never; confirmation c-123", directory.HistoryEntry{Kind: "group.add_member", Subject: "bob", Group: "family"}},
		{directory.ViaAI, "group.exception", "kids", "add user=bob include=true until=never reason=trip; confirmation c-9", directory.HistoryEntry{Kind: "group.exception", Subject: "bob", Group: "kids", Op: "add", Include: bp(true), Reason: "trip"}},
		{"", "group.exception", "kids", "add user=bob include=true until=never reason=trip; confirmation pending", directory.HistoryEntry{Kind: "group.exception", Subject: "bob", Group: "kids", Op: "add", Include: bp(true), Reason: "trip; confirmation pending"}},
		{"", "group.rule", "kids", `rule=note = "a; confirmation b"`, directory.HistoryEntry{Kind: "group.rule", Group: "kids", Op: "set", Rule: `note = "a; confirmation b"`}},
	} {
		e := directory.AuditEntry{Actor: "alice", Action: c.action, Target: c.target, Detail: c.detail, Result: "ok", Via: c.via}
		got := directory.ParseHistory(e)
		want := c.want
		want.AuditEntry = e
		if !reflect.DeepEqual(got, want) {
			t.Errorf("via=%q %s %q:\n got %+v\nwant %+v", c.via, c.action, c.detail, got, want)
		}
	}
}
