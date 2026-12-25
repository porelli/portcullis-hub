package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/mailprovider"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
)

var mailAdmin = directory.Human("root")

// withTeamB: team-b.example.net is an assignable added domain.
func withTeamB(t *testing.T, f *mailFixture) {
	t.Helper()
	later := time.Now().Add(60 * 24 * time.Hour)
	f.dom.mu.Lock()
	f.dom.list["team-b.example.net"] = domains.Domain{Name: "team-b.example.net", State: "ready", RecordsOK: true, CertNotAfter: &later}
	f.dom.mu.Unlock()
	if _, err := f.h.RefreshDomains(context.Background()); err != nil {
		t.Fatal(err)
	}
}

func goodMailSettings() MailSettingsInput {
	return MailSettingsInput{PrimaryDomain: "example.org", Spam: MailSpamView{RejectScore: 15, JunkScore: 5, Allow: []string{}, Block: []string{}},
		Limits: mailprovider.Limits{RecipientsPerHour: 300, RecipientsPerDay: 1000}}
}

// TestSetMailSettingsValidation: every contract range, refused with 400
// before anything changes; a good one is saved, audited and synced.
func TestSetMailSettingsValidation(t *testing.T) {
	f := newMailFixture(t)
	withTeamB(t, f)
	audit := &fakeAudit{}
	f.h.SetAudit(audit)
	ctx := context.Background()
	for name, mod := range map[string]func(*MailSettingsInput){
		"junk 0":         func(in *MailSettingsInput) { in.Spam.JunkScore = 0 },
		"junk = reject":  func(in *MailSettingsInput) { in.Spam.JunkScore = 15 },
		"reject 101":     func(in *MailSettingsInput) { in.Spam.RejectScore = 101 },
		"limit 0":        func(in *MailSettingsInput) { in.Limits.RecipientsPerHour = 0 },
		"limit 100001":   func(in *MailSettingsInput) { in.Limits.RecipientsPerDay = 100001 },
		"allow bad":      func(in *MailSettingsInput) { in.Spam.Allow = []string{"not a domain"} },
		"block bad":      func(in *MailSettingsInput) { in.Spam.Block = []string{"@example.net"} },
		"quota no group": func(in *MailSettingsInput) { in.Quotas = []state.MailQuotaRow{{Group: "nope", Bytes: 1}} },
		"quota zero":     func(in *MailSettingsInput) { in.Quotas = []state.MailQuotaRow{{Group: "team_b", Bytes: 0}} },
		"quota over 1 TiB": func(in *MailSettingsInput) {
			in.Quotas = []state.MailQuotaRow{{Group: "team_b", Bytes: state.MaxMailQuotaBytes + 1}}
		},
		"primary unknown":  func(in *MailSettingsInput) { in.PrimaryDomain = "other.example" },
		"primary mail off": func(in *MailSettingsInput) { in.PrimaryDomain = "team-b.example.net" },
	} {
		in := goodMailSettings()
		mod(&in)
		if err := f.h.SetMailSettings(ctx, in, mailAdmin); statusOf(err) != 400 {
			t.Errorf("%s: %v", name, err)
		}
	}
	f.h.mu.RLock()
	if f.h.st.Mail.Spam.RejectScore != 15 || len(f.h.st.Mail.Quotas) != 0 {
		t.Errorf("a refused save changed state: %+v", f.h.st.Mail)
	}
	f.h.mu.RUnlock()
	in := goodMailSettings()
	in.Spam.RejectScore, in.Spam.Allow, in.Spam.Block = 20, []string{"Example.COM", "boss@example.com"}, []string{"spam@example.net"}
	in.Quotas = []state.MailQuotaRow{{Group: "team_b", Bytes: 20 << 30}}
	if err := f.h.SetMailSettings(ctx, in, mailAdmin); err != nil {
		t.Fatal(err)
	}
	v := f.h.MailSettingsView()
	if v.Spam.RejectScore != 20 || strings.Join(v.Spam.Allow, ",") != "example.com,boss@example.com" || len(v.Quotas) != 1 || v.Mail != "on" || v.Hostname != "mail.example.org" {
		t.Fatalf("view %+v", v)
	}
	if e := audit.lastOf("mail.settings"); e.Result != "ok" || e.Actor != "root" {
		t.Fatalf("audit %+v", e)
	}
	// The primary domain may be team-b once mail is on for it.
	if err := f.h.SetMailDomain(ctx, "team-b.example.net", true, nil, mailAdmin); err != nil {
		t.Fatal(err)
	}
	in.PrimaryDomain = "team-b.example.net"
	if err := f.h.SetMailSettings(ctx, in, mailAdmin); err != nil {
		t.Fatalf("primary team-b: %v", err)
	}
	if v := f.h.MailSettingsView(); v.PrimaryDomain != "team-b.example.net" {
		t.Fatalf("primary %s", v.PrimaryDomain)
	}
	// The primary can't be turned off.
	if err := f.h.SetMailDomain(ctx, "team-b.example.net", false, nil, mailAdmin); statusOf(err) != 409 {
		t.Fatalf("primary off: %v", err)
	}
}

// TestSetMailDomainOffDrains: on records HadMailRecords from the plan;
// off drains (never straight off); the main domain drains too; an
// unknown domain is 404; a reserved host in use refuses turning on.
func TestSetMailDomainOffDrains(t *testing.T) {
	f := newMailFixture(t)
	withTeamB(t, f)
	ctx := context.Background()
	f.dom.mu.Lock()
	f.dom.plans["team-b.example.net"] = domains.Plan{Name: "team-b.example.net", Items: []domains.PlanItem{{Set: "address", Name: "team-b.example.net", Type: "MX", Live: []string{"10 mx.old.example."}}}}
	f.dom.mu.Unlock()
	if err := f.h.SetMailDomain(ctx, "team-b.example.net", true, []string{"team_b"}, mailAdmin); err != nil {
		t.Fatal(err)
	}
	f.h.mu.RLock()
	e := f.h.st.Mail.Domains["team-b.example.net"]
	f.h.mu.RUnlock()
	if !e.Enabled || !e.HadMailRecords || strings.Join(e.Groups, ",") != "team_b" {
		t.Fatalf("on: %+v", e)
	}
	if err := f.h.SetMailDomain(ctx, "team-b.example.net", false, []string{"team_b"}, mailAdmin); err != nil {
		t.Fatal(err)
	}
	if s := f.h.MailDomainStates()["team-b.example.net"]; s != "draining" {
		t.Fatalf("off: %s", s)
	}
	if err := f.h.SetMailDomain(ctx, "unknown.example", true, nil, mailAdmin); statusOf(err) != 404 {
		t.Fatalf("unknown: %v", err)
	}
	if err := f.h.SetMailDomain(ctx, "team-b.example.net", true, []string{"no-such-group"}, mailAdmin); statusOf(err) != 400 {
		t.Fatalf("bad group: %v", err)
	}
	// An instance on autoconfig.team-b refuses turning it on again.
	if err := f.h.SetMailDomain(ctx, "team-b.example.net", false, nil, mailAdmin); err != nil {
		t.Fatal(err)
	}
	f.h.mu.Lock()
	f.h.st.Mail.Domains["team-b.example.net"] = state.MailDomain{Retired: true}
	f.h.mu.Unlock()
	f.h.mu.Lock()
	f.h.st.Instances["grafana-b"] = state.Instance{Template: "grafana", Hosts: map[string]string{"grafana": "autoconfig.team-b.example.net"}}
	f.h.mu.Unlock()
	if err := f.h.SetMailDomain(ctx, "team-b.example.net", true, nil, mailAdmin); statusOf(err) != 409 || !strings.Contains(err.Error(), "instance grafana-b uses autoconfig.team-b.example.net") {
		t.Fatalf("reserved host in use: %v", err)
	}
	// The main domain (on by default with core mail) drains too, once
	// another domain is primary... it's the primary here: refused.
	if err := f.h.SetMailDomain(ctx, "example.org", false, nil, mailAdmin); statusOf(err) != 409 {
		t.Fatalf("main primary off: %v", err)
	}
}

// TestAliasConflict409: aliases are addresses on a mail domain, unique
// Hub-wide: another's address, another's alias, a list, a reserved local
// part are 409 naming the owner; a non-mailbox is 404.
func TestAliasConflict409(t *testing.T) {
	f := newMailFixture(t)
	ctx := context.Background()
	if err := f.h.SetUserAliases(ctx, "alice", []string{"Sales@example.org", "sales@example.org"}, mailAdmin); err != nil {
		t.Fatal(err)
	}
	f.h.mu.RLock()
	got := strings.Join(f.h.st.Mail.Aliases[uuidAlice].Addresses, ",")
	f.h.mu.RUnlock()
	if got != "sales@example.org" {
		t.Fatalf("aliases %s", got)
	}
	f.h.mu.Lock()
	f.h.st.Mail.Lists = map[string]state.MailList{"team_b": {Domain: "example.org", Posting: "members"}}
	f.h.mu.Unlock()
	for addr, owner := range map[string]string{
		"bob@example.org":    "bob's address",
		"sales@example.org":  "alice's alias",
		"team_b@example.org": "the list of group team_b",
		"abuse@example.org":  "reserved for mail",
	} {
		err := f.h.SetUserAliases(ctx, "root", []string{addr}, mailAdmin)
		if statusOf(err) != 409 || !strings.Contains(err.Error(), owner) {
			t.Errorf("%s: %v, want 409 naming %q", addr, err, owner)
		}
	}
	if err := f.h.SetUserAliases(ctx, "root", []string{"x@other.example"}, mailAdmin); statusOf(err) != 400 {
		t.Errorf("off a mail domain: %v", err)
	}
	if err := f.h.SetUserAliases(ctx, "dave", []string{"d@example.org"}, mailAdmin); statusOf(err) != 404 {
		t.Errorf("no mailbox: %v", err)
	}
	// alice may keep her own alias.
	if err := f.h.SetUserAliases(ctx, "alice", []string{"sales@example.org", "info@example.org"}, mailAdmin); err != nil {
		t.Errorf("own alias kept: %v", err)
	}
}

// TestGroupListPosting: a group becomes a list (posting members by
// default, or anyone), an address conflict is 409, off removes it.
func TestGroupListPosting(t *testing.T) {
	f := newMailFixture(t)
	ctx := context.Background()
	if err := f.h.SetGroupList(ctx, "team_b", true, "example.org", "", mailAdmin); err != nil {
		t.Fatal(err)
	}
	f.h.mu.RLock()
	l := f.h.st.Mail.Lists["team_b"]
	f.h.mu.RUnlock()
	if l.Posting != "members" || l.Domain != "example.org" {
		t.Fatalf("list %+v", l)
	}
	if err := f.h.SetGroupList(ctx, "team_b", true, "example.org", "anyone", mailAdmin); err != nil {
		t.Fatal(err)
	}
	if err := f.h.SetGroupList(ctx, "team_b", true, "example.org", "everyone", mailAdmin); statusOf(err) != 400 {
		t.Fatalf("bad posting: %v", err)
	}
	f.sync(t)
	if d := f.mc.Last(); len(d.Lists) != 1 || d.Lists[0].Posting != "anyone" || d.Lists[0].Address != "team_b@example.org" {
		t.Fatalf("document lists %+v", d.Lists)
	}
	// The settings view lists it (the group page shows the current list).
	if v := f.h.MailSettingsView(); len(v.Lists) != 1 || v.Lists[0] != (MailListView{Group: "team_b", Address: "team_b@example.org", Domain: "example.org", Posting: "anyone"}) {
		t.Fatalf("view lists %+v", v.Lists)
	}
	// A group named like a person: its address is taken.
	f.people.mu.Lock()
	f.people.m.Groups["bob"] = directory.MemberGroup{ID: 9, Members: []string{"alice"}}
	f.people.mu.Unlock()
	if err := f.h.SetGroupList(ctx, "bob", true, "example.org", "", mailAdmin); statusOf(err) != 409 || !strings.Contains(err.Error(), "bob's address") {
		t.Fatalf("conflict: %v", err)
	}
	if err := f.h.SetGroupList(ctx, "team_b", true, "off.example", "", mailAdmin); statusOf(err) != 400 {
		t.Fatalf("not a mail domain: %v", err)
	}
	if err := f.h.SetGroupList(ctx, "team_b", false, "", "", mailAdmin); err != nil {
		t.Fatal(err)
	}
	f.h.mu.RLock()
	_, still := f.h.st.Mail.Lists["team_b"]
	f.h.mu.RUnlock()
	if still {
		t.Fatal("list kept after off")
	}
	if v := f.h.MailSettingsView(); v.Lists == nil || len(v.Lists) != 0 {
		t.Fatalf("view lists after off %+v", v.Lists)
	}
}

// TestHostMailDrainHub: drain makes every on domain draining (audited,
// actor host); domains lists on/draining/off, an off domain not retired
// still draining for the CLI.
func TestHostMailDrainHub(t *testing.T) {
	f := newMailFixture(t)
	withTeamB(t, f)
	audit := &fakeAudit{}
	f.h.SetAudit(audit)
	ctx := context.Background()
	if err := f.h.SetMailDomain(ctx, "team-b.example.net", true, nil, mailAdmin); err != nil {
		t.Fatal(err)
	}
	if got := f.h.HostMailDomains(); len(got) != 2 || got[0].State != "on" || got[1].State != "on" {
		t.Fatalf("before %+v", got)
	}
	rows := f.h.HostMailDrain(ctx)
	for _, r := range rows {
		if r.State != "draining" {
			t.Fatalf("after drain %+v", rows)
		}
	}
	if e := audit.lastOf("mail.domain"); e.Actor != HostActor {
		t.Fatalf("audit %+v", e)
	}
	f.h.mu.Lock()
	e := f.h.st.Mail.Domains["team-b.example.net"]
	e.Draining = false
	f.h.st.Mail.Domains["team-b.example.net"] = e
	f.h.mu.Unlock()
	if got := f.h.HostMailDomains(); got[1].State != "draining" {
		t.Fatalf("off, set not removed yet: %+v", got)
	}
	f.h.mu.Lock()
	e.Retired = true
	f.h.st.Mail.Domains["team-b.example.net"] = e
	f.h.mu.Unlock()
	if got := f.h.HostMailDomains(); got[1].State != "off" {
		t.Fatalf("retired: %+v", got)
	}
}

// TestPersonMailHelp: an administrator sees the aliases; a caller who
// may not help is refused.
func TestPersonMailHelp(t *testing.T) {
	f := newMailFixture(t)
	ctx := context.Background()
	f.h.SetUserAliases(ctx, "alice", []string{"sales@example.org"}, mailAdmin)
	v, err := f.h.PersonMail(ctx, &directory.Caller{User: "root", Admin: true}, "alice")
	if err != nil || strings.Join(v.Aliases, ",") != "sales@example.org" || v.Addresses[0] != "alice@example.org" {
		t.Fatalf("admin view %+v %v", v, err)
	}
	if _, err := f.h.PersonMail(ctx, &directory.Caller{User: "bob"}, "alice"); err == nil {
		t.Fatal("a non-helper read someone's mail")
	}
}

// TestMailLANOnlyRefusalPodman: under rootless Podman the settings view
// says why LAN-only isn't possible; under Docker it says nothing.
func TestMailLANOnlyRefusalPodman(t *testing.T) {
	f := newMailFixture(t)
	if v := f.h.MailSettingsView(); v.SubmissionLANOnlyRefusal != "" {
		t.Fatalf("docker: %q", v.SubmissionLANOnlyRefusal)
	}
	f.h.cfg.Runtime = runtime.KindPodman
	if v := f.h.MailSettingsView(); v.SubmissionLANOnlyRefusal != "LAN-only needs the real client address; rootless Podman rewrites it" {
		t.Fatalf("podman: %q", v.SubmissionLANOnlyRefusal)
	}
}

// wantFieldErr: err is a FieldError of status, field and code with
// exactly text.
func wantFieldErr(t *testing.T, name string, err error, status int, field, code, text string) {
	t.Helper()
	var fe *FieldError
	if !errors.As(err, &fe) {
		t.Errorf("%s: %v is no field refusal", name, err)
		return
	}
	if statusOf(err) != status || fe.Field != field || fe.Code != code || err.Error() != text {
		t.Errorf("%s: %d %q %q %q, want %d %q %q %q", name, statusOf(err), fe.Field, fe.Code, err.Error(), status, field, code, text)
	}
}

// TestMailSettingsViewAdditions (Plan 7d): the main domain is main, an
// added one isn't; bounds are the checks' constants; the default size
// is 10 GiB until set, then what was set, kept when absent.
func TestMailSettingsViewAdditions(t *testing.T) {
	f := newMailFixture(t)
	withTeamB(t, f)
	v := f.h.MailSettingsView()
	mains := map[string]bool{}
	for _, d := range v.Domains {
		mains[d.Name] = d.Main
	}
	if len(mains) != 2 || !mains["example.org"] || mains["team-b.example.net"] {
		t.Fatalf("main %v", mains)
	}
	want := MailBounds{
		JunkScore: MailBound{1, 99}, RejectScore: MailBound{2, 100},
		RecipientsPerHour: MailBound{1, 100000}, RecipientsPerDay: MailBound{1, 100000},
		QuotaBytes: MailBound{1, 1 << 40}, QuotaRows: MailBound{0, 100}, ListEntries: MailBound{0, 1000},
		RelayPort: MailBound{1, 65535}, DurationHours: MailBound{24, 8760},
	}
	if v.Bounds != want {
		t.Fatalf("bounds %+v, want %+v", v.Bounds, want)
	}
	if v.QuotaDefaultBytes != 10<<30 {
		t.Fatalf("default %d", v.QuotaDefaultBytes)
	}
	ctx := context.Background()
	in := goodMailSettings()
	two := int64(2) << 30
	in.QuotaDefaultBytes = &two
	if err := f.h.SetMailSettings(ctx, in, mailAdmin); err != nil {
		t.Fatal(err)
	}
	if v := f.h.MailSettingsView(); v.QuotaDefaultBytes != two {
		t.Fatalf("default set %d", v.QuotaDefaultBytes)
	}
	if err := f.h.SetMailSettings(ctx, goodMailSettings(), mailAdmin); err != nil {
		t.Fatal(err)
	}
	if v := f.h.MailSettingsView(); v.QuotaDefaultBytes != two {
		t.Fatalf("default absent: %d, want it kept", v.QuotaDefaultBytes)
	}
}

// TestMailQuotaRecords (Plan 7d): rows without ids get the next q-<n>
// in order; kept ids stay; an id is never handed out twice in the list;
// an unknown id and a group listed twice are refused; the old UI's body
// (no ids) still saves.
func TestMailQuotaRecords(t *testing.T) {
	f := newMailFixture(t)
	ctx := context.Background()
	save := func(rows ...state.MailQuotaRow) error {
		in := goodMailSettings()
		in.Quotas = rows
		return f.h.SetMailSettings(ctx, in, mailAdmin)
	}
	ids := func() string {
		var out []string
		for _, q := range f.h.MailSettingsView().Quotas {
			out = append(out, fmt.Sprintf("%s:%s:%d", q.ID, q.Group, q.Bytes>>30))
		}
		return strings.Join(out, ",")
	}
	if err := save(state.MailQuotaRow{Group: "team_b", Bytes: 20 << 30}, state.MailQuotaRow{Group: "mail_users", Bytes: 5 << 30}); err != nil {
		t.Fatal(err)
	}
	if got := ids(); got != "q-1:team_b:20,q-2:mail_users:5" {
		t.Fatalf("first save %s", got)
	}
	if err := save(state.MailQuotaRow{ID: "q-2", Group: "mail_users", Bytes: 6 << 30}, state.MailQuotaRow{Group: "lldap_admin", Bytes: 7 << 30}); err != nil {
		t.Fatal(err)
	}
	if got := ids(); got != "q-2:mail_users:6,q-3:lldap_admin:7" {
		t.Fatalf("kept and added %s", got)
	}
	// q-3 dropped, then a new row: never q-3 again.
	if err := save(state.MailQuotaRow{ID: "q-2", Group: "mail_users", Bytes: 6 << 30}); err != nil {
		t.Fatal(err)
	}
	if err := save(state.MailQuotaRow{ID: "q-2", Group: "mail_users", Bytes: 6 << 30}, state.MailQuotaRow{Group: "team_b", Bytes: 1 << 30}); err != nil {
		t.Fatal(err)
	}
	if got := ids(); got != "q-2:mail_users:6,q-4:team_b:1" {
		t.Fatalf("no id reused %s", got)
	}
	err := save(state.MailQuotaRow{ID: "q-9", Group: "team_b", Bytes: 1 << 30})
	wantFieldErr(t, "unknown id", err, 400, "quotas.record.q-9", CodeUnknown, "quota row q-9 isn't one of the saved rows: reload and try again")
	err = save(state.MailQuotaRow{ID: "q-3", Group: "team_b", Bytes: 1 << 30})
	wantFieldErr(t, "a dropped id", err, 400, "quotas.record.q-3", CodeUnknown, "quota row q-3 isn't one of the saved rows: reload and try again")
	err = save(state.MailQuotaRow{ID: "q-2", Group: "team_b", Bytes: 1 << 30}, state.MailQuotaRow{Group: "team_b", Bytes: 2 << 30})
	wantFieldErr(t, "group twice", err, 400, "quotas.record.q-5.group", CodeTaken, "quota rows: group team_b is listed twice")
	err = save(state.MailQuotaRow{ID: "q-2", Group: "team_b", Bytes: 1 << 30}, state.MailQuotaRow{ID: "q-2", Group: "mail_users", Bytes: 2 << 30})
	wantFieldErr(t, "id twice", err, 400, "quotas.record.q-2", CodeTaken, "quota rows: row q-2 is listed twice")
	if got := ids(); got != "q-2:mail_users:6,q-4:team_b:1" {
		t.Fatalf("a refused save changed the rows: %s", got)
	}
	// The old UI: rows without ids, in the textarea's order.
	if err := save(state.MailQuotaRow{Group: "mail_users", Bytes: 3 << 30}, state.MailQuotaRow{Group: "team_b", Bytes: 20 << 30}); err != nil {
		t.Fatal(err)
	}
	if got := ids(); got != "q-5:mail_users:3,q-6:team_b:20" {
		t.Fatalf("old body %s", got)
	}
}

// TestMailSettingsFieldRefusals (Plan 7d): every refusal names its field
// and code, its text unchanged.
func TestMailSettingsFieldRefusals(t *testing.T) {
	f := newMailFixture(t)
	withTeamB(t, f)
	ctx := context.Background()
	const spam = "spam scores must satisfy 1 ≤ junk < reject ≤ 100"
	const durations = "dkim_rotate and former_retention must be durations from 24h to 8760h"
	relay := func(host string, port int, user, inc string) json.RawMessage {
		b, _ := json.Marshal(map[string]any{"host": host, "port": port, "username": user, "spf_include": inc})
		return b
	}
	i64 := func(n int64) *int64 { return &n }
	str := func(s string) *string { return &s }
	many := make([]state.MailQuotaRow, 101)
	for i := range many {
		many[i] = state.MailQuotaRow{Group: "team_b", Bytes: 1}
	}
	for _, c := range []struct {
		name               string
		mod                func(*MailSettingsInput)
		field, code, error string
	}{
		{"junk 0", func(in *MailSettingsInput) { in.Spam.JunkScore = 0 }, "spam.junk_score", CodeInvalid, spam},
		{"junk 100", func(in *MailSettingsInput) { in.Spam.JunkScore, in.Spam.RejectScore = 100, 100 }, "spam.junk_score", CodeInvalid, spam},
		{"junk = reject", func(in *MailSettingsInput) { in.Spam.JunkScore = 15 }, "spam.reject_score", CodeInvalid, spam},
		{"reject 4 junk 5", func(in *MailSettingsInput) { in.Spam.RejectScore = 4 }, "spam.reject_score", CodeInvalid, spam},
		{"reject 101", func(in *MailSettingsInput) { in.Spam.RejectScore = 101 }, "spam.reject_score", CodeInvalid, spam},
		{"limit hour 0", func(in *MailSettingsInput) { in.Limits.RecipientsPerHour = 0 }, "limits.recipients_per_hour", CodeInvalid, "limits must be 1 to 100000"},
		{"limit day 100001", func(in *MailSettingsInput) { in.Limits.RecipientsPerDay = 100001 }, "limits.recipients_per_day", CodeInvalid, "limits must be 1 to 100000"},
		{"allow", func(in *MailSettingsInput) { in.Spam.Allow = []string{"not a domain"} }, "spam.allow", CodeInvalid, `allow entry "not a domain" isn't a domain or an address`},
		{"block", func(in *MailSettingsInput) { in.Spam.Block = []string{"@example.net"} }, "spam.block", CodeInvalid, `block entry "@example.net" isn't a domain or an address`},
		{"101 rows", func(in *MailSettingsInput) { in.Quotas = many }, "quotas", CodeTooMany, "at most 100 quota rows"},
		{"no group", func(in *MailSettingsInput) { in.Quotas = []state.MailQuotaRow{{Group: "nope", Bytes: 1}} }, "quotas.record.q-1.group", CodeUnknown, `quota row: no group "nope"`},
		{"size 0", func(in *MailSettingsInput) { in.Quotas = []state.MailQuotaRow{{Group: "team_b", Bytes: 0}} }, "quotas.record.q-1.bytes", CodeInvalid, "quota row team_b: the size must be more than 0 and at most 1 TiB"},
		{"size over 1 TiB", func(in *MailSettingsInput) {
			in.Quotas = []state.MailQuotaRow{{Group: "team_b", Bytes: state.MaxMailQuotaBytes + 1}}
		}, "quotas.record.q-1.bytes", CodeInvalid, "quota row team_b: the size must be more than 0 and at most 1 TiB"},
		{"default 0", func(in *MailSettingsInput) { in.QuotaDefaultBytes = i64(0) }, "quota_default_bytes", CodeInvalid, "the default mailbox size must be more than 0 and at most 1 TiB"},
		{"default over 1 TiB", func(in *MailSettingsInput) { in.QuotaDefaultBytes = i64(state.MaxMailQuotaBytes + 1) }, "quota_default_bytes", CodeInvalid, "the default mailbox size must be more than 0 and at most 1 TiB"},
		{"relay host", func(in *MailSettingsInput) { in.Relay = relay("bad host", 587, "", "") }, "relay.host", CodeInvalid, `relay host "bad host" isn't a host name`},
		{"relay port", func(in *MailSettingsInput) { in.Relay = relay("smtp.example.net", 0, "", "") }, "relay.port", CodeInvalid, "relay port must be 1 to 65535"},
		{"relay username", func(in *MailSettingsInput) { in.Relay = relay("smtp.example.net", 587, "a\nb", "") }, "relay.username", CodeInvalid, "the relay username must be one line of at most 255 characters"},
		{"relay spf_include", func(in *MailSettingsInput) { in.Relay = relay("smtp.example.net", 587, "", "-bad-") }, "relay.spf_include", CodeInvalid, `relay spf_include "-bad-" isn't a host name`},
		{"dkim_rotate", func(in *MailSettingsInput) { in.DKIMRotate = str("1h") }, "dkim_rotate", CodeInvalid, durations},
		{"former_retention", func(in *MailSettingsInput) { in.FormerRetention = str("9000h") }, "former_retention", CodeInvalid, durations},
		{"primary unknown", func(in *MailSettingsInput) { in.PrimaryDomain = "other.example" }, "primary_domain", CodeInvalid, "the primary domain must be the main domain or an assignable added domain"},
		{"primary mail off", func(in *MailSettingsInput) { in.PrimaryDomain = "team-b.example.net" }, "primary_domain", CodeInvalid, "turn mail on for team-b.example.net first"},
	} {
		in := goodMailSettings()
		c.mod(&in)
		wantFieldErr(t, c.name, f.h.SetMailSettings(ctx, in, mailAdmin), 400, c.field, c.code, c.error)
	}
	// A save that needs the fresh sign-in, without one: Plan 6's kind,
	// the text unchanged.
	in := goodMailSettings()
	in.DKIMRotate = str("2160h")
	err := f.h.SetMailSettings(ctx, in, mailAdmin)
	if statusOf(err) != 403 || KindOf(err) != KindFreshAuthRequired || err.Error() != "changing the relay, DKIM rotation or former retention needs a fresh sign-in" {
		t.Errorf("no proof: %d %q %q", statusOf(err), KindOf(err), err)
	}

	// SetMailDomain.
	err = f.h.SetMailDomain(ctx, "example.org", false, nil, mailAdmin)
	wantFieldErr(t, "primary off", err, 409, "domains.example.org", CodeInUse, "example.org is the primary mail domain: pick another one first")
	err = f.h.SetMailDomain(ctx, "team-b.example.net", true, []string{"no-such-group"}, mailAdmin)
	wantFieldErr(t, "domain group", err, 400, "domains.team-b.example.net.groups", CodeUnknown, `no group "no-such-group"`)
	f.h.mu.Lock()
	f.h.st.Instances["grafana-b"] = state.Instance{Template: "grafana", Hosts: map[string]string{"grafana": "autoconfig.team-b.example.net"}}
	f.h.mu.Unlock()
	err = f.h.SetMailDomain(ctx, "team-b.example.net", true, nil, mailAdmin)
	wantFieldErr(t, "reserved host", err, 409, "domains.team-b.example.net", CodeInUse, "instance grafana-b uses autoconfig.team-b.example.net, which mail reserves on team-b.example.net: move it first")
	if by := InUseBy(err); len(by) != 1 || by[0] != (InUseRef{Kind: "instance", ID: "grafana-b"}) {
		t.Errorf("reserved host by %v", by)
	}
}
