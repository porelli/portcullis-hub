package hub

// SSH grants (contract §18.12, spec §9.4–9.5): administrators and
// ssh_access holders, privileged and widening edits, the hypothetical
// preview; revocation on leave.

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"log"
	"net/http"
	"slices"
	"sort"
	"strings"

	"github.com/portcullis/hub/internal/cliapi"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/sshaccess"
	"github.com/portcullis/hub/internal/state"
)

// TextOnlyAdminsPrivileged is the delegate's refusal (contract §9.6).
const TextOnlyAdminsPrivileged = "only administrators can grant sudo, root, forwarding or server access"

// TextOnlyAdminsWiden refuses a delegate's widening edit.
const TextOnlyAdminsWiden = "only administrators can widen an existing grant"

// SSHDirectory is the directory's SSH checks (directory.Service).
type SSHDirectory interface {
	CheckSSHGrantGroup(ctx context.Context, c *directory.Caller, group string) (int, error)
}

// SetSSHDirectory wires the directory's checks.
func (h *Hub) SetSSHDirectory(d SSHDirectory) {
	h.sshrt.mu.Lock()
	defer h.sshrt.mu.Unlock()
	h.sshrt.dir = d
}

// SSHGroupsForDirectory is directory.Service.SSHGroups: the groups grants
// use, and those of privileged grants.
func (h *Hub) SSHGroupsForDirectory() directory.SSHGroups {
	h.mu.RLock()
	defer h.mu.RUnlock()
	var out directory.SSHGroups
	for _, g := range h.st.SSH.Grants {
		out.Granting = append(out.Granting, g.Group)
		if p, _ := sshaccess.PrivilegedIn(h.st.SSH, g); p {
			out.Privileged = append(out.Privileged, g.Group)
		}
	}
	out.Granting, out.Privileged = dedupStrings(out.Granting), dedupStrings(out.Privileged)
	return out
}

// sshGroupLinesLocked is group's SSH grants in words, by host group:
// "web (own account)", "all (own account, deploy, sudo)" (a grant saved
// for an older group of that name, another id, grants nothing: left out).
func sshGroupLinesLocked(st state.SSHState, group string, gid int) []string {
	out := []string{}
	for _, g := range st.Grants {
		if g.Group != group || (g.GroupID != 0 && gid != 0 && g.GroupID != gid) {
			continue
		}
		var what []string
		for _, a := range g.Accounts {
			if a == cliapi.UsernamePlaceholder {
				what = append(what, "own account")
			} else {
				what = append(what, a)
			}
		}
		if g.Sudo == state.SudoFull {
			what = append(what, "sudo")
		}
		out = append(out, g.HostGroup+" ("+strings.Join(what, ", ")+")")
	}
	sort.Strings(out)
	return out
}

// mergedGrants is the union of the grants of group on hostGroup (nil:
// none): every account, the longest TTL, sudo and forwarding if any has
// them — what a new grant there is compared with (M5).
func mergedGrants(grants []state.SSHGrant, group, hostGroup string) *state.SSHGrant {
	var m *state.SSHGrant
	for _, x := range grants {
		if x.Group != group || x.HostGroup != hostGroup {
			continue
		}
		if m == nil {
			c := x
			c.Accounts = slices.Clone(x.Accounts)
			m = &c
			continue
		}
		for _, a := range x.Accounts {
			if !slices.Contains(m.Accounts, a) {
				m.Accounts = append(m.Accounts, a)
			}
		}
		if x.Sudo == state.SudoFull {
			m.Sudo = state.SudoFull
		}
		if x.TTLHours == 0 || (m.TTLHours != 0 && x.TTLHours > m.TTLHours) {
			m.TTLHours = x.TTLHours
		}
		m.PortForwarding = m.PortForwarding || x.PortForwarding
		m.AgentForwarding = m.AgentForwarding || x.AgentForwarding
	}
	return m
}

func newGrantID() string {
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	return "g-" + hex.EncodeToString(b)
}

func grantDetail(g *state.SSHGrant) string {
	if g == nil {
		return "-"
	}
	return fmt.Sprintf("%s→%s accounts=%s sudo=%s ttl=%d pf=%v af=%v", g.Group, g.HostGroup, strings.Join(g.Accounts, ","), g.Sudo, g.TTLHours, g.PortForwarding, g.AgentForwarding)
}

// SaveGrant creates (empty id) or updates a grant. Administrators: a
// privileged grant needs a fresh sign-in under the hub template and the
// group's name typed again; any widening edit needs the fresh sign-in.
// ssh_access holders: non-privileged grants on delegable host groups
// only, never widening an existing one, never to a group they're in, a
// permission, protected or privileged group. Never privileged or
// widening through the Portcullis MCP.
func (h *Hub) SaveGrant(ctx context.Context, c *directory.Caller, g state.SSHGrant, typedGroup string, p *freshauth.Proof) (out *state.SSHGrant, err error) {
	if c == nil {
		return nil, statusErr(http.StatusForbidden, "not allowed")
	}
	actor := c.Actor()
	g.Group, g.HostGroup = strings.TrimSpace(g.Group), strings.TrimSpace(g.HostGroup)
	if g.Sudo == "" {
		g.Sudo = state.SudoNone
	}
	newGrant := g.ID == ""
	var before *state.SSHGrant
	h.mu.RLock()
	st := h.st.SSH.Clone()
	h.mu.RUnlock()
	for _, x := range st.Grants {
		if x.ID == g.ID {
			x := x
			before = &x
		}
	}
	action := "ssh.grant.update"
	if before == nil {
		action = "ssh.grant.create"
	}
	if !newGrant && before == nil {
		return nil, statusErr(http.StatusNotFound, "no grant %s", g.ID)
	}
	// sent is the group id as the caller sent it: the widening check
	// compares an edit with it (grantWidening). need is the one decision
	// (grantSaveNeeds), once the group's id is known.
	sent := g.GroupID
	var need grantNeeds
	decided := false
	defer func() {
		n := need
		if !decided {
			// Refused before the group's id was known: the audit still
			// says whether the draft was privileged.
			n = grantSaveNeeds(st, before, g, sent)
		}
		d := grantDetail(before) + " → " + grantDetail(&g)
		if n.priv {
			d += " privileged=true (" + n.why + ")"
		}
		if !c.Admin {
			d += " as ssh_access"
		}
		target := g.ID
		if target == "" {
			target = "(new)"
		}
		h.auditOp(actor, action, target, d, err)
	}()
	// The directory's checks on a fresh snapshot (also gives the group id).
	h.sshrt.mu.Lock()
	dir := h.sshrt.dir
	h.sshrt.mu.Unlock()
	if dir == nil {
		return nil, statusErr(http.StatusServiceUnavailable, "the directory isn't connected")
	}
	gid, err := dir.CheckSSHGrantGroup(ctx, c, g.Group)
	if err != nil {
		return nil, err
	}
	if before != nil && before.Group == g.Group && before.GroupID != 0 && before.GroupID != gid {
		// The group was deleted and re-created: the grant keeps the old id
		// (it grants nothing) until an administrator saves it again.
		if !c.Admin {
			return nil, statusErr(http.StatusForbidden, "the group was re-created: an administrator must save this grant again")
		}
	}
	g.GroupID = gid
	need, decided = grantSaveNeeds(st, before, g, sent), true
	priv, widen := need.priv, need.widen
	hg, ok := st.HostGroups[g.HostGroup]
	if !ok {
		return nil, statusErr(http.StatusBadRequest, "no host group %s", g.HostGroup)
	}
	switch {
	case c.Via == directory.ViaAI && (priv || len(widen) > 0 || g.PortForwarding):
		return nil, statusErr(http.StatusForbidden, "privileged grants, port forwarding and widening edits can't be made through an AI assistant")
	case !c.Admin:
		if !c.Perms[directory.PermSSHAccess] {
			return nil, statusErr(http.StatusForbidden, "not allowed: needs ssh_access")
		}
		if priv {
			return nil, statusErr(http.StatusForbidden, TextOnlyAdminsPrivileged)
		}
		if !hg.Delegable {
			return nil, statusErr(http.StatusForbidden, "host group %s isn't delegable (admins only)", g.HostGroup)
		}
		if before != nil {
			if bp, _ := sshaccess.PrivilegedIn(st, *before); bp || !st.HostGroups[before.HostGroup].Delegable {
				return nil, statusErr(http.StatusForbidden, TextOnlyAdminsPrivileged)
			}
		}
		if len(widen) > 0 {
			return nil, statusErr(http.StatusForbidden, TextOnlyAdminsWiden)
		}
	default: // an administrator
		if need.typed && typedGroup != g.Group {
			return nil, statusErr(http.StatusBadRequest, "type the group's name (%s) to confirm a privileged grant", g.Group)
		}
		if need.fresh {
			if p == nil {
				return nil, &StatusError{Status: 403, Err: freshauth.ErrRequired}
			}
			if err := h.checkAdminFresh(ctx, actor, *p); err != nil {
				return nil, err
			}
		}
	}
	// Only SaveGrant sets it: here priv means the privileged path passed.
	g.PrivilegedSave = priv
	// Shape, then the shared account against the directory's usernames.
	if m, merr := h.sshMembers(ctx); merr != nil {
		return nil, statusErr(http.StatusServiceUnavailable, "the directory can't be read")
	} else if err := sshaccess.CheckSharedAgainstUsers(g, m); err != nil {
		return nil, statusErr(http.StatusConflict, "%v", err)
	}
	if newGrant {
		g.ID = newGrantID()
	}
	h.mu.Lock()
	next := h.st.SSH.Clone()
	replaced := false
	for i := range next.Grants {
		if next.Grants[i].ID == g.ID {
			next.Grants[i] = g
			replaced = true
		}
	}
	if !replaced {
		next.Grants = append(next.Grants, g)
	}
	if err := sshaccess.Validate(next); err != nil {
		h.mu.Unlock()
		return nil, statusErr(http.StatusBadRequest, "%v", err)
	}
	h.st.SSH.Grants = next.Grants
	h.saveLocked()
	h.mu.Unlock()
	h.TriggerSSHCompile()
	out = &g
	return out, nil
}

// grantWidening is how g (its GroupID the group's id now; sent the id the
// caller sent) widens what it replaces:
//   - an edit of a grant whose group was re-created (another id): against
//     it, with the id now;
//   - any other edit: against it, with the id as sent — an edit that
//     doesn't send the grant's group_id counts as another group (widening:
//     refused for delegates and the AI, a fresh sign-in for an admin);
//   - a new grant (M5): against the merged access of the group's live
//     grants on that host group, so a second grant can't widen what an
//     edit of the first one couldn't. N-L6: only grants of the group as it
//     is now (a stale grant, of a deleted and re-created group, grants
//     nothing to compare with).
func grantWidening(st state.SSHState, before *state.SSHGrant, g state.SSHGrant, sent int) []string {
	if before != nil {
		if before.GroupID == g.GroupID {
			g.GroupID = sent
		}
		return sshaccess.WideningReasons(before, g, st.Settings)
	}
	var live []state.SSHGrant
	for _, x := range st.Grants {
		if x.GroupID == g.GroupID {
			live = append(live, x)
		}
	}
	return sshaccess.WideningReasons(mergedGrants(live, g.Group, g.HostGroup), g, st.Settings)
}

// grantNeeds is the decision on a save of a grant.
type grantNeeds struct {
	priv  bool     // privileged (RR-H1 included)
	why   string   // sshaccess.PrivilegedIn's reason
	widen []string // how it widens what it replaces (grantWidening)
	typed bool     // an administrator's save needs the group's name typed again
	fresh bool     // an administrator's save needs a fresh sign-in
}

// grantSaveNeeds is the one decision on a save of g (before: the stored
// grant it replaces, nil for a new one; g.GroupID the group's id now, sent
// the id the caller sent): privileged and why, widening, and for an
// administrator the typed name and the fresh sign-in. SaveGrant (every
// caller) and CheckGrant both decide with it.
func grantSaveNeeds(st state.SSHState, before *state.SSHGrant, g state.SSHGrant, sent int) grantNeeds {
	n := grantNeeds{widen: grantWidening(st, before, g, sent)}
	n.priv, n.why = sshaccess.PrivilegedIn(st, g)
	widen := len(n.widen) > 0
	// A grant newly privileged (from a host's report, RR-H1) needs the
	// whole privileged path once, even unchanged.
	approvedBefore := before != nil && before.PrivilegedSave
	n.typed = n.priv && (before == nil || widen || !privSame(st, before, g) || !approvedBefore)
	n.fresh = (n.priv && (before == nil || !approvedBefore)) || widen
	return n
}

// GrantCheck is the server's check of a draft grant (the editor's
// privileged note and what its Save will ask for).
type GrantCheck struct {
	Privileged      bool   `json:"privileged"`
	Why             string `json:"why,omitempty"`    // sshaccess.PrivilegedIn's reason
	ConfirmRequired bool   `json:"confirm_required"` // the typed group name is needed for this save
	FreshRequired   bool   `json:"fresh_required"`   // a fresh sign-in is needed for this save
}

// CheckGrant is what an administrator's SaveGrant of g would need, by the
// same decisions (grantSaveNeeds). Administrators only (the delegate's
// editor never needs either; why can name hosts).
func (h *Hub) CheckGrant(ctx context.Context, c *directory.Caller, g state.SSHGrant) (GrantCheck, error) {
	if c == nil || !c.Admin {
		return GrantCheck{}, statusErr(http.StatusForbidden, "not allowed: admins only")
	}
	g.Group, g.HostGroup = strings.TrimSpace(g.Group), strings.TrimSpace(g.HostGroup)
	if g.Sudo == "" {
		g.Sudo = state.SudoNone
	}
	h.mu.RLock()
	st := h.st.SSH.Clone()
	h.mu.RUnlock()
	var before *state.SSHGrant
	if g.ID != "" {
		for _, x := range st.Grants {
			if x.ID == g.ID {
				x := x
				before = &x
			}
		}
		if before == nil {
			return GrantCheck{}, statusErr(http.StatusNotFound, "no grant %s", g.ID)
		}
	}
	h.sshrt.mu.Lock()
	dir := h.sshrt.dir
	h.sshrt.mu.Unlock()
	if dir == nil {
		return GrantCheck{}, statusErr(http.StatusServiceUnavailable, "the directory isn't connected")
	}
	gid, err := dir.CheckSSHGrantGroup(ctx, c, g.Group)
	if err != nil {
		return GrantCheck{}, err
	}
	sent := g.GroupID
	g.GroupID = gid
	if _, ok := st.HostGroups[g.HostGroup]; !ok {
		return GrantCheck{}, statusErr(http.StatusBadRequest, "no host group %s", g.HostGroup)
	}
	n := grantSaveNeeds(st, before, g, sent)
	return GrantCheck{Privileged: n.priv, Why: n.why, ConfirmRequired: n.typed, FreshRequired: n.fresh}, nil
}

// privSame: an edit of a privileged grant that keeps its privilege
// exactly (narrowing): no typed name needed.
func privSame(st state.SSHState, before *state.SSHGrant, after state.SSHGrant) bool {
	_, wb := sshaccess.PrivilegedIn(st, *before)
	_, wa := sshaccess.PrivilegedIn(st, after)
	return wb == wa && before.Group == after.Group && before.HostGroup == after.HostGroup
}

// sshMembers is the directory's usernames (a fresh snapshot).
func (h *Hub) sshMembers(ctx context.Context) (map[string]bool, error) {
	h.mu.RLock()
	people := h.people
	h.mu.RUnlock()
	if people == nil {
		return nil, fmt.Errorf("no directory")
	}
	m, err := people.Membership(ctx, h.sshrt.clock())
	if err != nil {
		return nil, err
	}
	out := map[string]bool{}
	for u := range m.Users {
		out[u] = true
	}
	return out, nil
}

// DeleteGrant deletes a grant (administrators; ssh_access holders only
// non-privileged grants on delegable host groups).
func (h *Hub) DeleteGrant(ctx context.Context, c *directory.Caller, id string) (err error) {
	if c == nil {
		return statusErr(http.StatusForbidden, "not allowed")
	}
	h.mu.RLock()
	var g *state.SSHGrant
	for _, x := range h.st.SSH.Grants {
		if x.ID == id {
			x := x
			g = &x
		}
	}
	delegable := g != nil && h.st.SSH.HostGroups[g.HostGroup].Delegable
	priv := false
	if g != nil {
		priv, _ = sshaccess.PrivilegedIn(h.st.SSH, *g)
	}
	h.mu.RUnlock()
	defer func() {
		d := grantDetail(g) + " → -"
		if !c.Admin {
			d += " as ssh_access"
		}
		h.auditOp(c.Actor(), "ssh.grant.delete", id, d, err)
	}()
	if g == nil {
		return statusErr(http.StatusNotFound, "no grant %s", id)
	}
	if !c.Admin {
		if priv || !delegable || !c.Perms[directory.PermSSHAccess] {
			return statusErr(http.StatusForbidden, TextOnlyAdminsPrivileged)
		}
		h.sshrt.mu.Lock()
		dir := h.sshrt.dir
		h.sshrt.mu.Unlock()
		if dir == nil {
			return statusErr(http.StatusServiceUnavailable, "the directory isn't connected")
		}
		if _, err := dir.CheckSSHGrantGroup(ctx, c, g.Group); err != nil {
			return err
		}
	}
	h.mu.Lock()
	h.st.SSH.Grants = slices.DeleteFunc(h.st.SSH.Grants, func(x state.SSHGrant) bool { return x.ID == id })
	h.saveLocked()
	h.mu.Unlock()
	h.TriggerSSHCompile()
	return nil
}

// PreviewGrant is the hypothetical preview of an unsaved grant: the host
// group's access as it would be.
func (h *Hub) PreviewGrant(ctx context.Context, c *directory.Caller, g state.SSHGrant) ([]sshaccess.PreviewRow, error) {
	if c == nil || (!c.Admin && !c.Perms[directory.PermSSHAccess]) {
		return nil, statusErr(http.StatusForbidden, "not allowed")
	}
	if g.ID == "" {
		g.ID = "preview"
	}
	if g.Sudo == "" {
		g.Sudo = state.SudoNone
	}
	h.mu.RLock()
	st := h.st.SSH.Clone()
	people := h.people
	h.mu.RUnlock()
	if !c.Admin && !st.HostGroups[g.HostGroup].Delegable {
		return nil, statusErr(http.StatusForbidden, "host group %s isn't delegable (admins only)", g.HostGroup)
	}
	if !c.Admin {
		// L-C4: a delegate previews only a group they could grant to (the
		// preview lists its members).
		h.sshrt.mu.Lock()
		dir := h.sshrt.dir
		h.sshrt.mu.Unlock()
		if dir == nil {
			return nil, statusErr(http.StatusServiceUnavailable, "the directory isn't connected")
		}
		if _, err := dir.CheckSSHGrantGroup(ctx, c, g.Group); err != nil {
			return nil, err
		}
	}
	if people == nil {
		return nil, statusErr(http.StatusServiceUnavailable, "the directory isn't connected")
	}
	now := h.sshrt.clock()
	m, err := people.Membership(ctx, now)
	if err != nil {
		return nil, statusErr(http.StatusServiceUnavailable, "the directory can't be read")
	}
	if mg, ok := m.Groups[g.Group]; ok {
		g.GroupID = mg.ID
	}
	comp, err := sshaccess.Hypothetical(h.sshInput(st, m, now), g)
	if err != nil {
		return nil, statusErr(http.StatusBadRequest, "%v", err)
	}
	return comp.PreviewHostGroup(g.HostGroup, false), nil
}

// revokeOnLeave (plan C35): every issued, unexpired certificate whose
// host group no longer gives that person one of its principals has its
// key revoked (actor -, reason "left <group>"). Runs after each compile.
func (h *Hub) revokeOnLeave(ctx context.Context, c *sshaccess.Compiled) {
	now := h.sshrt.clock()
	revoked, err := h.sshRevokedList()
	if err != nil {
		return
	}
	done := map[string]bool{}
	for _, r := range revoked {
		done[r.FP] = true
	}
	h.mu.RLock()
	grants := slices.Clone(h.st.SSH.Grants)
	h.mu.RUnlock()
	for _, rec := range h.IssuedFor("") {
		if !rec.ValidBefore.After(now) || done[rec.KeyFP] {
			continue
		}
		// FR-H2: revoked when ANY principal of the certificate is no
		// longer the person's (a shared s: principal is the same for every
		// holder, so the host can't fence one person out of it; key-level:
		// the person signs in again for what they still hold).
		have := c.People[rec.User].HostGroups[rec.HostGroup].Principals
		lost := false
		for _, p := range rec.Principals {
			if !slices.Contains(have, p) {
				lost = true
				break
			}
		}
		if !lost {
			continue
		}
		reason := "left " + leftGroup(grants, rec)
		if _, err := h.RevokeFingerprints("-", reason, []string{rec.KeyFP}, rec.User); err != nil {
			log.Printf("ssh: revoking on leave: %v", err)
			continue
		}
		done[rec.KeyFP] = true
	}
	_ = ctx
}

// leftGroup names the groups of the grants on the record's host group
// that gave its principals ({username} for u: principals, the account
// for s: ones).
func leftGroup(grants []state.SSHGrant, rec IssuedRecord) string {
	var gs []string
	for _, g := range grants {
		if g.HostGroup != rec.HostGroup {
			continue
		}
		for _, p := range rec.Principals {
			kind, acct, _, ok := cliapi.ParsePrincipal(p)
			if !ok {
				continue
			}
			if (kind == cliapi.PrincipalPersonal && slices.Contains(g.Accounts, cliapi.UsernamePlaceholder) && acct == rec.User) ||
				(kind == cliapi.PrincipalShared && slices.Contains(g.Accounts, acct)) {
				gs = append(gs, g.Group)
			}
		}
	}
	if len(gs) == 0 {
		return "the grants of " + rec.HostGroup
	}
	return strings.Join(dedupStrings(gs), ",")
}
