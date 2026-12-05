package host

// HA follow-ups 3, item C (core nodeadm cutlist.go, contract §20.2): at
// its start the nodeagent fetches nodeadm's cut list — the nodes nodeadm
// cut off the mesh — so a node that was offline during a revoke (and so
// missed POST /v1/mesh/revoke) drops the revoked peer before any Hub push.
// The request is signed with this node's node-cluster key (as a renewal);
// the answer must be signed by nodeadm's own certificate (CN
// nodeadm.control, DNS nodeadm.portcullis-nodeadm.svc), chaining to the
// pki_node CA this node pinned at its enrolment or adoption; the document
// unexpired (10 minutes, the clock tolerance either side) and its
// generation not older than the last one applied (replay). It only ever
// removes: each listed peer by its key or its revoked name (a revoked name
// never comes back), the key recorded revoked (refused in every later
// plan), flannel-wg peers inside a listed pod network; never a mesh
// address out of another peer's allowed IPs (a later node may reuse it
// with a new key), never this node itself. Anything short of that changes
// nothing; the fetch is retried every minute until one is applied.

import (
	"context"
	"crypto/ecdsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/jsonstrict"
	na "github.com/portcullis/hub/internal/nodeagent"
	"github.com/portcullis/hub/internal/pkinode"
)

const (
	CutListPath  = "/v1/cut-list"
	cutListLabel = "portcullis-cut-list-v1\n"
	cutGenFile   = StateDir + "/cut-gen.json"
	nodeadmDNS   = "nodeadm.portcullis-nodeadm.svc"
)

// cutListRetry: the wait between fetches until one is applied.
var cutListRetry = time.Minute

type cutEntry struct {
	Node      string                      `json:"node"`
	MeshIP    string                      `json:"mesh_ip"`
	MeshPub   string                      `json:"mesh_pub"`
	PodCIDR   jsonstrict.Nullable[string] `json:"pod_cidr"`
	RevokedAt string                      `json:"revoked_at"`
}

type cutListDoc struct {
	V          int        `json:"v"`
	Generation uint64     `json:"generation"`
	IssuedAt   string     `json:"issued_at"`
	ExpiresAt  string     `json:"expires_at"`
	Cuts       []cutEntry `json:"cuts"`
}

type cutAnswer struct {
	Document    string `json:"document"`
	Signature   string `json:"signature"`
	Certificate string `json:"certificate"`
}

// verifyCutList: the answer's document, once its signature, its signer and
// its validity hold.
func verifyCutList(body []byte, ca *x509.Certificate, now time.Time) (cutListDoc, error) {
	var a cutAnswer
	if err := jsonstrict.Decode(body, &a); err != nil {
		return cutListDoc{}, errors.New("the cut list answer is unreadable")
	}
	doc, err1 := base64.RawURLEncoding.DecodeString(a.Document)
	sig, err2 := base64.RawURLEncoding.DecodeString(a.Signature)
	der, err3 := base64.StdEncoding.DecodeString(a.Certificate)
	if err1 != nil || err2 != nil || err3 != nil {
		return cutListDoc{}, errors.New("the cut list answer is malformed")
	}
	leaf, err := pkinode.Verify([][]byte{der}, ca, now, ClockTolerance, x509.ExtKeyUsageClientAuth)
	if err != nil || leaf.Subject.CommonName != na.CNNodeadm || !slices.Contains(leaf.DNSNames, nodeadmDNS) {
		return cutListDoc{}, errors.New("the cut list isn't signed with nodeadm's certificate from this node's CA")
	}
	pub, ok := leaf.PublicKey.(*ecdsa.PublicKey)
	d := sha256.Sum256(append([]byte(cutListLabel), doc...))
	if !ok || !ecdsa.VerifyASN1(pub, d[:], sig) {
		return cutListDoc{}, errors.New("the cut list's signature doesn't verify")
	}
	var c cutListDoc
	if err := jsonstrict.Decode(doc, &c); err != nil || c.V != 1 || c.Cuts == nil {
		return cutListDoc{}, errors.New("the cut list document is malformed")
	}
	issued, err1 := time.Parse(time.RFC3339, c.IssuedAt)
	expires, err2 := time.Parse(time.RFC3339, c.ExpiresAt)
	switch {
	case err1 != nil || err2 != nil:
		return cutListDoc{}, errors.New("the cut list document is malformed")
	case issued.After(now.Add(ClockTolerance)):
		return cutListDoc{}, errors.New("the cut list was issued in the future")
	case !expires.Add(ClockTolerance).After(now):
		return cutListDoc{}, errors.New("the cut list has expired")
	}
	for _, e := range c.Cuts {
		if !idRe.MatchString(e.Node) || !validWGKey(e.MeshPub) {
			return cutListDoc{}, errors.New("the cut list document is malformed")
		}
		if e.PodCIDR.Valid {
			if pf, err := netip.ParsePrefix(e.PodCIDR.V); err != nil || !pf.Addr().Is4() || pf.Masked() != pf || pf.Bits() < minPodBits {
				return cutListDoc{}, errors.New("the cut list document is malformed")
			}
		}
	}
	return c, nil
}

type cutGen struct {
	V          int    `json:"v"`
	Generation uint64 `json:"generation"`
}

// storedCutGen: the last generation applied (0: none yet).
func (a *Agent) storedCutGen() (uint64, error) {
	b, err := a.fs.read(cutGenFile)
	if err != nil {
		if a.fs.exists(cutGenFile) {
			return 0, errors.New("the applied cut list generation is unreadable")
		}
		return 0, nil
	}
	var g cutGen
	if err := jsonstrict.Decode(b, &g); err != nil || g.V != 1 {
		return 0, errors.New("the applied cut list generation is malformed")
	}
	return g.Generation, nil
}

func (a *Agent) storeCutGen(n uint64) error {
	b, _ := json.Marshal(cutGen{V: 1, Generation: n})
	return a.fs.write(cutGenFile, b, 0o600, 0o700)
}

// FetchCutList fetches, verifies and applies nodeadm's cut list once: the
// number of plan peers it removed.
func (a *Agent) FetchCutList(ctx context.Context) (int, error) {
	a.mu.Lock()
	cur, ca, st := a.cert, a.ca, a.st
	a.mu.Unlock()
	if cur == nil || ca == nil || st == nil || st.Endpoint == "" {
		return 0, errors.New("no node-cluster certificate or no nodeadm endpoint")
	}
	key, ok := cur.PrivateKey.(*ecdsa.PrivateKey)
	if !ok {
		return 0, errors.New("the node-cluster key isn't P-256")
	}
	u := strings.TrimSuffix(st.Endpoint, "/") + CutListPath
	hdr, err := joinSigner{key: key, cert: cur.Leaf.Raw, id: st.ID, now: a.cfg.Now}.headers(http.MethodGet, u, nil)
	if err != nil {
		return 0, err
	}
	ans, err := a.call(ctx, JoinDeps{HTTP: a.cfg.HTTP}, http.MethodGet, u, nil, hdr)
	if err != nil {
		return 0, err
	}
	if ans.status != http.StatusOK {
		return 0, fmt.Errorf("the cut list was refused (%d): %s", ans.status, ans.text)
	}
	doc, err := verifyCutList(ans.body, ca, a.cfg.Now())
	if err != nil {
		return 0, err
	}
	a.meshMu.Lock()
	defer a.meshMu.Unlock()
	last, err := a.storedCutGen()
	if err != nil {
		return 0, err
	}
	if doc.Generation < last {
		return 0, fmt.Errorf("the cut list's generation %d is older than the one applied (%d): refused", doc.Generation, last)
	}
	n, err := a.cutPeersLocked(ctx, doc.Cuts)
	if err != nil {
		return 0, err
	}
	if err := a.storeCutGen(doc.Generation); err != nil {
		return n, err
	}
	return n, nil
}

// cutPeersLocked removes cuts (meshMu held): the keys recorded revoked,
// the plan without their peers (by key or revoked name), applied; flannel-wg
// peers inside a listed pod network dropped. This node itself is skipped.
func (a *Agent) cutPeersLocked(ctx context.Context, cuts []cutEntry) (int, error) {
	st, own := a.state(), a.meshPub()
	revoked, err := a.loadRevoked()
	if err != nil {
		return 0, errStatus(500, "the revoked mesh keys (%s) are unreadable: %v", revokedFile, err)
	}
	var keys, names []string
	var pods []netip.Prefix
	for _, e := range cuts {
		if e.Node == st.ID || e.MeshPub == own {
			continue
		}
		keys, names = append(keys, e.MeshPub), append(names, e.Node)
		if e.PodCIDR.Valid {
			pods = append(pods, netip.MustParsePrefix(e.PodCIDR.V))
		}
		if !slices.Contains(revoked, e.MeshPub) {
			revoked = append(revoked, e.MeshPub)
		}
	}
	if len(keys) == 0 {
		return 0, nil
	}
	if len(revoked) > maxRevoked {
		revoked = revoked[len(revoked)-maxRevoked:]
	}
	b, _ := json.Marshal(revokedPeers{V: 1, Keys: revoked})
	if err := a.fs.write(revokedFile, b, 0o600, 0o700); err != nil {
		return 0, err
	}
	a.mu.Lock()
	plan := na.MeshPlan{Peers: []na.MeshPeer{}}
	if a.plan != nil {
		plan = a.plan.plan
	}
	a.mu.Unlock()
	cut := na.MeshPlan{Peers: make([]na.MeshPeer, 0, len(plan.Peers)), Forward: plan.Forward}
	removed := 0
	for _, p := range plan.Peers {
		if slices.Contains(keys, p.Pub) || slices.Contains(names, p.ID) {
			removed++
			continue
		}
		cut.Peers = append(cut.Peers, p)
	}
	if a.cfg.WG == nil {
		return 0, errors.New("no WireGuard control")
	}
	if _, err := a.cfg.WG.Device(na.MeshIface); err == nil {
		if err := a.applyMeshLocked(ctx, cut); err != nil {
			return 0, err
		}
	} else if removed > 0 {
		b, _ := json.Marshal(cut)
		a.mu.Lock()
		a.plan = &meshPlanState{plan: cut}
		a.mu.Unlock()
		if err := a.fs.write(planFile, b, 0o600, 0o700); err != nil {
			return 0, err
		}
	}
	for _, pf := range pods {
		if own, ok := a.flannelAddr(); ok && pf.Contains(own) {
			continue // never this node's own pod network
		}
		if err := a.dropFlannelPeers(pf); err != nil {
			return removed, err
		}
	}
	if removed > 0 {
		a.log.Warn("the cut list removed revoked peers this node still had (it missed their revoke)", "removed", removed, "nodes", strings.Join(names, ","))
	}
	return removed, nil
}

// RunCutList fetches the cut list at the start, retried every minute
// until one is applied (fail closed: nothing changes meanwhile).
func (a *Agent) RunCutList(ctx context.Context) {
	if a.state().Endpoint == "" {
		a.log.Warn("cut list: no nodeadm endpoint in this node's state (an adoption before HA follow-ups 3): not fetched")
		return
	}
	for {
		n, err := a.FetchCutList(ctx)
		if err == nil {
			a.log.Info("cut list applied", "removed", n)
			return
		}
		a.log.Warn("cut list", "err", err.Error())
		select {
		case <-ctx.Done():
			return
		case <-time.After(cutListRetry):
		}
	}
}
