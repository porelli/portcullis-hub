package host

// HA follow-ups 3, item B: the public-endpoint check's two halves — the
// joiner's responder on UDP 51830 while it enrols, and an established
// node's POST /v1/mesh/probe.

import (
	"context"
	"encoding/base64"
	"net"
	"net/netip"
	"strings"
	"testing"
	"time"

	na "github.com/portcullis/hub/internal/nodeagent"
)

var testProbeKey = []byte("0123456789abcdef0123456789abcdef")

func localUDP(t *testing.T) *net.UDPConn {
	t.Helper()
	c, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// ask sends msg to addr from a fresh socket and returns the reply ("" =
// none within 300 ms) and the socket's port.
func ask(t *testing.T, addr netip.AddrPort, msg string) string {
	t.Helper()
	c := localUDP(t)
	defer c.Close()
	c.WriteToUDPAddrPort([]byte(msg), addr)
	c.SetReadDeadline(time.Now().Add(300 * time.Millisecond))
	b := make([]byte, 256)
	n, _, err := c.ReadFromUDPAddrPort(b)
	if err != nil {
		return ""
	}
	return string(b[:n])
}

func challenge(b byte) string {
	return base64.RawURLEncoding.EncodeToString([]byte(strings.Repeat(string(rune('a'+b%26)), 32)))
}

func TestProbeResponderAnswers(t *testing.T) {
	conn := localUDP(t)
	addr := conn.LocalAddr().(*net.UDPAddr).AddrPort()
	p := startProbeResponder(conn, testProbeKey)
	ch := challenge(1)
	raw, _ := base64.RawURLEncoding.DecodeString(ch)
	want := ProbePrefix + base64.RawURLEncoding.EncodeToString(ProbeMAC(testProbeKey, raw))
	if got := ask(t, addr, ProbePrefix+ch); got != want {
		t.Fatalf("answer %q, want %q", got, want)
	}
	for _, bad := range []string{ch, "PCPROBE2 " + ch, ProbePrefix + ch + "x", ProbePrefix + "c2hvcnQ", ProbePrefix + ch + " ", ProbePrefix + strings.Repeat("A", 2000)} {
		if got := ask(t, addr, bad); got != "" {
			t.Errorf("%q answered %q", bad[:min(len(bad), 30)], got)
		}
	}
	p.Close()
	p.Close() // idempotent
	if got := ask(t, addr, ProbePrefix+ch); got != "" {
		t.Fatalf("answered after Close: %q", got)
	}
}

// TestProbeResponderRateLimited: at most probeBurst answers a second (an
// answer is never bigger than its probe; the limit bounds the work).
func TestProbeResponderRateLimited(t *testing.T) {
	conn := localUDP(t)
	addr := conn.LocalAddr().(*net.UDPAddr).AddrPort()
	p := startProbeResponder(conn, testProbeKey)
	defer p.Close()
	c := localUDP(t)
	defer c.Close()
	for i := 0; i < probeBurst+10; i++ {
		c.WriteToUDPAddrPort([]byte(ProbePrefix+challenge(byte(i))), addr)
	}
	got, buf := 0, make([]byte, 256)
	c.SetReadDeadline(time.Now().Add(500 * time.Millisecond))
	for {
		if _, _, err := c.ReadFromUDPAddrPort(buf); err != nil {
			break
		}
		got++
	}
	if got > probeBurst || got < 3 {
		t.Fatalf("%d answers to %d probes (burst %d)", got, probeBurst+10, probeBurst)
	}
}

// meshProbeRig: an agent whose probes go to a local responder (the
// target's public address mapped to 127.0.0.1:<port>).
func meshProbeRig(t *testing.T, answer bool) (*rig, *net.UDPConn, func() netip.AddrPort) {
	r := newRig(t, "server")
	conn := localUDP(t)
	var from netip.AddrPort
	if answer {
		p := startProbeResponder(conn, testProbeKey)
		t.Cleanup(p.Close)
	} else {
		t.Cleanup(func() { conn.Close() })
	}
	local := conn.LocalAddr().(*net.UDPAddr).AddrPort()
	r.a.cfg.ProbeRoute = func(ap netip.AddrPort) netip.AddrPort {
		if ap.String() == "203.0.113.50:51830" {
			return local
		}
		return ap
	}
	return r, conn, func() netip.AddrPort { return from }
}

func TestMeshProbeAnswers(t *testing.T) {
	r, _, _ := meshProbeRig(t, true)
	ch := challenge(3)
	raw, _ := base64.RawURLEncoding.DecodeString(ch)
	ans, err := r.a.MeshProbe(context.Background(), na.MeshProbe{Target: "203.0.113.50:51830", Challenge: ch})
	if err != nil || ans != base64.RawURLEncoding.EncodeToString(ProbeMAC(testProbeKey, raw)) {
		t.Fatalf("answer %q, %v", ans, err)
	}
}

func TestMeshProbeSilent(t *testing.T) {
	old := probeTry
	probeTry = 100 * time.Millisecond
	t.Cleanup(func() { probeTry = old })
	r, _, _ := meshProbeRig(t, false)
	t0 := time.Now()
	_, err := r.a.MeshProbe(context.Background(), na.MeshProbe{Target: "203.0.113.50:51830", Challenge: challenge(4)})
	if err == nil || !strings.Contains(err.Error(), "no answer") || time.Since(t0) > 2*time.Second {
		t.Fatalf("a silent target: %v after %s", err, time.Since(t0))
	}
}

// TestMeshProbeFromAnEphemeralPort: never from 51830 (a reply on the
// 51830↔51830 flow would pass a stateful firewall without the port open),
// three datagrams at most.
func TestMeshProbeFromAnEphemeralPort(t *testing.T) {
	old := probeTry
	probeTry = 100 * time.Millisecond
	t.Cleanup(func() { probeTry = old })
	r := newRig(t, "server")
	conn := localUDP(t)
	defer conn.Close()
	local := conn.LocalAddr().(*net.UDPAddr).AddrPort()
	r.a.cfg.ProbeRoute = func(netip.AddrPort) netip.AddrPort { return local }
	done := make(chan []netip.AddrPort, 1)
	go func() {
		var froms []netip.AddrPort
		b := make([]byte, 256)
		conn.SetReadDeadline(time.Now().Add(time.Second))
		for {
			_, from, err := conn.ReadFromUDPAddrPort(b)
			if err != nil {
				break
			}
			froms = append(froms, from)
		}
		done <- froms
	}()
	r.a.MeshProbe(context.Background(), na.MeshProbe{Target: "203.0.113.50:51830", Challenge: challenge(5)})
	froms := <-done
	if len(froms) == 0 || len(froms) > probeTries {
		t.Fatalf("%d datagrams (1–%d)", len(froms), probeTries)
	}
	for _, f := range froms {
		if f.Port() == 51830 || f.Port() == 0 {
			t.Fatalf("sent from port %d", f.Port())
		}
	}
}

func TestMeshProbeRefusesTargets(t *testing.T) {
	r, _, _ := meshProbeRig(t, true)
	for _, q := range []na.MeshProbe{
		{Target: "10.0.0.5:51830", Challenge: challenge(1)},
		{Target: "127.0.0.1:51830", Challenge: challenge(1)},
		{Target: "169.254.1.1:51830", Challenge: challenge(1)},
		{Target: "100.64.0.1:51830", Challenge: challenge(1)},
		{Target: "224.0.0.1:51830", Challenge: challenge(1)},
		{Target: "203.0.113.50:51831", Challenge: challenge(1)},
		{Target: "[2001:db8::1]:51830", Challenge: challenge(1)},
		{Target: "example.org:51830", Challenge: challenge(1)},
		{Target: "203.0.113.50:51830", Challenge: "c2hvcnQ"},
		{Target: "203.0.113.50:51830", Challenge: challenge(1) + "="},
	} {
		if _, err := r.a.MeshProbe(context.Background(), q); err == nil || !strings.Contains(err.Error(), "malformed") {
			t.Errorf("%+v: %v", q, err)
		}
	}
}

// TestMeshProbeOnlyTheTargetsAnswer: a datagram from any other address
// (a forged answer) is ignored; the target itself stays silent → no answer.
func TestMeshProbeOnlyTheTargetsAnswer(t *testing.T) {
	old := probeTry
	probeTry = 200 * time.Millisecond
	t.Cleanup(func() { probeTry = old })
	r := newRig(t, "server")
	target := localUDP(t)
	defer target.Close()
	decoy := localUDP(t)
	defer decoy.Close()
	local := target.LocalAddr().(*net.UDPAddr).AddrPort()
	r.a.cfg.ProbeRoute = func(netip.AddrPort) netip.AddrPort { return local }
	go func() {
		b := make([]byte, 256)
		target.SetReadDeadline(time.Now().Add(2 * time.Second))
		for {
			_, from, err := target.ReadFromUDPAddrPort(b)
			if err != nil {
				return
			}
			decoy.WriteToUDPAddrPort([]byte(ProbePrefix+"forged"), from)
		}
	}()
	if ans, err := r.a.MeshProbe(context.Background(), na.MeshProbe{Target: "203.0.113.50:51830", Challenge: challenge(6)}); err == nil {
		t.Fatalf("took %q from another address", ans)
	}
}
