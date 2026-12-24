package hub

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/cliapi"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/signin"
	"github.com/portcullis/hub/internal/state"
)

var sshRootActor = directory.Actor{User: "root"}

func TestHostGroupTemplateUnusable409(t *testing.T) {
	f := newHostFixture(t)
	// A template no phishing-resistant method can meet: password only.
	f.h.mu.Lock()
	f.h.st.SignIn.Templates["pwonly"] = state.SignInTemplate{Name: "Password", Rule: signin.Node{Leaf: "password"}, Enabled: true}
	f.h.mu.Unlock()
	err := f.h.SaveHostGroup(context.Background(), sshRootActor, "db", state.SSHHostGroup{Template: "pwonly"}, true, nil)
	if sshStatusOf(err) != 409 && !strings.Contains(errText(err), "can't be met") {
		t.Errorf("unusable template = %v", err)
	}
	if err := f.h.SaveHostGroup(context.Background(), sshRootActor, "db", state.SSHHostGroup{Template: "strong"}, true, nil); err != nil {
		t.Errorf("strong = %v", err)
	}
	if err := f.h.SaveHostGroup(context.Background(), directory.Actor{User: "root", Via: directory.ViaAI}, "db2", state.SSHHostGroup{}, true, nil); err == nil {
		t.Error("a host group via AI")
	}
}

func errText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

func TestUpdateHostNeedsFresh(t *testing.T) {
	f := newHostFixture(t)
	f.h.mu.Lock()
	f.h.st.SSH.HostGroups["db"] = state.SSHHostGroup{}
	f.h.mu.Unlock()
	in := HostInput{Names: []string{"web-2.example.com"}, HostGroups: []string{"web"}}
	// Unchanged: no proof needed.
	if err := f.h.UpdateHost(context.Background(), sshRootActor, "web-2", in, nil); err != nil {
		t.Errorf("unchanged = %v", err)
	}
	in.HostGroups = []string{"web", "db"}
	if err := f.h.UpdateHost(context.Background(), sshRootActor, "web-2", in, nil); err == nil {
		t.Error("a host group added without a fresh sign-in")
	}
	if err := f.h.UpdateHost(context.Background(), directory.Actor{User: "root", Via: directory.ViaAI}, "web-2", in, &freshauth.Proof{Code: "c"}); err == nil {
		t.Error("a host changed via AI")
	}
	if err := f.h.UpdateHost(context.Background(), sshRootActor, "web-2", in, &freshauth.Proof{Code: "c"}); err != nil {
		t.Errorf("with a fresh sign-in = %v", err)
	}
	if got := f.h.sshHostForTest("web-2").HostGroups; strings.Join(got, ",") != "db,web" {
		t.Errorf("groups %v", got)
	}
	in.Names = []string{"other.example.com"}
	if err := f.h.UpdateHost(context.Background(), sshRootActor, "web-2", in, nil); err == nil {
		t.Error("names changed without a fresh sign-in")
	}
}

func TestHostCertificateNeedsSecurityKeyAdmin(t *testing.T) {
	f := newHostFixture(t)
	f.h.mu.Lock()
	g := f.h.st.SSH.HostGroups["web"]
	g.Patterns = []string{"*.lab.example.com"}
	f.h.st.SSH.HostGroups["web"] = g
	f.h.mu.Unlock()
	key := hostKey(t)
	req := HostKeyRequest{HostGroup: "web", PublicKey: key, Names: []string{"web-9.lab.example.com"}}
	f.h.SetFreshAuth(ListenerHub, fakeFresh{method: "passkey_device"})
	if _, err := f.h.SignHostKey(context.Background(), sshRootActor, req, freshauth.Proof{}); err == nil || sshStatusOf(err) != 403 && !strings.Contains(err.Error(), "security key") {
		t.Errorf("passkey_device = %v", err)
	}
	f.h.SetFreshAuth(ListenerHub, fakeFresh{method: "security_key"})
	ans, err := f.h.SignHostKey(context.Background(), sshRootActor, req, freshauth.Proof{})
	if err != nil || ans.Certificate == "" {
		t.Fatalf("security_key = %+v %v", ans, err)
	}
	req.Names = []string{"evil.example.org"}
	if _, err := f.h.SignHostKey(context.Background(), sshRootActor, req, freshauth.Proof{}); sshStatusOf(err) != 409 {
		t.Errorf("a name outside the patterns = %v", err)
	}
	req.Names = []string{"web-1.example.com"} // a managed host of web: its own key's certificate only (L-A1)
	if _, err := f.h.SignHostKey(context.Background(), sshRootActor, req, freshauth.Proof{}); sshStatusOf(err) != 409 {
		t.Errorf("a managed host's name = %v", err)
	}
	req.Names = []string{"web-9.lab.example.com"}
	if _, err := f.h.SignHostKey(context.Background(), directory.Actor{User: "root", Via: directory.ViaAI}, req, freshauth.Proof{}); err == nil {
		t.Error("a host key signed via AI")
	}
	if e := f.audit.lastOf("ssh.host_certificate.issue"); e.Actor != "root" || !strings.Contains(e.Detail, "key SHA256:") {
		t.Errorf("audit %+v", e)
	}
	// The CLI route: an administrator with security_key.
	sf := newSignFixture(t, "alice", "security_key")
	_, err = sf.h.SignHostKeyCLI(context.Background(), cliapi.HostCertRequest{Code: "x", HostGroup: "web", PublicKey: key, Names: []string{"web-1.example.com"}}, "192.0.2.5")
	if sshStatusOf(err) != 403 {
		t.Errorf("alice (not an administrator) = %v", err)
	}
}

func TestAccessPreviewRootFilterHub(t *testing.T) {
	f := newSSHFixture(t)
	f.compile(t)
	rows, err := f.h.SSHAccess("host", "web-1", true)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].Person != "alice" || !rows[0].Sudo {
		t.Errorf("root-only rows %+v", rows)
	}
	if _, err := f.h.SSHAccess("host", "nope", false); err == nil {
		t.Error("unknown host")
	}
	if rows, _ := f.h.SSHAccess("person", "bob", false); len(rows) != 2 {
		t.Errorf("bob's rows %+v", rows)
	}
}

func TestPersonSSHAccess(t *testing.T) {
	f := newSignFixture(t, "alice", "security_key")
	if _, err := f.h.SignSSH(context.Background(), f.request(t, f.signer), "192.0.2.50"); err != nil {
		t.Fatal(err)
	}
	v := f.h.PersonSSHAccess("alice")
	if len(v.HostGroups) != 2 || v.HostGroups[0].ID != "all" || !v.HostGroups[0].Sudo || v.HostGroups[1].Accounts[0] != "alice" {
		t.Errorf("groups %+v", v.HostGroups)
	}
	if len(v.Certificates) != 2 {
		t.Errorf("certificates %+v", v.Certificates)
	}
	n, err := f.h.RevokeAllSSH(sshRootActor, "alice", "test")
	if err != nil || n != 1 {
		t.Errorf("revoke all = %d %v", n, err)
	}
}

func TestImportBreakglass(t *testing.T) {
	f := newSSHFixture(t)
	p := filepath.Join(t.TempDir(), "breakglass.jsonl")
	f.h.cfg.SSHBreakglassFile = p
	os.WriteFile(p, []byte(`{"time":"2026-11-15T08:00:00Z","user":"alice","host_group":"web","principals":["u:alice@web"],"key_fp":"SHA256:x","serial":"77","valid_before":"2026-11-15T09:00:00Z","note":"hub down"}
not json
{"time":"2026-11-15T08:00:00Z","user":"bob","extra":1,"serial":"78"}

`), 0o600)
	n, bad := f.h.ImportBreakglass()
	if n != 1 || bad != 2 {
		t.Errorf("imported %d malformed %d", n, bad)
	}
	e := f.audit.lastOf("ssh.certificate.breakglass")
	if e.Target != "alice" || !strings.Contains(e.Detail, "serial=77") || !strings.Contains(e.Detail, "note=hub down") {
		t.Errorf("audit %+v", e)
	}
	// Once only.
	if n, _ := f.h.ImportBreakglass(); n != 0 {
		t.Errorf("imported again: %d", n)
	}
	if in := f.h.doctorSSHIn(); in.BreakglassImported != 1 {
		t.Errorf("doctor input %d", in.BreakglassImported)
	}
}

// TestUnmanagedHostKeyRevocable (M1): a signed unmanaged host key is
// recorded and listed; revoking its fingerprint makes it a client
// @revoked line (and is audited).
func TestUnmanagedHostKeyRevocable(t *testing.T) {
	f := newHostFixture(t)
	f.h.mu.Lock()
	g := f.h.st.SSH.HostGroups["web"]
	g.Patterns = []string{"*.lab.example.com"}
	f.h.st.SSH.HostGroups["web"] = g
	f.h.mu.Unlock()
	key := hostKey(t)
	f.h.SetFreshAuth(ListenerHub, fakeFresh{method: "security_key"})
	if _, err := f.h.SignHostKey(context.Background(), sshRootActor, HostKeyRequest{HostGroup: "web", PublicKey: key, Names: []string{"lab-1.lab.example.com"}}, freshauth.Proof{}); err != nil {
		t.Fatal(err)
	}
	k, _, _ := cliapi.ParseAuthorizedKey(key)
	fp := cliapi.Fingerprint(k)
	v := f.h.SSHCertificates("")
	if len(v.HostKeys) != 1 || v.HostKeys[0].FP != fp || v.HostKeys[0].Revoked {
		t.Fatalf("host keys %+v", v.HostKeys)
	}
	f.h.mu.RLock()
	before := revokedHostKeys(f.h.st.SSH.Clone())
	f.h.mu.RUnlock()
	if slices.Contains(before, key) {
		t.Fatal("revoked before revocation")
	}
	if n, err := f.h.RevokeSSHCertificates(sshRootActor, []string{fp}, ""); err != nil || n != 1 {
		t.Fatalf("revoke %d %v", n, err)
	}
	f.h.mu.RLock()
	after := revokedHostKeys(f.h.st.SSH.Clone())
	f.h.mu.RUnlock()
	if !slices.Contains(after, key) {
		t.Errorf("the revoked host key isn't an @revoked line: %v", after)
	}
	if !f.h.SSHCertificates("").HostKeys[0].Revoked {
		t.Error("not shown revoked")
	}
	// Signing the revoked key again is refused (409, audited) and the key
	// stays revoked, even after its record is pruned.
	_, err := f.h.SignHostKey(context.Background(), sshRootActor, HostKeyRequest{HostGroup: "web", PublicKey: key, Names: []string{"lab-1.lab.example.com"}}, freshauth.Proof{})
	if sshStatusOf(err) != 409 {
		t.Errorf("re-signing a revoked host key = %v", err)
	}
	if e := f.audit.lastOf("ssh.host_certificate.issue"); e.Result == "ok" {
		t.Errorf("not audited as refused: %+v", e)
	}
	f.h.mu.Lock()
	delete(f.h.st.SSH.HostKeys, fp)
	f.h.mu.Unlock()
	f.h.mu.RLock()
	still := revokedHostKeys(f.h.st.SSH.Clone())
	f.h.mu.RUnlock()
	if !slices.Contains(still, key) {
		t.Error("a pruned record dropped the revocation")
	}
}

// L-A1: an unmanaged host key's names: a negated pattern refuses a name
// it matches, and a managed host's own name is never signed for another
// key.
func TestHostKeyNamesNegationAndManaged(t *testing.T) {
	f := newHostFixture(t)
	f.h.mu.Lock()
	g := f.h.st.SSH.HostGroups["web"]
	// *.example.com also matches the managed web-1.example.com (N-L5).
	g.Patterns = []string{"*.lab.example.com", "!vault.lab.example.com", "*.example.com"}
	f.h.st.SSH.HostGroups["web"] = g
	f.h.mu.Unlock()
	f.h.SetFreshAuth(ListenerHub, fakeFresh{method: "security_key"})
	for _, name := range []string{"vault.lab.example.com", "web-1.example.com"} {
		_, err := f.h.SignHostKey(context.Background(), sshRootActor, HostKeyRequest{HostGroup: "web", PublicKey: hostKey(t), Names: []string{name}}, freshauth.Proof{})
		if err == nil {
			t.Errorf("%s signed", name)
		}
	}
	if _, err := f.h.SignHostKey(context.Background(), sshRootActor, HostKeyRequest{HostGroup: "web", PublicKey: hostKey(t), Names: []string{"lab-1.lab.example.com"}}, freshauth.Proof{}); err != nil {
		t.Errorf("a matching name: %v", err)
	}
}

// N-L4: a break-glass record's public key is recorded, so revoking its
// fingerprint (before or after the import) puts the key in the bundles.
func TestBreakglassKeyRevocable(t *testing.T) {
	f := newSSHFixture(t)
	_, signer := newSigner(t)
	pub := cliapi.NormalAuthorizedKey(signer.PublicKey())
	fp := cliapi.Fingerprint(signer.PublicKey())
	f.h.RevokeFingerprints("root", "leaked", []string{fp}, "-") // key unknown: fingerprint only
	if slices.Contains(f.h.RevokedKeys(), pub) {
		t.Fatal("setup: the key is already known")
	}
	p := filepath.Join(t.TempDir(), "breakglass.jsonl")
	f.h.cfg.SSHBreakglassFile = p
	rec, _ := json.Marshal(BreakglassRecord{Time: sshNow, User: "alice", HostGroup: "web", Principals: []string{"s:deploy@web"}, KeyFP: fp, Serial: "90",
		ValidBefore: sshNow.Add(time.Hour), Note: "outage", PublicKey: pub})
	os.WriteFile(p, append(rec, '\n'), 0o600)
	if n, bad := f.h.ImportBreakglass(); n != 1 || bad != 0 {
		t.Fatalf("imported %d malformed %d", n, bad)
	}
	if !slices.Contains(f.h.RevokedKeys(), pub) {
		t.Error("the break-glass key isn't on the revoked list after the import")
	}
	if f.h.issuedKey(fp) != pub {
		t.Error("the break-glass key isn't recorded")
	}
}

// writeReportForTest stores host id's last report as HostReport would.
func writeReportForTest(t *testing.T, h *Hub, id string, r cliapi.Report) {
	t.Helper()
	raw, _ := json.Marshal(StoredReport{Received: sshNow, Report: r})
	if err := os.MkdirAll(filepath.Dir(h.reportPath(id)), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(h.reportPath(id), raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

// TestSSHHostFacts: behind, the reported accounts and the Hub's notes,
// so the UI doesn't derive them.
func TestSSHHostFacts(t *testing.T) {
	f := newSSHFixture(t)
	key := hostKey(t)
	f.h.mu.Lock()
	f.h.st.SSH.Hosts = map[string]state.SSHHost{
		"web-1":  {HostGroups: []string{"web"}, Managed: true, HostKey: key, Serial: 14, LastSync: sshNow.Add(-(3*time.Hour + 12*time.Minute))},
		"web-2":  {HostGroups: []string{"web"}, Managed: true, HostKey: hostKey(t), Serial: 14, LastSync: sshNow.Add(-time.Minute)},
		"new-1":  {HostGroups: []string{"web"}, Managed: true},
		"gone-1": {HostGroups: []string{"web"}, Managed: true, HostKey: hostKey(t), Removed: true, LastSync: sshNow},
		"lab-1":  {Names: []string{"lab-1.example.com"}, HostGroups: []string{"web"}},
	}
	f.h.mu.Unlock()
	writeReportForTest(t, f.h, "web-1", cliapi.Report{HostID: "web-1", Serial: 12, Accounts: cliapi.ReportAccounts{Present: []string{"bob", "anna"}}})
	writeReportForTest(t, f.h, "web-2", cliapi.Report{HostID: "web-2", Serial: 14})
	got := map[string]SSHHostView{}
	for _, v := range f.h.SSHHosts() {
		got[v.ID] = v
	}
	codes := func(v SSHHostView) []string {
		out := []string{}
		for _, n := range v.Notes {
			out = append(out, n.Code)
		}
		return out
	}
	text := func(v SSHHostView, code string) string {
		for _, n := range v.Notes {
			if n.Code == code {
				return n.Text
			}
		}
		return ""
	}
	w1 := got["web-1"]
	if !w1.Behind || !slices.Equal(codes(w1), []string{"stale", "behind"}) {
		t.Errorf("web-1 behind=%v notes=%v", w1.Behind, w1.Notes)
	}
	if s := text(w1, "behind"); !strings.HasPrefix(s, "Bundle 12 of 14 applied") {
		t.Errorf("behind note %q", s)
	}
	if s := text(w1, "stale"); !strings.HasPrefix(s, "No sync for 3 h 12 min") || !strings.Contains(s, "systemctl status portcullis-host.timer") {
		t.Errorf("stale note %q", s)
	}
	if !slices.Equal(w1.Accounts, []string{"anna", "bob"}) {
		t.Errorf("accounts %v", w1.Accounts)
	}
	if w2 := got["web-2"]; w2.Behind || len(w2.Notes) != 0 || w2.State != "ready" {
		t.Errorf("web-2 %+v", w2)
	}
	if n := got["new-1"]; !slices.Equal(codes(n), []string{"not_enrolled"}) || n.Behind {
		t.Errorf("new-1 notes %v", n.Notes)
	}
	if g := got["gone-1"]; !slices.Equal(codes(g), []string{"removal_pending"}) {
		t.Errorf("gone-1 notes %v", g.Notes)
	}
	if l := got["lab-1"]; l.Behind || len(l.Notes) != 0 || l.Notes == nil || l.Accounts == nil {
		t.Errorf("unmanaged %+v", l)
	}
	raw, _ := json.Marshal(got["lab-1"])
	if !strings.Contains(string(raw), `"accounts":[]`) || !strings.Contains(string(raw), `"notes":[]`) || !strings.Contains(string(raw), `"behind":false`) {
		t.Errorf("unmanaged JSON %s", raw)
	}
}

func TestSyncAgoWords(t *testing.T) {
	for d, want := range map[time.Duration]string{
		20 * time.Second:              "1 min",
		45 * time.Minute:              "45 min",
		3*time.Hour + 12*time.Minute:  "3 h 12 min",
		5 * time.Hour:                 "5 h",
		50*time.Hour + 30*time.Minute: "2 d 2 h",
		72 * time.Hour:                "3 d",
	} {
		if got := syncAgoWords(d); got != want {
			t.Errorf("syncAgoWords(%v) = %q, want %q", d, got, want)
		}
	}
}

// TestSSHHostGroupViewFacts: editable is exactly what PUT takes; the
// grants on the group by id.
func TestSSHHostGroupViewFacts(t *testing.T) {
	f := newSSHFixture(t)
	f.h.mu.Lock()
	f.h.st.SSH.HostGroups["web"] = state.SSHHostGroup{Label: "Web", NoHostCerts: true, VPNVia: []string{"netbird"}}
	f.h.st.SSH.Grants = append(f.h.st.SSH.Grants, state.SSHGrant{ID: "g-a-web", Group: "ssh_ops", HostGroup: "web", Accounts: []string{"deploy"}, Sudo: "none"})
	f.h.mu.Unlock()
	for _, v := range f.h.SSHHostGroups() {
		if v.ID != "web" {
			continue
		}
		if !slices.Equal(v.GrantIDs, []string{"g-a-web", "g-deploy", "g-web"}) {
			t.Errorf("grant ids %v", v.GrantIDs)
		}
		if v.Editable.Label != "Web" || v.Editable.HostCerts || !slices.Equal(v.Editable.VPNVia, []string{"netbird"}) {
			t.Errorf("editable %+v", v.Editable)
		}
		// One fact: host_certs, never the stored no_host_certs.
		raw, _ := json.Marshal(v.Editable)
		if strings.Contains(string(raw), "no_host_certs") || !strings.Contains(string(raw), `"host_certs":false`) {
			t.Errorf("editable JSON %s", raw)
		}
		return
	}
	t.Fatal("no web host group")
}
