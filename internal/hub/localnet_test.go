package hub

import (
	"context"
	"errors"
	"fmt"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/doctor"
)

// Task 10: Local networks, the main domain's addresses and the ports the
// doctor judges (contract §14.7).

const sambaManifest = `name: Samba
category: storage
instances: multi
ai: {unsupported: "test fixture"}
auth:
  method: forward-auth
ports:
  - key: SAMBA_SMB
    label: SMB
    container: 445
    default: 445
    service: samba
    lan_only: true
  - key: SAMBA_WEB
    label: Web
    container: 80
    default: 8080
    service: samba
  - key: SAMBA_WSDD
    label: Discovery
    container: 3702
    protocol: udp
    default: 3702
    service: wsdd
    network_mode_host: true
    lan_only: true
  - key: SAMBA_NB
    label: NetBIOS
    container: 137
    protocol: udp
    default: 137
    service: samba
    lan_only: true
`

const sambaCompose = "services:\n  samba:\n    image: samba\n    labels:\n" +
	"      traefik.http.routers.samba.rule: Host(`${PORTCULLIS_HOST_SAMBA:-samba.portcullis.local}`)\n" +
	"  wsdd:\n    image: wsdd\n    network_mode: host\n    environment:\n      WSDD_PORT: ${SAMBA_WSDD:-3702}\n"

func sambaFixture(t *testing.T) (*fixture, *fakeAudit) {
	t.Helper()
	f := newInstanceFixtureExtra(t, nil, nil, map[string][2]string{"samba": {sambaManifest, sambaCompose}})
	if f.h.Template("samba") == nil {
		t.Fatal("samba fixture not loaded (see the log)")
	}
	audit := &fakeAudit{}
	f.h.SetAudit(audit)
	f.h.SetPeople(newFakePeople("erin"))
	return f, audit
}

func TestLocalNetworksValidate(t *testing.T) {
	f, audit := sambaFixture(t)
	nets, def := f.h.LocalNetworksView()
	if !def || strings.Join(nets, ",") != strings.Join(DefaultLocalNetworks, ",") {
		t.Fatalf("view = %v %v", nets, def)
	}
	for _, bad := range [][]string{{"0.0.0.0/0"}, {"::/0"}, {"10.0.0.1/8"}, {"10.0.0.0/8", "nonsense"}, {"10.0.0.0/8", "10.0.0.0/8"}} {
		err := f.h.SetLocalNetworks(bad, directory.Human("root"))
		if statusOf(err) != 400 || !strings.Contains(err.Error(), bad[len(bad)-1]) {
			t.Errorf("%v: err = %v, want 400 naming the entry", bad, err)
		}
		if e := audit.last(); e.Action != "settings.local_networks" || e.Result != "refused" {
			t.Errorf("%v: audit = %+v", bad, e)
		}
	}
	many := make([]string, 65)
	for i := range many {
		many[i] = fmt.Sprintf("10.%d.0.0/16", i)
	}
	if err := f.h.SetLocalNetworks(many, directory.Human("root")); statusOf(err) != 400 {
		t.Errorf("65 entries: %v", err)
	}
	if err := f.h.SetLocalNetworks([]string{"10.0.0.0/8"}, directory.Human("")); statusOf(err) != 401 {
		t.Errorf("no actor: %v", err)
	}

	// [] = loopback only; it survives a restart.
	if err := f.h.SetLocalNetworks([]string{}, directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	if e := audit.last(); e.Action != "settings.local_networks" || e.Result != "ok" || e.Detail != "0 networks" || e.Actor != "root" {
		t.Errorf("audit = %+v", e)
	}
	h2 := reopen(t, f)
	if nets, def := h2.LocalNetworksView(); def || nets == nil || len(nets) != 0 || len(h2.LocalNetworks()) != 0 {
		t.Fatalf("after reopen = %v %v", nets, def)
	}
	if doctor.IsLocal(netip.MustParseAddr("192.168.1.10"), f.h.LocalNetworks()) || !IsLocal(netip.MustParseAddr("127.0.0.1"), f.h.LocalNetworks()) {
		t.Error("[]: only loopback is local")
	}

	// nil = the defaults.
	if err := f.h.SetLocalNetworks(nil, directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	if e := audit.last(); e.Detail != "5 networks" || e.Result != "ok" {
		t.Errorf("audit = %+v", e)
	}
	if nets, def := f.h.LocalNetworksView(); !def || len(nets) != 5 {
		t.Fatalf("nil = %v %v", nets, def)
	}
	f.h.mu.RLock()
	stored := f.h.st.LocalNetworks
	f.h.mu.RUnlock()
	if stored != nil {
		t.Errorf("nil stored as %v", *stored)
	}

	if err := f.h.SetLocalNetworks([]string{"192.168.1.0/24", "fd00::/8"}, directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	if nets, def := f.h.LocalNetworksView(); def || strings.Join(nets, ",") != "192.168.1.0/24,fd00::/8" {
		t.Fatalf("custom = %v %v", nets, def)
	}
	if e := audit.last(); e.Detail != "2 networks" {
		t.Errorf("audit = %+v", e)
	}
}

func TestDomainAddrsCached(t *testing.T) {
	f, _ := sambaFixture(t)
	var calls atomic.Int32
	fail := false
	f.h.lookupIP = func(ctx context.Context, host string) ([]netip.Addr, error) {
		calls.Add(1)
		if host != "example.org" {
			t.Errorf("lookup %q", host)
		}
		if _, ok := ctx.Deadline(); !ok {
			t.Error("lookup without a deadline")
		}
		if fail {
			return nil, errors.New("no such host")
		}
		return []netip.Addr{netip.MustParseAddr("::ffff:192.168.1.10")}, nil
	}
	f.h.mu.Lock()
	s := f.h.st.Settings["samba"].Clone()
	s.Ports = map[string]string{"SAMBA_SMB_BIND": "192.168.1.10"}
	f.h.st.Settings["samba"] = s
	f.h.mu.Unlock()
	enableQuiet(f, "samba")

	smbFinding := func() *doctor.Finding {
		r, err := f.h.Doctor(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		for i := range r.Findings {
			if r.Findings[i].Kind == doctor.KindLANOnlyExposed && strings.Contains(r.Findings[i].Title, "SMB") {
				return &r.Findings[i]
			}
		}
		return nil
	}
	got := smbFinding()
	if got == nil || got.Severity != doctor.Problem {
		t.Fatalf("bound to the main domain's address: %+v", got)
	}
	_ = smbFinding()
	if calls.Load() != 1 {
		t.Fatalf("lookups = %d, want 1 (cached)", calls.Load())
	}

	// After 5 minutes the cache expires; a failed lookup escalates nothing.
	f.h.dnsMu.Lock()
	f.h.dnsCache.at = f.h.dnsCache.at.Add(-6 * time.Minute)
	f.h.dnsMu.Unlock()
	fail = true
	if got := smbFinding(); got != nil {
		t.Fatalf("failed lookup, local address: %+v", got)
	}
	if calls.Load() != 2 {
		t.Fatalf("lookups = %d, want 2", calls.Load())
	}
	f.h.mu.Lock()
	s = f.h.st.Settings["samba"].Clone()
	s.Ports = map[string]string{"SAMBA_SMB_BIND": "0.0.0.0"}
	f.h.st.Settings["samba"] = s
	f.h.mu.Unlock()
	got = smbFinding()
	if got == nil || got.Severity != doctor.Warning || !strings.Contains(got.Why, "couldn't resolve example.org") {
		t.Fatalf("failed lookup, all interfaces: %+v", got)
	}
}

func TestExposurePortsGathered(t *testing.T) {
	f, _ := sambaFixture(t)
	f.h.lookupIP = func(context.Context, string) ([]netip.Addr, error) { return nil, nil }
	writeFile(t, f.h.userOverridePath("samba"), "services:\n  samba:\n    ports:\n      - \"8445:445\"\n      - \"[::ffff:192.168.1.10]:8139:139\"\n      - target: 445\n        published: 9445\n        host_ip: 203.0.113.5\n      - \"5445:445/udp\"\n      - \"8137:137\"\n      - \"8138:137/udp\"\n")
	enableQuiet(f, "samba")
	in, err := f.h.doctorInputs(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(in.LocalNetworks) != 5 || in.Domain != "example.org" {
		t.Errorf("networks %v domain %q", in.LocalNetworks, in.Domain)
	}
	byPort := map[int]doctor.PortIn{}
	for _, p := range in.Ports {
		byPort[p.Port] = p
	}
	want := map[int]doctor.PortIn{
		445:  {Instance: "samba", Key: "SAMBA_SMB", Label: "SMB", Service: "samba", Bind: "0.0.0.0", Port: 445, Container: 445, Protocol: "tcp", LanOnly: true},
		8080: {Instance: "samba", Key: "SAMBA_WEB", Label: "Web", Service: "samba", Bind: "0.0.0.0", Port: 8080, Container: 80, Protocol: "tcp"},
		3702: {Instance: "samba", Key: "SAMBA_WSDD", Label: "Discovery", Service: "wsdd", Bind: "0.0.0.0", Port: 3702, Container: 3702, Protocol: "udp", LanOnly: true, HostNetwork: true},
		8445: {Instance: "samba", Key: "SAMBA_SMB", Label: "SMB", Service: "samba", Bind: "0.0.0.0", Port: 8445, Container: 445, Protocol: "tcp", LanOnly: true, Custom: true},
		8139: {Instance: "samba", Key: "custom override", Service: "samba", Bind: "::ffff:192.168.1.10", Port: 8139, Container: 139, Protocol: "tcp", Custom: true},
		9445: {Instance: "samba", Key: "SAMBA_SMB", Label: "SMB", Service: "samba", Bind: "203.0.113.5", Port: 9445, Container: 445, Protocol: "tcp", LanOnly: true, Custom: true},
		137:  {Instance: "samba", Key: "SAMBA_NB", Label: "NetBIOS", Service: "samba", Bind: "0.0.0.0", Port: 137, Container: 137, Protocol: "udp", LanOnly: true},
		// The protocol must match too (ruling): UDP 445 isn't SMB, TCP 137
		// isn't NetBIOS; UDP 137 is.
		5445: {Instance: "samba", Key: "custom override", Service: "samba", Bind: "0.0.0.0", Port: 5445, Container: 445, Protocol: "udp", Custom: true},
		8137: {Instance: "samba", Key: "custom override", Service: "samba", Bind: "0.0.0.0", Port: 8137, Container: 137, Protocol: "tcp", Custom: true},
		8138: {Instance: "samba", Key: "SAMBA_NB", Label: "NetBIOS", Service: "samba", Bind: "0.0.0.0", Port: 8138, Container: 137, Protocol: "udp", LanOnly: true, Custom: true},
	}
	if len(byPort) != len(want) {
		t.Fatalf("ports = %+v", in.Ports)
	}
	for port, w := range want {
		if byPort[port] != w {
			t.Errorf("port %d = %+v, want %+v", port, byPort[port], w)
		}
	}

	r, err := f.h.Doctor(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	sev := map[string]doctor.Severity{}
	for _, fd := range r.Findings {
		if fd.Kind == doctor.KindLANOnlyExposed || fd.Kind == doctor.KindHostNetwork {
			sev[fd.Kind+" "+fd.Title] = fd.Severity
		}
	}
	// 445 W, 3702 host_network W + lan_only_exposed P, 8445 W, 9445 P,
	// 137 W, 8138 W.
	if len(sev) != 7 {
		t.Fatalf("findings = %v", sev)
	}
}

// No test reaches DNS: the main domain resolves to nothing unless a test
// sets h.lookupIP.
func init() {
	defaultLookupIP = func(context.Context, string) ([]netip.Addr, error) { return nil, nil }
}

// H10: a custom-override port published on an ephemeral host port
// (`- 445`, "445", long syntax without published, "IP::445") is still
// published (on all interfaces unless an IP is given): the doctor judges
// it (Port 0), the collision checks skip it.
func TestEphemeralOverridePortsJudged(t *testing.T) {
	for _, c := range []struct {
		item any
		bind string
	}{
		{445, "0.0.0.0"},
		{"445", "0.0.0.0"},
		{"445/tcp", "0.0.0.0"},
		{":445", "0.0.0.0"},
		{"203.0.113.5::445", "203.0.113.5"},
		{"[::1]::445", "::1"},
		{map[string]any{"target": 445}, "0.0.0.0"},
		{map[string]any{"target": 445, "host_ip": "192.168.1.10"}, "192.168.1.10"},
	} {
		pb, err := parseOverridePort("samba", "samba", c.item)
		if err != nil || pb == nil || pb.Port != 0 || pb.RangeEnd != 0 || pb.Container != 445 || pb.Bind != c.bind || pb.Protocol != "tcp" || !pb.Custom {
			t.Errorf("%v: %+v %v", c.item, pb, err)
		}
	}
	if _, err := parseOverridePort("samba", "samba", 70000); err == nil {
		t.Error("container port 70000 accepted")
	}
	// Two ephemeral ports never collide.
	a, _ := parseOverridePort("samba", "samba", 445)
	if portOverlap(*a, *a) {
		t.Error("ephemeral ports overlap")
	}

	f, _ := sambaFixture(t)
	f.h.lookupIP = func(context.Context, string) ([]netip.Addr, error) { return nil, nil }
	writeFile(t, f.h.userOverridePath("samba"), "services:\n  samba:\n    ports:\n      - 445\n      - \"203.0.113.5::445\"\n")
	enableQuiet(f, "samba")
	r, err := f.h.Doctor(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	var titles []string
	for _, fd := range r.Findings {
		if fd.Kind == doctor.KindLANOnlyExposed && (strings.Contains(fd.Title, "random host port") || strings.Contains(fd.Title, "203.0.113.5")) {
			titles = append(titles, string(fd.Severity)+" "+fd.Title)
		}
	}
	if len(titles) != 2 || !strings.Contains(strings.Join(titles, "\n"), "warning samba: LAN-only port SMB (SAMBA_SMB) listens on all interfaces (a random host port → 445/tcp)") ||
		!strings.Contains(strings.Join(titles, "\n"), "problem samba: LAN-only port SMB (SAMBA_SMB) is bound to 203.0.113.5") {
		t.Fatalf("ephemeral findings = %q (all %+v)", titles, r.Findings)
	}
}

// noteCases are LocalNetworkNotes' cases (Plan 7b Task 3; the mockup's
// lines and one per code), each with the notes it gives as
// "<index> <code> <severity> <text>".
var noteCases = []struct {
	name  string
	cidrs []string
	want  []string
}{
	{"defaults", DefaultLocalNetworks, nil},
	{"mockup", []string{"192.168.1.0/24", "10.8.0.0/24", "fd00:1::/64", "100.64.0.0/10"}, nil},
	{"broad v4", []string{"8.0.0.0/6"}, []string{"0 broad warn broader than /8: a large share of the internet counts as local"}},
	// The mockup's broad line has host bits: the save refuses it, so the
	// note is bad (the parser wins over the mockup).
	{"mockup's broad line", []string{"10.0.0.0/6"}, []string{"0 host_bits bad host bits set: use 8.0.0.0/6"}},
	{"broad v6", []string{"2001:db8::/32"}, []string{"0 broad warn broader than /64: more than one site's addresses count as local"}},
	{"ula /48 not broad", []string{"fd12:3456:789a::/48", "fe80::/10"}, nil},
	{"bad prefix v4", []string{"192.168.1.0/33"}, []string{"0 invalid bad not an IPv4 CIDR"}},
	{"bad v4 address", []string{"300.1.1.0/24"}, []string{"0 invalid bad not an IPv4 CIDR"}},
	{"bad v6", []string{"fd00::zz/64"}, []string{"0 invalid bad not an IPv6 CIDR"}},
	{"v6 zone", []string{"fe80::%eth0/64"}, []string{"0 invalid bad not an IPv6 CIDR"}},
	{"not a cidr", []string{"10.0.0.0"}, []string{"0 invalid bad not a CIDR (address/prefix)"}},
	{"nonsense", []string{"nonsense"}, []string{"0 invalid bad not a CIDR (address/prefix)"}},
	{"untrimmed", []string{" 10.0.0.0/8"}, []string{"0 invalid bad not an IPv4 CIDR"}},
	{"not v4", []string{"nonsense/8"}, []string{"0 invalid bad not an IPv4 CIDR"}},
	{"v4-mapped", []string{"::ffff:10.0.0.0/104"}, []string{"0 invalid bad write IPv4 networks in their IPv4 form"}},
	{"zero v4", []string{"0.0.0.0/0"}, []string{"0 zero_prefix bad a /0 prefix is refused (it is the whole internet)"}},
	{"zero v6", []string{"::/0"}, []string{"0 zero_prefix bad a /0 prefix is refused (it is the whole internet)"}},
	{"zero with host bits", []string{"10.0.0.0/0"}, []string{"0 zero_prefix bad a /0 prefix is refused (it is the whole internet)"}},
	{"host bits", []string{"192.168.1.5/24"}, []string{"0 host_bits bad host bits set: use 192.168.1.0/24"}},
	{"loopback", []string{"127.0.0.0/8"}, []string{"0 loopback warn loopback always counts as local: this line adds nothing"}},
	{"loopback v6", []string{"10.0.0.0/8", "::1/128"}, []string{"1 loopback warn loopback always counts as local: this line adds nothing"}},
	{"duplicate", []string{"10.0.0.0/8", "192.168.0.0/16", "10.0.0.0/8"}, []string{"2 duplicate bad listed twice"}},
	{"empty", []string{}, []string{"-1 empty warn Empty: only loopback (127.0.0.0/8, ::1) counts as local."}},
	{"mixed", []string{"192.168.1.0/24", "10.8.0.0/24", "8.0.0.0/6", "192.168.1.0/33"},
		[]string{"2 broad warn broader than /8: a large share of the internet counts as local", "3 invalid bad not an IPv4 CIDR"}},
}

func init() {
	many := make([]string, 65)
	for i := range many {
		many[i] = fmt.Sprintf("10.%d.0.0/16", i)
	}
	noteCases = append(noteCases, struct {
		name  string
		cidrs []string
		want  []string
	}{"too many", many, []string{"-1 too_many bad At most 64 entries."}})
	ok64 := many[:64]
	noteCases = append(noteCases, struct {
		name  string
		cidrs []string
		want  []string
	}{"64 is fine", ok64, nil})
}

func noteStrings(notes []LocalNetNote) []string {
	var out []string
	for _, n := range notes {
		out = append(out, fmt.Sprintf("%d %s %s %s", n.Index, n.Code, n.Severity, n.Text))
	}
	return out
}

func TestLocalNetworkNotes(t *testing.T) {
	for _, c := range noteCases {
		got := noteStrings(LocalNetworkNotes(c.cidrs))
		if strings.Join(got, "\n") != strings.Join(c.want, "\n") {
			t.Errorf("%s %q:\n got %q\nwant %q", c.name, c.cidrs, got, c.want)
		}
	}
	// Never nil (the routes answer notes: []); the line is trimmed and
	// at most 64 characters.
	if n := LocalNetworkNotes(DefaultLocalNetworks); n == nil {
		t.Error("nil notes")
	}
	long := strings.Repeat("x", 200)
	n := LocalNetworkNotes([]string{"  " + long + "  "})
	if len(n) != 1 || n[0].Code != "invalid" || len([]rune(n[0].Line)) > 64 || !strings.HasPrefix(n[0].Line, "xxx") {
		t.Fatalf("long line %+v", n)
	}
	if n := LocalNetworkNotes([]string{" 10.0.0.0/8 "}); len(n) != 1 || n[0].Line != "10.0.0.0/8" {
		t.Fatalf("trimmed line %+v", n)
	}
}

// TestNotesMatchSave: the notes judge exactly as the save does — every
// case's save is refused exactly when a bad note exists.
func TestNotesMatchSave(t *testing.T) {
	f, _ := sambaFixture(t)
	extra := [][]string{{"10.0.0.0/8", "nonsense"}, {"::/0"}, {"10.0.0.1/8"}, {"fd00::/8", "fd00::/8"}, {"::ffff:0:0/96"}, {"1.2.3.4/32", "1.2.3.4/32", "x"}}
	cases := [][]string{}
	for _, c := range noteCases {
		cases = append(cases, c.cidrs)
	}
	cases = append(cases, extra...)
	for _, cidrs := range cases {
		bad := false
		for _, n := range LocalNetworkNotes(cidrs) {
			if n.Severity == "bad" {
				bad = true
			} else if n.Severity != "warn" {
				t.Errorf("%q: severity %q", cidrs, n.Severity)
			}
		}
		err := f.h.SetLocalNetworks(cidrs, directory.Human("root"))
		if (err != nil) != bad {
			t.Errorf("%q: save err %v, bad note %v", cidrs, err, bad)
		}
	}
}
