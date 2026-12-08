package meshplan

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net/netip"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/jsonstrict"
)

func loadVectors(t *testing.T) []meshPlanVector {
	t.Helper()
	b, err := os.ReadFile("testdata/meshplan_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vs []meshPlanVector
	if err := jsonstrict.Decode(b, &vs); err != nil {
		t.Fatal(err)
	}
	return vs
}

func toNode(n meshNode) Node {
	out := Node{ID: n.ID, Site: n.Site, Pub: n.Pub}
	out.MeshIP, _ = netip.ParseAddr(n.MeshIP)
	if n.LAN.Valid {
		out.LAN = n.LAN.V
	}
	if n.Public.Valid {
		out.Public = n.Public.V
	}
	return out
}

func wantPlan(nodes []meshNode, p meshNodePlan) NodePlan {
	pub := map[string]string{}
	for _, n := range nodes {
		pub[n.ID] = n.Pub
	}
	out := NodePlan{Peers: []Peer{}, Forward: p.Forward}
	for _, q := range p.Peers {
		e := Peer{ID: q.ID, Pub: pub[q.ID], AllowedIPs: q.AllowedIPs, Keepalive: q.Keepalive}
		if q.Endpoint.Valid {
			e.Endpoint = q.Endpoint.V
		}
		out.Peers = append(out.Peers, e)
	}
	return out
}

// TestMeshPlanVectors: every vector: Plan(nodes) == want, or the exact
// want_error; a bootstrap case: Bootstrap(the others, the joining node)
// == the joining node's want.
func TestMeshPlanVectors(t *testing.T) {
	for _, v := range loadVectors(t) {
		var nodes []Node
		var joining Node
		for _, n := range v.Nodes {
			if n.ID == v.Bootstrap {
				joining = toNode(n)
				continue
			}
			nodes = append(nodes, toNode(n))
		}
		if v.Bootstrap != "" {
			got, err := Bootstrap(nodes, joining)
			if err != nil {
				t.Errorf("%s: %v", v.Name, err)
				continue
			}
			if want := wantPlan(v.Nodes, v.Want.V[v.Bootstrap]); !reflect.DeepEqual(got, want) {
				t.Errorf("%s:\n got %+v\nwant %+v", v.Name, got, want)
			}
			continue
		}
		var relays []Relay
		for _, r := range v.Relays {
			relays = append(relays, Relay{A: r.A, B: r.B, Via: r.Via})
		}
		got, err := PlanRelayed(nodes, relays)
		if v.WantError != "" {
			if err == nil || err.Error() != v.WantError {
				t.Errorf("%s: err %v, want %q", v.Name, err, v.WantError)
			}
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", v.Name, err)
			continue
		}
		if len(got) != len(v.Want.V) {
			t.Errorf("%s: %d plans, want %d", v.Name, len(got), len(v.Want.V))
		}
		for id, wp := range v.Want.V {
			if want := wantPlan(v.Nodes, wp); !reflect.DeepEqual(got[id], want) {
				t.Errorf("%s: %s\n got %+v\nwant %+v", v.Name, id, got[id], want)
			}
		}
	}
}

func n(id, site string, ip int, public bool) Node {
	nd := Node{ID: id, Site: site, MeshIP: netip.AddrFrom4([4]byte{10, 215, 0, byte(ip)}),
		LAN: netip.AddrPortFrom(netip.AddrFrom4([4]byte{192, 168, byte(len(site)), byte(ip)}), Port), Pub: testKey(id)}
	if public {
		nd.Public = netip.AddrPortFrom(netip.AddrFrom4([4]byte{203, 0, 113, byte(ip)}), Port)
	}
	return nd
}

// testKey is a WireGuard key made from id.
func testKey(id string) string {
	b := make([]byte, 32)
	copy(b, "key:"+id)
	return base64.StdEncoding.EncodeToString(b)
}

func peerOf(p NodePlan, id string) (Peer, bool) {
	for _, q := range p.Peers {
		if q.ID == id {
			return q, true
		}
	}
	return Peer{}, false
}

func slash32(x Node) netip.Prefix { return netip.PrefixFrom(x.MeshIP, 32) }

// TestNATedPairRelaysViaGateway: a@main NAT, b@edge NAT, gw(edge)=e1:
// both directions go through e1 (edge sorts first): a's peer e1 lists
// b/32, b's peer e1 lists a/32; a has no direct peer b.
func TestNATedPairRelaysViaGateway(t *testing.T) {
	a, b := n("a", "main", 2, false), n("b", "edge", 6, false)
	m1, e1 := n("m1", "main", 1, true), n("e1", "edge", 5, true)
	nodes := []Node{a, b, m1, e1}
	plans, err := Plan(nodes)
	if err != nil {
		t.Fatal(err)
	}
	if g, ok := Gateway(nodes, "edge"); !ok || g != "e1" {
		t.Fatalf("gateway(edge) = %q %v", g, ok)
	}
	pa, ok := peerOf(plans["a"], "e1")
	if !ok || !slices.Contains(pa.AllowedIPs, slash32(b)) || pa.Endpoint != e1.Public {
		t.Errorf("a's peer e1: %+v", pa)
	}
	pb, ok := peerOf(plans["b"], "e1")
	if !ok || !slices.Contains(pb.AllowedIPs, slash32(a)) || pb.Endpoint != e1.LAN {
		t.Errorf("b's peer e1: %+v", pb)
	}
	if _, ok := peerOf(plans["a"], "b"); ok {
		t.Error("a has a direct peer b")
	}
	if _, ok := peerOf(plans["b"], "a"); ok {
		t.Error("b has a direct peer a")
	}
	// Never through main's gateway: one hop for both directions (C2).
	if pm, _ := peerOf(plans["b"], "m1"); slices.Contains(pm.AllowedIPs, slash32(a)) {
		t.Errorf("b reaches a through m1: %+v", pm)
	}
	if !plans["e1"].Forward || plans["m1"].Forward {
		t.Errorf("forward e1 %v m1 %v", plans["e1"].Forward, plans["m1"].Forward)
	}
	// The gateway's own entries reach both directly.
	if p, _ := peerOf(plans["e1"], "a"); !slices.Equal(p.AllowedIPs, []netip.Prefix{slash32(a)}) {
		t.Errorf("e1's peer a %+v", p)
	}
}

// relaysAPair: x is the hop of some pair in plans (a peer entry of
// another node lists x and an address that isn't x's).
func relaysAPair(plans map[string]NodePlan, nodes []Node, x string) bool {
	for _, o := range nodes {
		if p, ok := peerOf(plans[o.ID], x); ok && len(p.AllowedIPs) > 1 {
			return true
		}
	}
	return false
}

// TestForwardOnlyOnGateways: forward is true exactly on a site's gateway
// that relays at least one pair (Task 2 concern 4): never on a non-gateway,
// never on a gateway that relays nothing (one site; a site whose NATed
// nodes go through the other site's gateway; no NATed pair).
func TestForwardOnlyOnGateways(t *testing.T) {
	cases := map[string][]Node{
		"one site, NATed nodes":           {n("n1", "main", 1, true), n("n2", "main", 2, false), n("n3", "main", 3, false)},
		"two sites, no NATed pair":        {n("n1", "main", 1, true), n("n2", "main", 2, false), n("e1", "edge", 5, true)},
		"two sites, a NATed pair":         {n("n1", "main", 1, true), n("n2", "main", 2, false), n("e1", "edge", 5, true), n("e2", "edge", 6, false)},
		"three sites":                     {n("n1", "main", 1, true), n("n2", "main", 2, false), n("e1", "edge", 5, true), n("e2", "edge", 6, false), n("t1", "tb", 9, true), n("t2", "tb", 10, false)},
		"two gateways at a site":          {n("n1", "main", 1, true), n("n2", "main", 2, false), n("e1", "edge", 5, true), n("e2", "edge", 6, true), n("e3", "edge", 7, false)},
		"every node public, three sites":  {n("n1", "main", 1, true), n("e1", "edge", 5, true), n("t1", "tb", 9, true)},
		"NATed at main only, cloud edge":  {n("n1", "main", 1, true), n("n2", "main", 2, false), n("n3", "main", 3, false), n("e1", "edge", 5, true)},
		"main relays tb (main before tb)": {n("n1", "main", 1, true), n("n2", "main", 2, false), n("t1", "tb", 9, true), n("t2", "tb", 10, false)},
	}
	for name, nodes := range cases {
		plans, err := Plan(nodes)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		gws := map[string]bool{}
		for _, x := range nodes {
			if g, ok := Gateway(nodes, x.Site); ok {
				gws[g] = true
			}
		}
		forwards := 0
		for _, x := range nodes {
			want := gws[x.ID] && relaysAPair(plans, nodes, x.ID)
			if plans[x.ID].Forward != want {
				t.Errorf("%s: %s forward %v, want %v", name, x.ID, plans[x.ID].Forward, want)
			}
			if plans[x.ID].Forward {
				forwards++
			}
		}
		pairs := name == "two sites, a NATed pair" || name == "three sites" || name == "two gateways at a site" || name == "main relays tb (main before tb)"
		if (forwards > 0) != pairs {
			t.Errorf("%s: %d forwarding nodes", name, forwards)
		}
	}
}

// TestKeepaliveOnlyBehindNAT: keepalive 25 on every peer of a node iff the
// node itself has no public endpoint, else 0.
func TestKeepaliveOnlyBehindNAT(t *testing.T) {
	nodes := []Node{n("n1", "main", 1, true), n("n2", "main", 2, false), n("e1", "edge", 5, true), n("e2", "edge", 6, false), n("t1", "tb", 9, true)}
	plans, err := Plan(nodes)
	if err != nil {
		t.Fatal(err)
	}
	for _, x := range nodes {
		want := 0
		if !x.Public.IsValid() {
			want = 25
		}
		if len(plans[x.ID].Peers) != len(nodes)-1 && x.Public.IsValid() {
			t.Errorf("%s: %d peers", x.ID, len(plans[x.ID].Peers))
		}
		for _, p := range plans[x.ID].Peers {
			if p.Keepalive != want {
				t.Errorf("%s's peer %s: keepalive %d, want %d", x.ID, p.ID, p.Keepalive, want)
			}
		}
	}
}

// TestDegradedNoGateway: a site that lost its gateway is reported, not
// refused, so a removal can still be pushed: its NATed nodes keep their
// direct peers, and Plan refuses with the §20.11 text.
func TestDegradedNoGateway(t *testing.T) {
	nodes := []Node{n("n1", "main", 1, true), n("n2", "main", 2, false), n("e2", "edge", 6, false), n("e3", "edge", 7, false)}
	plans, missing, err := Degraded(nodes)
	if err != nil || !slices.Equal(missing, []string{"edge"}) {
		t.Fatalf("missing %v err %v", missing, err)
	}
	// e2 ↔ n2 relay through main's gateway (edge has none).
	if p, _ := peerOf(plans["e2"], "n1"); !slices.Contains(p.AllowedIPs, slash32(nodes[1])) {
		t.Errorf("e2's peer n1 %+v", p)
	}
	if p, _ := peerOf(plans["e2"], "e3"); p.Endpoint != nodes[3].LAN {
		t.Errorf("e2's peer e3 %+v", p)
	}
	_, err = Plan(nodes)
	var se *SiteError
	if !errors.As(err, &se) || se.Site != "edge" || err.Error() != "site edge needs one node reachable on UDP 51830 first (a cloud node, or one forwarded port)" {
		t.Errorf("Plan: %v", err)
	}
	// Both sites without a gateway: the pair is left out.
	nodes = []Node{n("n2", "main", 2, false), n("e2", "edge", 6, false)}
	plans, missing, err = Degraded(nodes)
	if err != nil || !slices.Equal(missing, []string{"edge", "main"}) || len(plans["n2"].Peers) != 0 {
		t.Errorf("%v %v %+v", missing, err, plans)
	}
}

// TestPlanDeterministic: the input order never changes the output.
func TestPlanDeterministic(t *testing.T) {
	nodes := []Node{n("n1", "main", 1, true), n("n2", "main", 2, false), n("e1", "edge", 5, true), n("e2", "edge", 6, false), n("t1", "tb", 9, true), n("t2", "tb", 10, false)}
	want, err := Plan(nodes)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		shuf := slices.Clone(nodes)
		for j := range shuf {
			k := (j*7 + i) % len(shuf)
			shuf[j], shuf[k] = shuf[k], shuf[j]
		}
		got, err := Plan(shuf)
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Fatal(fmt.Sprint("order ", i, " changed the plan"))
		}
	}
}

// altSpelling is a non-canonical spelling of k (a 32-byte key): the last
// character's two padding bits set, the same 32 bytes.
func altSpelling(k string) string {
	const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
	i := strings.IndexByte(a, k[42])
	return k[:42] + string(a[i^1]) + k[43:]
}

// TestValidKeyAndKeyID: ValidKey is the nodeagent's check (canonical
// base64 of 32 bytes, not all zero); KeyID makes every spelling of one
// key the same key.
func TestValidKeyAndKeyID(t *testing.T) {
	k := "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE="
	alt := altSpelling(k)
	if alt == k || !ValidKey(k) || ValidKey(alt) {
		t.Fatalf("canonical %v, alt %q %v", ValidKey(k), alt, ValidKey(alt))
	}
	if KeyID(k) != KeyID(alt) || KeyID(k) != KeyID(strings.TrimRight(k, "=")) {
		t.Error("spellings of one key differ")
	}
	for _, bad := range []string{"", "x", strings.Repeat("A", 43) + "=", strings.TrimRight(k, "="), "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ==", " " + k} {
		if ValidKey(bad) {
			t.Errorf("%q accepted", bad)
		}
	}
	if KeyID("AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=") == KeyID(k) {
		t.Error("two keys collide")
	}
}

// TestPlanRefusesBadKeys: the package checks keys itself (Q-M5): a
// missing or non-WireGuard key is refused by Plan; only Bootstrap's
// joining node may lack one.
func TestPlanRefusesBadKeys(t *testing.T) {
	a, b := n("n1", "main", 1, true), n("n2", "main", 2, false)
	for _, k := range []string{"", "k-n2", altSpelling(testKey("n2")), base64.StdEncoding.EncodeToString(make([]byte, 32))} {
		b.Pub = k
		if _, err := Plan([]Node{a, b}); err == nil || err.Error() != "node n2: its pcmesh key isn't a WireGuard key" {
			t.Errorf("%q: %v", k, err)
		}
	}
	if _, err := Bootstrap([]Node{a}, Node{ID: "j", Site: "main", MeshIP: netip.MustParseAddr("10.215.0.9")}); err != nil {
		t.Errorf("a keyless joiner: %v", err)
	}
	a.Pub = ""
	if _, err := Bootstrap([]Node{a}, Node{ID: "j", Site: "main", MeshIP: netip.MustParseAddr("10.215.0.9")}); err == nil {
		t.Error("a keyless existing node passed")
	}
}

// TestNATedPairRelaySiteChoice (core Task 36 ruling R36-10): a NATed pair
// at different sites relays through a site that has a gateway, chosen
// deterministically: the first site by name that has one (the other site's
// when the first has none); with neither, no relay and the site is missing.
// The relay carries only the pair's own mesh addresses, and only the
// gateway forwards.
func TestNATedPairRelaySiteChoice(t *testing.T) {
	// "aaa" sorts first and has no gateway; "zzz" has one.
	a, z := n("a", "aaa", 2, false), n("z", "zzz", 6, false)
	zg := n("zg", "zzz", 5, true)
	plans, missing, err := Degraded([]Node{a, z, zg})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(missing, []string{"aaa"}) {
		t.Errorf("missing %v", missing)
	}
	pa, ok := peerOf(plans["a"], "zg")
	if !ok || !slices.Equal(pa.AllowedIPs, []netip.Prefix{slash32(zg), slash32(z)}) {
		t.Errorf("a doesn't reach z through zzz's gateway: %+v", pa)
	}
	pz, ok := peerOf(plans["z"], "zg")
	if !ok || !slices.Equal(pz.AllowedIPs, []netip.Prefix{slash32(a), slash32(zg)}) {
		t.Errorf("z doesn't reach a through zzz's gateway: %+v", pz)
	}
	if !plans["zg"].Forward || plans["a"].Forward || plans["z"].Forward {
		t.Errorf("forward zg %v a %v z %v", plans["zg"].Forward, plans["a"].Forward, plans["z"].Forward)
	}
	// Both sites with a gateway: the first by name's (aaa's), every time.
	ag := n("ag", "aaa", 1, true)
	for i := 0; i < 3; i++ {
		plans, _, err = Degraded([]Node{z, ag, a, zg})
		if err != nil {
			t.Fatal(err)
		}
		if p, _ := peerOf(plans["z"], "ag"); !slices.Contains(p.AllowedIPs, slash32(a)) {
			t.Fatalf("z reaches a not through aaa's gateway: %+v", plans["z"])
		}
		if p, _ := peerOf(plans["z"], "zg"); slices.Contains(p.AllowedIPs, slash32(a)) {
			t.Fatalf("z reaches a through zzz's gateway too: %+v", plans["z"])
		}
	}
	// Neither site with a gateway: no relay at all, both sites missing.
	plans, missing, err = Degraded([]Node{a, z})
	if err != nil {
		t.Fatal(err)
	}
	if len(plans["a"].Peers) != 0 || len(plans["z"].Peers) != 0 || !slices.Equal(missing, []string{"aaa", "zzz"}) {
		t.Errorf("no gateway: plans %+v missing %v", plans, missing)
	}
	// Nothing beyond pcmesh: every allowed IP in every plan is a node's /32.
	all := map[netip.Prefix]bool{slash32(a): true, slash32(z): true, slash32(zg): true, slash32(ag): true}
	plans, _, _ = Degraded([]Node{a, z, zg, ag})
	for id, p := range plans {
		for _, q := range p.Peers {
			for _, c := range q.AllowedIPs {
				if !all[c] {
					t.Errorf("%s's peer %s allows %s: not a node's mesh /32", id, q.ID, c)
				}
			}
		}
	}
}

// pairMode is how a's plan reaches b: "direct" (a peer entry for b with b's
// address), "via:<g>" (b's address on gateway g's entry) or "none".
func pairMode(p NodePlan, b Node) string {
	ip := slash32(b)
	for _, q := range p.Peers {
		if q.ID == b.ID && slices.Contains(q.AllowedIPs, ip) {
			return "direct"
		}
	}
	for _, q := range p.Peers {
		if slices.Contains(q.AllowedIPs, ip) {
			return "via:" + q.ID
		}
	}
	return "none"
}

// symmetric: every pair's two plans agree (core Task 36 ruling R36-11): a
// one-sided plan silently drops handshakes (WireGuard drops a packet from
// a key it has no peer for, or a source not on the peer it arrived from).
func symmetric(t *testing.T, label string, nodes []Node, plans map[string]NodePlan) {
	t.Helper()
	keys := map[string]bool{}
	for _, x := range nodes {
		keys[x.Pub] = true
	}
	for i, a := range nodes {
		for _, b := range nodes[i+1:] {
			if ab, ba := pairMode(plans[a.ID], b), pairMode(plans[b.ID], a); ab != ba {
				t.Errorf("%s: %s→%s %s but %s→%s %s", label, a.ID, b.ID, ab, b.ID, a.ID, ba)
			}
		}
		// Only enrolled nodes' keys: who may join doesn't change.
		for _, q := range plans[a.ID].Peers {
			if !keys[q.Pub] {
				t.Errorf("%s: %s's peer %s has a key no node in the plan holds", label, a.ID, q.ID)
			}
		}
	}
}

func TestPairPlansAgree(t *testing.T) {
	n1, n2, n3 := n("n1", "main", 1, true), n("n2", "main", 2, false), n("n3", "main", 3, false)
	e1, e2 := n("e1", "edge", 5, true), n("e2", "edge", 6, false)
	t1 := n("t1", "tb", 7, false)
	for label, nodes := range map[string][]Node{
		"public/public":          {n1, e1},
		"NAT/public":             {n2, e1, n1},
		"NAT/NAT with a gateway": {n2, e2, n1, e1},
		"NAT/NAT, one gateway":   {n2, e2, n1},
		"three sites":            {n1, n2, e1, e2, t1},
		"same site NATed":        {n2, n3, n1},
		"removal (e1 gone)":      {n1, n2, e2},
		"removal (edge gone)":    {n1, n2, n3},
	} {
		plans, _, err := Degraded(nodes)
		if err != nil {
			t.Fatal(label, err)
		}
		symmetric(t, label, nodes, plans)
	}
	// The joiner's bootstrap: its plan agrees with what every established
	// node's plan has for it, with the endpoint it joins with (public, or
	// none: NATed). A NATed server is a direct peer with no endpoint when
	// it dials the joiner directly.
	for _, j := range []Node{n("j", "edge", 9, true), n("j", "edge", 9, false), n("j", "main", 9, true), n("j", "tb", 9, false)} {
		for _, est := range [][]Node{{n1, n2}, {n1, n2, n3}, {n1, n2, e1}, {n1, n2, e2, e1}} {
			all := append(slices.Clone(est), j)
			plans, _, err := Degraded(all)
			if err != nil {
				t.Fatal(err)
			}
			boot, err := Bootstrap(est, j)
			if err != nil {
				t.Fatal(err)
			}
			label := fmt.Sprintf("bootstrap of %s (public %v) among %d", j.Site, j.Public.IsValid(), len(est))
			plans[j.ID] = boot
			symmetric(t, label, all, plans)
		}
	}
	// The VM run's case (46987862611): joiner at edge with its forwarded
	// endpoint, NATed n2 at main: a direct peer with n2's key, no endpoint.
	j := n("j", "edge", 9, true)
	boot, err := Bootstrap([]Node{n1, n2}, j)
	if err != nil {
		t.Fatal(err)
	}
	if q, ok := peerOf(boot, "n2"); !ok || q.Endpoint.IsValid() || !slices.Equal(q.AllowedIPs, []netip.Prefix{slash32(n2)}) || q.Pub != n2.Pub {
		t.Errorf("the joiner's bootstrap n2: %+v %v (want a direct peer with n2's key, no endpoint)", q, ok)
	}
}

// TestRelayedPlansAgree (relay B, HA follow-ups 7): whatever relays the
// Hub asks for, every pair's two plans still agree (R36-11), only
// enrolled keys are peers, no peer is added or loses its key, a /32 sits
// on one peer only, and an accepted relay is exactly the pair's two
// plans through via (forwarding), its hops direct.
func TestRelayedPlansAgree(t *testing.T) {
	n1, n2, n3 := n("n1", "main", 1, true), n("n2", "main", 2, false), n("n3", "main", 3, true)
	e1, e2 := n("e1", "edge", 5, true), n("e2", "edge", 6, false)
	t1, t2 := n("t1", "tb", 7, true), n("t2", "tb", 8, false)
	all := []Node{n1, n2, n3, e1, e2, t1, t2}
	ids := []string{"n1", "n2", "n3", "e1", "e2", "t1", "t2", "zz"}
	var cand []Relay
	for _, a := range ids {
		for _, b := range ids {
			for _, g := range ids {
				cand = append(cand, Relay{A: a, B: b, Via: g})
			}
		}
	}
	base, _, err := Degraded(all)
	if err != nil {
		t.Fatal(err)
	}
	accepted := 0
	// Every single relay, then a sliding window of three at a time.
	for i := range cand {
		set := cand[i : i+1]
		if i+3 <= len(cand) && i%7 == 0 {
			set = cand[i : i+3]
		}
		plans, _, err := DegradedRelayed(all, set)
		if err != nil {
			t.Fatal(err)
		}
		label := fmt.Sprintf("%v", set)
		symmetric(t, label, all, plans)
		for _, x := range all {
			if len(plans[x.ID].Peers) > len(base[x.ID].Peers) {
				t.Errorf("%s: %s gained a peer", label, x.ID)
			}
			seen := map[netip.Prefix]string{}
			for _, q := range plans[x.ID].Peers {
				bq, ok := peerOf(base[x.ID], q.ID)
				if !ok || bq.Pub != q.Pub || bq.Endpoint != q.Endpoint || bq.Keepalive != q.Keepalive {
					t.Errorf("%s: %s's peer %s changed beyond its allowed ips: %+v vs %+v", label, x.ID, q.ID, q, bq)
				}
				for _, c := range q.AllowedIPs {
					if o, dup := seen[c]; dup {
						t.Errorf("%s: %s lists %s on %s and %s", label, x.ID, c, o, q.ID)
					}
					seen[c] = q.ID
				}
			}
		}
		if len(set) != 1 {
			continue
		}
		r := set[0]
		var a, b Node
		for _, x := range all {
			if x.ID == r.A {
				a = x
			}
			if x.ID == r.B {
				b = x
			}
		}
		if a.ID == "" || b.ID == "" {
			continue
		}
		if pairMode(plans[a.ID], b) == "via:"+r.Via && pairMode(base[a.ID], b) == "direct" {
			accepted++
			if !plans[r.Via].Forward || a.Site == b.Site {
				t.Errorf("%s: accepted, via forwards %v, sites %s/%s", label, plans[r.Via].Forward, a.Site, b.Site)
			}
			for _, x := range []Node{a, b} {
				var g Node
				for _, y := range all {
					if y.ID == r.Via {
						g = y
					}
				}
				if pairMode(plans[x.ID], g) != "direct" || !g.Public.IsValid() {
					t.Errorf("%s: %s's hop to %s isn't direct to a reachable node", label, x.ID, r.Via)
				}
			}
		} else if !reflect.DeepEqual(plans, base) {
			t.Errorf("%s: refused, yet the plans changed", label)
		}
	}
	if accepted < 10 {
		t.Errorf("only %d relays accepted (the test pins nothing)", accepted)
	}
}

// TestRelayNeverReplacesGatewayRelay: a NAT↔NAT pair is the gateway's
// (C2); relay B never re-plans it, nor the hops it rides on.
func TestRelayNeverReplacesGatewayRelay(t *testing.T) {
	n1, n2 := n("n1", "main", 1, true), n("n2", "main", 2, false)
	e1, e2 := n("e1", "edge", 5, true), n("e2", "edge", 6, false)
	all := []Node{n1, n2, e1, e2}
	base, _, _ := Degraded(all)
	for _, r := range []Relay{{"n2", "e2", "n1"}, {"e2", "n2", "n1"}, {"n2", "e1", "n1"}, {"e2", "e1", "n1"}} {
		got, _, err := DegradedRelayed(all, []Relay{r})
		if err != nil || !reflect.DeepEqual(got, base) {
			t.Errorf("%v: %v, plans changed %v", r, err, !reflect.DeepEqual(got, base))
		}
	}
}
