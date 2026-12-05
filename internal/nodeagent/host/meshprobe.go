package host

// HA follow-ups 3, item B (core nodeadm publicprobe.go): the public-endpoint
// check of a new site's first node without a forwarded port. While it
// enrols, before pcmesh, the joiner answers on UDP 51830 every
// "PCPROBE1 <32-byte challenge, base64url>" with "PCPROBE1 <HMAC-SHA256(
// key, label ‖ challenge), base64url>" (the key it sent nodeadm inside the
// enrolment; the socket is closed before pcmesh takes the port). An
// established node at another site sends the challenge on nodeadm's
// request (POST /v1/mesh/probe) from an ephemeral port — never 51830: a
// reply on the 51830↔51830 flow would pass a stateful firewall without the
// port open — and hands back what came back; nodeadm checks it.

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	na "github.com/portcullis/hub/internal/nodeagent"
)

const (
	ProbePrefix = "PCPROBE1 "
	probeLabel  = "portcullis-mesh-probe-v1"
	probeTries  = 3
	// probeBurst: the responder's answers a second, at most.
	probeBurst = 20
	meshPort   = 51830
)

// probeTry: one try's wait for the answer (3 tries in 3 s).
var probeTry = time.Second

// ProbeMAC is HMAC-SHA256(key, label ‖ challenge).
func ProbeMAC(key, challenge []byte) []byte {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(probeLabel))
	m.Write(challenge)
	return m.Sum(nil)
}

// probeChallenge: the 32 bytes of a well-formed challenge (canonical
// base64url without padding), else nil.
func probeChallenge(s string) []byte {
	b, err := base64.RawURLEncoding.Strict().DecodeString(s)
	if err != nil || len(b) != 32 || base64.RawURLEncoding.EncodeToString(b) != s {
		return nil
	}
	return b
}

type probeResponder struct {
	conn *net.UDPConn
	once sync.Once
	done chan struct{}
}

// startProbeResponder answers probes on conn (UDP 51830) until Close.
func startProbeResponder(conn *net.UDPConn, key []byte) *probeResponder {
	p := &probeResponder{conn: conn, done: make(chan struct{})}
	go func() {
		defer close(p.done)
		buf := make([]byte, 128)
		window, n := time.Now(), 0
		for {
			m, from, err := conn.ReadFromUDPAddrPort(buf)
			if err != nil {
				if ne, ok := err.(net.Error); ok && ne.Timeout() {
					continue
				}
				return // closed
			}
			s, ok := strings.CutPrefix(string(buf[:m]), ProbePrefix)
			ch := probeChallenge(s)
			if !ok || ch == nil {
				continue
			}
			if now := time.Now(); now.Sub(window) >= time.Second {
				window, n = now, 0
			}
			if n++; n > probeBurst {
				continue
			}
			conn.WriteToUDPAddrPort([]byte(ProbePrefix+base64.RawURLEncoding.EncodeToString(ProbeMAC(key, ch))), from)
		}
	}()
	return p
}

// Close stops the responder and frees its port (idempotent).
func (p *probeResponder) Close() {
	p.once.Do(func() {
		p.conn.Close()
		<-p.done
	})
}

// listenProbe opens the joiner's UDP 51830 (Config.ProbeListen in tests).
func (a *Agent) listenProbe() (*net.UDPConn, error) {
	if a.cfg.ProbeListen != nil {
		return a.cfg.ProbeListen()
	}
	return net.ListenUDP("udp4", &net.UDPAddr{Port: meshPort})
}

// probeTarget: a public IPv4 address on port 51830 (nodeadm checked it
// against its policy; this is the agent's own floor).
func probeTarget(s string) (netip.AddrPort, bool) {
	ap, err := netip.ParseAddrPort(s)
	if err != nil || ap.Port() != meshPort {
		return netip.AddrPort{}, false
	}
	ip := ap.Addr()
	cgnat := netip.MustParsePrefix("100.64.0.0/10")
	if !ip.Is4() || !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsMulticast() || cgnat.Contains(ip) {
		return netip.AddrPort{}, false
	}
	return ap, true
}

// MeshProbe is POST /v1/mesh/probe.
func (a *Agent) MeshProbe(ctx context.Context, q na.MeshProbe) (string, error) {
	target, ok := probeTarget(q.Target)
	if !ok || probeChallenge(q.Challenge) == nil {
		return "", errStatus(http.StatusBadRequest, "malformed request: target must be a public IPv4 address on port %d, challenge 32 bytes base64url", meshPort)
	}
	dst := target
	if a.cfg.ProbeRoute != nil {
		dst = a.cfg.ProbeRoute(target)
	}
	var conn *net.UDPConn
	for i := 0; i < 3 && conn == nil; i++ {
		c, err := net.ListenUDP("udp4", &net.UDPAddr{})
		if err != nil {
			return "", err
		}
		if c.LocalAddr().(*net.UDPAddr).Port == meshPort {
			c.Close() // never from 51830 (pcmesh down here: the kernel may pick it)
			continue
		}
		conn = c
	}
	if conn == nil {
		return "", errStatus(http.StatusServiceUnavailable, "no ephemeral UDP port")
	}
	defer conn.Close()
	buf := make([]byte, 128)
	msg := []byte(ProbePrefix + q.Challenge)
	for i := 0; i < probeTries && ctx.Err() == nil; i++ {
		if _, err := conn.WriteToUDPAddrPort(msg, dst); err != nil {
			continue
		}
		conn.SetReadDeadline(time.Now().Add(probeTry))
		for {
			n, from, err := conn.ReadFromUDPAddrPort(buf)
			if err != nil {
				break
			}
			if netip.AddrPortFrom(from.Addr().Unmap(), from.Port()) != dst {
				continue
			}
			if s, ok := strings.CutPrefix(string(buf[:n]), ProbePrefix); ok && len(s) <= 64 {
				return s, nil
			}
		}
	}
	return "", errStatus(http.StatusGatewayTimeout, "no answer from %s", target)
}
