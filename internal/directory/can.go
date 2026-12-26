package directory

import "strings"

// PersonCan is what the caller may do to a person (contract §9.7,
// UserView.Can). It is a hint for the UI, never a grant: each mutation
// still runs gate / authorize on a fresh snapshot. Every flag is computed
// with the checks the matching operation runs before it touches anything
// (authorize, checkTarget and the operation's own target rules), on the
// snapshot the overview was read from, so a flag is never true where the
// operation would refuse for a reason the snapshot already shows.
type PersonCan struct {
	Edit         bool `json:"edit"`          // PUT /users/{u} and /details (edit_details)
	MarkVerified bool `json:"mark_verified"` // Edit, an email set and unverified, not one's own
	Delete       bool `json:"delete"`        // DELETE /users/{u} (remove)
	AddToGroup   bool `json:"add_to_group"`  // administrators, not a protected account
	Invite       bool `json:"invite"`        // a setup link (admin or sign_in_help; an invite holder only on a delegate-created account)
	SignIn       bool `json:"sign_in"`       // GET /users/{u}/signin answers (admin, or sign_in_help on u)
	Apps         bool `json:"apps"`          // GET /users/{u}/apps (administrators)
	History      bool `json:"history"`       // GET /api/directory/audit?user= (administrators)
}

// can computes u's PersonCan for c on sn and cfg (cfg nil: no
// directory.yaml, so no delegate passes authorize). invites: setup links
// can be created at all (the overview's InvitesAvailable). On a protected
// account every flag but SignIn is false.
func (s *Service) can(c *Caller, u UserView, sn *snapshot, cfg *Config, invites bool) PersonCan {
	if c == nil || strings.TrimSpace(c.User) == "" {
		return PersonCan{}
	}
	name := u.Username
	ok := func(perm string) bool { return s.authorize(c, perm, name, sn, cfg) == nil }
	target := s.checkTarget(name) == nil
	self := strings.EqualFold(name, c.User)
	var out PersonCan
	out.SignIn = c.Admin || ok(PermSignInHelp)
	if !target {
		return out
	}
	out.Edit = ok(PermEditDetails)
	out.MarkVerified = out.Edit && strings.TrimSpace(u.Email) != "" && !u.EmailVerified && !self && c.Via != ViaAI
	out.Delete = ok(PermRemove) && !self && s.checkNotLastAdmin(sn, name) == nil
	out.AddToGroup = c.Admin
	out.Apps, out.History = c.Admin, c.Admin
	perm := helpPerm(c, PermInvite)
	out.Invite = invites && ok(perm) && !s.isAdmin(sn, name) && !s.reservedName(name) && checkInviteName(name) == nil
	if out.Invite && !c.Admin && perm != PermSignInHelp {
		// SendInvite: an invite holder re-invites only an account a
		// delegate created (the keyless check needs Keycloak: the
		// operation still runs it).
		out.Invite = cfg != nil && cfg.CreatedBy[strings.ToLower(name)] != ""
	}
	return out
}
