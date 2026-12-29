package doctor

import (
	"encoding/json"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/uiroute"
)

// hashOf is l's old hash with its '#' (route builds it without), "" for
// none: the form LinkHashPattern and the cases below use.
func hashOf(l Link) string {
	if h := l.route(); h != "" {
		return "#" + h
	}
	return ""
}

// TestLinkRoute: a link's hash is built only from parts that validate;
// anything else drops the link (contract §14.5 "Links").
func TestLinkRoute(t *testing.T) {
	cases := []struct {
		l    Link
		want string
	}{
		{Link{Instance: "stalwart", Tab: "mail"}, "#apps/stalwart/mail"},
		{Link{Instance: "grafana-team-a", Option: "smtp_host"}, "#apps/grafana-team-a/settings/smtp_host"},
		{Link{Instance: "grafana", Tab: "settings", Option: "a.b-c"}, "#apps/grafana/settings/a.b-c"},
		{Link{Instance: "grafana"}, "#apps/grafana"},
		{Link{Instance: "grafana", Tab: "overview"}, "#apps/grafana"},
		{Link{Instance: "aiapp", Tab: TabAI}, "#apps/aiapp/ai"},
		{Link{Page: PageSettingsMail}, "#settings/mail"},
		{Link{Page: PageAccessSSHHosts}, "#access/ssh/hosts"},
		{Link{Page: PageUsageStorage}, "#usage/storage"},
		{Link{Page: PageBackups}, "#backups"},
		{Link{Page: PageBackupsCore}, "#backups/core"},
		{Link{Page: "backups/other"}, ""},
		// Refused: every one drops the link.
		{Link{Instance: "Grafana", Tab: "mail"}, ""},
		{Link{Instance: "a/../b"}, ""},
		{Link{Instance: "x\" onclick=\"y"}, ""},
		{Link{Instance: "javascript:alert(1)"}, ""},
		{Link{Instance: "grafana", Tab: "bogus"}, ""},
		{Link{Instance: "grafana", Tab: "logs", Option: "x"}, ""},
		{Link{Instance: "grafana", Option: "a<b"}, ""},
		{Link{Instance: "grafana", Option: "a/b"}, ""},
		{Link{Page: "settings/domains"}, ""},
		{Link{Page: "//evil.example/"}, ""},
		{Link{Page: PageSettingsMail, Instance: "grafana"}, ""},
		{Link{}, ""},
	}
	for _, c := range cases {
		if got := hashOf(c.l); got != c.want {
			t.Errorf("%+v → %q, want %q", c.l, got, c.want)
		}
	}
}

// TestDefaultLinks: the per-kind table, and Run filling hash (a check's
// own link kept, an invalid one dropped).
func TestDefaultLinks(t *testing.T) {
	cases := []struct {
		f    Finding
		want string
	}{
		{Finding{Kind: KindMailPTRMissing}, "#settings/mail"},
		{Finding{Kind: KindMailProviderMissing}, "#settings/mail"},
		{Finding{Kind: KindMailProviderRefused}, "#settings/mail"}, // no instance named
		{Finding{Kind: KindDNSRecordsWrong}, "#settings/network"},
		{Finding{Kind: KindDNSSECBogus}, "#settings/network"},
		{Finding{Kind: KindLocalNetworksEmpty}, "#settings/network"},
		{Finding{Kind: KindVPNDown}, "#settings/network"},
		{Finding{Kind: KindVPNProviderStale, Instances: []string{"mesh"}}, "#apps/mesh/vpn"},
		{Finding{Kind: KindVPNProviderStale, Instances: []string{"a", "b"}}, "#settings/network"},
		{Finding{Kind: KindVPNExpiring}, "#access/vpn"},
		{Finding{Kind: KindGIDCollision}, "#settings/storage"},
		{Finding{Kind: KindFolderOwner}, "#settings/storage"},
		{Finding{Kind: KindCredentialWithoutAccess, Instances: []string{"samba"}}, "#apps/samba/filesharing"},
		{Finding{Kind: KindCredentialWithoutAccess}, ""},
		{Finding{Kind: KindServerOffline}, "#settings/servers"},
		{Finding{Kind: KindInstanceQuarantined, Instances: []string{"paperless"}}, "#apps/paperless"},
		{Finding{Kind: KindInstanceOrphaned}, "#settings/servers"},
		{Finding{Kind: KindSSHCAMissing}, "#settings/ssh"},
		{Finding{Kind: KindSSHHostDrift}, "#access/ssh/hosts"},
		{Finding{Kind: KindSSHHostGroupUnused}, "#access/ssh/hostgroups"},
		{Finding{Kind: KindSSHPrivilegedGrant}, "#access/ssh/grants"},
		{Finding{Kind: KindSSHBreakglassUsed}, "#access/ssh/certs"},
		{Finding{Kind: KindSignInTOTPPolicyDrift}, "#settings/signin"},
		{Finding{Kind: KindSignInFIDOUnavailable}, "#settings/signin"},
		{Finding{Kind: KindSignInTOTPGuessing}, ""},
		{Finding{Kind: KindDiskNearlyFull}, "#usage/storage"},
		{Finding{Kind: KindUsageNotMeasured}, "#usage"},
		{Finding{Kind: KindBackupStale}, "#backups/core"},
		{Finding{Kind: KindCustomOverrideMount, Instances: []string{"immich"}}, "#apps/immich/expert"},
		{Finding{Kind: KindLANOnlyExposed, Instances: []string{"samba"}}, "#apps/samba/settings"},
		{Finding{Kind: KindRuntimeMismatch}, ""},
		// A check's own link wins over the table, and gets its hash.
		{Finding{Kind: KindMemoryNearLimit, Link: &Link{Instance: "gitea", Tab: TabUsage}}, "#apps/gitea/usage"},
		{Finding{Kind: KindDiskNearlyFull, Link: &Link{Instance: "gitea", Tab: TabUsage}}, "#apps/gitea/usage"},
		// An invalid check link is dropped, never replaced.
		{Finding{Kind: KindDiskNearlyFull, Link: &Link{Instance: "Bad id"}}, ""},
	}
	for _, c := range cases {
		f := c.f
		finishLink(&f)
		got := ""
		if f.Link != nil {
			got = hashOf(*f.Link)
		}
		if got != c.want {
			t.Errorf("%s %v → %q, want %q", c.f.Kind, c.f.Instances, got, c.want)
		}
	}
}

// TestLinkJSONCarriesNoHash: a finished link answers its parts and its
// new-UI route only (Plan 11: the Hub hands out no old hash).
func TestLinkJSONCarriesNoHash(t *testing.T) {
	f := Finding{Kind: KindLANOnlyExposed, Instances: []string{"samba"}}
	finishLink(&f)
	b, err := json.Marshal(f.Link)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"instance":"samba","option":"","tab":"settings","open":{"route":"/apps/instance/","params":{"id":"samba","tab":"settings"},"label":"Open Settings tab"}}`
	if string(b) != want {
		t.Errorf("link JSON = %s, want %s", b, want)
	}
}

// TestMailProviderRefusedLink: mail_provider_refused (and the provider's
// other findings) open the wired provider's Mail tab, through Run.
func TestMailProviderRefusedLink(t *testing.T) {
	fs := mailRun(&MailIn{Wired: true, Instance: "stalwart", Main: "example.org", Refused: "the mail provider's template changed"})
	if len(fs) != 1 || fs[0].Kind != KindMailProviderRefused || fs[0].Link == nil || fs[0].Link.Instance != "stalwart" || fs[0].Link.Tab != "mail" {
		t.Fatalf("findings = %+v", fs)
	}
	r := Run(&Inputs{Now: mailNow, Mail: &MailIn{Wired: true, Instance: "stalwart", Main: "example.org", Refused: "changed"}}, nil)
	for _, f := range r.Findings {
		if f.Kind == KindMailProviderRefused {
			if f.Link == nil || f.Link.route() != "apps/stalwart/mail" || f.Link.Open.Route != "/apps/instance/" ||
				!maps.Equal(f.Link.Open.Params, map[string]string{"id": "stalwart", "tab": "mail"}) {
				t.Errorf("link = %+v", f.Link)
			}
			return
		}
	}
	t.Fatal("no mail_provider_refused finding in the report")
}

// TestEveryLinkHashShape: every hash Run can build is one of
// LinkHashPattern's shapes.
func TestEveryLinkHashShape(t *testing.T) {
	re := regexp.MustCompile(LinkHashPattern)
	for p := range linkPages {
		if h := hashOf(Link{Page: p}); !re.MatchString(h) {
			t.Errorf("page %s → %q doesn't match %s", p, h, LinkHashPattern)
		}
	}
	for tab := range linkTabs {
		if h := hashOf(Link{Instance: "a-b1", Tab: tab}); !re.MatchString(h) {
			t.Errorf("tab %s → %q doesn't match", tab, h)
		}
	}
	if h := hashOf(Link{Instance: "a", Option: "x_y.z-1"}); !re.MatchString(h) {
		t.Errorf("option → %q doesn't match", h)
	}
	for _, bad := range []string{"#apps/A", "#apps/a/settings/<x>", "#settings/domains", "javascript:x", "#apps/a/b/c/d", "https://x/#apps/a"} {
		if re.MatchString(bad) {
			t.Errorf("%q matches the UI pattern", bad)
		}
	}
}

// TestEveryKindHasALinkOrNone: every kind this package defines gets a
// default link, or is one of the kinds whose fix lives on no Hub page
// (host-level, a person's own). A new kind must pick one (contract
// §14.5 "Links").
func TestEveryKindHasALinkOrNone(t *testing.T) {
	noPage := map[string]bool{
		// The engine, the host, the Kubernetes cluster.
		KindRuntimeMismatch: true, KindLimitsNotEnforced: true, KindSELinuxLabelMissing: true, KindUDPSourceRewritten: true,
		KindNetpolNotEnforced: true, KindAdmissionGuardMissing: true, KindClusterUnverified: true, KindKubeAPIPublic: true,
		KindEngineAPIOld: true,
		// One person's (the people page, not the Hub).
		KindSignInTOTPGuessing: true, KindSSHUsernameCollision: true,
		// Keycloak's own console (the Hub never manages the account).
		KindSignInKeycloakLocal: true, KindSignInKeycloakShadow: true, KindSignInKeycloakUnlinked: true,
	}
	re := regexp.MustCompile(`Kind[A-Za-z0-9]+\s*=\s*"([a-z0-9_]+)"`)
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	kinds := map[string]bool{}
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		b, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range re.FindAllStringSubmatch(string(b), -1) {
			kinds[m[1]] = true
		}
	}
	if len(kinds) < 130 {
		t.Fatalf("only %d kinds found: the scan is broken", len(kinds))
	}
	for k := range kinds {
		f := Finding{Kind: k, Instances: []string{"app"}}
		got := defaultLink(&f)
		switch {
		case noPage[k] && got != nil:
			t.Errorf("%s has a link %+v but is listed as having no page", k, got)
		case !noPage[k] && got == nil:
			t.Errorf("%s has no default link: add it to defaultLink, or to noPage with the reason", k)
		case got != nil && got.route() == "":
			t.Errorf("%s's default link %+v doesn't validate", k, got)
		}
	}
}

// TestLinkOpenRouteAndLabel: Run sets a link's new-UI route beside its
// hash, worded as the old page's linkOf (web/doctor.js) did.
func TestLinkOpenRouteAndLabel(t *testing.T) {
	cases := []struct {
		l    Link
		want *uiroute.Link
	}{
		{Link{Instance: "immich", Tab: "settings"},
			&uiroute.Link{Route: "/apps/instance/", Params: map[string]string{"id": "immich", "tab": "settings"}, Label: "Open Settings tab"}},
		{Link{Page: PageUsageStorage},
			&uiroute.Link{Route: "/usage/", Params: map[string]string{"view": "storage"}, Label: "Open Usage → Storage"}},
		{Link{Instance: "grafana", Option: "smtp.host"},
			&uiroute.Link{Route: "/apps/instance/", Params: map[string]string{"id": "grafana", "tab": "settings", "opt": "smtp.host"}, Label: "Open setting"}},
		{Link{Instance: "grafana"}, &uiroute.Link{Route: "/apps/instance/", Params: map[string]string{"id": "grafana"}, Label: "Open app"}},
		{Link{Instance: "grafana", Tab: "overview"}, &uiroute.Link{Route: "/apps/instance/", Params: map[string]string{"id": "grafana"}, Label: "Open app"}},
		{Link{Instance: "files", Tab: "filesharing"},
			&uiroute.Link{Route: "/apps/instance/", Params: map[string]string{"id": "files", "tab": "filesharing"}, Label: "Open File sharing tab"}},
		{Link{Page: PageSettingsNetwork}, &uiroute.Link{Route: "/settings/", Params: map[string]string{"section": "network"}, Label: "Open Settings → Network"}},
		{Link{Page: PageBackupsCore}, &uiroute.Link{Route: "/backups/", Params: map[string]string{"section": "core"}, Label: "Open Backups → Core backups"}},
		{Link{Page: PageAccessSSHGrants}, &uiroute.Link{Route: "/access/", Params: map[string]string{"section": "ssh", "sub": "grants"}, Label: "Open Access → SSH grants"}},
		{Link{Page: PageUsage}, &uiroute.Link{Route: "/usage/", Label: "Open Usage"}},
		// An invalid part: no link at all, so no hash and no open.
		{Link{Instance: "Immich", Tab: "settings"}, nil},
		{Link{Instance: "immich", Tab: "bogus"}, nil},
	}
	for _, c := range cases {
		l := c.l
		f := Finding{Kind: KindOOMKilled, Link: &l}
		finishLink(&f)
		if c.want == nil {
			if f.Link != nil {
				t.Errorf("%+v kept a link %+v", c.l, f.Link)
			}
			continue
		}
		if f.Link == nil || f.Link.Open.Route == "" {
			t.Errorf("%+v → link %+v", c.l, f.Link)
			continue
		}
		o := f.Link.Open
		if o.Route != c.want.Route || !maps.Equal(o.Params, c.want.Params) || o.Label != c.want.Label {
			t.Errorf("%+v → open %+v, want %+v", c.l, o, *c.want)
		}
	}
}

// TestEveryLinkHasARoute: every hash Route can build from the tabs and
// pages maps to a new-UI route (none falls through).
func TestEveryLinkHasARoute(t *testing.T) {
	ls := []Link{{Instance: "a-b1"}, {Instance: "a", Option: "x_y.z-1"}, {Instance: "a", Tab: "settings", Option: "k"}}
	for p := range linkPages {
		ls = append(ls, Link{Page: p})
	}
	for tab := range linkTabs {
		ls = append(ls, Link{Instance: "a-b1", Tab: tab})
	}
	for _, l := range ls {
		o := openOf(l.route())
		if o == nil {
			t.Errorf("%+v (%s) has no new-UI route", l, l.route())
			continue
		}
		if o.Label == "Open page" || o.Label == "Open app tab" {
			t.Errorf("%+v: no label (%q)", l, o.Label)
		}
	}
}

// TestFindingFixSpecs: a one-click finding describes each of its fixes
// (the old page's FIX_LABEL / FIX_PARAMS), in fix_kind, more_fix_kinds
// order; an explain-only finding has none.
func TestFindingFixSpecs(t *testing.T) {
	f := Finding{Class: FixOneClick, FixKind: FixRebindPort}
	finishFixes(&f)
	want := []FixSpec{{Kind: FixRebindPort, Label: "Rebind…", Params: []FixParam{{Name: "address", Label: "LAN address to bind to", Placeholder: "192.168.1.10"}}}}
	if !reflect.DeepEqual(f.Fixes, want) {
		t.Errorf("rebind_port fixes = %+v", f.Fixes)
	}
	f = Finding{Kind: KindFolderOwner, Class: FixOneClick, FixKind: FixReapplyFolder, MoreFixes: []string{FixUndoFolder}}
	finishFixes(&f)
	want = []FixSpec{{Kind: FixReapplyFolder, Label: "Apply again…"}, {Kind: FixUndoFolder, Label: "Undo last fix…"}}
	if !reflect.DeepEqual(f.Fixes, want) {
		t.Errorf("folder_owner fixes = %+v", f.Fixes)
	}
	f = Finding{Class: FixOneClick, FixKind: FixManageAsFolder}
	finishFixes(&f)
	want = []FixSpec{{Kind: FixManageAsFolder, Label: "Manage as shared folder…", Params: []FixParam{
		{Name: "name", Label: "Folder name (optional)", Placeholder: "Family media", Optional: true},
		{Name: "id", Label: "Folder id (optional)", Placeholder: "family-media", Optional: true},
	}}}
	if !reflect.DeepEqual(f.Fixes, want) {
		t.Errorf("manage_as_folder fixes = %+v", f.Fixes)
	}
	for k, l := range map[string]string{FixRevokeLeaver: "Revoke the password…", FixPersonTreeOwner: "Fix the owner…", FixDNSApply: "Fix…"} {
		f = Finding{Class: FixOneClick, FixKind: k}
		finishFixes(&f)
		if len(f.Fixes) != 1 || f.Fixes[0].Kind != k || f.Fixes[0].Label != l || f.Fixes[0].Params != nil {
			t.Errorf("%s fixes = %+v", k, f.Fixes)
		}
	}
	f = Finding{Class: FixExplain, Steps: []string{"x"}}
	finishFixes(&f)
	if f.Fixes != nil {
		t.Errorf("explain-only fixes = %+v", f.Fixes)
	}
	// Each finding gets its own copy (the Hub fills in per-server hints).
	a, b := Finding{Class: FixOneClick, FixKind: FixRebindPort}, Finding{Class: FixOneClick, FixKind: FixRebindPort}
	finishFixes(&a)
	finishFixes(&b)
	a.Fixes[0].Params[0].Hint = "x"
	if b.Fixes[0].Params[0].Hint != "" || fixSpecs[FixRebindPort].Params[0].Hint != "" {
		t.Error("fix specs share their parameters")
	}
	// Run sets them.
	r := Run(&Inputs{Ports: []PortIn{{Instance: "samba", Key: "SAMBA_SMB", Service: "samba", Port: 445, Container: 445, Protocol: "tcp", LanOnly: true}}}, nil)
	n := 0
	for _, f := range r.Findings {
		if f.FixKind == FixRebindPort {
			n++
			if len(f.Fixes) != 1 || f.Fixes[0].Label != "Rebind…" {
				t.Errorf("Run: %+v", f.Fixes)
			}
		}
	}
	if n != 1 {
		t.Errorf("Run: %d rebind_port findings in %+v", n, r.Findings)
	}
}
