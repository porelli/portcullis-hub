package host

// HA follow-ups 3, item C: the nodeagent fetches nodeadm's signed cut list
// at its start and only ever removes from it (by key or the revoked name).

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.zx2c4.com/wireguard/wgctrl/wgtypes"

	na "github.com/portcullis/hub/internal/nodeagent"
)

// nodeadmCert: a certificate as nodeadm's node-nodeadm (CN nodeadm.control,
// DNS nodeadm.portcullis-nodeadm.svc) from ca, or with another cn / dns.
func nodeadmCert(t *testing.T, ca *testCA, cn, dns string) ([]byte, *ecdsa.PrivateKey) {
	k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	serial++
	tpl := &x509.Certificate{SerialNumber: big.NewInt(serial), Subject: pkix.Name{CommonName: cn}, DNSNames: []string{dns},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(12 * time.Hour), KeyUsage: x509.KeyUsageDigitalSignature,
		ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageClientAuth, x509.ExtKeyUsageServerAuth}}
	der, err := x509.CreateCertificate(rand.Reader, tpl, ca.cert, &k.PublicKey, ca.key)
	if err != nil {
		t.Fatal(err)
	}
	return der, k
}

// cutServer is nodeadm's GET /node/v1/cut-list: doc signed with key,
// served with cert; requests seen (their signature header present).
type cutServer struct {
	mu     sync.Mutex
	doc    []byte
	cert   []byte
	key    *ecdsa.PrivateKey
	status int
	signed []bool
	tamper bool
}

func (c *cutServer) handler(w http.ResponseWriter, r *http.Request) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.signed = append(c.signed, r.Method == "GET" && r.URL.Path == "/node/v1/cut-list" && r.Header.Get("Portcullis-Node-Signature") != "")
	if c.status != 0 {
		w.WriteHeader(c.status)
		return
	}
	d := sha256.Sum256(append([]byte(cutListLabel), c.doc...))
	sig, _ := ecdsa.SignASN1(rand.Reader, c.key, d[:])
	doc := c.doc
	if c.tamper {
		doc = []byte(strings.Replace(string(doc), `"generation":5`, `"generation":6`, 1))
	}
	json.NewEncoder(w).Encode(map[string]string{"document": base64.RawURLEncoding.EncodeToString(doc),
		"signature": base64.RawURLEncoding.EncodeToString(sig), "certificate": base64.StdEncoding.EncodeToString(c.cert)})
}

const revokedKey = "47iJcR3LLHiqWFVZTK1jQtJAZoLg2WT5srm2F2V3Nsw="

func cutDoc(gen int, issued time.Time, cuts string) []byte {
	return []byte(`{"v":1,"generation":` + strconv.Itoa(gen) + `,"issued_at":"` + issued.UTC().Format(time.RFC3339) + `","expires_at":"` +
		issued.Add(10*time.Minute).UTC().Format(time.RFC3339) + `","cuts":[` + cuts + `]}`)
}

const n3Cut = `{"node":"n3","mesh_ip":"10.215.0.3","mesh_pub":"` + revokedKey + `","pod_cidr":null,"revoked_at":"2026-12-05T10:00:00Z"}`

// cutRig: a joined node n2 whose plan holds n1, the revoked n3 (key
// revokedKey) and a gateway g1 whose allowed IPs carry 10.215.0.3 too; its
// endpoint a fake nodeadm.
func cutRig(t *testing.T) (*rig, *cutServer) {
	r := newRig(t, "agent")
	der, k := nodeadmCert(t, r.ca, na.CNNodeadm, "nodeadm.portcullis-nodeadm.svc")
	cs := &cutServer{cert: der, key: k, doc: cutDoc(5, time.Now(), n3Cut)}
	srv := httptest.NewTLSServer(http.HandlerFunc(cs.handler))
	t.Cleanup(srv.Close)
	st := r.a.state()
	st.Endpoint = srv.URL + "/node"
	r.a.mu.Lock()
	r.a.st = &st
	r.a.mu.Unlock()
	r.a.cfg.HTTP = srv.Client()
	g1, _ := wgtypes.GeneratePrivateKey()
	n1, _ := wgtypes.GeneratePrivateKey()
	plan := na.MeshPlan{Peers: []na.MeshPeer{
		{ID: "g1", Pub: g1.PublicKey().String(), AllowedIPs: []string{"10.215.0.3/32", "10.215.0.9/32"}, Keepalive: 25},
		{ID: "n1", Pub: n1.PublicKey().String(), AllowedIPs: []string{"10.215.0.1/32"}, Keepalive: 25},
		{ID: "n3", Pub: revokedKey, AllowedIPs: []string{"10.215.0.3/32"}, Keepalive: 25},
	}}
	if err := r.a.ApplyMesh(context.Background(), plan); err != nil {
		t.Fatal(err)
	}
	return r, cs
}

func devKeys(r *rig) map[string][]string {
	r.wg.mu.Lock()
	defer r.wg.mu.Unlock()
	out := map[string][]string{}
	for _, p := range r.wg.dev.Peers {
		var ips []string
		for _, n := range p.AllowedIPs {
			ips = append(ips, n.String())
		}
		out[p.PublicKey.String()] = ips
	}
	return out
}

func TestCutListApplied(t *testing.T) {
	r, cs := cutRig(t)
	removed, err := r.a.FetchCutList(context.Background())
	if err != nil || removed != 1 {
		t.Fatalf("cut list: %d removed, %v", removed, err)
	}
	d := devKeys(r)
	if _, ok := d[revokedKey]; ok || len(d) != 2 {
		t.Fatalf("pcmesh after the cut list: %v", d)
	}
	// By key only: the gateway keeps 10.215.0.3 (a later node may reuse
	// the address with a new key).
	for k, ips := range d {
		if k != revokedKey && len(ips) == 2 && ips[0] != "10.215.0.3/32" {
			t.Fatalf("the gateway's allowed IPs changed: %v", ips)
		}
	}
	if rv, _ := r.a.loadRevoked(); !strings.Contains(strings.Join(rv, ","), revokedKey) {
		t.Fatal("the key isn't refused in later plans")
	}
	if !cs.signed[0] {
		t.Fatal("the request wasn't the node's signed GET")
	}
	if g, _ := r.a.storedCutGen(); g != 5 {
		t.Fatalf("stored generation %d", g)
	}
	// Idempotent; a later plan bringing the key back is refused for it.
	if n, err := r.a.FetchCutList(context.Background()); err != nil || n != 0 {
		t.Fatalf("again: %d %v", n, err)
	}
}

// refusedCut: the fetch fails and pcmesh still holds the revoked peer.
func refusedCut(t *testing.T, r *rig, want string) {
	t.Helper()
	_, err := r.a.FetchCutList(context.Background())
	if err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("want a refusal %q: %v", want, err)
	}
	if _, ok := devKeys(r)[revokedKey]; !ok {
		t.Fatal("a refused cut list removed a peer")
	}
	if g, _ := r.a.storedCutGen(); g != 0 {
		t.Fatalf("a refused cut list stored generation %d", g)
	}
}

func TestCutListBadSignature(t *testing.T) {
	r, cs := cutRig(t)
	cs.tamper = true
	refusedCut(t, r, "signature")
}

func TestCutListOtherSigner(t *testing.T) {
	r, cs := cutRig(t)
	other := newCA(t)
	cs.cert, cs.key = nodeadmCert(t, other, na.CNNodeadm, "nodeadm.portcullis-nodeadm.svc")
	refusedCut(t, r, "nodeadm's certificate")
	cs.cert, cs.key = nodeadmCert(t, r.ca, "n3.cluster.portcullis.internal", "n3.cluster.portcullis.internal")
	refusedCut(t, r, "nodeadm's certificate")
	cs.cert, cs.key = nodeadmCert(t, r.ca, na.CNNodeadm, "hub.portcullis.svc")
	refusedCut(t, r, "nodeadm's certificate")
}

func TestCutListExpiredOrFuture(t *testing.T) {
	r, cs := cutRig(t)
	cs.doc = cutDoc(5, time.Now().Add(-11*time.Minute-ClockTolerance), n3Cut)
	refusedCut(t, r, "expired")
	cs.doc = cutDoc(5, time.Now().Add(ClockTolerance+time.Minute), n3Cut)
	refusedCut(t, r, "issued in the future")
}

func TestCutListOlderGenerationRefused(t *testing.T) {
	r, cs := cutRig(t)
	if err := r.a.storeCutGen(9); err != nil {
		t.Fatal(err)
	}
	_, err := r.a.FetchCutList(context.Background())
	if err == nil || !strings.Contains(err.Error(), "older") {
		t.Fatalf("an older generation: %v", err)
	}
	if _, ok := devKeys(r)[revokedKey]; !ok {
		t.Fatal("an older cut list removed a peer")
	}
	cs.doc = cutDoc(9, time.Now(), n3Cut)
	if n, err := r.a.FetchCutList(context.Background()); err != nil || n != 1 {
		t.Fatalf("the same generation: %d %v", n, err)
	}
}

func TestCutListNeverItself(t *testing.T) {
	r, cs := cutRig(t)
	self := `{"node":"n2","mesh_ip":"10.215.0.2","mesh_pub":"` + r.pub + `","pod_cidr":null,"revoked_at":"2026-12-05T10:00:00Z"}`
	cs.doc = cutDoc(5, time.Now(), self+","+n3Cut)
	if n, err := r.a.FetchCutList(context.Background()); err != nil || n != 1 {
		t.Fatalf("with this node listed: %d %v", n, err)
	}
	if rv, _ := r.a.loadRevoked(); strings.Contains(strings.Join(rv, ","), r.pub) {
		t.Fatal("this node's own key recorded revoked")
	}
}

func TestCutListMalformedRefused(t *testing.T) {
	r, cs := cutRig(t)
	for _, doc := range [][]byte{
		[]byte(`{"v":2,"generation":5,"issued_at":"` + time.Now().UTC().Format(time.RFC3339) + `","expires_at":"` + time.Now().Add(time.Minute).UTC().Format(time.RFC3339) + `","cuts":[]}`),
		cutDoc(5, time.Now(), `{"node":"n3","mesh_ip":"10.215.0.3","mesh_pub":"not-a-key","pod_cidr":null,"revoked_at":"x"}`),
		cutDoc(5, time.Now(), n3Cut[:len(n3Cut)-1]+`,"extra":1}`),
	} {
		cs.doc = doc
		refusedCut(t, r, "")
	}
	cs.status = 503
	refusedCut(t, r, "503")
}
