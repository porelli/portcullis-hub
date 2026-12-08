package hub

import (
	"context"
	"log"
	"maps"
	"net/netip"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/meshplan"
	"github.com/portcullis/hub/internal/nodeagent"
	"github.com/portcullis/hub/internal/state"
)

// Relay B (HA follow-ups 7, contract §20.11 "A silent direct pair"): a
// cross-site pair planned direct whose direct path is silent (no
// handshake for more than MeshPairSilent in either node's own view, the
// pair held direct by both for that long) while both nodes hold fresh
// handshakes with one common reachable node is re-planned, in both plans,
// through that node (meshplan.DegradedRelayed). The direct path is tried
// again MeshRelayRetry later; silent again, the pair is relayed again for
// twice as long (at most MeshRelayRetryMax); answering, it stays direct.
//
// Every node's pcmesh carries flannel's WireGuard (keepalive 25 between
// every two nodes), so a working direct pair always shows a handshake
// within WireGuard's 2 min rekey: a silence over 3 min isn't idleness.
//
// Evidence is the nodes' own GET /v1/health (mTLS pinned to each id), from
// established nodes that hold their pushed plan only; a node that doesn't
// answer, a pair it doesn't report, or one side offered (its endpoint
// being judged) is never a reason to relay. A relay carries nothing
// pcmesh doesn't carry today (only mesh /32s on an enrolled peer's entry,
// forwarding pcmesh ↔ pcmesh), and both plans of the pair always agree
// (R36-11): meshplan admits a request only as a whole.
const (
	MeshPairSilent    = 3 * time.Minute
	MeshRelayRetry    = 30 * time.Minute
	MeshRelayRetryMax = 4 * time.Hour
)

// relayKey is a pair's State.MeshRelays key.
func relayKey(a, b string) string {
	if b < a {
		a, b = b, a
	}
	return a + "|" + b
}

func relayPair(k string) (string, string) {
	a, b, _ := strings.Cut(k, "|")
	return a, b
}

// pairModeSince: a pair's mode in the plans both nodes hold ("direct",
// "via:<g>"; anything else is no mode) and since when this Hub saw it.
type pairModeSince struct {
	mode  string
	since time.Time
}

// heldMode is how a's held plan reaches b ("direct", "via:<g>", "").
func heldMode(p nodeagent.MeshPlan, b, bIP string) string {
	for _, q := range p.Peers {
		if q.ID == b {
			return "direct"
		}
	}
	for _, q := range p.Peers {
		if slices.Contains(q.AllowedIPs, bIP) {
			return "via:" + q.ID
		}
	}
	return ""
}

// relaysOf: the records relayed now, as meshplan requests (a trial is
// planned direct). Only pairs of nodes in the plan are named; meshplan
// drops what it can't take.
func relaysOf(recs map[string]state.MeshRelay) []meshplan.Relay {
	var out []meshplan.Relay
	for k, r := range recs {
		if r.Trial || r.Via == "" {
			continue
		}
		a, b := relayPair(k)
		out = append(out, meshplan.Relay{A: a, B: b, Via: r.Via})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].A+"|"+out[i].B < out[j].A+"|"+out[j].B })
	return out
}

// handshakeAge: x's own view of its handshake with plan peer y, by x's
// clock (ok false: x didn't answer, doesn't report y, or its times don't
// parse — no evidence either way); no handshake yet is an infinite age.
func handshakeAge(views map[string]nodeagent.Health, x, y string) (time.Duration, bool) {
	hl, ok := views[x]
	if !ok {
		return 0, false
	}
	ps, ok := hl.Peers[y]
	if !ok {
		return 0, false
	}
	ref, err := time.Parse(time.RFC3339, hl.Time)
	if err != nil {
		return 0, false
	}
	if !ps.LatestHandshake.Valid {
		return time.Duration(1<<62 - 1), true
	}
	at, err := time.Parse(time.RFC3339, ps.LatestHandshake.V)
	if err != nil {
		return 0, false
	}
	return ref.Sub(at), true
}

// updateRelays is relay B's state machine (runs in syncMesh after
// updateReach, before the plan; persisted in State.MeshRelays).
func (h *Hub) updateRelays(ctx context.Context, in meshInputs) {
	est, _ := sanitizeEstablished(in)
	byID := map[string]meshplan.Node{}
	sites := map[string]bool{}
	for _, n := range est {
		byID[n.ID] = n
		sites[n.Site] = true
	}
	now := h.now().UTC()
	ms := &h.cl.ms
	if len(sites) < 2 {
		h.mu.Lock()
		if len(h.st.MeshRelays) > 0 {
			h.st.MeshRelays = nil
			h.saveLocked()
		}
		h.mu.Unlock()
		return
	}
	// The plans the nodes hold now; a flagged node is no evidence.
	ms.mu.Lock()
	ms.init()
	held := map[string]nodeagent.MeshPlan{}
	for id, w := range ms.wire {
		if a := ms.applied[id]; a != "" && a == ms.want[id] && in.flags[id] == "" {
			if _, ok := byID[id]; ok {
				held[id] = w
			}
		}
	}
	ip := func(id string) string { return netip.PrefixFrom(byID[id].MeshIP, 32).String() }
	mode := func(a, b string) string {
		pa, ok1 := held[a]
		pb, ok2 := held[b]
		if !ok1 || !ok2 {
			return ""
		}
		if m := heldMode(pa, b, ip(b)); m == heldMode(pb, a, ip(a)) {
			return m
		}
		return ""
	}
	if ms.pairModes == nil {
		ms.pairModes = map[string]pairModeSince{}
	}
	seen := map[string]bool{}
	ids := make([]string, 0, len(held))
	for id := range held {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for i, a := range ids {
		for _, b := range ids[i+1:] {
			k := relayKey(a, b)
			seen[k] = true
			m := mode(a, b)
			if cur, ok := ms.pairModes[k]; !ok || cur.mode != m {
				ms.pairModes[k] = pairModeSince{mode: m, since: now}
			}
		}
	}
	for k := range ms.pairModes {
		if !seen[k] {
			delete(ms.pairModes, k)
		}
	}
	modes := maps.Clone(ms.pairModes)
	ms.mu.Unlock()
	// Every holding node's own view of its peers (parallel; a silent one
	// gives no evidence).
	var mu sync.Mutex
	views := map[string]nodeagent.Health{}
	var wg sync.WaitGroup
	for _, id := range ids {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ag, err := h.meshAgentOf(ctx, id, in.meshIP[id])
			if err != nil {
				return
			}
			c, cancel := context.WithTimeout(ctx, meshPushWait)
			hl, err := ag.Health(c)
			cancel()
			if err == nil && hl.ID == id {
				mu.Lock()
				views[id] = hl
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	fresh := func(x, y string) bool {
		d, ok := handshakeAge(views, x, y)
		return ok && d >= -time.Minute && d <= handshakeFresh
	}
	silent := func(x, y string) bool {
		dx, ok1 := handshakeAge(views, x, y)
		dy, ok2 := handshakeAge(views, y, x)
		return ok1 && ok2 && dx > MeshPairSilent && dy > MeshPairSilent
	}
	heldFor := func(a, b, m string) bool {
		v, ok := modes[relayKey(a, b)]
		return ok && v.mode == m && now.Sub(v.since) >= MeshPairSilent
	}
	offered := func(id string) bool { return in.reach[id] == state.ReachOffered }
	h.mu.Lock()
	defer h.mu.Unlock()
	recs := maps.Clone(h.st.MeshRelays)
	if recs == nil {
		recs = map[string]state.MeshRelay{}
	}
	// pick: the common reachable node both hold fresh handshakes with,
	// direct with both in the plans they hold, whose relay meshplan takes
	// (lowest id).
	pick := func(a, b string) string {
		for _, g := range ids {
			n := byID[g]
			if g == a || g == b || !n.Public.IsValid() || offered(g) {
				continue
			}
			if _, ok := views[g]; !ok || mode(a, g) != "direct" || mode(b, g) != "direct" || !fresh(a, g) || !fresh(b, g) {
				continue
			}
			trial := maps.Clone(recs)
			trial[relayKey(a, b)] = state.MeshRelay{Via: g}
			plans, _, err := meshplan.DegradedRelayed(est, relaysOf(trial))
			if err != nil {
				return ""
			}
			if heldMode(nodeagent.WirePlan(plans[a]), b, ip(b)) == "via:"+g {
				return g
			}
		}
		return ""
	}
	changed := false
	keys := make([]string, 0, len(recs))
	for k := range recs {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		r := recs[k]
		a, b := relayPair(k)
		na, okA := byID[a]
		nb, okB := byID[b]
		if !okA || !okB || na.Site == nb.Site {
			delete(recs, k)
			changed = true
			log.Printf("servers: the node mesh: the relay of %s ↔ %s is dropped (the pair left the plan)", a, b)
			continue
		}
		if !r.Trial {
			_, viaOK := byID[r.Via]
			why := ""
			switch {
			case !now.Before(r.RetryAt):
				why = "its retry is due"
			case !viaOK || !byID[r.Via].Public.IsValid():
				why = r.Via + " can't relay it any more"
			case heldFor(a, b, "via:"+r.Via) && viewed(views, a, b, r.Via) && (!fresh(a, r.Via) || !fresh(b, r.Via)):
				why = "its path through " + r.Via + " is silent"
			}
			if why != "" {
				r.Trial, r.TrialAt = true, now
				recs[k] = r
				changed = true
				log.Printf("servers: the node mesh: %s ↔ %s: trying the direct path again (%s)", a, b, why)
			}
			continue
		}
		switch {
		case mode(a, b) == "direct" && fresh(a, b) && fresh(b, a):
			delete(recs, k)
			changed = true
			log.Printf("servers: the node mesh: %s ↔ %s: the direct path answers again", a, b)
		case heldFor(a, b, "direct") && now.Sub(r.TrialAt) >= MeshPairSilent && silent(a, b) && !offered(a) && !offered(b):
			g := pick(a, b)
			if g == "" {
				continue
			}
			back := min(max(r.BackoffMin, int(MeshRelayRetry/time.Minute))*2, int(MeshRelayRetryMax/time.Minute))
			recs[k] = state.MeshRelay{Via: g, Since: now, RetryAt: now.Add(time.Duration(back) * time.Minute), BackoffMin: back}
			changed = true
			log.Printf("servers: the node mesh: %s ↔ %s: the direct path is still silent: relayed through %s again, retried in %d min", a, b, g, back)
		case mode(a, b) != "direct" && now.Sub(r.TrialAt) >= 2*MeshPairSilent && viewed(views, a, b):
			// Both hold their plans and answer, yet the plans never had the
			// pair direct again: the record goes (a Hub just started holds no
			// plan yet: no verdict).
			delete(recs, k)
			changed = true
		}
	}
	for i, a := range ids {
		for _, b := range ids[i+1:] {
			k := relayKey(a, b)
			if _, ok := recs[k]; ok || byID[a].Site == byID[b].Site || offered(a) || offered(b) {
				continue
			}
			if !heldFor(a, b, "direct") || !silent(a, b) {
				continue
			}
			g := pick(a, b)
			if g == "" {
				continue
			}
			back := int(MeshRelayRetry / time.Minute)
			recs[k] = state.MeshRelay{Via: g, Since: now, RetryAt: now.Add(MeshRelayRetry), BackoffMin: back}
			changed = true
			log.Printf("servers: the node mesh: %s ↔ %s: no handshake for over %s while both answer %s: relayed through %s, the direct path retried in %d min", a, b, MeshPairSilent, g, g, back)
		}
	}
	if changed {
		if len(recs) == 0 {
			recs = nil
		}
		h.st.MeshRelays = recs
		h.saveLocked()
	}
}

// viewed: every node of a relay answered (no evidence otherwise).
func viewed(views map[string]nodeagent.Health, ids ...string) bool {
	for _, id := range ids {
		if _, ok := views[id]; !ok {
			return false
		}
	}
	return true
}
