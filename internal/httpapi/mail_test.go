package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/mailprovider"
	"github.com/portcullis/hub/internal/mailprovider/mailprovidertest"
)

// mailHelpEnv: newHelpEnv (bob holds sign_in_help, ann and root are
// administrators) with alice and bob in mail_users, core mail on and the
// fake mailctl wired; alice has one mail password.
func mailHelpEnv(t *testing.T) (*helpEnv, *mailprovidertest.Server, string) {
	t.Helper()
	e := newHelpEnv(t)
	e.ll.AddGroup("mail_users", "alice", "bob")
	mc := mailprovidertest.New(t)
	h := e.s.Hub
	h.SetMailAPI(mc.Client())
	h.SetMailCoreForTest(true, "mail.example.org")
	h.WireMailForTest("mailsrv")
	h.SyncMailForTest(context.Background())
	r, b := doAs(t, e.people, "alice", "POST", "/api/me/mail/passwords", `{"label":"phone","expiry":"none","code":"c","code_verifier":"v","nonce":"n"}`)
	if r.StatusCode != 201 {
		t.Fatalf("create %d %s", r.StatusCode, b)
	}
	_, after, _ := strings.Cut(b, `"id":"`)
	id, _, _ := strings.Cut(after, `"`)
	return e, mc, id
}

// TestMailRoutesAdminOnly: the admin mail routes are 403 for everyone
// but administrators and 404 on the people listener; a sign_in_help
// holder may read a person's mail (aliases []) and revoke a password,
// never set aliases; someone else gets 403.
func TestMailRoutesAdminOnly(t *testing.T) {
	e, mc, id := mailHelpEnv(t)
	admin := [][3]string{
		{"GET", "/api/mail/settings", ""}, {"PUT", "/api/mail/settings", `{}`}, {"GET", "/api/mail/status", ""}, {"GET", "/api/mail/checks", ""},
		{"PUT", "/api/mail/domains/example.org", `{"enabled":true,"groups":[]}`}, {"PUT", "/api/directory/groups/hr/mail-list", `{"enabled":false,"domain":"","posting":""}`},
		{"POST", "/api/mail/actions/dkim-rotate", `{"domain":"example.org"}`},
		{"POST", "/api/mail/confirm-removal", `{"accounts":[]}`},
	}
	for _, rt := range admin {
		if r, _ := doAs(t, e.hub, "bob", rt[0], rt[1], rt[2]); r.StatusCode != 403 {
			t.Errorf("holder %s %s = %d", rt[0], rt[1], r.StatusCode)
		}
		// A group page's two mail list routes are on people too
		// (TestGroupMailRoutesOnPeople); none of the others.
		if slices.Contains(peopleGroupMailRoutes, rt[0]+" "+strings.Replace(rt[1], "/hr/", "/{group}/", 1)) {
			if r, _ := doAs(t, e.people, "bob", rt[0], rt[1], rt[2]); r.StatusCode != 403 {
				t.Errorf("people listener holder %s %s = %d", rt[0], rt[1], r.StatusCode)
			}
			continue
		}
		want := 404
		if rt[0] == "PUT" && rt[1] == "/api/mail/settings" {
			want = 405 // people has this path's GET only
		}
		if r, _ := doAs(t, e.people, "root", rt[0], rt[1], rt[2]); r.StatusCode != want {
			t.Errorf("people listener %s %s = %d, want %d", rt[0], rt[1], r.StatusCode, want)
		}
	}
	if r, b := doAs(t, e.hub, "ann", "GET", "/api/mail/settings", ""); r.StatusCode != 200 || !strings.Contains(b, `"mail":"on"`) || !strings.Contains(b, `"pending_removal":null`) {
		t.Fatalf("admin settings %d %s", r.StatusCode, b)
	}
	if r, b := doAs(t, e.hub, "ann", "POST", "/api/mail/confirm-removal", `{"accounts":[]}`); r.StatusCode != 409 || !strings.Contains(b, "no mass removal is waiting") {
		t.Fatalf("confirm without pending %d %s", r.StatusCode, b)
	}
	if r, b := doAs(t, e.hub, "ann", "PUT", "/api/directory/users/alice/mail", `{"aliases":["sales@example.org"]}`); r.StatusCode != 200 || !strings.Contains(b, "sales@example.org") {
		t.Fatalf("admin aliases %d %s", r.StatusCode, b)
	}
	// The holder: GET (aliases []) and DELETE on both listeners; never PUT.
	r, b := doAs(t, e.people, "bob", "GET", "/api/directory/users/alice/mail", "")
	if r.StatusCode != 200 || !strings.Contains(b, `"aliases":[]`) || !strings.Contains(b, `"label":"phone"`) || strings.Contains(b, "mailpw-") {
		t.Fatalf("holder read %d %s", r.StatusCode, b)
	}
	if r, _ := doAs(t, e.people, "bob", "PUT", "/api/directory/users/alice/mail", `{"aliases":[]}`); r.StatusCode != 403 {
		t.Fatalf("holder PUT %d", r.StatusCode)
	}
	if r, _ := doAs(t, e.people, "carol", "GET", "/api/directory/users/alice/mail", ""); r.StatusCode != 403 {
		t.Fatalf("someone else %d", r.StatusCode)
	}
	if r, b := doAs(t, e.people, "bob", "DELETE", "/api/directory/users/alice/mail/passwords/"+id, ""); r.StatusCode != 204 {
		t.Fatalf("holder revoke %d %s", r.StatusCode, b)
	}
	e.s.Hub.Wait()
	if len(mc.Creds("alice")) != 0 {
		t.Fatal("not revoked")
	}
	// Status: never a credential.
	if r, b := doAs(t, e.hub, "ann", "GET", "/api/mail/status", ""); r.StatusCode != 200 || !strings.Contains(b, `"reachable":true`) || strings.Contains(b, "mailpw-") {
		t.Fatalf("status %d %s", r.StatusCode, b)
	}
}

// TestHostMailDrain: POST /host/mail/drain → 202, every mail domain
// draining (audited, actor host); GET /host/mail/domains; neither on a
// TCP listener.
func TestHostMailDrain(t *testing.T) {
	e, _, _ := mailHelpEnv(t)
	for _, srv := range []string{"hub", "people"} {
		s := e.hub
		if srv == "people" {
			s = e.people
		}
		for _, rt := range [][2]string{{"POST", "/host/mail/drain"}, {"GET", "/host/mail/domains"}} {
			if r, _ := doAs(t, s, "root", rt[0], rt[1], ""); r.StatusCode != 404 {
				t.Errorf("%s %s %s = %d", srv, rt[0], rt[1], r.StatusCode)
			}
		}
	}
	dir, _ := os.MkdirTemp("", "hm")
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "h.sock")
	l, err := ListenHost(sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: HostHandler(e.s.Hub)}
	go srv.Serve(l)
	defer srv.Close()
	c := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", sock)
	}}}
	get := func() string {
		resp, err := c.Get("http://hub/host/mail/domains")
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		return strings.TrimSpace(string(b))
	}
	if got := get(); got != `[{"name":"example.org","state":"on"}]` {
		t.Fatalf("domains %s", got)
	}
	resp, err := c.Post("http://hub/host/mail/drain", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 202 || !strings.Contains(string(b), `{"domains":[{"name":"example.org","state":"draining"}]}`) {
		t.Fatalf("drain %d %s", resp.StatusCode, b)
	}
	if got := get(); got != `[{"name":"example.org","state":"draining"}]` {
		t.Fatalf("after %s", got)
	}
	found := false
	for _, a := range readAudit(t, e.audit) {
		found = found || (a.Action == "mail.domain" && a.Actor == "host")
	}
	if !found {
		t.Fatal("no mail.domain audit by host")
	}
}

// TestMailStatusToolTwin: mail_status is the one mail tool: class R,
// admin scope, twin GET /api/mail/status, no arguments; it answers the
// route's JSON (never a credential).
func TestMailStatusToolTwin(t *testing.T) {
	e, _, _ := mailHelpEnv(t)
	e.s.registerMCPTools()
	var found []Tool
	for _, scope := range []string{ScopeAdmin, ScopePeople} {
		for _, tl := range e.s.tools(scope) {
			if strings.Contains(tl.Name, "mail") {
				found = append(found, tl)
			}
		}
	}
	if len(found) != 1 || found[0].Name != "mail_status" || found[0].Class != ClassRead || found[0].Scope != ScopeAdmin || found[0].Twin != "GET /api/mail/status" {
		t.Fatalf("mail tools %+v", found)
	}
	out, err := found[0].Run(context.Background(), nil, []byte(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(out)
	_, route := doAs(t, e.hub, "ann", "GET", "/api/mail/status", "")
	if strings.TrimSpace(string(b)) != strings.TrimSpace(route) || strings.Contains(string(b), "mailpw-") {
		t.Fatalf("tool %s\nroute %s", b, route)
	}
}

// TestNoMailCredentialTool: no tool on any scope has a mail-password
// route as twin, and every such route is listed with "credentials: never
// through MCP".
func TestNoMailCredentialTool(t *testing.T) {
	e, _, _ := mailHelpEnv(t)
	e.s.registerMCPTools()
	creds := []string{"GET /api/me/mail", "POST /api/me/mail/passwords", "DELETE /api/me/mail/passwords/{id}",
		"GET /api/directory/users/{username}/mail", "DELETE /api/directory/users/{username}/mail/passwords/{id}"}
	for _, scope := range []string{ScopeAdmin, ScopePeople} {
		for _, tl := range e.s.tools(scope) {
			for _, r := range append([]string{tl.Twin}, tl.AlsoTwins...) {
				if slices.Contains(creds, r) {
					t.Errorf("tool %s mirrors %s", tl.Name, r)
				}
			}
		}
	}
	for _, r := range creds {
		why := mailNoToolRoutes[r]
		if why == "" {
			why = signInNoToolRoutes[r]
		}
		if why != "credentials: never through MCP" {
			t.Errorf("%s: reason %q", r, why)
		}
	}
}

// mailSettingsBody is a PUT /api/mail/settings body: the saved everyday
// settings and the given extra keys (raw JSON members, "" = none).
func mailSettingsBody(extra string) string {
	b := `{"primary_domain":"example.org","spam":{"reject_score":15,"junk_score":5,"dnsbl":{"spamhaus":true,"spamcop":true,"barracuda":true},"allow":[],"block":[]},` +
		`"limits":{"recipients_per_hour":300,"recipients_per_day":1000},"quotas":[]`
	if extra != "" {
		b += "," + extra
	}
	return b + "}"
}

// TestMailRefusalsNeverCarryThePassword (Plan 7d Review Focus 2): a
// relay save with a password, refused for each relay field and for the
// missing fresh sign-in, carries the password in no body, header or
// audit line; each relay refusal names its field.
func TestMailRefusalsNeverCarryThePassword(t *testing.T) {
	e, _, _ := mailHelpEnv(t)
	const pw = "s3cr3t-pw"
	for _, c := range []struct {
		name, relay, field string
		status             int
	}{
		{"host", `{"host":"bad host","port":587,"username":"u","spf_include":"","password":"` + pw + `"}`, "relay.host", 400},
		{"port", `{"host":"smtp.example.net","port":0,"username":"u","spf_include":"","password":"` + pw + `"}`, "relay.port", 400},
		{"username", `{"host":"smtp.example.net","port":587,"username":"a\nb","spf_include":"","password":"` + pw + `"}`, "relay.username", 400},
		{"spf_include", `{"host":"smtp.example.net","port":587,"username":"u","spf_include":"-bad-","password":"` + pw + `"}`, "relay.spf_include", 400},
		{"password", `{"host":"smtp.example.net","port":587,"username":"u","spf_include":"","password":"` + pw + `\n"}`, "relay.password", 400},
		{"no proof", `{"host":"smtp.example.net","port":587,"username":"u","spf_include":"","password":"` + pw + `"}`, "", 403},
	} {
		r, b := doAs(t, e.hub, "ann", "PUT", "/api/mail/settings", mailSettingsBody(`"relay":`+c.relay))
		if r.StatusCode != c.status {
			t.Errorf("%s: %d %s", c.name, r.StatusCode, b)
			continue
		}
		if strings.Contains(b, pw) {
			t.Errorf("%s: the body carries the password: %s", c.name, b)
		}
		for k, vs := range r.Header {
			for _, v := range vs {
				if strings.Contains(v, pw) {
					t.Errorf("%s: header %s carries the password", c.name, k)
				}
			}
		}
		if c.field != "" {
			var fe struct{ Error, Field, Code string }
			if json.Unmarshal([]byte(b), &fe) != nil || fe.Field != c.field || fe.Code != "invalid" {
				t.Errorf("%s: %s, want field %s code invalid", c.name, b, c.field)
			}
		} else if k := r.Header.Get(ErrorKindHeader); k != hub.KindFreshAuthRequired {
			t.Errorf("%s: kind %q", c.name, k)
		}
	}
	raw, err := os.ReadFile(e.audit)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), pw) {
		t.Fatal("the audit log carries the password")
	}
	if n := strings.Count(string(raw), `"mail.settings"`); n < 6 {
		t.Fatalf("%d mail.settings audit lines, want the 6 refusals", n)
	}
}

// TestMailSettingsQuotaRecordsHTTP (Plan 7d): the view carries the rows'
// ids, main, bounds and the default size; a row's refusal is {error,
// field, code}.
func TestMailSettingsQuotaRecordsHTTP(t *testing.T) {
	e, _, _ := mailHelpEnv(t)
	e.ll.AddGroup("family")
	r, b := doAs(t, e.hub, "ann", "PUT", "/api/mail/settings",
		strings.Replace(mailSettingsBody(`"quota_default_bytes":2147483648`), `"quotas":[]`, `"quotas":[{"group":"family","bytes":1073741824}]`, 1))
	if r.StatusCode != 200 || !strings.Contains(b, `"quotas":[{"id":"q-1","group":"family","bytes":1073741824}]`) || !strings.Contains(b, `"quota_default_bytes":2147483648`) {
		t.Fatalf("save %d %s", r.StatusCode, b)
	}
	r, b = doAs(t, e.hub, "ann", "GET", "/api/mail/settings", "")
	if r.StatusCode != 200 || !strings.Contains(b, `"main":true`) || !strings.Contains(b, `"duration_hours":{"min":24,"max":8760}`) {
		t.Fatalf("view %d %s", r.StatusCode, b)
	}
	r, b = doAs(t, e.hub, "ann", "PUT", "/api/mail/settings", strings.Replace(mailSettingsBody(""), `"quotas":[]`, `"quotas":[{"id":"q-9","group":"family","bytes":1}]`, 1))
	if r.StatusCode != 400 || b != `{"code":"unknown","error":"quota row q-9 isn't one of the saved rows: reload and try again","field":"quotas.record.q-9"}`+"\n" {
		t.Fatalf("unknown id %d %q", r.StatusCode, b)
	}
}

// TestMainDomainMailFixOpPoll: a DMARC promote on the main domain runs
// under _domain.<main> and GET /api/domains/{main}/op answers its record
// (contract §14.6: the main domain's mail fixes poll there too).
func TestMainDomainMailFixOpPoll(t *testing.T) {
	e, mc, _ := mailHelpEnv(t)
	q := "quarantine"
	mc.Lock(func(s *mailprovidertest.Server) {
		s.StatusV.DMARC = []mailprovider.StatusDMARC{{Domain: "example.org", Policy: "none", Proposed: &q}}
	})
	fp := doctor.Fingerprint(doctor.KindMailDMARCPromote, "example.org")
	r, b := doAs(t, e.hub, "ann", "POST", "/api/doctor/findings/"+fp+"/preview", `{}`)
	if r.StatusCode != 200 {
		t.Fatalf("preview %d %s", r.StatusCode, b)
	}
	var p hub.FixPlan
	json.Unmarshal([]byte(b), &p)
	r, b = doAs(t, e.hub, "ann", "POST", "/api/doctor/findings/"+fp+"/apply", `{"plan_hash":"`+p.Hash+`"}`)
	if r.StatusCode != 202 {
		t.Fatalf("apply %d %s", r.StatusCode, b)
	}
	var acc map[string]string
	json.Unmarshal([]byte(b), &acc)
	if acc["poll"] != "/api/domains/example.org/op" || acc["op"] != doctor.FixMailDMARCPromote {
		t.Fatalf("accepted %v", acc)
	}
	waitIdle(t, e.s.Hub, hub.OpKeyDomain("example.org"))
	r, b = doAs(t, e.hub, "ann", "GET", acc["poll"], "")
	if r.StatusCode != 200 || !strings.Contains(b, `"op_id":"`+acc["op_id"]+`"`) || !strings.Contains(b, `"ok":true`) {
		t.Fatalf("op %d %s", r.StatusCode, b)
	}
}
