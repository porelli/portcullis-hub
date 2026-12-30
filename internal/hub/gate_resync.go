package hub

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"github.com/portcullis/hub/internal/directory"
)

// The gate's populations follow the directory even when it changes
// behind the Hub (contract §15.4 "Directory changes outside the Hub"): a
// person removed from a group, or an account deleted, straight in LLDAP
// fires no Hub trigger, and the gate checks only mcp-gate.json's
// populations — without this check it would keep admitting them until an
// unrelated rewrite or a restart.
//
// Every gateResyncInterval, while the gate is wanted, the directory sync
// loop reads the directory the way WritePolicy does (the same hook) and
// compares the membership's fingerprint with the one the published file
// was built from (gateBuiltFrom, recorded by writeGateFiles). A
// different one, or none recorded, runs a full policy write — the gate
// file is then built from a fresh read by the usual, fail-closed path. A
// read that fails changes nothing: the published file stays as it is
// (it can only be as wide as what is already enforced) and the next
// tick reads again; a write whose own read fails keeps the last
// populations and sets gateStale as before. The check itself never
// writes anything.

// gateResyncInterval is how often the directory sync loop compares the
// directory with the published gate file (a var for tests): the
// directory's shared recent read window (5 s), so the check reuses a read
// another caller made in the last 5 s (no LLDAP read of its own then) and
// reads at most once per tick otherwise. A removal made straight in LLDAP
// is out of the gate's populations within gateResyncBound — the tick plus
// the age of the read it may reuse — plus that read and the policy write
// (contract §15.4; 60 s before 2026-12-30).
var gateResyncInterval = directory.DefaultRecentReadMaxAge

// gateResyncBound is the resync's bound for an edit made outside the Hub.
const gateResyncBound = 10 * time.Second

// membershipFingerprint is sha256 of m's JSON (maps are encoded with
// sorted keys, the member lists are sorted: equal snapshots give equal
// fingerprints).
func membershipFingerprint(m *directory.Membership) (string, error) {
	b, err := json.Marshal(m)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:]), nil
}

// setGateBuiltFrom records the membership the published gate file was
// built from (nil: none — the next resync check writes).
func (h *Hub) setGateBuiltFrom(m *directory.Membership) {
	if m == nil {
		h.gateBuiltFrom.Store(nil)
		return
	}
	fp, err := membershipFingerprint(m)
	if err != nil {
		h.gateBuiltFrom.Store(nil)
		return
	}
	h.gateBuiltFrom.Store(&fp)
}

// gateResyncDue is one resync check: true when the directory's
// membership is not the one the published gate file was built from (a
// policy write is due). False without a gate, while a stale file's own
// retry is pending, and when the directory can't be read (err: why).
// Never under mu or policyWriteMu.
func (h *Hub) gateResyncDue(ctx context.Context) (bool, error) {
	if h.gateStale.Load() || !h.gateWanted() {
		return false, nil
	}
	m, err := h.readGateMembership(ctx)
	if err != nil {
		return false, err
	}
	fp, err := membershipFingerprint(m)
	if err != nil {
		return true, nil // can't compare: the write decides
	}
	last := h.gateBuiltFrom.Load()
	return last == nil || *last != fp, nil
}

// readGateMembership reads the membership as WritePolicy does: the
// directory hook when wired (DirectoryStateOf's one Publish), else
// People.
func (h *Hub) readGateMembership(ctx context.Context) (*directory.Membership, error) {
	h.policyWriteMu.Lock()
	state := h.dirState
	h.policyWriteMu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, directoryStateTimeout)
	defer cancel()
	if state == nil {
		return h.membership(ctx)
	}
	snap, err := state(ctx)
	if err != nil {
		return nil, err
	}
	if snap.Membership == nil {
		return nil, errors.New("the directory gave no membership")
	}
	return snap.Membership, nil
}
