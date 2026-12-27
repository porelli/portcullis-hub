package httpapi

import (
	"context"
	"encoding/json"
	"maps"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/mailprovider/mailprovidertest"
)

// groupMailEnv: newImpEnv (root and ann administrators, bob holding
// sign_in_help, carol and dana in inviters) with core mail on, the fake
// mailctl wired and mail_users {alice, bob}.
func groupMailEnv(t *testing.T) *impEnv {
	t.Helper()
	e := newImpEnv(t)
	e.ll.AddGroup("mail_users", "alice", "bob")
	mc := mailprovidertest.New(t)
	h := e.s.Hub
	h.SetMailAPI(mc.Client())
	h.SetMailCoreForTest(true, "mail.example.org")
	h.WireMailForTest("mailsrv")
	h.SyncMailForTest(context.Background())
	return e
}

func mailListAudits(t *testing.T, e *impEnv) int {
	t.Helper()
	n := 0
	for _, a := range readAudit(t, e.audit) {
		if a.Action == "mail.list" {
			n++
		}
	}
	return n
}

// TestGroupMailRoutesOnPeople (Next.js UI Plan 9c Task 2): on the people
// listener GET /api/mail/settings and PUT …/mail-list answer
// administrators only; the GET answers the lists' view only (mail,
// kubernetes, domains {name, state}, lists), never the relay, the quotas,
// a pending removal or the Hub's fresh sign-in parameters; anyone else,
// a delegate and an impersonated session are refused and change nothing.
func TestGroupMailRoutesOnPeople(t *testing.T) {
	e := groupMailEnv(t)
	const put = `{"enabled":true,"domain":"example.org","posting":"anyone"}`
	// Not an administrator: a delegate (bob) and anyone else (carol).
	for _, who := range []string{"bob", "carol"} {
		if r, b := doAs(t, e.people, who, "GET", "/api/mail/settings", ""); r.StatusCode != 403 || !strings.Contains(b, "admins only") {
			t.Errorf("%s GET = %d %s, want 403", who, r.StatusCode, b)
		}
		if r, b := doAs(t, e.people, who, "PUT", "/api/directory/groups/hr/mail-list", put); r.StatusCode != 403 {
			t.Errorf("%s PUT = %d %s, want 403", who, r.StatusCode, b)
		}
	}
	if n := mailListAudits(t, e); n != 0 {
		t.Fatalf("refused PUTs audited %d mail.list entries", n)
	}
	if len(e.s.Hub.MailSettingsView().Lists) != 0 {
		t.Fatal("a refused PUT made a list")
	}

	// An administrator: the PUT makes the list (204, audited mail.list).
	if r, b := doAs(t, e.people, "ann", "PUT", "/api/directory/groups/hr/mail-list", put); r.StatusCode != 204 {
		t.Fatalf("admin PUT = %d %s", r.StatusCode, b)
	}
	if n := mailListAudits(t, e); n != 1 {
		t.Errorf("mail.list audited %d times, want 1", n)
	}
	r, b := doAs(t, e.people, "ann", "GET", "/api/mail/settings", "")
	if r.StatusCode != 200 || r.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("admin GET = %d %s", r.StatusCode, b)
	}
	var got map[string]json.RawMessage
	if err := json.Unmarshal([]byte(b), &got); err != nil {
		t.Fatal(err)
	}
	keys := make([]string, 0, len(got))
	for k := range got {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	if !slices.Equal(keys, []string{"domains", "kubernetes", "lists", "mail"}) {
		t.Errorf("people GET keys = %v, want domains kubernetes lists mail only", keys)
	}
	var v GroupMailView
	if err := json.Unmarshal([]byte(b), &v); err != nil {
		t.Fatal(err)
	}
	full := e.s.Hub.MailSettingsView()
	if v.Mail != "on" || v.Kubernetes != full.Kubernetes || len(v.Domains) != len(full.Domains) || len(v.Domains) == 0 {
		t.Errorf("people GET = %+v, full %+v", v, full)
	}
	for i, d := range full.Domains {
		if v.Domains[i] != (GroupMailDomain{Name: d.Name, State: d.State}) {
			t.Errorf("domain %d = %+v, want %s %s", i, v.Domains[i], d.Name, d.State)
		}
	}
	want := []hub.MailListView{{Group: "hr", Address: "hr@example.org", Domain: "example.org", Posting: "anyone"}}
	if !slices.Equal(v.Lists, []GroupMailList{{Group: "hr", Address: "hr@example.org", Domain: "example.org", Posting: "anyone"}}) {
		t.Errorf("lists = %+v, want %+v", v.Lists, want)
	}
	for _, secret := range []string{"relay", "quotas", "pending_removal", "fresh_auth", "password"} {
		if strings.Contains(b, secret) {
			t.Errorf("people GET carries %q: %s", secret, b)
		}
	}

	// root signed in as bob: the GET is refused (bob's rights), the PUT
	// before any handler (impersonating), and nothing changes.
	out := e.start(t, e.people, "root", "bob")
	imp := map[string]string{ImpersonationHeader: out.ID}
	if r, b := doH(t, e.people, "bob", "GET", "/api/mail/settings", "", imp); r.StatusCode != 403 {
		t.Errorf("impersonated GET = %d %s, want 403", r.StatusCode, b)
	}
	r, b = doH(t, e.people, "bob", "PUT", "/api/directory/groups/hr/mail-list", `{"enabled":false,"domain":"","posting":""}`, imp)
	if r.StatusCode != 403 || r.Header.Get(ErrorKindHeader) != hub.KindImpersonating {
		t.Errorf("impersonated PUT = %d kind %q %s, want 403 impersonating", r.StatusCode, r.Header.Get(ErrorKindHeader), b)
	}
	if n := mailListAudits(t, e); n != 1 {
		t.Errorf("after the refusals mail.list audited %d times, want 1", n)
	}
	if !slices.Equal(e.s.Hub.MailSettingsView().Lists, want) {
		t.Error("an impersonated PUT changed the list")
	}

	// No other mail admin route is on people: PUT on the settings path,
	// whose GET people has, is a 405 naming only that.
	if r, b := doAs(t, e.people, "root", "PUT", "/api/mail/settings", `{}`); r.StatusCode != 405 || r.Header.Get("Allow") != "GET, HEAD" {
		t.Errorf("people PUT /api/mail/settings = %d Allow %q %s", r.StatusCode, r.Header.Get("Allow"), b)
	}
	for _, rt := range [][3]string{
		{"GET", "/api/mail/status", ""}, {"GET", "/api/mail/checks", ""},
		{"PUT", "/api/mail/domains/example.org", `{"enabled":true,"groups":[]}`},
		{"POST", "/api/mail/actions/dkim-rotate", `{"domain":"example.org"}`},
		{"POST", "/api/mail/confirm-removal", `{"accounts":[]}`},
	} {
		if r, _ := doAs(t, e.people, "root", rt[0], rt[1], rt[2]); r.StatusCode != 404 {
			t.Errorf("people %s %s = %d, want 404", rt[0], rt[1], r.StatusCode)
		}
	}
}

// TestGroupMailRoutesHubUnchanged: on the Hub listener both routes
// answer as before (the full settings with fresh_auth; the PUT 204).
func TestGroupMailRoutesHubUnchanged(t *testing.T) {
	e := groupMailEnv(t)
	for _, srv := range []*httptest.Server{e.hub} {
		if r, b := doAs(t, srv, "bob", "GET", "/api/mail/settings", ""); r.StatusCode != 403 {
			t.Errorf("holder GET = %d %s", r.StatusCode, b)
		}
		if r, b := doAs(t, srv, "ann", "PUT", "/api/directory/groups/hr/mail-list", `{"enabled":true,"domain":"example.org","posting":"members"}`); r.StatusCode != 204 {
			t.Fatalf("admin PUT = %d %s", r.StatusCode, b)
		}
		r, b := doAs(t, srv, "ann", "GET", "/api/mail/settings", "")
		if r.StatusCode != 200 {
			t.Fatalf("admin GET = %d %s", r.StatusCode, b)
		}
		for _, k := range []string{`"fresh_auth":`, `"relay":`, `"quotas":`, `"pending_removal":`, `"bounds":`, `"lists":[{"group":"hr","address":"hr@example.org","domain":"example.org","posting":"members"}]`} {
			if !strings.Contains(b, k) {
				t.Errorf("hub GET lacks %s: %s", k, b)
			}
		}
	}
}

// TestGroupMailListIsReducedType: the people body's lists have their own
// type, so a field added to the admin's hub.MailListView can't reach
// people.<domain>.
func TestGroupMailListIsReducedType(t *testing.T) {
	if got := reflect.TypeOf(GroupMailView{}.Lists).Elem(); got == reflect.TypeOf(hub.MailListView{}) {
		t.Errorf("GroupMailView.Lists is %v", got)
	}
}

// sortedKeys are a decoded JSON object's keys, sorted.
func sortedKeys(m map[string]any) []string {
	return slices.Sorted(maps.Keys(m))
}

// jsonKeys collects every object key at any depth of a decoded JSON value.
func jsonKeys(v any, into map[string]bool) {
	switch x := v.(type) {
	case map[string]any:
		for k, c := range x {
			into[k] = true
			jsonKeys(c, into)
		}
	case []any:
		for _, c := range x {
			jsonKeys(c, into)
		}
	}
}

// TestGroupMailPeopleBodyExactKeys (Next.js UI Plan 11 Task 1): with
// everything the Hub listener's GET /api/mail/settings can carry (a relay
// with a stored password, a quota record, a pending removal, the bounds,
// a draining domain), the people listener's body has exactly the reduced
// keys at every level.
func TestGroupMailPeopleBodyExactKeys(t *testing.T) {
	e := groupMailEnv(t)
	const relayHost = "smtp.relay-host.example.net"

	// A second mail domain, turned on then off: draining.
	secret := strings.Repeat("d", 40)
	_, fsrv := newFakeDomainsService(t, secret)
	sf := filepath.Join(t.TempDir(), "api-secret")
	if err := os.WriteFile(sf, []byte(secret+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	e.s.Hub.SetDomainsAPI(domains.New(fsrv.URL, sf))
	mustDo(t, e.hub, "root", "POST", "/api/domains", enrollBody("team-b.example.net", dnsToken), 202)
	for _, on := range []string{"true", "false"} {
		mustDo(t, e.hub, "root", "PUT", "/api/mail/domains/team-b.example.net", `{"enabled":`+on+`,"groups":[]}`, 200)
	}
	mustDo(t, e.hub, "ann", "PUT", "/api/directory/groups/hr/mail-list", `{"enabled":true,"domain":"example.org","posting":"members"}`, 204)
	// The relay (with its password) and one quota record.
	mustDo(t, e.hub, "ann", "PUT", "/api/mail/settings", strings.Replace(
		mailSettingsBody(`"relay":{"host":"`+relayHost+`","port":587,"username":"relay-user","spf_include":"","password":"relay-pw"},"code":"c","code_verifier":"v","nonce":"n"`),
		`"quotas":[]`, `"quotas":[{"group":"hr","bytes":1073741824}]`, 1), 200)
	// Every mail account gone at once: mailctl refuses, a removal waits.
	e.ll.RemoveMember("mail_users", "alice")
	e.ll.RemoveMember("mail_users", "bob")
	e.s.Hub.SyncMailForTest(context.Background())

	// The servers as the default will be after Plan 11 Task 6.
	e.s.NextUI = true
	e.s.uiFS = nextUIDist()
	hh, err := e.s.Handler()
	if err != nil {
		t.Fatal(err)
	}
	ph, err := e.s.PeopleHandler()
	if err != nil {
		t.Fatal(err)
	}
	hubSrv, people := httptest.NewServer(hh), httptest.NewServer(ph)
	t.Cleanup(hubSrv.Close)
	t.Cleanup(people.Close)

	// The fixture is complete: the Hub listener carries all of it.
	b := mustDo(t, hubSrv, "ann", "GET", "/api/mail/settings", "", 200)
	var full struct {
		hub.MailSettingsView
		FreshAuth map[string]any `json:"fresh_auth"`
	}
	if err := json.Unmarshal([]byte(b), &full); err != nil {
		t.Fatal(err)
	}
	if full.Relay == nil || full.Relay.Host != relayHost || full.Relay.Username != "relay-user" || !full.Relay.PasswordSet ||
		len(full.Quotas) == 0 || full.PendingRemoval == nil || full.Bounds == (hub.MailBounds{}) || len(full.FreshAuth) == 0 {
		t.Fatalf("hub GET is missing part of the fixture: %s", b)
	}
	states := map[string]string{}
	for _, d := range full.Domains {
		states[d.Name] = d.State
	}
	if len(states) != 2 || states["team-b.example.net"] != "draining" {
		t.Fatalf("domains = %v, want two with team-b.example.net draining", states)
	}

	b = mustDo(t, people, "ann", "GET", "/api/mail/settings", "", 200)
	var got map[string]any
	if err := json.Unmarshal([]byte(b), &got); err != nil {
		t.Fatal(err)
	}
	if keys := sortedKeys(got); !slices.Equal(keys, []string{"domains", "kubernetes", "lists", "mail"}) {
		t.Errorf("top-level keys = %v", keys)
	}
	for field, want := range map[string][]string{
		"domains": {"name", "state"},
		"lists":   {"address", "domain", "group", "posting"},
	} {
		items, _ := got[field].([]any)
		if len(items) == 0 {
			t.Errorf("%s is empty: %s", field, b)
		}
		for i, it := range items {
			m, _ := it.(map[string]any)
			if keys := sortedKeys(m); !slices.Equal(keys, want) {
				t.Errorf("%s[%d] keys = %v, want %v", field, i, keys, want)
			}
		}
	}
	all := map[string]bool{}
	jsonKeys(got, all)
	for _, k := range []string{"relay", "quotas", "pending_removal", "fresh_auth", "bounds", "password", "hostname", "primary_domain"} {
		if all[k] {
			t.Errorf("people GET has a %q key: %s", k, b)
		}
	}
	if strings.Contains(b, relayHost) {
		t.Errorf("people GET carries the relay host: %s", b)
	}
}
