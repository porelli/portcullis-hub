package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"syscall"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/domains"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/templates"
)

// TestUIFixtureHubShapes: the fixture Hub's Doctor, Usage, Live, Access,
// Audit and confirm page mocks (Plans 5, 6 and 8's suites, and the ones
// they extend) decode
// into the real handlers' answers with no unknown field, so the suites
// never test a shape the Hub doesn't send. The Access mocks also carry
// every field Plan 6 added (a host's behind, accounts and notes, a host
// group's editable and grant_ids, a device's manage link).
func TestUIFixtureHubShapes(t *testing.T) {
	for name, v := range map[string]any{
		"hub/_api_doctor.json":        &doctor.Report{},
		"hub/_api_nav-counts.json":    &navCounts{},
		"hub/_api_usage.json":         &hub.UsageView{},
		"hub/_api_usage_storage.json": &hub.StorageView{},
		"hub/_api_live.json":          &hub.LiveView{},
		"hub/_api_folders.json":       &foldersView{},
		"hub/_api_ssh_settings.json":  &hub.SSHSettingsView{},
		"hub/_api_ssh_hosts.json": &struct {
			Hosts []hub.SSHHostView `json:"hosts"`
		}{},
		"hub/_api_ssh_hostgroups.json": &struct {
			HostGroups []hub.SSHHostGroupView `json:"host_groups"`
		}{},
		"hub/_api_ssh_grants.json": &struct {
			Grants []hub.SSHGrantView `json:"grants"`
		}{},
		"hub/_api_ssh_certificates.json":                    &hub.SSHCertificatesView{},
		"hub/_api_vpn_devices.json":                         &[]hub.HostDeviceView{},
		"hub/_api_directory_users_anna_signin_history.json": &hub.HistoryPage{},
		"people/_api_me_ssh.json":                           &hub.PersonSSH{},
		// Plan 8: the Audit pages (read per filter by audit-confirm-fixtures.ts),
		// the confirmations and the impersonating people session.
		"hub/_api_audit_all.json":                     &auditPage{},
		"hub/_api_audit_ai.json":                      &auditPage{},
		"hub/_api_audit_access.json":                  &auditPage{},
		"hub/_api_audit_access_unavailable.json":      &auditPage{},
		"hub/_api_me_confirmations_7Q2M-KDWX.json":    &confirmationJSON{},
		"hub/_api_me_confirmations_3XQP-APRV.json":    &confirmationJSON{},
		"hub/_api_me_confirmations_3XQP-USED.json":    &confirmationJSON{},
		"hub/_api_me_confirmations_3XQP-EXPD.json":    &confirmationJSON{},
		"people/_api_me_confirmations_K4NB-PPLE.json": &confirmationJSON{},
		"people/_api_session_impersonating.json":      &sessionView{},
		// Plan 9f's My apps (ui/e2e/people-my-apps-fixtures.ts; the admin
		// URL, the empty list and the 503s are derived there).
		"people/_api_me_apps.json": &hub.MyAppsView{},
		"people/_api_me_ai.json":   &hub.MyAIView{},
		// Plan 7.0's Settings scenarios (ui/e2e/hub-settings-fixtures.ts):
		// an offline server; settings null.
		"hub/_api_nav-counts_danger.json": &navCounts{},
		"hub/_api_nav-counts_none.json":   &navCounts{},
		// Plan 7b's Settings → Network (ui/e2e/hub-settings-network-fixtures.ts);
		// _api_domains.json and _api_vpn.json are shared with Plan 3b's suite.
		"hub/_api_domains.json":     &[]domains.Domain{},
		"hub/_api_domains_503.json": &domainsUnavailable{},
		"hub/_api_domains_providers.json": &struct {
			Providers []hub.DNSProvider `json:"providers"`
		}{},
		"hub/_api_domains_team-b.example.org_dns.json": &domains.Plan{},
		"hub/_api_dns_main.json":                       &domains.Plan{},
		"hub/_api_settings_local-networks.json": &struct {
			Networks []string           `json:"networks"`
			Default  bool               `json:"default"`
			Notes    []hub.LocalNetNote `json:"notes"`
		}{},
		"hub/_api_vpn.json": &hub.VPNView{},
		// Plan 7c's Settings → Storage (ui/e2e/hub-settings-storage-fixtures.ts):
		// _api_folders.json (above) is 3c's list with the mockup's folders;
		// its op record is served by the fixture Hub, the post_* answers
		// (no leading "_": never served for a GET) are routed by the suite.
		"hub/_api_folders_family-photos_op.json":                 &hub.OpRecord{},
		"hub/post_api_folders_check.json":                        &hub.PathCheck{},
		"hub/post_api_folders_family-photos_assign_preview.json": &hub.AssignPlan{},
		"hub/post_api_folders_family-photos_assign_apply.json":   &OpAccepted{},
		"hub/post_api_folders_family-photos_undo_preview.json":   &hub.AssignPlan{},
		"hub/post_api_folders_media_recheck_preview.json":        &hub.IdentityCheck{},
		// Plan 7a's Sign-in section (ui/e2e/hub-settings-signin-fixtures.ts):
		// the view, the running impersonation, a new template's preview and
		// two who-it-blocks answers (Password off; 40 people on one app).
		"hub/_api_signin.json":                   &hub.SignInView{},
		"hub/_api_impersonations.json":           &hub.ImpersonationsView{},
		"hub/_api_signin_templates_preview.json": &hub.TemplatePreview{},
		"hub/_api_signin_impact.json":            &hub.SignInImpact{},
		"hub/_api_signin_impact_40.json":         &hub.SignInImpact{},
		// Plan 7d's Mail section (ui/e2e/hub-settings-mail-fixtures.ts):
		// the settings as GET /api/mail/settings answers them (wired, a
		// mass removal pending, mail off, Kubernetes), the status (Stalwart
		// wired and held, a void owed; nothing wired) and the switch
		// target's own mail-provider view.
		"hub/_api_mail_settings.json":                   &mailSettingsGet{},
		"hub/_api_mail_settings_pending.json":           &mailSettingsGet{},
		"hub/_api_mail_settings_off.json":               &mailSettingsGet{},
		"hub/_api_mail_settings_kube.json":              &mailSettingsGet{},
		"hub/_api_mail_status.json":                     &hub.MailStatusView{},
		"hub/_api_mail_status_none.json":                &hub.MailStatusView{},
		"hub/_api_instances_mailcow_mail-provider.json": &mailProviderGet{},
		// Plan 7f's Settings → Servers (ui/e2e/hub-settings-servers-fixtures.ts):
		// _api_servers.json is Plan 3b's list (the instance page's, kept); the
		// section's Docker list (_docker, routed by the suite) and Kubernetes
		// list (_kube), two servers' details and the HA view, on and off.
		"hub/_api_servers.json":            &serversPage{},
		"hub/_api_servers_docker.json":     &serversPage{},
		"hub/_api_servers_kube.json":       &serversPage{},
		"hub/_api_servers_nas-garage.json": &hub.ServerDetail{},
		"hub/_api_servers_primary.json":    &hub.ServerDetail{},
		"hub/_api_ha.json":                 &haPageJSON{},
		"hub/_api_ha_off.json":             &haPageJSON{},
		// Host care (plan 03 Task 6; ui/e2e/host-care-fixtures.ts): the
		// primary on with nothing to do, nas-garage off (the Doctor page's
		// suites read both; TestUIFixtureHostCare checks them).
		"hub/_api_servers_primary_hostcare.json":    &hostCareAnswer{},
		"hub/_api_servers_nas-garage_hostcare.json": &hostCareAnswer{},
		// Plan 7e's Settings → AI (ui/e2e/hub-settings-ai-fixtures.ts): the
		// mockup's settings (served for GET /api/ai/settings), the same
		// without a gate (routed by the suite), and the two providers with
		// the seven kinds (TestUIFixtureAIKinds checks the kinds and bounds).
		"hub/_api_ai_settings.json":        &hub.AISettingsView{},
		"hub/_api_ai_settings_nogate.json": &hub.AISettingsView{},
		"hub/_api_ai_providers.json": &struct {
			Providers []hub.ProviderView     `json:"providers"`
			Kinds     []hub.ProviderKindView `json:"kinds"`
		}{},
		// Plan 7g's Template sources (ui/e2e/hub-settings-ssh-sources-fixtures.ts):
		// the mockup's two sources (my-templates with a credential: the
		// cleaned URL only) and its incomplete start-up sync.
		"hub/_api_sources.json":      &[]hub.SourceView{},
		"hub/_api_sources_sync.json": &sourceSyncView{},
		// Plan 9g's VPN page and delegated SSH (ui/e2e/people-vpn-fixtures.ts,
		// people-ssh-fixtures.ts): the reduced sessions (TestUIFixtureVPNSessions
		// pins their keys), the devices (the mockup's; none), the add answer
		// (routed by the suite), the delegated grants, Who can reach lab and
		// dana's directory (routed by the suite: the grant sheet's group check).
		"people/_api_directory_ssh_dana.json":                  &directory.PeopleOverview{},
		"people/_vpn_api_session.json":                         &vpnSessionView{},
		"people/_vpn_api_session_impersonating.json":           &vpnSessionView{},
		"people/_vpn_api_session_limit.json":                   &vpnSessionView{},
		"people/_vpn_api_devices.json":                         &vpnDevicesPage{},
		"people/_vpn_api_devices_empty.json":                   &vpnDevicesPage{},
		"people/post_vpn_api_devices.json":                     &hub.VPNDeviceConfig{},
		"people/_api_ssh_delegated_grants.json":                &sshDelegatedGrantsAnswer{},
		"people/_api_ssh_delegated_hostgroups_lab_access.json": &sshRowsAnswer{},
		// Plan 9b's person page (ui/e2e/people-person-fixtures.ts routes
		// them; no leading "_": never served on their own): the directory
		// as alice (an admin's Overview), dana and bob (PeopleOverview),
		// bob's Sign-in view as alice sees it (the suite derives carol's,
		// gina's and the running impersonation from it), his apps, mail,
		// VPN devices, SSH card, audit history and sign-in history.
		"people/person_directory_alice.json":    &directory.Overview{},
		"people/person_directory_dana.json":     &directory.PeopleOverview{},
		"people/person_directory_bob.json":      &directory.PeopleOverview{},
		"people/person_signin_bob.json":         &hub.PersonSignIn{},
		"people/person_apps_bob.json":           &hub.PersonAppsView{},
		"people/person_mail_bob.json":           &hub.PersonMailView{},
		"people/person_vpn_bob.json":            &[]hub.VPNDeviceView{},
		"people/person_ssh_bob.json":            &hub.PersonSSH{},
		"people/person_audit_bob.json":          &[]directory.HistoryEntry{},
		"people/person_signin_history_bob.json": &hub.HistoryPage{},
		// Plan 9a's People list, Invite and Import (ui/e2e/people-list-fixtures.ts):
		// the mockup's directory as an admin (Overview: base, warnings, off,
		// empty) and as bob (PeopleOverview), the import review answer and
		// the apply results (zoe's link, frank refused).
		"people/_api_directory.json":               &directory.Overview{},
		"people/_api_directory_warnings.json":      &directory.Overview{},
		"people/_api_directory_off.json":           &directory.Overview{},
		"people/_api_directory_empty.json":         &directory.Overview{},
		"people/_api_directory_people.json":        &directory.PeopleOverview{},
		"people/_api_directory_import_review.json": &importReviewAnswer{},
		"people/_api_directory_import_apply.json":  &directory.ApplyResult{},
		// Plan 9d's Org chart and Setup (ui/e2e/people-org-fixtures.ts): the
		// mockup's people and fields plus a Mentor field, the hugo ↔ ines
		// loop, as an admin (Overview) and as bob (PeopleOverview), with and
		// without a person field.
		"people/_api_directory_org.json":          &directory.Overview{},
		"people/_api_directory_org_bob.json":      &directory.PeopleOverview{},
		"people/_api_directory_nofields.json":     &directory.Overview{},
		"people/_api_directory_nofields_bob.json": &directory.PeopleOverview{},
		// Plan 9e's own Sign-in page (ui/e2e/people-signin-fixtures.ts): the
		// mockup's bob (seven methods, three browser certificates and a
		// YubiKey one, four apps), his history and its older page, and his
		// mail passwords (iPhone Mail active, Thunderbird reset by a
		// restore; five of five for mail-full).
		"people/_api_me_signin.json":               &hub.MySignIn{},
		"people/_api_me_signin_history.json":       &hub.HistoryPage{},
		"people/_api_me_signin_history_older.json": &hub.HistoryPage{},
		"people/_api_me_mail.json":                 &hub.MyMailView{},
		"people/_api_me_mail_full.json":            &hub.MyMailView{},
		// Plan 9c's Groups and group pages (ui/e2e/people-groups-fixtures.ts;
		// TestUIFixtureGroupsAgree checks the data agrees with itself): the
		// mockup's eight groups as alice (Overview) and bob (PeopleOverview),
		// what uses users_nextcloud-family, its History, the people
		// listener's mail view, a rule preview and family's convert review.
		"people/_api_directory_groups.json":                             &directory.Overview{},
		"people/_api_directory_groups_bob.json":                         &directory.PeopleOverview{},
		"people/_api_directory_groups_users_nextcloud-family_uses.json": &hub.GroupUsesView{},
		"people/_api_directory_audit_group.json":                        &[]directory.HistoryEntry{},
		"people/_api_mail_settings.json":                                &GroupMailView{},
		"people/_api_directory_rules_preview.json":                      &rulePreviewAnswer{},
		"people/_api_directory_groups_family_convert-preview.json":      &directory.ConvertPreview{},
		// Served as they are to the suites that open a group page without
		// routing its reads (people-shell's old links: family, office_milan).
		"people/_api_directory_audit.json":                    &[]directory.HistoryEntry{},
		"people/_api_directory_groups_family_uses.json":       &hub.GroupUsesView{},
		"people/_api_directory_groups_office_milan_uses.json": &hub.GroupUsesView{},
	} {
		b, err := os.ReadFile(filepath.Join(nextFixtureDir, name))
		if err != nil {
			t.Fatal(err)
		}
		dec := json.NewDecoder(bytes.NewReader(b))
		dec.DisallowUnknownFields()
		if err := dec.Decode(v); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// mailProviderGet is handleInstanceMailProvider's answer (mailSettingsGet,
// handleMailSettings', is openapi_test.go's).
type mailProviderGet struct {
	hub.MailProviderView
	FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
}

// haPageJSON is GET /api/ha's answer (handleHA: the view and fresh_auth),
// with the sites in hub.SiteView's MarshalJSON shape (it has no
// UnmarshalJSON; the outer field shadows the embedded one).
type haPageJSON struct {
	hub.HAView
	Sites []struct {
		Name    string   `json:"name"`
		Primary bool     `json:"primary"`
		Nodes   []string `json:"nodes"`
		Servers []string `json:"servers"`
		Gateway *string  `json:"gateway"`
		Ingress []string `json:"ingress"`
		RTTms   *int     `json:"rtt_ms"`
	} `json:"sites"`
	FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
}

// TestUIFixtureHostCare: the fixture Hub's host care answers (the primary
// on, nas-garage off) have §21.16's ten keys and nothing else, and the
// primary's status passes hostcare's own strict reader (§21.6), so the
// suites never show a status a host can't write.
func TestUIFixtureHostCare(t *testing.T) {
	want := []string{"fresh_auth", "last_off", "pending_request", "pending_settings", "read_at", "server", "state", "status", "windows", "zone"}
	for server, state := range map[string]hostcare.State{"primary": hostcare.On, "nas-garage": hostcare.Off} {
		name := "_api_servers_" + server + "_hostcare.json"
		b, err := os.ReadFile(filepath.Join(nextFixtureDir, "hub", name))
		if err != nil {
			t.Fatal(err)
		}
		var raw map[string]json.RawMessage
		if err := json.Unmarshal(b, &raw); err != nil {
			t.Fatal(err)
		}
		keys := make([]string, 0, len(raw))
		for k := range raw {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		if !reflect.DeepEqual(keys, want) {
			t.Errorf("%s: keys %v, want %v", name, keys, want)
		}
		var v hostCareAnswer
		if err := json.Unmarshal(b, &v); err != nil {
			t.Fatal(err)
		}
		if v.Server != server || v.State != state {
			t.Errorf("%s: server %q state %q, want %s %s", name, v.Server, v.State, server, state)
		}
		if state == hostcare.Off {
			if v.Status != nil {
				t.Errorf("%s: off with a status", name)
			}
			continue
		}
		if _, err := hostcare.DecodeStatus(raw["status"]); err != nil {
			t.Errorf("%s: status: %v", name, err)
		}
	}
}

// TestUIFixtureNetworkAgrees: Plan 7b's providers mock is the Hub's own
// DNSProviders (what GET /api/domains/providers answers), and the local
// networks mock carries the notes the Hub gives its list, so the suite
// never draws fields or notes the Hub wouldn't.
func TestUIFixtureNetworkAgrees(t *testing.T) {
	read := func(name string, v any) {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(nextFixtureDir, name))
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(b, v); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	var prov struct {
		Providers []hub.DNSProvider `json:"providers"`
	}
	read("hub/_api_domains_providers.json", &prov)
	got, err := json.Marshal(prov.Providers)
	if err != nil {
		t.Fatal(err)
	}
	want, err := json.Marshal(hub.DNSProviders)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Errorf("_api_domains_providers.json is not hub.DNSProviders:\n got %s\nwant %s", got, want)
	}
	var ln struct {
		Networks []string           `json:"networks"`
		Notes    []hub.LocalNetNote `json:"notes"`
	}
	read("hub/_api_settings_local-networks.json", &ln)
	gotN, err := json.Marshal(ln.Notes)
	if err != nil {
		t.Fatal(err)
	}
	wantN, err := json.Marshal(hub.LocalNetworkNotes(ln.Networks))
	if err != nil {
		t.Fatal(err)
	}
	if string(wantN) == "null" {
		wantN = []byte("[]")
	}
	if !bytes.Equal(gotN, wantN) {
		t.Errorf("_api_settings_local-networks.json notes %s, the Hub gives %s", gotN, wantN)
	}
}

// TestUIFixtureAIKinds: the Settings → AI mocks' kinds are the Hub's own
// (every kind of templates.ProviderKinds in its order, each with its
// label, egress, fetch and fields as hub.ProviderKinds draws them; only
// offered and the LiteLLM instances are the mockup's), and both settings
// mocks carry the Hub's own bounds, so the suite never tests words,
// fields or bounds the Hub doesn't send.
func TestUIFixtureAIKinds(t *testing.T) {
	var p struct {
		Kinds []hub.ProviderKindView `json:"kinds"`
	}
	b, err := os.ReadFile(filepath.Join(nextFixtureDir, "hub", "_api_ai_providers.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &p); err != nil {
		t.Fatal(err)
	}
	if len(p.Kinds) != len(templates.ProviderKinds) {
		t.Fatalf("%d kinds, want %d", len(p.Kinds), len(templates.ProviderKinds))
	}
	for i, kind := range templates.ProviderKinds {
		got := p.Kinds[i]
		k := hub.ProviderKinds[kind]
		var opts []string
		for _, f := range got.Fields {
			if f.Input == "instance" {
				opts = f.Options
			}
		}
		want := hub.ProviderKindView{Kind: kind, Label: k.Label, Egress: k.Egress, Fetch: k.Fetch, Offered: got.Offered, Fields: k.FieldSpecs(opts)}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("kind %d:\n got %+v\nwant %+v", i, got, want)
		}
	}

	s, _, _ := newDirFixture(t, nil)
	bounds := s.Hub.AISettings().Bounds
	for _, name := range []string{"_api_ai_settings.json", "_api_ai_settings_nogate.json"} {
		var v hub.AISettingsView
		b, err := os.ReadFile(filepath.Join(nextFixtureDir, "hub", name))
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(b, &v); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(v.Bounds, bounds) {
			t.Errorf("%s bounds %+v, want the Hub's %+v", name, v.Bounds, bounds)
		}
	}
}

// nextFixtureDir holds the Next UI suite's mocks, one folder per
// listener: a GET of /a/b is answered by <listener>/_a_b.json when it
// exists (check.js's pattern), with {{HUB_URL}} and {{PEOPLE_URL}}
// replaced by the listeners' loopback roots.
var nextFixtureDir = filepath.Join("testdata", "uismoke", "next")

// TestUIFixtureHub is the Playwright suite's fixture Hub (ui/e2e,
// fixtures-hub.ts): the real Hub and people handlers (newDirFixture) over
// the embedded ui/dist (make ui first), each on its loopback address from
// PORTCULLIS_UI_FIXTURE_HUB=<hub addr>,<people addr>, signed in through
// the proxy headers, with the GETs testdata/uismoke/next has a file for
// answered from it. It serves until SIGTERM or SIGINT. Without the
// variable it skips (go test ./...); it needs HUB_DEV=1 (a development
// Hub only).
func TestUIFixtureHub(t *testing.T) {
	addrs := os.Getenv("PORTCULLIS_UI_FIXTURE_HUB")
	if addrs == "" {
		t.Skip("the Playwright suite's fixture Hub: PORTCULLIS_UI_FIXTURE_HUB=<hub addr>,<people addr> (ui/e2e)")
	}
	if os.Getenv("HUB_DEV") != "1" {
		t.Fatal("the fixture Hub is for development only: set HUB_DEV=1")
	}
	hubAddr, peopleAddr, ok := strings.Cut(addrs, ",")
	if !ok {
		t.Fatalf("PORTCULLIS_UI_FIXTURE_HUB=%q: want <hub addr>,<people addr>", addrs)
	}
	listen := func(addr string) net.Listener {
		host, _, err := net.SplitHostPort(addr)
		if err != nil {
			t.Fatalf("%q: %v", addr, err)
		}
		if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() {
			t.Fatalf("%q: the fixture Hub listens on loopback only", addr)
		}
		l, err := net.Listen("tcp", addr)
		if err != nil {
			t.Fatal(err)
		}
		return l
	}
	hl, pl := listen(hubAddr), listen(peopleAddr)
	hubURL, peopleURL := "http://"+hl.Addr().String()+"/", "http://"+pl.Addr().String()+"/"

	s, _, _ := newDirFixture(t, nil)
	s.uiFS = nil // the embedded ui/dist, the real exports
	s.HubURL, s.PeopleURL = hubURL, peopleURL
	h, err := s.Handler()
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.PeopleHandler()
	if err != nil {
		t.Fatal(err)
	}
	mocks, err := filepath.Abs(nextFixtureDir)
	if err != nil {
		t.Fatal(err)
	}
	replacer := strings.NewReplacer("{{HUB_URL}}", hubURL, "{{PEOPLE_URL}}", peopleURL)
	wrap := func(listener string, next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodGet {
				name := filepath.Join(mocks, listener, strings.ReplaceAll(r.URL.Path, "/", "_")+".json")
				if b, err := os.ReadFile(name); err == nil {
					w.Header().Set("Content-Type", "application/json")
					w.Header().Set("Cache-Control", "no-store")
					w.Write([]byte(replacer.Replace(string(b))))
					return
				}
			}
			r.Header.Set(ProxySecretHeader, testSecret)
			r.Header.Set("X-Forwarded-User", "root")
			r.Header.Set("X-Forwarded-Email", "root@example.org")
			next.ServeHTTP(w, r)
		})
	}
	servers := []*http.Server{{Handler: wrap("hub", h)}, {Handler: wrap("people", p)}}
	errc := make(chan error, 2)
	for i, l := range []net.Listener{hl, pl} {
		go func() { errc <- servers[i].Serve(l) }()
	}
	t.Logf("fixture Hub: hub %s people %s", hubURL, peopleURL)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	select {
	case <-ctx.Done():
	case err := <-errc:
		t.Errorf("serve: %v", err)
	}
	for _, srv := range servers {
		if err := srv.Close(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			t.Error(err)
		}
	}
}

// TestUIFixtureHubSessions: the fixture Hub's /api/session mocks are
// sessionViews (no unknown or missing field), one per listener, with the
// 60-character portal name and user of the overflow check.
func TestUIFixtureHubSessions(t *testing.T) {
	for _, listener := range []string{"hub", "people"} {
		b, err := os.ReadFile(filepath.Join(nextFixtureDir, listener, "_api_session.json"))
		if err != nil {
			t.Fatal(err)
		}
		var raw map[string]json.RawMessage
		if err := json.Unmarshal(b, &raw); err != nil {
			t.Fatalf("%s: %v", listener, err)
		}
		want, err := json.Marshal(sessionView{})
		if err != nil {
			t.Fatal(err)
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(want, &fields); err != nil {
			t.Fatal(err)
		}
		for k := range fields {
			if _, ok := raw[k]; !ok {
				t.Errorf("%s session mock lacks %q", listener, k)
			}
		}
		dec := json.NewDecoder(bytes.NewReader(b))
		dec.DisallowUnknownFields()
		var v sessionView
		if err := dec.Decode(&v); err != nil {
			t.Fatalf("%s: %v", listener, err)
		}
		if v.Listener != listener || len(v.PortalName) != 60 || len(v.User) != 60 || len(v.Email) != 60 {
			t.Errorf("%s session mock: listener %q, portal name %d chars, user %d, email %d (want 60)", listener, v.Listener, len(v.PortalName), len(v.User), len(v.Email))
		}
	}
}

// TestUIFixtureHubSessionScenarios: every /api/session mock of either
// listener (_api_session*.json: the default, Plan 8's impersonating anna,
// Plan 9.0's bob, dana, alice and alice-as-bob, routed per scenario by
// ui/e2e/people-fixtures.ts) is a sessionView with no unknown field and
// every key present, roles and a running impersonation's keys included,
// on its own listener.
func TestUIFixtureHubSessionScenarios(t *testing.T) {
	keysOf := func(v any) map[string]json.RawMessage {
		b, _ := json.Marshal(v)
		var m map[string]json.RawMessage
		json.Unmarshal(b, &m)
		return m
	}
	lacks := func(name, where string, raw json.RawMessage, want map[string]json.RawMessage) {
		var got map[string]json.RawMessage
		if err := json.Unmarshal(raw, &got); err != nil {
			t.Errorf("%s: %s: %v", name, where, err)
			return
		}
		for k := range want {
			if _, ok := got[k]; !ok {
				t.Errorf("%s lacks %s%q", name, where, k)
			}
		}
	}
	seen := 0
	for _, listener := range []string{"hub", "people"} {
		names, err := filepath.Glob(filepath.Join(nextFixtureDir, listener, "_api_session*.json"))
		if err != nil {
			t.Fatal(err)
		}
		for _, path := range names {
			name := listener + "/" + filepath.Base(path)
			seen++
			b, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			lacks(name, "", b, keysOf(sessionView{}))
			dec := json.NewDecoder(bytes.NewReader(b))
			dec.DisallowUnknownFields()
			var v sessionView
			if err := dec.Decode(&v); err != nil {
				t.Errorf("%s: %v", name, err)
				continue
			}
			if v.Listener != listener {
				t.Errorf("%s: listener %q", name, v.Listener)
			}
			var top map[string]json.RawMessage
			json.Unmarshal(b, &top)
			if v.Roles == nil {
				t.Errorf("%s: roles is null (the nav reads it)", name)
			} else {
				lacks(name, "roles.", top["roles"], keysOf(sessionRoles{}))
			}
			if v.Impersonation != nil {
				lacks(name, "impersonation.", top["impersonation"], keysOf(sessionImpersonation{}))
				if v.FreshAuth != nil {
					t.Errorf("%s: fresh_auth while impersonating", name)
				}
			}
		}
	}
	// hub, people, people's impersonating (Plan 8) and bob, dana, alice, imp (Plan 9.0).
	if seen < 7 {
		t.Errorf("%d session mocks, want at least 7", seen)
	}
}

// TestUIFixtureVPNSessions: every GET /vpn/api/session mock (Plan 9g's
// _vpn_api_session*.json) has exactly the reduced body's six keys, and
// its vpn and fresh_auth exactly theirs, as TestVPNSession pins the
// handler's: the suite never draws a field the reduced body lacks.
func TestUIFixtureVPNSessions(t *testing.T) {
	keysOf := func(v any) []string {
		b, _ := json.Marshal(v)
		var m map[string]json.RawMessage
		json.Unmarshal(b, &m)
		var out []string
		for k := range m {
			out = append(out, k)
		}
		sort.Strings(out)
		return out
	}
	rawKeys := func(raw json.RawMessage) []string {
		var m map[string]json.RawMessage
		json.Unmarshal(raw, &m)
		var out []string
		for k := range m {
			out = append(out, k)
		}
		sort.Strings(out)
		return out
	}
	names, err := filepath.Glob(filepath.Join(nextFixtureDir, "people", "_vpn_api_session*.json"))
	if err != nil {
		t.Fatal(err)
	}
	if len(names) != 3 {
		t.Fatalf("%d VPN session mocks, want 3", len(names))
	}
	for _, path := range names {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var top map[string]json.RawMessage
		if err := json.Unmarshal(b, &top); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		name := filepath.Base(path)
		if got, want := rawKeys(b), keysOf(vpnSessionView{}); !reflect.DeepEqual(got, want) {
			t.Errorf("%s keys %v, want %v", name, got, want)
		}
		if got, want := rawKeys(top["vpn"]), keysOf(vpnSessionRights{}); !reflect.DeepEqual(got, want) {
			t.Errorf("%s vpn keys %v, want %v", name, got, want)
		}
		if got, want := rawKeys(top["fresh_auth"]), keysOf(vpnSessionFreshAuth{}); !reflect.DeepEqual(got, want) {
			t.Errorf("%s fresh_auth keys %v, want %v", name, got, want)
		}
		if string(top["impersonation"]) != "null" {
			if got, want := rawKeys(top["impersonation"]), keysOf(sessionImpersonation{}); !reflect.DeepEqual(got, want) {
				t.Errorf("%s impersonation keys %v, want %v", name, got, want)
			}
		}
	}
}
