package directory

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/lldap"
)

// GroupReader is LLDAP's narrow reads (implemented by *lldap.Client): one
// group with its members, the group names, the user uuids. A Directory
// without them gets GroupMembership from a whole-directory read.
type GroupReader interface {
	GroupUsers(ctx context.Context, id int) (lldap.GroupUsers, error)
	GroupNames(ctx context.Context) ([]lldap.GroupRef, error)
	UserUUIDs(ctx context.Context) ([]lldap.UserRef, error)
}

// GroupMembership is Membership as far as one group decides it, for a
// caller that asks only "is u a current member of group, not past an
// expiry, and what is u's account uuid" (the VPN's owner check, every
// few seconds): Users holds the group's members only (u → {group: id}),
// Groups that group, UUIDs its members, Expired its past expiries; every
// other field is empty. group "" (no group named): Users and UUIDs hold
// every LLDAP user, in no group. The service account is left out, as in
// Membership.
//
// It is exactly Membership's answer to that question: Membership.Users
// is LLDAP's group membership as it is (rules, exceptions and kept-out
// entries reach it only through the evaluator's LLDAP writes), and
// Membership.Expired is publishedExpiring's past entries — manual
// expiries and grace entries (directory.yaml only) and "added"
// exceptions' ends, which are dropped only when the group's rule keeps a
// current member anyway. That last case needs every user's fields (the
// rule's evaluation), so a group with a rule and an ended "added"
// exception of a current member is answered from a whole-directory read
// (Membership's own fields, all of them).
//
// Every call reads LLDAP now: never the shared recent read (load), so
// an edit made straight in LLDAP is seen at the caller's next call.
// Errors as Membership's (LLDAP unavailable 503, unreachable 502,
// directory.yaml unreadable 503).
func (s *Service) GroupMembership(ctx context.Context, group string, now time.Time) (*Membership, error) {
	if err := s.LLDAP.Available(); err != nil {
		return nil, &Error{Status: http.StatusServiceUnavailable, Msg: err.Error()}
	}
	cfg := &Config{Groups: map[string]*GroupConfig{}, Permissions: map[string]string{}}
	if s.Store != nil {
		var err error
		if cfg, err = s.loadConfig(); err != nil {
			return nil, err
		}
	}
	gr, ok := s.LLDAP.(GroupReader)
	if !ok {
		return s.membershipFresh(ctx, cfg, now)
	}
	svc := strings.ToLower(s.serviceUser())
	m := &Membership{Users: map[string]map[string]int{}, Groups: map[string]MemberGroup{}, Expired: map[string]map[string]bool{}, UUIDs: map[string]string{}}
	if group == "" {
		users, err := gr.UserUUIDs(ctx)
		if err != nil {
			return nil, &Error{Status: http.StatusBadGateway, Msg: err.Error()}
		}
		for _, u := range users {
			if id := strings.ToLower(u.ID); id != svc {
				m.Users[id] = map[string]int{}
				m.UUIDs[id] = u.UUID
			}
		}
		return m, nil
	}
	g, found, err := s.readGroup(ctx, gr, group)
	if err != nil {
		return nil, &Error{Status: http.StatusBadGateway, Msg: err.Error()}
	}
	if !found {
		return m, nil // no such group: nobody is in it
	}
	members := map[string]bool{}
	mg := MemberGroup{ID: g.ID, Members: []string{}}
	for _, u := range g.Users {
		id := strings.ToLower(u.ID)
		if id == svc {
			continue
		}
		members[id] = true
		m.Users[id] = map[string]int{group: g.ID}
		m.UUIDs[id] = u.UUID
		mg.Members = append(mg.Members, id)
	}
	sort.Strings(mg.Members)
	m.Groups[group] = mg
	expired, exact := groupExpired(cfg, group, members, now)
	if !exact {
		return s.membershipFresh(ctx, cfg, now)
	}
	for u := range expired {
		m.Expired[u] = map[string]bool{group: true}
	}
	return m, nil
}

// membershipFresh is Membership from a read of its own (never the shared
// recent read).
func (s *Service) membershipFresh(ctx context.Context, cfg *Config, now time.Time) (*Membership, error) {
	sn, err := s.readSnapshot(ctx)
	if err != nil {
		return nil, err
	}
	return s.membershipOf(cfg, sn, now), nil
}

// groupExpired is Membership.Expired's entries for group (users →
// expired) from directory.yaml alone, as publishedExpiring makes them;
// exact false when an "added" exception of a current member (members)
// has ended on a group with a rule — whether the rule keeps them needs
// the whole directory.
func groupExpired(cfg *Config, group string, members map[string]bool, now time.Time) (map[string]bool, bool) {
	out := map[string]bool{}
	if gc := cfg.Groups[group]; gc != nil {
		for u, at := range gc.Expiry {
			if !at.UTC().After(now) {
				out[strings.ToLower(u)] = true
			}
		}
		for _, ex := range gc.Exceptions {
			if !ex.Include || ex.Until == nil || ex.Until.UTC().After(now) {
				continue
			}
			u := strings.ToLower(ex.User)
			if gc.Rule != nil && members[u] {
				return nil, false
			}
			out[u] = true
		}
	}
	for _, g := range cfg.Grace {
		if g.Group == group && g.Until.After(now) && !g.At.UTC().After(now) {
			out[strings.ToLower(g.User)] = true
		}
	}
	return out, true
}

// readGroup reads group name by its LLDAP id: the id GroupNames last gave
// for that name, re-listed when the read fails or the id names another
// group now (deleted, renamed, re-created). found false: no such group.
func (s *Service) readGroup(ctx context.Context, gr GroupReader, name string) (lldap.GroupUsers, bool, error) {
	s.groupIDMu.Lock()
	id, known := s.groupIDs[name]
	s.groupIDMu.Unlock()
	if known {
		if g, err := gr.GroupUsers(ctx, id); err == nil && g.ID == id && g.DisplayName == name {
			return g, true, nil
		}
	}
	refs, err := gr.GroupNames(ctx)
	if err != nil {
		return lldap.GroupUsers{}, false, err
	}
	ids := make(map[string]int, len(refs))
	for _, r := range refs {
		ids[r.DisplayName] = r.ID
	}
	s.groupIDMu.Lock()
	s.groupIDs = ids
	s.groupIDMu.Unlock()
	if id, known = ids[name]; !known {
		return lldap.GroupUsers{}, false, nil
	}
	g, err := gr.GroupUsers(ctx, id)
	if err != nil {
		return lldap.GroupUsers{}, false, err
	}
	if g.ID != id || g.DisplayName != name {
		return lldap.GroupUsers{}, false, &Error{Status: http.StatusBadGateway, Msg: "the group changed while it was read"}
	}
	return g, true, nil
}

// Narrowed is m as GroupMembership(group) answers it: group's members
// only (every user for ""), their uuids and that group's expiries.
func (m *Membership) Narrowed(group string) *Membership {
	out := &Membership{Users: map[string]map[string]int{}, Groups: map[string]MemberGroup{}, Expired: map[string]map[string]bool{}, UUIDs: map[string]string{}}
	for u, gs := range m.Users {
		id, in := gs[group]
		switch {
		case group == "":
			out.Users[u] = map[string]int{}
		case in:
			out.Users[u] = map[string]int{group: id}
		default:
			continue
		}
		out.UUIDs[u] = m.UUIDs[u]
		if group != "" && m.Expired[u][group] {
			out.Expired[u] = map[string]bool{group: true}
		}
	}
	if g, ok := m.Groups[group]; ok {
		out.Groups[group] = g
	}
	return out
}
