// Package directory is the Hub's user and group management (integration
// contract §9): LLDAP users/groups and passwords through internal/lldap,
// the Keycloak side (import, required actions, passkeys, sessions) through
// internal/keycloak, guardrails, and an append-only audit log.
package directory

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"runtime/debug"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sync/singleflight"

	"github.com/portcullis/hub/internal/invite"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/rules"
	"github.com/portcullis/hub/internal/signin"
)

// CoreAdmin is LLDAP's bootstrap admin (core sets LLDAP_LDAP_USER_DN=admin).
// Keycloak's LDAP federation and enroll bind as it with LLDAP_ADMIN_PASSWORD,
// and whoever gets an invite or passkey reset for it owns the root account,
// so the Hub never changes it in any way: it is managed (and recovered)
// from the server only.
const CoreAdmin = "admin"

// DefaultServiceUser is the Hub's own LLDAP account (§9).
const DefaultServiceUser = "portcullis-hub"

// ReservedUserPrefix starts the template-internal app accounts (Gitea's
// and Home Assistant's portcullis-hooks / portcullis-breakglass admins):
// a person signing in under such a name could claim that app account, so
// the Hub never creates, invites or sets a password for one. The Hub's
// own service account (portcullis-hub) shares the prefix and is protected
// by checkTarget instead.
const ReservedUserPrefix = "portcullis-"

// reservedName reports whether user may never be created, invited or
// given a password from the Hub: the service account, the bootstrap
// admin and every portcullis-* name (case-insensitive).
func (s *Service) reservedName(user string) bool {
	l := strings.ToLower(user)
	return l == strings.ToLower(s.serviceUser()) || l == CoreAdmin || l == DefaultServiceUser || strings.HasPrefix(l, ReservedUserPrefix)
}

func reservedMsg(user string) string {
	return fmt.Sprintf("%q is reserved: names starting with %q are the Hub's and the apps' internal accounts", user, ReservedUserPrefix)
}

// builtinGroups are LLDAP's own groups; the Hub never deletes them.
var builtinGroups = map[string]bool{lldap.AdminGroup: true, "lldap_password_manager": true, "lldap_strict_readonly": true}

// Directory is the LLDAP side (implemented by *lldap.Client).
type Directory interface {
	Available() error
	ServiceUser() string
	ListUsers(ctx context.Context) ([]lldap.User, error)
	ListGroups(ctx context.Context) ([]lldap.Group, error)
	CreateUser(ctx context.Context, id, email, displayName string) error
	UpdateUser(ctx context.Context, id string, email, displayName *string) error
	DeleteUser(ctx context.Context, id string) error
	CreateGroup(ctx context.Context, name string) (int, error)
	DeleteGroup(ctx context.Context, id int) error
	AddUserToGroup(ctx context.Context, user string, group int) error
	RemoveUserFromGroup(ctx context.Context, user string, group int) error
	SetPassword(ctx context.Context, user, password string) error
	UserAttributes(ctx context.Context) ([]lldap.Attribute, error)
	AddUserAttribute(ctx context.Context, name string, isList bool) error
	DeleteUserAttribute(ctx context.Context, name string) error
	SetUserAttributes(ctx context.Context, user string, set map[string][]string, remove []string) error
}

// Keycloak is the Keycloak side (implemented by *keycloak.Client).
type Keycloak interface {
	UserStatuses(ctx context.Context) (map[string]keycloak.UserStatus, error)
	ListedUser(ctx context.Context, username string) (*keycloak.UserStatus, error)
	ImportUser(ctx context.Context, username string) (string, error)
	RequirePasskey(ctx context.Context, username string) error
	SetUserRequiredActions(ctx context.Context, username string, actions []string) error
	RemovePasskeys(ctx context.Context, username string, requireNew bool) (int, error)
	RemoveAuthenticators(ctx context.Context, username string) (int, error)
	CredentialCount(ctx context.Context, username string) (int, error)
	LogoutUser(ctx context.Context, username string) error
	DeleteUserByID(ctx context.Context, id string) error
}

// Inviter creates one-time onboarding links (implemented by *invite.Client).
type Inviter interface {
	Available() error
	Create(ctx context.Context, username string, o invite.Options) (*invite.Invite, error)
}

// App is what the service needs to know about a template.
type App struct {
	ID, Name                string
	Enabled                 bool
	AccessGroup, AdminGroup string
	// PrivilegedGroups: every group named in a row of one of the app's
	// privileged options (spec call 28). They guard like AdminGroup
	// ("a privileged value of app <id>"); nothing about them is stored
	// here, so removing the row ends the guarding at once.
	PrivilegedGroups []string
}

// ReservedAttrPrefix starts the Hub-owned LLDAP attributes that carry
// per-person setting claims (contract §13, call 12): never a custom
// field, never shown in the overview, CSV export or import.
const ReservedAttrPrefix = "ps-"

// reservedAttr reports a field name whose LLDAP attribute would be a
// Hub-owned one (ps_<x> → ps-<x>; a hand-written ps-<x> too).
func reservedAttr(field string) bool {
	return strings.HasPrefix(lldap.FieldAttrName(field), ReservedAttrPrefix)
}

// toLLDAPAttrs renames custom field values to their LLDAP attributes
// (lldap.FieldAttrName) for SetUserAttributes.
func toLLDAPAttrs(attrs map[string][]string) map[string][]string {
	out := make(map[string][]string, len(attrs))
	for f, v := range attrs {
		out[lldap.FieldAttrName(f)] = v
	}
	return out
}

// listUsers is LLDAP's users with their custom attributes renamed to
// field names (lldap.FieldFromAttrName); attributes that can't be a
// field (a '_' in the name) are dropped. Everything in this package
// reads users through it.
func (s *Service) listUsers(ctx context.Context) ([]lldap.User, error) {
	users, err := s.LLDAP.ListUsers(ctx)
	if err != nil {
		return nil, err
	}
	for i, u := range users {
		attrs := make(map[string][]string, len(u.Attributes))
		for a, v := range u.Attributes {
			if f, ok := lldap.FieldFromAttrName(a); ok {
				attrs[f] = v
			}
		}
		users[i].Attributes = attrs
	}
	return users, nil
}

// Service implements the user/group operations. Mutations are serialised
// so guardrail checks and the change can't interleave with another change.
type Service struct {
	LLDAP Directory
	KC    Keycloak // nil: Keycloak features unavailable
	// Invites: nil or unavailable means only the password fallback works.
	Invites Inviter
	Audit   *AuditLog
	Apps    func() []App
	// SSHGroups, if set, reports the LLDAP groups SSH grants use (contract
	// §18.12): every one is a guarding group, and the members of those
	// with a privileged grant are protected targets. Read outside s.mu.
	SSHGroups func() SSHGroups
	// AdminGroups returns the groups whose members are administrators:
	// core refuses to invite them (§9.4) and the Hub asks for a typed
	// confirmation before handing over their sign-in. nil: lldap_admin and
	// lldap_password_manager (see ProtectedGroups).
	AdminGroups func() map[string]bool
	// KeycloakTimeout bounds the Keycloak part of Overview (0:
	// DefaultKeycloakTimeout); past it the page renders without the
	// statuses still missing.
	KeycloakTimeout time.Duration
	// Store for directory.yaml (custom fields, rules, etc.); nil: field
	// operations return 503.
	Store *Store
	// OnChange, if set, is called (outside the service lock) after every
	// successful mutation and every evaluation that changed a membership
	// or pruned directory.yaml, so the Hub republishes expiries and user
	// attributes (contract §4, §4.1) and the Keycloak mappers (§9.6). It
	// must not block: the Hub coalesces calls into one background sync.
	OnChange func()
	// OnEvaluated, if set, is called after every evaluator run
	// (RunEvaluator: the tick or a kick), on every path — changes or
	// none, a failed evaluation, an unavailable directory — outside s.mu.
	// The Hub's file-sharing holder check rides on it (contract §13.16:
	// edits made directly in LLDAP are caught on this tick). It must not
	// block.
	OnEvaluated func()
	// GroupDeleted, if set, is called after DeleteGroup deleted a group in
	// LLDAP (the acting admin, the group's name and its LLDAP id), outside
	// s.mu: the Hub purges the per-group setting rows that named it (spec
	// call 19). It must not block on the directory. Its warnings are
	// added to the delete's.
	GroupDeleted func(ctx context.Context, actor Actor, name string, id int) []string
	// UserDeleted, if set, is called after DeleteUser deleted an account
	// in LLDAP (the acting admin and the account's name), outside s.mu:
	// the Hub deletes the person's person-entered setting values (spec
	// call 32). It must not block on the directory. Its warnings are
	// added to the delete's.
	UserDeleted func(ctx context.Context, actor Actor, name string) []string
	// MemberRemoved, if set, is called after RemoveMember took a person
	// out of a group (the LLDAP removal, or on a rule group the removal
	// of their "added by hand" entry), with the group and the lowercase
	// username, outside s.mu: the Hub tells an admin's removals from
	// other shrinks (mail's mass-removal confirmation, contract §19.5).
	// It must not block.
	// actor: the caller's username (the Hub decides who counts).
	MemberRemoved func(group, user, actor string)
	// PasswordSet, if set, is called after the Hub set a person's LLDAP
	// password (SetPassword, password onboarding) with their lowercase
	// username, the LLDAP uuid of the account that was changed (read in
	// the same mutation; "" when it couldn't be) and the acting admin:
	// the Hub records it (contract §8.1 "Passwords": only Hub-set
	// passwords of that account count). Never given the password. Its
	// error becomes a warning: the password is set.
	PasswordSet func(user, uuid, actor string) error
	// PasswordMethodOn, if set, reports whether the password sign-in
	// method is switched on: password onboarding is refused (409) while
	// it is off. Setting a password is allowed either way (LDAP-binding
	// apps use it).
	PasswordMethodOn func() bool
	// AuthenticatorMethodOn reports whether the totp sign-in method is
	// switched on (P12): a setup link that also sets up an authenticator
	// app is refused (409) while it is off, and while it is unset.
	AuthenticatorMethodOn func() bool
	// SSHSharedAccount, if set, reports whether name is a shared account
	// of an SSH grant (contract §18.12 "Collisions"): CreateUser refuses
	// such a username (409), so a person can never be created with the
	// name of a shared SSH account. Read outside s.mu.
	SSHSharedAccount func(name string) bool
	// RecentReadMaxAge is how long a completed shared read is reused
	// (load): 0 = DefaultRecentReadMaxAge, < 0 = never (every finished
	// read is read again, the behaviour before 2026-12-30).
	RecentReadMaxAge time.Duration
	// Clock, if set, replaces time.Now for the recent read's age (tests).
	Clock func() time.Time

	mu sync.Mutex
	// load's shared reads (load): loads merges concurrent plain reads,
	// keyed by loadGen, which every mutation moves; mutating > 0 while one
	// holds mu (its reads are its own).
	loads    singleflight.Group
	loadGen  atomic.Uint64
	mutating atomic.Int32
	// recent: the last completed shared read (load), kept with the
	// generation it began in and when it began; a leaf lock.
	recentMu sync.Mutex
	recent   *recentRead
	// groupIDs: group name → LLDAP id, as GroupNames last listed them
	// (GroupMembership; re-listed when an id no longer names its group).
	// A leaf lock.
	groupIDMu sync.Mutex
	groupIDs  map[string]int
	// ruleState: each rule group's membership (lowercase) after the last
	// evaluation, to tell outside changes from rule changes. Guarded by mu.
	ruleState map[string]map[string]bool
	kickOnce  sync.Once
	kickCh    chan struct{}
	// pendingLogout: lowercase user → failed Keycloak logout attempts,
	// retried by every evaluation (logoutUsers). A leaf lock, never held
	// across a call.
	logoutMu      sync.Mutex
	pendingLogout map[string]int
	// Settle's shared runs (joinSettle): settleCur in flight, settleNext
	// queued after it (with the context its runner gets). A leaf lock.
	settleMu      sync.Mutex
	settleCur     *settleRun
	settleNext    *settleRun
	settleNextCtx context.Context
	// settleEval replaces Evaluate in Settle's runs (tests; nil = Evaluate).
	settleEval func(context.Context, time.Time) (*EvalReport, error)
	// The snapshot PreviewRule shares for previewTTL (previewSnapshot).
	previewMu sync.Mutex
	previewSn *snapshot
	previewAt time.Time
	// afterGate (tests only, SetAfterGateForTest) runs in run between
	// gate and the action.
	afterGate func()
}

// Error carries an HTTP status for the API layer.
type Error struct {
	Status int
	Msg    string
	// UsedBy is the group names an in-use refusal names (sorted; Plan
	// 9d: DeleteField's "used in rules of …"), nil for other refusals.
	UsedBy []string
}

func (e *Error) Error() string { return e.Msg }

func refuse(format string, a ...interface{}) error {
	return &Error{Status: http.StatusConflict, Msg: fmt.Sprintf(format, a...)}
}

// refuseUsedBy is refuse naming groups as the refusal's users.
func refuseUsedBy(groups []string, format string, a ...interface{}) error {
	return &Error{Status: http.StatusConflict, Msg: fmt.Sprintf(format, a...), UsedBy: groups}
}
func invalid(format string, a ...interface{}) error {
	return &Error{Status: http.StatusBadRequest, Msg: fmt.Sprintf(format, a...)}
}
func notFound(format string, a ...interface{}) error {
	return &Error{Status: http.StatusNotFound, Msg: fmt.Sprintf(format, a...)}
}

// ── read side ─────────────────────────────────────────────

func (s *Service) adminGroups() map[string]bool {
	if s.AdminGroups != nil {
		return s.AdminGroups()
	}
	return ProtectedGroups("", "")
}

// recoverMsg is shown wherever an administrator would need an invite.
func recoverMsg(user string) string {
	return "administrators are recovered from the server: ./portcullis invite " + user
}

// DefaultKeycloakTimeout bounds the Keycloak part of Overview.
const DefaultKeycloakTimeout = 15 * time.Second

// KeycloakView is a user's Keycloak state. Imported false: Keycloak has
// no copy yet (LDAP users are imported at first sign-in).
type KeycloakView struct {
	Imported        bool     `json:"imported"`
	Enabled         bool     `json:"enabled"`
	RequiredActions []string `json:"required_actions"`
	Passkeys        int      `json:"passkeys"`
	// Error: this user's status couldn't be read (Passkeys unknown); the
	// other rows are unaffected.
	Error string `json:"error,omitempty"`
}

// StaleRecord is a Keycloak user imported from the LDAP federation whose
// LLDAP entry no longer exists (deleted outside the Hub). Keycloak keeps
// the copy and typically answers 404/500 for it.
type StaleRecord struct {
	Username string `json:"username"`
	ID       string `json:"id"`
	Reason   string `json:"reason"`
}

// UserView is one row of the users table.
type UserView struct {
	Username string `json:"username"`
	Email    string `json:"email"`
	// EmailVerified: Email is verified (contract §9.8).
	EmailVerified bool          `json:"email_verified"`
	DisplayName   string        `json:"display_name"`
	Created       string        `json:"created"`
	Groups        []string      `json:"groups"`
	Keycloak      *KeycloakView `json:"keycloak,omitempty"` // nil: Keycloak unreachable (or not an admin's view)
	// Protected: "service" (the Hub's account) or "core-admin" (the
	// bootstrap admin): both read-only here. "" otherwise.
	Protected string `json:"protected,omitempty"`
	Self      bool   `json:"self,omitempty"`
	// Admin: member of an administrator group (AdminGroups). No invites
	// from the Hub (core refuses them); recover with ServerInvite.
	Admin        bool                `json:"admin,omitempty"`
	ServerInvite string              `json:"server_invite,omitempty"`
	Attrs        map[string][]string `json:"attrs,omitempty"` // custom attributes that are defined fields
	// Memberships: one per group in Groups, with how it is held.
	Memberships []UserMembership `json:"memberships"`
	// CreatedBy: the delegate who invited this account (until an admin
	// takes it over), so rule memberships can say "account created by X".
	CreatedBy string `json:"created_by,omitempty"`
	// Can: what the caller may do to this person (contract §9.7): a hint
	// for the UI, computed with the operations' own checks.
	Can PersonCan `json:"can"`
}

// How a membership is held (UserMembership.How).
const (
	HowManual    = "manual"    // added by hand (manual group), or a rule group member the rule doesn't (yet) explain
	HowRule      = "rule"      // the group's rule matches
	HowException = "exception" // an active "added" exception of a rule group
)

// UserMembership is one group of a user and how they are in it.
type UserMembership struct {
	Group  string     `json:"group"`
	How    string     `json:"how"`              // manual | rule | exception
	Reason string     `json:"reason,omitempty"` // exception: its reason
	Until  *time.Time `json:"until,omitempty"`  // manual expiry or exception end (UTC)
}

// RuleView is a rule group's rule, as canonical text and as a tree.
type RuleView struct {
	Text string      `json:"text"`
	Expr *rules.Expr `json:"expr"`
}

// ExceptionView is one exception of a rule group.
type ExceptionView struct {
	User    string     `json:"user"`
	Reason  string     `json:"reason,omitempty"` // administrators only
	By      string     `json:"by,omitempty"`     // administrators only
	Include bool       `json:"include"`          // true: added; false: kept out
	Until   *time.Time `json:"until"`            // nil: permanent
	At      time.Time  `json:"at,omitzero"`      // administrators only
	Expired bool       `json:"expired,omitempty"`
}

// GroupView is one group.
type GroupView struct {
	Name    string   `json:"name"`
	Created string   `json:"created"`
	Members []string `json:"members"`
	Builtin bool     `json:"builtin,omitempty"`
	Admin   bool     `json:"admin,omitempty"` // an administrator group
	UsedBy  []string `json:"used_by"`         // app ids referencing it
	// RuleAllowed: may become rule-based (not built-in, not an
	// administrator group).
	RuleAllowed bool                 `json:"rule_allowed"`
	Rule        *RuleView            `json:"rule"` // nil: manual group
	Exceptions  []ExceptionView      `json:"exceptions"`
	Expiry      map[string]time.Time `json:"expiry"` // manual groups: username -> until (UTC)
	// AddsBlocked: why the evaluator adds nobody to this guarding group
	// ("" if it does), see addsBlocked.
	AddsBlocked string `json:"adds_blocked,omitempty"`
	// RuleSuspended: the rule counts for nothing (ruleSuspended: a guarding
	// group's rule on a field that isn't admin-only, "Allow any profile
	// field…" off); AddsBlocked says why and how to fix it.
	RuleSuspended bool `json:"rule_suspended,omitempty"`
	// Matches: who the rule matches right now (the evaluator's own
	// matching, protected accounts left out), sorted; admins only, nil
	// for manual groups and in every other view.
	Matches []string `json:"matches,omitzero"`
	// AllowAnyField: the group's "Allow any profile field in this group's
	// rule" (GroupConfig.AllowAnyField), present only where it can be
	// on (anyFieldOffered: app admin and privileged-value groups).
	// Administrators only; nil (absent) in every other view.
	AllowAnyField *bool `json:"allow_any_field,omitempty"`
	// Guarding: whether changing who is in the group can widen access
	// (guardingGroups — administrator, permission, app admin and
	// privileged-value groups: the Portcullis MCP's groupGuard).
	// Administrators only; nil (absent) in every other view and when
	// directory.yaml can't be read — absent counts as guarding.
	Guarding *bool `json:"guarding,omitempty"`
}

// Suggestion is a group of an ENABLED app that doesn't exist yet.
type Suggestion struct {
	Group   string `json:"group"`
	App     string `json:"app"`
	AppName string `json:"app_name"`
	Kind    string `json:"kind"` // "access" or "admin"
}

// Overview is GET /api/directory.
type Overview struct {
	Available     bool         `json:"available"`
	Reason        string       `json:"reason,omitempty"`
	Me            string       `json:"me"`
	ServiceUser   string       `json:"service_user"`
	Users         []UserView   `json:"users"`
	Groups        []GroupView  `json:"groups"`
	Suggestions   []Suggestion `json:"suggestions"`
	Fields        []Field      `json:"fields"`                 // custom fields, sorted by name
	FieldsError   string       `json:"fields_error,omitempty"` // set when loading directory.yaml fails
	KeycloakError string       `json:"keycloak_error,omitempty"`
	// StaleKeycloak lists Keycloak copies of users LLDAP no longer has
	// (RemoveStaleKeycloakUser removes them).
	StaleKeycloak []StaleRecord `json:"stale_keycloak,omitempty"`
	// InvitesError is set when invite links can't be created (admins only).
	InvitesError string `json:"invites_error,omitempty"`
	// InvitesAvailable: invite links can be created.
	InvitesAvailable bool `json:"invites_available"`
	// PasswordOn: the password sign-in method is switched on
	// (PasswordMethodOn; unset = on), so password onboarding is offered
	// (admins only).
	PasswordOn bool `json:"password_on"`
	// AuthenticatorOn: the totp method is switched on
	// (AuthenticatorMethodOn; unset = off), so the setup-link dialog offers
	// "Also set up an authenticator app" (every caller: holders and
	// delegates send links too).
	AuthenticatorOn bool `json:"authenticator_on"`
	// Admin and Perms describe the caller (Me): admins hold every
	// delegated permission.
	Admin bool     `json:"admin"`
	Perms []string `json:"perms"`
	// Permissions: delegated permission -> group (directory.yaml).
	Permissions map[string]string `json:"permissions"`
	// Cycles: manager loops in the org chart (usernames).
	Cycles [][]string `json:"cycles"`
}

func (s *Service) serviceUser() string {
	if u := s.LLDAP.ServiceUser(); u != "" {
		return u
	}
	return DefaultServiceUser
}

// isServiceAccount: user is the Hub's own LLDAP account (the configured
// one or the default name, as checkTarget refuses both).
func (s *Service) isServiceAccount(user string) bool {
	return strings.EqualFold(user, s.serviceUser()) || strings.EqualFold(user, DefaultServiceUser)
}

// hideServiceAccount leaves the Hub's service account out of every
// group's members, rule matches, entries and ends: the overview never
// lists it, for any caller (only ServiceUser names it).
func (s *Service) hideServiceAccount(ov *Overview) {
	keep := func(l []string) []string {
		out := make([]string, 0, len(l))
		for _, u := range l {
			if !s.isServiceAccount(u) {
				out = append(out, u)
			}
		}
		return out
	}
	for i := range ov.Groups {
		g := &ov.Groups[i]
		g.Members = keep(g.Members)
		if g.Matches != nil {
			g.Matches = keep(g.Matches)
		}
		ex := make([]ExceptionView, 0, len(g.Exceptions))
		for _, e := range g.Exceptions {
			if !s.isServiceAccount(e.User) {
				ex = append(ex, e)
			}
		}
		g.Exceptions = ex
		for u := range g.Expiry {
			if s.isServiceAccount(u) {
				delete(g.Expiry, u)
			}
		}
	}
}

func (s *Service) protection(user string) string {
	switch strings.ToLower(user) {
	case s.serviceUser():
		return "service"
	case CoreAdmin:
		return "core-admin"
	}
	return ""
}

// Overview lists users, groups and suggestions: the administrator's
// view (everything). An unconfigured LLDAP is not an error: Available is
// false and Reason says why.
func (s *Service) Overview(ctx context.Context, me string) (*Overview, error) {
	return s.overview(ctx, me, nil)
}

// OverviewFor is GET /api/directory for c: administrators get everything
// (Overview); anyone else gets people, groups, fields, rules, exceptions
// (without their reasons, authors and times), permissions and the org
// chart's cycles, but no Keycloak or passkey
// state, no stale Keycloak records, no invite internals and no setup
// suggestions (contract §9.6: everyone signed in sees everyone's fields).
func (s *Service) OverviewFor(ctx context.Context, c *Caller) (*Overview, error) {
	if c == nil || strings.TrimSpace(c.User) == "" {
		return nil, errNoActor()
	}
	return s.overview(ctx, c.User, c)
}

// overview builds the Overview; c nil = the full (administrator) view
// with Admin/Perms computed for me, otherwise the view c may see.
func (s *Service) overview(ctx context.Context, me string, c *Caller) (*Overview, error) {
	full := c == nil || c.Admin
	ov := &Overview{Me: me, Users: []UserView{}, Groups: []GroupView{}, Suggestions: []Suggestion{}, StaleKeycloak: []StaleRecord{},
		Fields: []Field{}, Permissions: map[string]string{}, Cycles: [][]string{}, Perms: []string{}}
	if err := s.LLDAP.Available(); err != nil {
		ov.Reason = err.Error()
		return ov, nil
	}
	ov.Available = true
	ov.ServiceUser = s.serviceUser()
	if err := s.invitesAvailable(); err != nil {
		if full {
			ov.InvitesError = err.Error()
		}
	} else {
		ov.InvitesAvailable = true
	}
	if full {
		ov.PasswordOn = s.PasswordMethodOn == nil || s.PasswordMethodOn()
	}
	// A server switch, not sensitive: every caller who may send a setup
	// link sees the dialog's option (review L6).
	ov.AuthenticatorOn = s.AuthenticatorMethodOn != nil && s.AuthenticatorMethodOn()

	// Load fields from Store if available
	var cfg *Config
	var fieldNames map[string]bool
	if s.Store != nil {
		var err error
		cfg, err = s.Store.Load()
		if err != nil {
			ov.FieldsError = "directory.yaml could not be read"
			if full {
				ov.FieldsError = err.Error()
			}
			cfg = nil
		}
		if cfg != nil {
			// Hub-owned ps-* attributes are never shown (not even a field
			// someone wrote into directory.yaml by hand).
			ov.Fields = make([]Field, 0, len(cfg.Fields))
			for _, f := range cfg.Fields {
				if !reservedAttr(f.Name) {
					ov.Fields = append(ov.Fields, f)
				}
			}
			sort.Slice(ov.Fields, func(i, j int) bool {
				return ov.Fields[i].Name < ov.Fields[j].Name
			})
			// Track which fields are defined
			fieldNames = make(map[string]bool)
			for _, f := range ov.Fields {
				fieldNames[f.Name] = true
			}
			for p, g := range cfg.Permissions {
				if g != "" && containsString(delegatedPerms, p) {
					ov.Permissions[p] = g
				}
			}
		}
	}

	users, err := s.listUsers(ctx)
	if err != nil {
		return nil, &Error{Status: http.StatusBadGateway, Msg: err.Error()}
	}
	groups, err := s.LLDAP.ListGroups(ctx)
	if err != nil {
		return nil, &Error{Status: http.StatusBadGateway, Msg: err.Error()}
	}
	sn := snapshotOf(users, groups)
	if c != nil {
		ov.Admin = c.Admin
		for p, ok := range c.Perms {
			if ok {
				ov.Perms = append(ov.Perms, p)
			}
		}
	} else if me != "" {
		ov.Admin = memberOf(sn.groups[lldap.AdminGroup], me)
		for p, g := range ov.Permissions {
			if grp, ok := sn.groups[g]; ok && memberOf(grp, me) {
				ov.Perms = append(ov.Perms, p)
			}
		}
	}
	if ov.Admin {
		ov.Perms = append([]string{}, delegatedPerms...) // admins hold every permission
	}
	sort.Strings(ov.Perms)
	var kc map[string]keycloak.UserStatus
	if full {
		kc = s.keycloakStatuses(ctx, ov)
	}
	// can's caller: c, or for the full view me as the snapshot shows them.
	canFor := c
	if canFor == nil {
		canFor = &Caller{User: me, Admin: ov.Admin, Perms: map[string]bool{}}
		for _, p := range ov.Perms {
			canFor.Perms[p] = true
		}
	}
	admins := s.adminGroups()
	inLLDAP := map[string]bool{}
	for _, u := range users {
		inLLDAP[strings.ToLower(u.ID)] = true
		if s.isServiceAccount(u.ID) {
			continue // nobody can use it: never listed (ServiceUser names it)
		}
		v := UserView{Username: u.ID, Email: u.Email, DisplayName: u.DisplayName, Created: u.CreationDate, Groups: []string{},
			Protected: s.protection(u.ID), Self: me != "" && strings.EqualFold(me, u.ID), Attrs: map[string][]string{}, Memberships: []UserMembership{}}
		_, v.EmailVerified = verifiedEmail(cfg, u.UUID, u.Email)
		for _, g := range u.Groups {
			v.Groups = append(v.Groups, g.DisplayName)
			v.Admin = v.Admin || admins[g.DisplayName]
		}
		sort.Strings(v.Groups)
		// Populate Attrs with only defined fields
		if fieldNames != nil && len(u.Attributes) > 0 {
			for name, values := range u.Attributes {
				if fieldNames[name] {
					v.Attrs[name] = values
				}
			}
		}
		if cfg != nil {
			for k, by := range cfg.CreatedBy {
				if strings.EqualFold(k, u.ID) {
					v.CreatedBy = by
				}
			}
		}
		if full && v.Admin && v.Protected != "service" {
			v.ServerInvite = "./portcullis invite " + u.ID
		}
		// The service account is excluded from Keycloak's federation: no
		// Keycloak status to show. A user missing from kc was never
		// imported (not signed in yet): Imported false, no error.
		if kc != nil && v.Protected != "service" {
			st, ok := kc[strings.ToLower(u.ID)]
			v.Keycloak = &KeycloakView{Imported: ok, Enabled: st.Enabled, RequiredActions: st.RequiredActions, Passkeys: st.Passkeys, Error: st.Error}
			if v.Keycloak.RequiredActions == nil {
				v.Keycloak.RequiredActions = []string{}
			}
		}
		v.Can = s.can(canFor, v, sn, cfg, ov.InvitesAvailable)
		ov.Users = append(ov.Users, v)
	}
	for name, st := range kc {
		if !st.LDAPFederated || inLLDAP[name] || s.checkTarget(name) != nil {
			continue
		}
		reason := "imported from LDAP, but LLDAP has no such user"
		if st.Error != "" {
			reason += " (Keycloak: " + st.Error + ")"
		}
		ov.StaleKeycloak = append(ov.StaleKeycloak, StaleRecord{Username: st.Username, ID: st.ID, Reason: reason})
	}
	sort.Slice(ov.StaleKeycloak, func(i, j int) bool { return ov.StaleKeycloak[i].Username < ov.StaleKeycloak[j].Username })
	sort.Slice(ov.Users, func(i, j int) bool { return ov.Users[i].Username < ov.Users[j].Username })

	var apps []App
	if s.Apps != nil {
		apps = s.Apps()
	}
	have := map[string]bool{}
	for _, g := range groups {
		gv := GroupView{Name: g.DisplayName, Created: g.CreationDate, Members: g.Members(), Builtin: builtinGroups[g.DisplayName], Admin: admins[g.DisplayName], UsedBy: []string{},
			RuleAllowed: s.ruleGroupAllowed(g.DisplayName, admins), Exceptions: []ExceptionView{}, Expiry: map[string]time.Time{}}
		sort.Strings(gv.Members)
		for _, a := range apps {
			if a.AccessGroup == g.DisplayName || a.AdminGroup == g.DisplayName {
				gv.UsedBy = append(gv.UsedBy, a.ID)
			}
		}
		have[g.DisplayName] = true
		ov.Groups = append(ov.Groups, gv)
	}
	sort.Slice(ov.Groups, func(i, j int) bool { return ov.Groups[i].Name < ov.Groups[j].Name })
	if cfg != nil {
		s.addGroupConfig(ov, cfg, sn, admins, time.Now().UTC(), full)
	}
	s.hideServiceAccount(ov)
	if !full {
		return ov, nil
	}
	if gcfg := cfg; gcfg != nil || s.Store == nil {
		if gcfg == nil {
			gcfg = &Config{} // no store: no permissions to guard
		}
		markGuarding(ov.Groups, s.guardingGroups(gcfg))
		if cfg != nil {
			for i := range ov.Groups {
				if g := ov.Groups[i].Name; s.anyFieldOffered(cfg, g) {
					on := s.anyFieldAllowed(cfg, g)
					ov.Groups[i].AllowAnyField = &on
				}
			}
		}
	}
	// Suggest only groups of apps that are enabled: templates you don't use
	// have no business in the directory.
	seen := map[string]bool{}
	for _, a := range apps {
		if !a.Enabled {
			continue
		}
		for _, c := range []struct{ group, kind string }{{a.AccessGroup, "access"}, {a.AdminGroup, "admin"}} {
			if c.group == "" || have[c.group] || seen[c.group] || !lldap.ValidGroupName(c.group) {
				continue
			}
			seen[c.group] = true
			ov.Suggestions = append(ov.Suggestions, Suggestion{Group: c.group, App: a.ID, AppName: a.Name, Kind: c.kind})
		}
	}
	sort.Slice(ov.Suggestions, func(i, j int) bool {
		return ov.Suggestions[i].Group < ov.Suggestions[j].Group
	})
	return ov, nil
}

// markGuarding sets each group's Guarding from guarding (group names
// compared case-insensitively, as groupGuard does).
func markGuarding(groups []GroupView, guarding map[string]string) {
	lower := map[string]bool{}
	for g := range guarding {
		lower[strings.ToLower(g)] = true
	}
	for i := range groups {
		g := lower[strings.ToLower(groups[i].Name)]
		groups[i].Guarding = &g
	}
}

// addGroupConfig adds what directory.yaml says about groups to ov: each
// group's rule, exceptions and expiries, every user's memberships with
// how they hold them, and the manager cycles of the org chart. full (the
// administrator's view) adds each rule group's Matches and the entries'
// reasons, authors and times (Reason, By, At; a membership's Reason).
func (s *Service) addGroupConfig(ov *Overview, cfg *Config, sn *snapshot, admins map[string]bool, now time.Time, full bool) {
	d := ruleDirectory(cfg, sn)
	if cy := rules.Cycles(d); cy != nil {
		for _, c := range cy {
			ids := make([]string, len(c))
			for i, u := range c {
				ids[i] = u
				if su, ok := sn.users[strings.ToLower(u)]; ok {
					ids[i] = su.ID
				}
			}
			ov.Cycles = append(ov.Cycles, ids)
		}
	}
	guarding := s.guardingGroups(cfg)
	evals := map[string]*groupEval{}
	for i := range ov.Groups {
		gv := &ov.Groups[i]
		gc := cfg.Groups[gv.Name]
		if gc == nil {
			continue
		}
		if gc.Rule != nil {
			gv.Rule = &RuleView{Text: rules.Format(gc.Rule), Expr: gc.Rule}
			gv.AddsBlocked = s.addsBlocked(cfg, guarding, gv.Name, gc)
			gv.RuleSuspended = s.ruleSuspended(cfg, guarding, gv.Name, gc)
			if s.ruleGroupAllowed(gv.Name, admins) {
				evals[gv.Name] = s.evalGroup(gc, d, sn, now)
				if gv.RuleSuspended {
					evals[gv.Name].suspend()
				}
				if full {
					gv.Matches = idsOf(sn, evals[gv.Name].matched)
				}
			}
		}
		for _, ex := range gc.Exceptions {
			v := ExceptionView{User: ex.User, Include: ex.Include, Until: ex.Until, Expired: ex.Until != nil && expired(*ex.Until, now)}
			if full {
				// Reasons may be sensitive (spec "What non-admins see"):
				// only administrators get them, with who set the entry
				// and when.
				v.Reason, v.By, v.At = ex.Reason, ex.By, ex.At
			}
			gv.Exceptions = append(gv.Exceptions, v)
		}
		for u, at := range gc.Expiry {
			gv.Expiry[u] = at.UTC()
		}
	}
	for i := range ov.Users {
		uv := &ov.Users[i]
		id := strings.ToLower(uv.Username)
		for _, g := range uv.Groups {
			m := UserMembership{Group: g, How: HowManual}
			if ge := evals[g]; ge != nil {
				switch {
				case ge.include[id]:
					m.How = HowException
					for _, ex := range ge.kept {
						if ex.Include && strings.EqualFold(ex.User, id) {
							m.Until = ex.Until
							if full {
								m.Reason = ex.Reason
							}
						}
					}
				case ge.matched[id]:
					m.How = HowRule
				}
			} else if gc := cfg.Groups[g]; gc != nil && gc.Rule == nil {
				for u, at := range gc.Expiry {
					if strings.EqualFold(u, id) {
						until := at.UTC()
						m.Until = &until
					}
				}
			}
			uv.Memberships = append(uv.Memberships, m)
		}
	}
}

// keycloakStatuses fetches every Keycloak user's status within the
// Keycloak timeout. Realm-level failures (Keycloak down) set the one
// banner, ov.KeycloakError, and return nil; per-user failures stay in the
// user's status.
func (s *Service) keycloakStatuses(ctx context.Context, ov *Overview) map[string]keycloak.UserStatus {
	if s.KC == nil {
		ov.KeycloakError = "Keycloak admin API not configured"
		return nil
	}
	d := s.KeycloakTimeout
	if d <= 0 {
		d = DefaultKeycloakTimeout
	}
	kctx, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	kc, err := s.KC.UserStatuses(kctx)
	switch {
	case err != nil:
		ov.KeycloakError = err.Error()
		return nil
	case kctx.Err() != nil:
		ov.KeycloakError = fmt.Sprintf("Keycloak didn't answer within %s: some users' status is missing", d)
	}
	return kc
}

// Recent returns the last n audit entries, newest first.
func (s *Service) Recent(n int) ([]AuditEntry, error) {
	if s.Audit == nil {
		return []AuditEntry{}, nil
	}
	return s.Audit.Recent(n)
}

// RecentMatching is AuditLog.RecentMatching (no log: none).
func (s *Service) RecentMatching(n int, maxScan int64, keep func(AuditEntry) bool) ([]AuditEntry, error) {
	if s.Audit == nil {
		return []AuditEntry{}, nil
	}
	return s.Audit.RecentMatching(n, maxScan, keep)
}

// RecentMatchingScan is AuditLog.RecentMatchingScan (no log: none, whole).
func (s *Service) RecentMatchingScan(n int, maxScan int64, keep func(AuditEntry) bool) ([]AuditEntry, bool, error) {
	if s.Audit == nil {
		return []AuditEntry{}, true, nil
	}
	return s.Audit.RecentMatchingScan(n, maxScan, keep)
}

// RecentMatchingBefore is AuditLog.RecentMatchingBefore (no log: none,
// next -1).
func (s *Service) RecentMatchingBefore(n int, maxScan, end int64, keep func(AuditEntry) bool) ([]AuditEntry, int64, time.Time, error) {
	if s.Audit == nil {
		return []AuditEntry{}, -1, time.Time{}, nil
	}
	return s.Audit.RecentMatchingBefore(n, maxScan, end, keep)
}

// ── mutation plumbing ─────────────────────────────────────

// snapshot is the directory state guardrails are checked against.
type snapshot struct {
	users  map[string]lldap.User // by lowercase id
	groups map[string]lldap.Group
}

// DefaultRecentReadMaxAge: a completed shared read is reused for this
// long (2026-12-30: LLDAP's load was almost all whole-directory reads, ~26
// a minute with one admin tab, each ~1.4 s at a thousand accounts).
const DefaultRecentReadMaxAge = 5 * time.Second

// load reads the directory snapshot. Plain reads (CallerFor on every
// admin API call, the views, the policy and gate files) share one LLDAP
// read: a caller that arrives while a read is in flight gets its result
// (2026-12-28: the new UI's ~13 parallel calls each read the whole
// directory and starved a small host), and a completed read is reused
// while it began at most RecentReadMaxAge (5 s) ago (2026-12-30). What
// holds:
//   - a mutation's own reads (s.mu held by runAs or an evaluation: gate
//     and everything the mutation reads) are always its own, read after
//     the lock, exactly as before: the mutation marks itself (mutating)
//     before any of them;
//   - other callers while a mutation runs read on their own too, except
//     one racing the mutation's start, which may join a read that began
//     just before it (a caller concurrent with the change, as before);
//   - across a mutation: a caller that arrives after one has begun never
//     gets a read that began before it (loadGen: every Hub-side change
//     moves it, and a kept read is reused only in the generation it
//     began in), so a just-demoted admin is not an admin for a later
//     call — Hub-made changes are never served stale;
//   - a failed read is never kept: its callers get the error, the next
//     caller reads again.
//
// Out-of-band LLDAP changes (LLDAP's own UI, the core CLI) have no such
// boundary: a caller may get a read that began up to RecentReadMaxAge
// before its arrival (an admin demoted straight in LLDAP stays one for at
// most 5 s longer for every consumer of load; contract §15.4), plus the
// read's own duration, bounded by the LLDAP client's timeout (20 s).
//
// The shared read runs without the callers' cancellation (one caller
// giving up never fails the others; LLDAP's client bounds it), and each
// caller stops waiting when its own context ends. A panic inside it is
// every joined caller's generic 502 (singleflight would re-panic it in a
// goroutine of its own, which no handler's recovery sees); the panic and
// its stack are logged, never answered.
func (s *Service) load(ctx context.Context) (*snapshot, error) {
	if s.mutating.Load() > 0 {
		return s.readSnapshot(ctx)
	}
	gen := s.loadGen.Load()
	if sn := s.recentSnapshot(gen); sn != nil {
		return sn, nil
	}
	key := strconv.FormatUint(gen, 10)
	ch := s.loads.DoChan(key, func() (v any, err error) {
		defer func() {
			if p := recover(); p != nil {
				// The panic and its stack are logged, never answered.
				log.Printf("directory: reading LLDAP panicked: %v\n%s", p, debug.Stack())
				v, err = nil, &Error{Status: http.StatusBadGateway, Msg: "the directory couldn't be read"}
			}
		}()
		began := s.now()
		sn, err := s.readSnapshot(context.WithoutCancel(ctx))
		if err != nil {
			return nil, err
		}
		s.keepRecent(gen, began, sn)
		return sn, nil
	})
	select {
	case r := <-ch:
		if r.Err != nil {
			return nil, r.Err
		}
		return r.Val.(*snapshot), nil
	case <-ctx.Done():
		return nil, &Error{Status: http.StatusBadGateway, Msg: ctx.Err().Error()}
	}
}

// recentRead is a completed shared read: the generation it began in,
// when it began, and its snapshot (never changed once read: every reader
// shares it).
type recentRead struct {
	gen   uint64
	began time.Time
	sn    *snapshot
}

func (s *Service) now() time.Time {
	if s.Clock != nil {
		return s.Clock()
	}
	return time.Now()
}

func (s *Service) recentMaxAge() time.Duration {
	if s.RecentReadMaxAge == 0 {
		return DefaultRecentReadMaxAge
	}
	return s.RecentReadMaxAge
}

// recentSnapshot is the kept read when it began in generation gen at most
// recentMaxAge ago (nil: read again).
func (s *Service) recentSnapshot(gen uint64) *snapshot {
	maxAge := s.recentMaxAge()
	if maxAge < 0 {
		return nil
	}
	s.recentMu.Lock()
	defer s.recentMu.Unlock()
	r := s.recent
	if r == nil || r.gen != gen {
		return nil
	}
	if age := s.now().Sub(r.began); age < 0 || age > maxAge {
		return nil
	}
	return r.sn
}

// keepRecent keeps a successful shared read that began in generation gen
// at began (the latest one: within a generation the shared reads run one
// after another), unless the generation has moved since (a Hub-side
// change during the read: it may predate the change).
func (s *Service) keepRecent(gen uint64, began time.Time, sn *snapshot) {
	if s.recentMaxAge() < 0 {
		return
	}
	s.recentMu.Lock()
	defer s.recentMu.Unlock()
	if s.loadGen.Load() != gen {
		return
	}
	s.recent = &recentRead{gen: gen, began: began, sn: sn}
}

// dropRecent forgets the kept read (every Hub-side change: beginMutation,
// Invalidate).
func (s *Service) dropRecent() {
	s.recentMu.Lock()
	s.recent = nil
	s.recentMu.Unlock()
}

// Invalidate marks a change made to LLDAP outside the service's own
// mutations (the Hub's setting attributes, deliver_claims.go): the next
// load reads again instead of reusing a read from before it.
func (s *Service) Invalidate() {
	s.loadGen.Add(1)
	s.dropRecent()
}

// beginMutation / endMutation bracket every section that holds s.mu to
// change the directory (see load). The generation moves at both ends.
func (s *Service) beginMutation() {
	s.mutating.Add(1)
	s.loadGen.Add(1)
	s.dropRecent()
}

func (s *Service) endMutation() {
	s.loadGen.Add(1)
	s.mutating.Add(-1)
}

// readSnapshot is one LLDAP read of users and groups.
func (s *Service) readSnapshot(ctx context.Context) (*snapshot, error) {
	users, err := s.listUsers(ctx)
	if err != nil {
		return nil, &Error{Status: http.StatusBadGateway, Msg: err.Error()}
	}
	groups, err := s.LLDAP.ListGroups(ctx)
	if err != nil {
		return nil, &Error{Status: http.StatusBadGateway, Msg: err.Error()}
	}
	return snapshotOf(users, groups), nil
}

func snapshotOf(users []lldap.User, groups []lldap.Group) *snapshot {
	sn := &snapshot{users: map[string]lldap.User{}, groups: map[string]lldap.Group{}}
	for _, u := range users {
		sn.users[strings.ToLower(u.ID)] = u
	}
	for _, g := range groups {
		sn.groups[g.DisplayName] = g
	}
	return sn
}

func (sn *snapshot) user(name string) (lldap.User, error) {
	u, ok := sn.users[strings.ToLower(name)]
	if !ok {
		return u, notFound("no such user %q", name)
	}
	return u, nil
}

func (sn *snapshot) group(name string) (lldap.Group, error) {
	g, ok := sn.groups[name]
	if !ok {
		return g, notFound("no such group %q", name)
	}
	return g, nil
}

// humanAdmins are lldap_admin members other than the service account.
func (s *Service) humanAdmins(sn *snapshot) []string {
	var out []string
	for _, m := range sn.groups[lldap.AdminGroup].Members() {
		if !strings.EqualFold(m, s.serviceUser()) {
			out = append(out, strings.ToLower(m))
		}
	}
	return out
}

// checkNotLastAdmin refuses if user is the only human lldap_admin member.
func (s *Service) checkNotLastAdmin(sn *snapshot, user string) error {
	admins := s.humanAdmins(sn)
	for _, a := range admins {
		if a == strings.ToLower(user) && len(admins) == 1 {
			return refuse("%s is the last remaining %s member; add another administrator first", user, lldap.AdminGroup)
		}
	}
	return nil
}

// checkTarget refuses every change to the service account and the
// bootstrap admin. Every operation that targets a user calls it first.
func (s *Service) checkTarget(user string) error {
	switch {
	case strings.EqualFold(user, s.serviceUser()) || strings.EqualFold(user, DefaultServiceUser):
		return refuse("%s is the Hub's own service account and can't be changed here", user)
	case strings.EqualFold(user, CoreAdmin):
		return refuse("%s is the bootstrap LLDAP admin (Keycloak and enroll bind as it) and can't be changed from the Hub; the bootstrap admin is recovered from the server: ./portcullis invite admin", CoreAdmin)
	}
	return nil
}

// isAdmin reports whether user is in an administrator group.
func (s *Service) isAdmin(sn *snapshot, user string) bool {
	for name := range s.adminGroups() {
		for _, m := range sn.groups[name].Members() {
			if strings.EqualFold(m, user) {
				return true
			}
		}
	}
	return false
}

// checkAdminTakeover: a password or passkey reset for ANOTHER
// administrator hands the acting admin that account — allowed, but only
// with the target's name typed again, and flagged in the audit entry.
func (s *Service) checkAdminTakeover(sn *snapshot, actor, user, confirm string, detail *string) error {
	if !s.isAdmin(sn, user) || strings.EqualFold(actor, user) {
		return nil
	}
	*detail = strings.TrimSpace(*detail + " target_is_lldap_admin=true")
	if confirm != user {
		return invalid("%s is an administrator: type the username to confirm", user)
	}
	return nil
}

// checkInvitable: core refuses invites for administrators (§9.4), so
// the Hub doesn't ask — not even for the acting admin themselves.
func (s *Service) checkInvitable(sn *snapshot, user string) error {
	if s.isAdmin(sn, user) {
		return refuse("%s is an administrator; %s", user, recoverMsg(user))
	}
	return nil
}

// inviteErr turns core's 409 into the server-side recovery message.
func inviteErr(user string, err error) error {
	var ae *invite.APIError
	if errors.As(err, &ae) && ae.Status == http.StatusConflict {
		msg := recoverMsg(user)
		if ae.Message != "" {
			msg = ae.Message + " — " + msg
		}
		return refuse("invite refused by core: %s", msg)
	}
	return err
}

func clip(s string) string { return clipN(s, 128) }

// maxAuditDetail bounds an audit entry's detail (bytes).
const maxAuditDetail = 2048

// clipN drops control characters and cuts s to at most n bytes (on a rune
// boundary), marking a cut with "…".
func clipN(s string, n int) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, s)
	if len(s) <= n {
		return s
	}
	cut := 0
	for i := range s {
		if i > n {
			break
		}
		cut = i
	}
	return s[:cut] + "…"
}

// run serialises a mutation, checks the caller, availability and the
// caller's permission perm on target (gate; "admin" = admins only), and
// writes the audit entry — refusals included.
func (s *Service) run(ctx context.Context, c *Caller, perm, action, target string, detail *string, fn func() error) error {
	return s.runAs(ctx, c, perm, &action, target, detail, fn)
}

// runAs is run with the audited action read once fn is done: fn may set
// it (AddMember on a rule group is audited as group.exception).
func (s *Service) runAs(ctx context.Context, c *Caller, perm string, action *string, target string, detail *string, fn func() error) error {
	if c == nil || strings.TrimSpace(c.User) == "" {
		return errNoActor()
	}
	defer s.kick() // re-evaluate rule groups after every mutation
	done := false
	defer func() {
		if done {
			s.changed() // runs after the unlock below
		}
	}()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.beginMutation()
	defer s.endMutation()
	err := s.LLDAP.Available()
	if err != nil {
		err = &Error{Status: http.StatusServiceUnavailable, Msg: err.Error()}
	} else if err = s.gate(ctx, c, perm, target); err == nil {
		if s.afterGate != nil {
			s.afterGate() // tests: a change between gate and the action
		}
		err = fn()
		done = err == nil
	}
	if s.Audit != nil {
		d := ""
		if detail != nil {
			d = *detail
		}
		e := auditEntryOf(c, *action, target, d)
		var de *Error
		switch {
		case errors.As(err, &de) && de.Status < 500:
			e.Result, e.Error = "refused", clip(err.Error())
		case err != nil:
			e.Result, e.Error = "error", clip(err.Error())
		}
		if aerr := s.Audit.Append(e); aerr != nil && err == nil {
			// The change happened; say the audit write failed.
			return fmt.Errorf("%s done, but writing the audit log failed: %v", *action, aerr)
		}
	}
	return err
}

// auditEntryOf is the ok audit entry of c's action on target (run's
// shape: clipped, the actor's confirmation appended).
func auditEntryOf(c *Caller, action, target, detail string) AuditEntry {
	e := AuditEntry{Actor: clip(c.User), Action: action, Target: clip(target), Result: "ok", Via: clip(c.Via), Client: clip(c.Client)}
	e.Detail = c.Actor().AuditDetail(clipN(detail, maxAuditDetail))
	return e
}

// auditAlso writes a further ok entry inside a run (e.g. an invite's
// "added by hand" entries, audited group.exception besides user.create).
// A failed write is logged; the run's own entry still follows.
func (s *Service) auditAlso(c *Caller, action, target, detail string) {
	if s.Audit == nil {
		return
	}
	if err := s.Audit.Append(auditEntryOf(c, action, target, detail)); err != nil {
		log.Printf("directory: audit %s %s: %v", action, target, err)
	}
}

// regranted records an admin's explicit (re-)add of user to group: its
// grace entry and its expired exceptions in that group (kept while the
// evaluator doesn't manage the group, see pruneSkipped) go, so access is
// restored; reports whether anything went. No store: nothing to do.
// Caller holds s.mu.
func (s *Service) regranted(group, user string, now time.Time) (bool, error) {
	if s.Store == nil {
		return false, nil
	}
	cfg, err := s.loadConfig()
	if err != nil {
		return false, fmt.Errorf("%s added to %s, but directory.yaml could not be read to end its earlier expiry (it may keep denying): %w", user, group, err)
	}
	changed := cfg.clearGrace(group, user)
	if gc := cfg.Groups[group]; gc != nil {
		kept := []Exception{}
		for _, ex := range gc.Exceptions {
			if strings.EqualFold(ex.User, user) && ex.Until != nil && expired(*ex.Until, now) {
				changed = true
				continue
			}
			kept = append(kept, ex)
		}
		gc.Exceptions = kept
	}
	if !changed {
		return false, nil
	}
	if err := s.saveConfig(cfg); err != nil {
		return false, fmt.Errorf("%s added to %s, but its earlier expiry could not be cleared in directory.yaml (it may keep denying): %w", user, group, err)
	}
	return true, nil
}

// GeneratePassword returns a random password (26 base32 chars, 130 bits).
func GeneratePassword() string { return rand.Text() }

// ── users ─────────────────────────────────────────────────

// Onboarding modes.
const (
	OnboardInvite   = "invite"   // one-time link: register a passkey, signed in
	OnboardPassword = "password" // fallback: the admin hands over a password
)

// CreateRequest is POST /api/directory/users.
type CreateRequest struct {
	Username    string            `json:"username"`
	Email       string            `json:"email"`
	DisplayName string            `json:"display_name"`
	Groups      []string          `json:"groups"`
	Reasons     map[string]string `json:"reasons"`
	// Onboarding is "invite" (default) or "password". The password fields
	// apply only to "password".
	Onboarding     string `json:"onboarding"`
	Password       string `json:"password"`          // used if !Generate
	Generate       bool   `json:"generate_password"` // show a random one once
	RequirePasskey bool   `json:"require_passkey"`   // add the registration action
	// Attrs are custom field values written in the same locked run, right
	// after the LLDAP user is created (validated as SetDetails does; a
	// delegate also needs edit_details). Set by ImportApply; not part of
	// the HTTP API.
	Attrs map[string][]string `json:"-"`
}

// Result reports a one-time invite or generated password (shown once) and
// partial failures.
type Result struct {
	Invite   *invite.Invite `json:"invite,omitempty"`
	Password string         `json:"password,omitempty"`
	// ServerInvite: run this on the server to onboard an administrator.
	ServerInvite string   `json:"server_invite,omitempty"`
	Warnings     []string `json:"warnings"`
	Count        int      `json:"count,omitempty"`
}

func (s *Service) invitesAvailable() error {
	if s.Invites == nil {
		return invite.ErrNotConfigured
	}
	return s.Invites.Available()
}

// badInviteNameMsg never quotes the name: it may hold DN-special
// characters that mean something in a log line or an LDAP filter.
const badInviteNameMsg = "This username can't get a setup link. Usernames may use only lowercase letters, digits, '.', '_' and '-'; add the person again with a valid username."

// checkInviteName refuses (400) a setup link for a name outside the Hub's
// username rule (lldap.ValidUsername). LLDAP's own UI and API accept
// names such as a=b or a,b; enroll's protected-group lookup can't match
// them, so its "never a link for an administrator" check would pass by
// default. Defence in depth: enroll refuses them too.
func checkInviteName(username string) error {
	if !lldap.ValidUsername(username) {
		return invalid("%s", badInviteNameMsg)
	}
	return nil
}

// newInvite asks core for a link; caller holds s.mu.
func (s *Service) newInvite(ctx context.Context, username string, o invite.Options) (*invite.Invite, error) {
	if s.reservedName(username) {
		return nil, refuse("%s", reservedMsg(username))
	}
	if err := checkInviteName(username); err != nil {
		return nil, err
	}
	if err := s.invitesAvailable(); err != nil {
		return nil, &Error{Status: http.StatusServiceUnavailable, Msg: err.Error()}
	}
	inv, err := s.Invites.Create(ctx, username, o)
	return inv, inviteErr(username, err)
}

func newResult() *Result { return &Result{Warnings: []string{}} }

// CheckHubPassword is checkHubPassword for the Hub (the Sign-in page
// checks a password before the fresh-auth proof is spent): nil or a 400
// *Error that never quotes it.
func CheckHubPassword(user, pw string) error { return checkHubPassword(user, pw) }

// checkHubPassword is the rule for a password the Hub sets (contract §8.1
// "Passwords": LLDAP's characters, then 12–128 characters, not the
// username, not a common password). The error never quotes it.
func checkHubPassword(user, pw string) error {
	if err := signin.CheckPassword(user, pw); err != nil {
		return invalid("%s", err.Error())
	}
	if !lldap.ValidPassword(pw) {
		return invalid("the password can't hold control characters")
	}
	return nil
}

// recordPassword hands a password the Hub just set to PasswordSet, after
// the mutation ran and released s.mu (never for a change that failed or
// was rolled back); a failure is a warning on res.
func (s *Service) recordPassword(res *Result, user, uuid, actor string) {
	if s.PasswordSet == nil {
		return
	}
	if err := s.PasswordSet(strings.ToLower(user), uuid, actor); err != nil {
		res.Warnings = append(res.Warnings, "the password was set, but recording it for Settings → Sign-in failed (it won't count until it is set again): "+err.Error())
	}
}

// CreateUser creates a user and onboards them: by default with a one-time
// invite link (no password at all), or — fallback — with a password and
// optionally the passkey registration action.
func (s *Service) CreateUser(ctx context.Context, c *Caller, req CreateRequest) (*Result, error) {
	res := newResult()
	req.Username = strings.TrimSpace(req.Username)
	req.Email = strings.TrimSpace(req.Email)
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	if req.Onboarding == "" {
		req.Onboarding = OnboardInvite
	}
	detail := fmt.Sprintf("onboarding=%s email=%s groups=%s", req.Onboarding, req.Email, strings.Join(req.Groups, ","))
	if req.Onboarding == OnboardPassword {
		detail += fmt.Sprintf(" require_passkey=%v generated_password=%v", req.RequirePasskey, req.Generate)
	}
	// Read outside s.mu (the Hub's lock is never taken under it).
	passwordOff := req.Onboarding == OnboardPassword && s.PasswordMethodOn != nil && !s.PasswordMethodOn()
	sshShared := s.SSHSharedAccount != nil && s.SSHSharedAccount(strings.ToLower(req.Username))
	passwordSet, passwordUUID := false, ""
	err := s.run(ctx, c, PermInvite, "user.create", req.Username, &detail, func() error {
		switch {
		case !lldap.ValidUsername(req.Username):
			return invalid("invalid username: use 1-64 lowercase letters, digits, '.', '_' or '-', starting with a letter or digit")
		case s.reservedName(req.Username):
			return invalid("%s", reservedMsg(req.Username))
		case sshShared:
			return refuse("%s is a shared SSH account name; pick another username", req.Username)
		case !lldap.ValidEmail(req.Email):
			return invalid("invalid email address")
		case !lldap.ValidDisplayName(req.DisplayName):
			return invalid("display name: at most 128 printable characters")
		}
		if !c.Admin {
			// Delegates onboard by invite only, into no group: group
			// membership is admins only (rule groups do the rest).
			if len(req.Groups) > 0 {
				return invalid("groups can only be set by an administrator")
			}
			if req.Onboarding != OnboardInvite {
				return forbidden("not allowed: delegates onboard with an invite link (password onboarding: admins only)")
			}
		}
		pw := ""
		switch req.Onboarding {
		case OnboardInvite: // availability checked below, once the groups are known
		case OnboardPassword:
			if passwordOff {
				return refuse("password sign-in is switched off (Settings → Sign-in): onboard with an invite link, or switch the password method on first")
			}
			pw = req.Password
			if req.Generate {
				pw = GeneratePassword()
			} else if err := checkHubPassword(req.Username, pw); err != nil {
				return err
			}
		default:
			return invalid("onboarding must be %q or %q", OnboardInvite, OnboardPassword)
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		if _, ok := sn.users[req.Username]; ok {
			return refuse("user %q already exists", req.Username)
		}
		if other := emailTaken(sn, req.Email, ""); other != "" {
			return refuse("email %s is already used by %s", req.Email, other)
		}
		var cfg *Config
		if s.Store != nil {
			if cfg, err = s.Store.Load(); err != nil {
				if !c.Admin {
					return &Error{Status: http.StatusServiceUnavailable, Msg: "directory.yaml: " + err.Error()}
				}
				res.Warnings = append(res.Warnings, "directory.yaml couldn't be read ("+err.Error()+"): a tombstone for this name, if any, is kept")
				cfg = nil
			}
		}
		// Validated before anything is written.
		var attrs map[string][]string
		if len(req.Attrs) > 0 {
			if attrs, err = s.createAttrs(c, cfg, sn, req.Attrs); err != nil {
				return err
			}
		}
		if c.Admin && cfg != nil {
			// Leftovers of an earlier account with this name (deleted here
			// or outside the Hub) don't carry over.
			if purged := purgeUser(cfg, req.Username); len(purged) > 0 {
				if err := s.Store.Save(cfg); err != nil {
					return &Error{Status: http.StatusServiceUnavailable, Msg: "directory.yaml: " + err.Error()}
				}
				res.Warnings = append(res.Warnings, fmt.Sprintf("purged leftovers naming %s from an earlier account: %s", req.Username, strings.Join(purged, ", ")))
				detail += " purged=" + strings.Join(purged, ",")
			}
		}
		if !c.Admin {
			if cfg == nil {
				return forbidden("not allowed: directory.yaml not configured")
			}
			if _, ok := cfg.Deleted[req.Username]; ok {
				return refuse("%s was deleted; an admin must re-create it", req.Username)
			}
			if g := namedInGroups(cfg, req.Username); g != "" {
				return refuse("%s is still named in the exceptions or expiries of %s; an admin must re-create it", req.Username, g)
			}
			if err := s.checkKeyless(ctx, c, req.Username); err != nil {
				return err
			}
		}
		// Manual groups: added in LLDAP below. Rule groups: nothing if the
		// new person will match the rule, else an "added by hand" entry
		// (reason required), stored in this run; the evaluator adds them.
		var groupIDs []int
		var groupNames, handNames []string
		var handAdds []Exception
		admin := false
		admins := s.adminGroups()
		ruleGroups := map[string]bool{}
		newUser := lldap.User{ID: req.Username, Email: req.Email, DisplayName: req.DisplayName, Attributes: attrs}
		for _, name := range req.Groups {
			g, err := sn.group(name)
			if err != nil {
				return invalid("no such group %q", name)
			}
			admin = admin || admins[name]
			if s.Store != nil && cfg == nil {
				return &Error{Status: http.StatusServiceUnavailable, Msg: "directory.yaml couldn't be read: groups can't be set now (rule groups can't be told apart)"}
			}
			if !s.handAdded(cfg, name) {
				groupIDs = append(groupIDs, g.ID)
				groupNames = append(groupNames, name)
				continue
			}
			ruleGroups[name] = true
			if why := s.addsBlocked(cfg, s.guardingGroups(cfg), name, cfg.Groups[name]); why != "" {
				res.Warnings = append(res.Warnings, req.Username+" won't be added to "+name+" for now: "+why)
			}
			if s.wouldMatch(cfg, sn, newUser, cfg.Groups[name].Rule) {
				detail += " matches=" + name
				continue
			}
			reason := strings.TrimSpace(req.Reasons[name])
			if reason == "" {
				return invalid("a reason is required: %s is rule-based", name)
			}
			if utf8.RuneCountInString(reason) > maxReasonRunes {
				return invalid("the reason for %s must be at most %d characters", name, maxReasonRunes)
			}
			handNames = append(handNames, name)
			handAdds = append(handAdds, Exception{User: req.Username, Reason: reason, By: c.User, Include: true, At: time.Now().UTC()})
			detail += fmt.Sprintf(" added_by_hand=%s reason=%s", name, reason)
		}
		for _, k := range slices.Sorted(maps.Keys(req.Reasons)) {
			if !ruleGroups[k] {
				return invalid("a reason was given for %q, which is not a rule group in groups", k)
			}
		}
		if req.Onboarding == OnboardInvite && !admin {
			if err := s.invitesAvailable(); err != nil {
				return &Error{Status: http.StatusServiceUnavailable, Msg: "can't create invite links (" + err.Error() + "); use the password fallback"}
			}
		}
		if err := s.LLDAP.CreateUser(ctx, req.Username, req.Email, req.DisplayName); err != nil {
			return err
		}
		if len(attrs) > 0 {
			if err := s.LLDAP.SetUserAttributes(ctx, req.Username, toLLDAPAttrs(attrs), nil); err != nil {
				// Don't leave an account without its details behind.
				if derr := s.LLDAP.DeleteUser(ctx, req.Username); derr != nil {
					return fmt.Errorf("setting the details failed (%v) and removing the new user failed too (%v): delete %s in LLDAP", err, derr, req.Username)
				}
				return fmt.Errorf("setting the details failed, user not created: %v", err)
			}
			detail += changeDetail(nil, attrs)
		}
		if cfg != nil {
			changed := false
			if at, ok := cfg.Deleted[req.Username]; ok { // admins only (refused above)
				delete(cfg.Deleted, req.Username)
				changed = true
				res.Warnings = append(res.Warnings, fmt.Sprintf("an earlier %s was deleted on %s; this is a new account", req.Username, at.Format(time.RFC3339)))
			}
			if !c.Admin {
				cfg.CreatedBy[req.Username] = c.User
				changed = true
			}
			if changed {
				if err := s.Store.Save(cfg); err != nil {
					res.Warnings = append(res.Warnings, "saving directory.yaml failed: "+err.Error())
				}
			}
		}
		if pw != "" {
			if err := s.LLDAP.SetPassword(ctx, req.Username, pw); err != nil {
				// Don't leave a half-created account behind.
				if derr := s.LLDAP.DeleteUser(ctx, req.Username); derr != nil {
					return fmt.Errorf("setting the password failed (%v) and removing the new user failed too (%v): delete %s in LLDAP", err, derr, req.Username)
				}
				return fmt.Errorf("setting the password failed, user not created: %v", err)
			}
			passwordSet = true
			// The new account's uuid, for the record (the password is
			// bound to this account, never to a later one of the name).
			if users, err := s.LLDAP.ListUsers(ctx); err == nil {
				for _, lu := range users {
					if strings.EqualFold(lu.ID, req.Username) {
						passwordUUID = lu.UUID
					}
				}
			}
		}
		// The "added by hand" entries: after every step that can still
		// delete the new user (details, password), before the group adds.
		if len(handAdds) > 0 {
			for i, name := range handNames {
				storeInclude(cfg, name, handAdds[i])
			}
			if err := s.saveConfig(cfg); err != nil {
				// As with the details: no account without its entries.
				if derr := s.LLDAP.DeleteUser(ctx, req.Username); derr != nil {
					return fmt.Errorf("storing the \"added by hand\" entries failed (%v) and removing the new user failed too (%v): delete %s in LLDAP", err, derr, req.Username)
				}
				return fmt.Errorf("storing the \"added by hand\" entries failed, user not created: %w", err)
			}
			for i, name := range handNames {
				s.auditAlso(c, "group.exception", name, exceptionDetail(handAdds[i]))
			}
		}
		// Set by someone with edit_details: stored verified (§9.8), once
		// nothing can delete the new user again.
		if cfg != nil && req.Email != "" && s.mayVerify(c, req.Username, sn, cfg) {
			uuid := passwordUUID
			if uuid == "" {
				uuid = s.uuidOf(ctx, req.Username)
			}
			var err error = &Error{Status: http.StatusServiceUnavailable, Msg: "LLDAP gave no account id"}
			if uuid != "" {
				// The run's own cfg: it may be saved again below.
				setVerified(cfg, uuid, req.Email, "admin:"+c.User)
				err = s.saveConfig(cfg)
			}
			if err != nil {
				res.Warnings = append(res.Warnings, "recording the email as verified failed (mark it verified on the person's page): "+err.Error())
			}
		}
		graceCleared := false
		for i, id := range groupIDs {
			if err := s.LLDAP.AddUserToGroup(ctx, req.Username, id); err != nil {
				res.Warnings = append(res.Warnings, fmt.Sprintf("adding to %s failed: %v", groupNames[i], err))
				continue
			}
			// The group's own entry, so its History shows the add
			// (ForGroup matches the target only).
			s.auditAlso(c, "group.add_member", groupNames[i], req.Username+" (account created)")
			if cfg != nil && cfg.clearGrace(groupNames[i], req.Username) {
				graceCleared = true // granted again
			}
		}
		if graceCleared {
			if err := s.Store.Save(cfg); err != nil {
				res.Warnings = append(res.Warnings, fmt.Sprintf("clearing the grace entries of %s in directory.yaml failed (they keep denying for up to %s): %v", req.Username, GracePeriod, err))
			}
		}
		// Import into Keycloak now (LDAP users are otherwise imported on
		// first login) so the invite redemption / required action has a
		// Keycloak user to work on.
		switch {
		case s.KC == nil:
			res.Warnings = append(res.Warnings, "Keycloak admin API not configured: user not pre-imported")
		case req.Onboarding == OnboardPassword && req.RequirePasskey:
			if err := s.KC.RequirePasskey(ctx, req.Username); err != nil {
				res.Warnings = append(res.Warnings, fmt.Sprintf("requiring passkey registration failed (retry with \"Require passkey\"): %v", err))
			}
		default:
			if _, err := s.KC.ImportUser(ctx, req.Username); err != nil {
				res.Warnings = append(res.Warnings, fmt.Sprintf("pre-importing into Keycloak failed (it happens on first use instead): %v", err))
			}
		}
		switch {
		case req.Onboarding == OnboardInvite && admin:
			// Core refuses invites for administrators.
			res.ServerInvite = "./portcullis invite " + req.Username
			res.Warnings = append(res.Warnings, req.Username+" is an administrator: "+recoverMsg(req.Username))
		case req.Onboarding == OnboardInvite:
			inv, err := s.newInvite(ctx, req.Username, invite.Options{})
			if err != nil {
				res.Warnings = append(res.Warnings, fmt.Sprintf("the user was created but the invite failed (use \"Send new invite\"): %v", err))
				var de *Error
				if errors.As(err, &de) && de.Status == http.StatusConflict {
					res.ServerInvite = "./portcullis invite " + req.Username
				}
			} else {
				res.Invite = inv
			}
		}
		if req.Generate {
			res.Password = pw
		}
		return nil
	})
	// Only once the account is committed: a rolled-back create (its
	// user deleted again) or any failure records nothing.
	if err == nil && passwordSet {
		s.recordPassword(res, req.Username, passwordUUID, c.User)
	}
	return res, err
}

// wouldMatch reports whether rule matches u once created: the
// evaluator's own matching over sn with u added (an invite has only its
// username, email and display name — rules read custom fields — plus any
// Attrs the same run writes).
func (s *Service) wouldMatch(cfg *Config, sn *snapshot, u lldap.User, rule *rules.Expr) bool {
	users := make(map[string]lldap.User, len(sn.users)+1)
	for k, v := range sn.users {
		users[k] = v
	}
	id := strings.ToLower(u.ID)
	users[id] = u
	return s.matching(cfg, &snapshot{users: users, groups: sn.groups}, rule)[id]
}

// createAttrs validates a new account's custom field values (CreateUser
// with Attrs): directory.yaml is needed, a delegate also needs
// edit_details (re-checked against sn, as gate does), then checkDetails.
// Returns the non-empty values to set. Caller holds s.mu.
func (s *Service) createAttrs(c *Caller, cfg *Config, sn *snapshot, in map[string][]string) (map[string][]string, error) {
	if s.Store == nil || cfg == nil {
		return nil, &Error{Status: http.StatusServiceUnavailable, Msg: "custom fields not configured or directory.yaml unreadable"}
	}
	if !c.Admin {
		if g, ok := sn.groups[cfg.Permissions[PermEditDetails]]; !c.Perms[PermEditDetails] || !ok || !memberOf(g, c.User) {
			return nil, forbidden("not allowed: setting details on a new account needs %s", PermEditDetails)
		}
	}
	checked, err := checkDetails(c, cfg, sn, in)
	if err != nil {
		return nil, err
	}
	out := map[string][]string{}
	for name, vals := range checked {
		if len(vals) > 0 {
			out[name] = vals
		}
	}
	return out, nil
}

// UpdateUser changes email and/or display name (nil = unchanged).
func (s *Service) UpdateUser(ctx context.Context, c *Caller, username string, email, displayName *string) error {
	detail := ""
	if email != nil {
		*email = strings.TrimSpace(*email)
		detail += "email=" + *email + " "
	}
	if displayName != nil {
		*displayName = strings.TrimSpace(*displayName)
		detail += "display_name=" + *displayName
	}
	return s.run(ctx, c, PermEditDetails, "user.update", username, &detail, func() error {
		if err := s.checkTarget(username); err != nil {
			return err
		}
		if email == nil && displayName == nil {
			return invalid("nothing to change")
		}
		if email != nil && !lldap.ValidEmail(*email) {
			return invalid("invalid email address")
		}
		if displayName != nil && !lldap.ValidDisplayName(*displayName) {
			return invalid("display name: at most 128 printable characters")
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		u, err := sn.user(username)
		if err != nil {
			return err
		}
		if email != nil {
			if other := emailTaken(sn, *email, u.ID); other != "" {
				return refuse("email %s is already used by %s", *email, other)
			}
		}
		if err := s.LLDAP.UpdateUser(ctx, u.ID, email, displayName); err != nil {
			return err
		}
		// Only a change of the email touches its verification (§9.8):
		// saving the same email never verifies it.
		if email != nil && normEmail(*email) != normEmail(u.Email) {
			return s.emailChanged(c, sn, u.ID, u.UUID, *email)
		}
		return nil
	})
}

// DeleteUser deletes a user from LLDAP and Keycloak. confirm must repeat
// the username.
// The audit detail records what happened to the Keycloak copy; a failure
// there is a warning (the user is gone from LLDAP either way) and the copy
// then shows up under the stale Keycloak records.
func (s *Service) DeleteUser(ctx context.Context, c *Caller, username, confirm string) (*Result, error) {
	res := newResult()
	detail := ""
	deleted := "" // set once the LLDAP delete succeeded
	err := s.run(ctx, c, PermRemove, "user.delete", username, &detail, func() error {
		if confirm != username {
			return invalid("type the username to confirm")
		}
		if err := s.checkTarget(username); err != nil {
			return err
		}
		if strings.EqualFold(username, c.User) {
			return refuse("you can't delete yourself")
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		u, err := sn.user(username)
		if err != nil {
			return err
		}
		if err := s.checkNotLastAdmin(sn, u.ID); err != nil {
			return err
		}
		// Tombstone first: if it can't be saved, nothing is deleted. If
		// the LLDAP delete then fails, the tombstone stays (harmless for a
		// name that still exists). Exceptions, expiries and created_by are
		// purged only after the delete succeeded (below).
		if s.Store != nil {
			cfg, err := s.Store.Load()
			if err == nil {
				cfg.Deleted[strings.ToLower(u.ID)] = time.Now().UTC()
				err = s.Store.Save(cfg)
			}
			if err != nil {
				return &Error{Status: http.StatusServiceUnavailable, Msg: "directory.yaml (tombstone): " + err.Error()}
			}
		}
		kcID := ""
		kcErr := ""
		if s.KC == nil {
			detail = "keycloak_copy=unknown (Keycloak admin API not configured)"
		} else {
			id, err := s.KC.ImportUser(ctx, u.ID)
			switch {
			case err == nil:
				kcID = id
			case errors.Is(err, keycloak.ErrUserNotFound):
				detail = "keycloak_copy=none"
			default:
				kcErr = "lookup: " + err.Error()
			}
		}
		if err := s.LLDAP.DeleteUser(ctx, u.ID); err != nil {
			detail = ""
			return err
		}
		deleted = u.ID
		// Each group they were in gets its own entry, so its History
		// shows the removal (ForGroup matches the target only).
		for _, name := range slices.Sorted(maps.Keys(sn.groups)) {
			if memberOf(sn.groups[name], u.ID) {
				s.auditAlso(c, "group.remove_member", name, u.ID+" (account deleted)")
			}
		}
		if kcID != "" {
			if err := s.KC.DeleteUserByID(ctx, kcID); err != nil {
				kcErr = "delete: " + err.Error()
			} else {
				detail = "keycloak_copy=removed"
			}
		}
		if kcErr != "" {
			detail = "keycloak_copy=FAILED " + kcErr
			res.Warnings = append(res.Warnings, fmt.Sprintf("%s was deleted from LLDAP, but removing the Keycloak copy failed (%s); it is listed under \"Stale Keycloak records\" — remove it there", u.ID, kcErr))
		}
		if s.Store != nil {
			cfg, err := s.Store.Load()
			if err == nil {
				if refs := referencesTo(cfg, sn, u.ID); len(refs) > 0 {
					res.Warnings = append(res.Warnings, fmt.Sprintf("%s is still named in: %s — update these", u.ID, strings.Join(refs, ", ")))
				}
				_, verified := cfg.EmailVerified[u.UUID]
				delete(cfg.EmailVerified, u.UUID) // §9.8: the account is gone
				if len(purgeUser(cfg, u.ID)) > 0 || verified {
					err = s.Store.Save(cfg)
				}
			}
			if err != nil {
				detail = strings.TrimSpace(detail + " purge=FAILED")
				res.Warnings = append(res.Warnings, fmt.Sprintf("%s was deleted, but removing them from exceptions, expiries and created_by in directory.yaml failed: %v", u.ID, err))
			}
		}
		return nil
	})
	// Only once the LLDAP delete succeeded, outside s.mu (the Hub takes
	// its own lock: order s.mu → Hub.mu).
	if deleted != "" && s.UserDeleted != nil {
		res.Warnings = append(res.Warnings, s.UserDeleted(ctx, Actor{User: strings.ToLower(c.User), Via: c.Via, Client: c.Client, Confirmation: c.Confirmation}, strings.ToLower(deleted))...)
	}
	return res, err
}

// RemoveStaleKeycloakUser deletes the Keycloak copy of a user that was
// imported from the LDAP federation but no longer exists in LLDAP (see
// Overview.StaleKeycloak). confirm must repeat the username. Refused for
// the protected accounts, for anyone LLDAP still has, and for Keycloak
// users not linked to the LDAP federation. Keycloak's federation is
// READ_ONLY, so this never touches LLDAP.
func (s *Service) RemoveStaleKeycloakUser(ctx context.Context, c *Caller, username, confirm string) error {
	detail := ""
	return s.run(ctx, c, permAdmin, "keycloak.remove_stale", username, &detail, func() error {
		if err := s.checkTarget(username); err != nil {
			return err
		}
		if confirm != username {
			return invalid("type the username to confirm")
		}
		if s.KC == nil {
			return &Error{Status: http.StatusServiceUnavailable, Msg: "Keycloak admin API not configured"}
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		if _, err := sn.user(username); err == nil {
			return refuse("%s exists in LLDAP: not a stale record (delete the user instead)", username)
		}
		st, err := s.KC.ListedUser(ctx, username)
		if err != nil {
			return &Error{Status: http.StatusBadGateway, Msg: err.Error()}
		}
		if st == nil {
			return notFound("Keycloak has no user %q", username)
		}
		detail = "keycloak_id=" + st.ID
		if !st.LDAPFederated {
			return refuse("%s is not linked to the LDAP federation (a Keycloak-local user): manage it in the Keycloak admin console", username)
		}
		return s.KC.DeleteUserByID(ctx, st.ID)
	})
}

// SetPassword sets (or generates) a user's password and ends their
// Keycloak sessions.
// confirm must repeat the username if the target is another lldap_admin
// member.
func (s *Service) SetPassword(ctx context.Context, c *Caller, username, password string, generate bool, confirm string) (*Result, error) {
	res := newResult()
	detail := fmt.Sprintf("generated=%v", generate)
	setFor, setUUID := "", ""
	err := s.run(ctx, c, permAdmin, "user.password", username, &detail, func() error {
		if err := s.checkTarget(username); err != nil {
			return err
		}
		if s.reservedName(username) {
			return refuse("%s", reservedMsg(username))
		}
		if !generate {
			if err := checkHubPassword(username, password); err != nil {
				return err
			}
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		u, err := sn.user(username)
		if err != nil {
			return err
		}
		if err := s.checkAdminTakeover(sn, c.User, u.ID, confirm, &detail); err != nil {
			return err
		}
		if !lldap.ValidUsername(u.ID) {
			return refuse("username %q can't be used in an LDAP DN; change this password in the LLDAP UI", u.ID)
		}
		if err := s.clearCreatedBy(c, u.ID); err != nil {
			return err
		}
		if generate {
			password = GeneratePassword()
		}
		if err := s.LLDAP.SetPassword(ctx, u.ID, password); err != nil {
			return err
		}
		setFor, setUUID = u.ID, u.UUID
		if s.KC != nil {
			if err := s.KC.LogoutUser(ctx, u.ID); err != nil {
				res.Warnings = append(res.Warnings, fmt.Sprintf("signing the user out of Keycloak failed: %v", err))
			}
		}
		if generate {
			res.Password = password
		}
		return nil
	})
	if err == nil && setFor != "" {
		s.recordPassword(res, setFor, setUUID, c.User)
	}
	return res, err
}

// SetOwnPassword sets the caller a's own LLDAP password (contract §5.1
// "Sign-in page", D25: the Hub checked the method switch and the
// fresh-auth proof) and ends their Keycloak sessions; audited
// signin.password "self set". The protected and reserved accounts are
// refused. PasswordSet records it with set_by = the caller.
func (s *Service) SetOwnPassword(ctx context.Context, a Actor, password string) (*Result, error) {
	return s.ownPassword(ctx, a, password, "self set")
}

// RemoveOwnPassword replaces the caller's own LLDAP password with a
// random 32-byte one nobody sees (LLDAP can't clear a password) and ends
// their Keycloak sessions; audited signin.password "self removed". Not
// recorded: the Hub drops its record.
func (s *Service) RemoveOwnPassword(ctx context.Context, a Actor) (*Result, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return nil, &Error{Status: http.StatusInternalServerError, Msg: "generating a password failed"}
	}
	pw := base64.RawURLEncoding.EncodeToString(b[:])
	return s.ownPassword(ctx, a, pw, "self removed")
}

func (s *Service) ownPassword(ctx context.Context, a Actor, password, detail string) (*Result, error) {
	res := newResult()
	c := &Caller{User: strings.ToLower(strings.TrimSpace(a.User)), Via: a.Via, Client: a.Client, Confirmation: a.Confirmation}
	set := detail == "self set"
	setFor, setUUID := "", ""
	err := s.run(ctx, c, permSelf, "signin.password", c.User, &detail, func() error {
		if err := s.checkTarget(c.User); err != nil {
			return err
		}
		if s.reservedName(c.User) {
			return refuse("%s", reservedMsg(c.User))
		}
		if err := checkHubPassword(c.User, password); set && err != nil {
			return err
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		u, err := sn.user(c.User)
		if err != nil {
			return err
		}
		if !lldap.ValidUsername(u.ID) {
			return refuse("username %q can't be used in an LDAP DN; change this password in the LLDAP UI", u.ID)
		}
		if err := s.LLDAP.SetPassword(ctx, u.ID, password); err != nil {
			return err
		}
		if set {
			setFor, setUUID = u.ID, u.UUID
		}
		if s.KC != nil {
			if err := s.KC.LogoutUser(ctx, u.ID); err != nil {
				res.Warnings = append(res.Warnings, fmt.Sprintf("signing the user out of Keycloak failed: %v", err))
			}
		}
		return nil
	})
	if err == nil && setFor != "" {
		s.recordPassword(res, setFor, setUUID, c.User)
	}
	return res, err
}

func (s *Service) kcTarget(ctx context.Context, username string) (string, *snapshot, error) {
	if err := s.checkTarget(username); err != nil {
		return "", nil, err
	}
	if s.KC == nil {
		return "", nil, &Error{Status: http.StatusServiceUnavailable, Msg: "Keycloak admin API not configured"}
	}
	sn, err := s.load(ctx)
	if err != nil {
		return "", nil, err
	}
	u, err := sn.user(username)
	return u.ID, sn, err
}

// RequirePasskey adds the passkey registration action (importing the
// user into Keycloak first if needed).
func (s *Service) RequirePasskey(ctx context.Context, c *Caller, username string) error {
	return s.run(ctx, c, permAdmin, "user.require_passkey", username, nil, func() error {
		id, _, err := s.kcTarget(ctx, username)
		if err != nil {
			return err
		}
		if err := s.clearCreatedBy(c, id); err != nil {
			return err
		}
		return s.KC.RequirePasskey(ctx, id)
	})
}

// ClearActions removes every pending required action.
func (s *Service) ClearActions(ctx context.Context, c *Caller, username string) error {
	return s.run(ctx, c, permAdmin, "user.clear_actions", username, nil, func() error {
		id, _, err := s.kcTarget(ctx, username)
		if err != nil {
			return err
		}
		return s.KC.SetUserRequiredActions(ctx, id, nil)
	})
}

// RemovePasskeys deletes the user's WebAuthn credentials and signs them
// out. With withInvite it then creates a new invite link (the invite
// registers the new passkey); otherwise it adds the passkey registration
// action for the next (password) login. confirm must repeat the username.
func (s *Service) RemovePasskeys(ctx context.Context, c *Caller, username, confirm string, withInvite bool) (*Result, error) {
	res := newResult()
	// Admins, and sign_in_help holders on the people they may help
	// (D32: gate's delegate checks on a fresh snapshot).
	perm := helpPerm(c, permAdmin)
	detail := asHelp(perm, fmt.Sprintf("new_invite=%v", withInvite))
	err := s.run(ctx, c, perm, "user.remove_passkeys", username, &detail, func() error {
		id, sn, err := s.kcTarget(ctx, username)
		if err != nil {
			return err
		}
		// A holder's target is checked again on the snapshot this action
		// uses (review m1: promoted since gate's).
		if !c.Admin && s.isAdministrator(sn, id) {
			return forbidden("not allowed: %s is an administrator (admins only)", id)
		}
		// Always confirmed; flagged in the audit entry for another admin.
		if err := s.checkAdminTakeover(sn, c.User, id, confirm, &detail); err != nil {
			return err
		}
		if confirm != username {
			return invalid("type the username to confirm")
		}
		if withInvite {
			// Check before removing anything: an administrator would be
			// left without passkeys and without an invite.
			if err := s.checkInvitable(sn, id); err != nil {
				return err
			}
			if s.reservedName(id) {
				return refuse("%s", reservedMsg(id))
			}
			if err := checkInviteName(id); err != nil {
				return err
			}
			if err := s.invitesAvailable(); err != nil {
				return &Error{Status: http.StatusServiceUnavailable, Msg: err.Error()}
			}
		}
		if err := s.clearCreatedBy(c, id); err != nil {
			return err
		}
		n, err := s.KC.RemovePasskeys(ctx, id, !withInvite)
		res.Count = n
		if err != nil {
			return err
		}
		if withInvite {
			inv, err := s.newInvite(ctx, id, invite.Options{})
			if err != nil {
				return fmt.Errorf("passkeys removed (%d), but creating the invite failed (use \"Send new invite\"): %w", n, err)
			}
			res.Invite = inv
		}
		return nil
	})
	return res, err
}

// RemoveAuthenticators deletes every authenticator app (otp credential)
// of username and signs them out (contract §9.7), with RemovePasskeys'
// targets and rules: admins, and sign_in_help holders on the people they
// may help (never an administrator); an admin on another admin needs the
// typed name (checkAdminTakeover); confirm must be the username;
// admin and portcullis-hub refused (checkTarget, 409). Audited
// user.remove_authenticators "<n> removed" (+ "; as sign_in_help").
func (s *Service) RemoveAuthenticators(ctx context.Context, c *Caller, username, confirm string) (*Result, error) {
	res := newResult()
	perm := helpPerm(c, permAdmin)
	detail := asHelp(perm, "")
	err := s.run(ctx, c, perm, "user.remove_authenticators", username, &detail, func() error {
		id, sn, err := s.kcTarget(ctx, username)
		if err != nil {
			return err
		}
		// A holder's target is checked again on this snapshot (as
		// RemovePasskeys).
		if !c.Admin && s.isAdministrator(sn, id) {
			return forbidden("not allowed: %s is an administrator (admins only)", id)
		}
		// Another administrator: flagged in the audit, typed name needed.
		takeover := ""
		terr := s.checkAdminTakeover(sn, c.User, id, confirm, &takeover)
		detail = strings.TrimSpace(detail + " " + takeover)
		if terr != nil {
			return terr
		}
		if confirm != username {
			return invalid("type the username to confirm")
		}
		// An admin's credential action ends a delegate's claim on the
		// account (as RemovePasskeys: no re-invite by the creator).
		if err := s.clearCreatedBy(c, id); err != nil {
			return err
		}
		n, err := s.KC.RemoveAuthenticators(ctx, id)
		res.Count = n
		detail = strings.TrimSpace(asHelp(perm, fmt.Sprintf("%d removed", n)) + " " + takeover)
		return err
	})
	return res, err
}

// SendInvite creates a new one-time invite link (earlier unredeemed ones
// stop working, core side). Administrators are refused: core won't invite
// them, they're recovered from the server.
//
// A sign_in_help holder (D32) sends a setup link to anyone they may help
// — the point of a reset — so checkKeyless and created_by don't apply
// to them; core's invite API still refuses protected targets. Audited
// with detail "as sign_in_help".
//
// authenticator asks for a link that also sets up an authenticator app
// (T8): refused with 409 while totp is off (AuthenticatorMethodOn),
// before enroll is asked.
func (s *Service) SendInvite(ctx context.Context, c *Caller, username string, authenticator bool) (*Result, error) {
	res := newResult()
	perm := helpPerm(c, PermInvite)
	// The audit records the link's option (review L1), as RemovePasskeys
	// records new_invite.
	opt := ""
	if authenticator {
		opt = "authenticator=true"
	}
	detail := asHelp(perm, opt)
	err := s.run(ctx, c, perm, "user.invite", username, &detail, func() error {
		if authenticator && (s.AuthenticatorMethodOn == nil || !s.AuthenticatorMethodOn()) {
			return refuse("authenticator apps are off on this server")
		}
		if err := s.checkTarget(username); err != nil {
			return err
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		u, err := sn.user(username)
		if err != nil {
			return err
		}
		if err := s.checkInvitable(sn, u.ID); err != nil {
			return err
		}
		// Before clearCreatedBy changes directory.yaml (newInvite checks
		// again).
		if err := checkInviteName(u.ID); err != nil {
			return err
		}
		if err := s.clearCreatedBy(c, u.ID); err != nil {
			return err
		}
		if !c.Admin && perm != PermSignInHelp {
			// Delegates re-invite only accounts a delegate created that
			// have no credential yet (see checkKeyless).
			cfg := &Config{}
			if s.Store != nil {
				if cfg, err = s.Store.Load(); err != nil {
					return &Error{Status: http.StatusServiceUnavailable, Msg: "directory.yaml: " + err.Error()}
				}
			}
			if cfg.CreatedBy[strings.ToLower(u.ID)] == "" {
				return forbidden("not allowed: only an admin can re-invite %s", u.ID)
			}
			if err := s.checkKeyless(ctx, c, u.ID); err != nil {
				return err
			}
		}
		inv, err := s.newInvite(ctx, u.ID, invite.Options{Authenticator: authenticator})
		res.Invite = inv
		return err
	})
	return res, err
}

// ── groups ────────────────────────────────────────────────

// purgeGroup drops everything directory.yaml says about group (its rule,
// exceptions and expiries, its grace entries and every permission granted
// to it), so a group created later with that name inherits nothing.
// fold: match the name case-insensitively. Returns what went, sorted.
func purgeGroup(cfg *Config, group string, fold bool) []string {
	same := func(n string) bool { return n == group || (fold && strings.EqualFold(n, group)) }
	var out []string
	for name, gc := range cfg.Groups {
		if !same(name) {
			continue
		}
		switch {
		case gc == nil || (gc.Rule == nil && len(gc.Exceptions) == 0 && len(gc.Expiry) == 0 && !gc.AllowAnyField):
			out = append(out, "empty entry of "+name)
		default:
			if gc.AllowAnyField {
				out = append(out, "allow_any_field of "+name)
			}
			if gc.Rule != nil {
				out = append(out, "rule of "+name)
			}
			if len(gc.Exceptions) > 0 {
				out = append(out, fmt.Sprintf("%d exception(s) of %s", len(gc.Exceptions), name))
			}
			if len(gc.Expiry) > 0 {
				out = append(out, fmt.Sprintf("%d expiry(ies) of %s", len(gc.Expiry), name))
			}
		}
		delete(cfg.Groups, name)
	}
	kept := cfg.Grace[:0:0]
	for _, g := range cfg.Grace {
		if same(g.Group) {
			out = append(out, "grace of "+g.User+" in "+g.Group)
		} else {
			kept = append(kept, g)
		}
	}
	cfg.Grace = kept
	for p, g := range cfg.Permissions {
		if g != "" && same(g) {
			delete(cfg.Permissions, p)
			out = append(out, "permission "+p)
		}
	}
	sort.Strings(out)
	return out
}

// logoutAll ends the Keycloak sessions of users (so a removed membership
// stops working at the next token refresh, contract §9.6); failures are
// warnings. Never call it with s.mu held.
func (s *Service) logoutAll(ctx context.Context, users []string, res *Result) {
	if s.KC == nil {
		if len(users) > 0 {
			res.Warnings = append(res.Warnings, "Keycloak admin API not configured: "+strings.Join(users, ", ")+" not signed out (their sessions end on their own)")
		}
		return
	}
	failed := s.logoutUsers(ctx, users) // earlier pending logouts retried too
	for _, u := range users {
		err, ok := failed[u]
		if !ok {
			continue
		}
		res.Warnings = append(res.Warnings, fmt.Sprintf("signing %s out of Keycloak failed (retried at the next evaluation; until then their current sessions keep the old groups): %v", u, err))
	}
}

// CreateGroup creates a group. An admin's new group starts clean: leftovers
// in directory.yaml for that name (a group deleted outside the Hub) are
// purged first and listed in a warning.
func (s *Service) CreateGroup(ctx context.Context, c *Caller, name string) (*Result, error) {
	res := newResult()
	name = strings.TrimSpace(name)
	detail := ""
	err := s.run(ctx, c, permAdmin, "group.create", name, &detail, func() error {
		if !lldap.ValidGroupName(name) {
			return invalid("invalid group name: 1-128 letters, digits, '_', '.' or '-', starting with a letter or digit")
		}
		if strings.HasPrefix(strings.ToLower(name), "lldap_") {
			return invalid("lldap_* names are reserved for LLDAP's built-in groups")
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		for existing := range sn.groups {
			if strings.EqualFold(existing, name) {
				return refuse("group %q already exists", existing)
			}
		}
		if s.Store != nil {
			cfg, err := s.loadConfig()
			if err != nil {
				return err
			}
			if purged := purgeGroup(cfg, name, true); len(purged) > 0 {
				if err := s.saveConfig(cfg); err != nil {
					return err
				}
				detail = "purged=" + strings.Join(purged, ",")
				res.Warnings = append(res.Warnings, fmt.Sprintf("purged leftovers of an earlier group %s from directory.yaml: %s", name, strings.Join(purged, ", ")))
			}
		}
		_, err = s.LLDAP.CreateGroup(ctx, name)
		return err
	})
	return res, err
}

// DeleteGroup deletes a group. confirm must repeat the name. The LLDAP
// delete comes first (a failure changes nothing); then its rule,
// exceptions, expiries, grace entries and permission grants go from
// directory.yaml (a failure there is a warning; CreateGroup purges them
// before the name is used again), and its former members are signed out of
// Keycloak.
func (s *Service) DeleteGroup(ctx context.Context, c *Caller, name, confirm string) (*Result, error) {
	res := newResult()
	detail := ""
	var logout []string
	deletedID := -1
	err := s.run(ctx, c, permAdmin, "group.delete", name, &detail, func() error {
		if confirm != name {
			return invalid("type the group name to confirm")
		}
		if builtinGroups[name] {
			return refuse("%s is a built-in LLDAP group", name)
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		g, err := sn.group(name)
		if err != nil {
			return err
		}
		if err := s.LLDAP.DeleteGroup(ctx, g.ID); err != nil {
			return err
		}
		deletedID = g.ID
		for _, m := range g.Members() {
			if !s.protectedAccount(m) {
				logout = append(logout, m)
			}
		}
		sort.Strings(logout)
		if s.Store != nil {
			cfg, err := s.loadConfig()
			if err == nil {
				if purged := purgeGroup(cfg, name, false); len(purged) > 0 {
					if err = s.saveConfig(cfg); err == nil {
						detail = "purged=" + strings.Join(purged, ",")
					}
				}
			}
			if err != nil {
				detail = "purge=FAILED"
				res.Warnings = append(res.Warnings, fmt.Sprintf("%s was deleted, but removing its rule, exceptions and permissions from directory.yaml failed (they are purged when a group with this name is created again): %v", name, err))
			}
		}
		if len(logout) > 0 {
			detail = strings.TrimSpace(detail + " sign_out=" + strings.Join(logout, ","))
		}
		return nil
	})
	// logout is set only once the LLDAP delete succeeded: sign the former
	// members out even if writing the audit entry failed afterwards.
	s.logoutAll(ctx, logout, res)
	// Only once the LLDAP delete succeeded, outside s.mu (the Hub takes
	// its own lock: order s.mu → Hub.mu).
	if deletedID >= 0 && s.GroupDeleted != nil {
		res.Warnings = append(res.Warnings, s.GroupDeleted(ctx, Actor{User: strings.ToLower(c.User), Via: c.Via, Client: c.Client, Confirmation: c.Confirmation}, name, deletedID)...)
	}
	if err != nil {
		return res, err
	}
	return res, nil
}

// MemberAdd is one add (POST /api/directory/groups/{g}/members). Reason
// is required on a rule group and ignored on a manual one; Until, if
// set, is when the membership (manual) or the "added by hand" entry
// (rule group) ends.
type MemberAdd struct {
	Username string
	Reason   string
	Until    *time.Time
}

// handAdded reports whether group is a rule group an add goes to as an
// include exception (cfg nil: no store, every group is manual).
func (s *Service) handAdded(cfg *Config, group string) bool {
	return cfg != nil && ruleBased(cfg, group) && s.ruleGroupAllowed(group, s.adminGroups())
}

// AddMember adds m.Username to group. On a rule group it stores an
// "added by hand" entry instead (AddException's include, audited as
// group.exception), whether or not they already match: m.Reason is
// required. On a manual group it adds the membership and, with m.Until,
// its expiry (SetMemberExpiry's rules), in the same run. Admins only.
func (s *Service) AddMember(ctx context.Context, c *Caller, group string, m MemberAdd) error {
	username := strings.TrimSpace(m.Username)
	action := "group.add_member"
	detail := username
	if m.Until != nil {
		detail = fmt.Sprintf("user=%s until=%s", username, formatUntil(m.Until))
	}
	return s.runAs(ctx, c, permAdmin, &action, group, &detail, func() error {
		var cfg *Config
		if s.Store != nil {
			var err error
			if cfg, err = s.loadConfig(); err != nil {
				return err
			}
		}
		if s.handAdded(cfg, group) {
			action = "group.exception"
			e := Exception{User: username, Reason: m.Reason, Include: true, Until: m.Until}
			detail = exceptionDetail(e)
			if strings.TrimSpace(m.Reason) == "" {
				return invalid("a reason is required: %s is rule-based", group)
			}
			return s.addException(ctx, c, group, e, &detail)
		}
		if err := s.checkTarget(username); err != nil {
			return err
		}
		if m.Until != nil {
			if err := checkExpiry(group, m.Until); err != nil {
				return err
			}
			if s.Store == nil {
				return errNoStore()
			}
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		g, err := sn.group(group)
		if err != nil {
			return err
		}
		u, err := sn.user(username)
		if err != nil {
			return err
		}
		if m.Until != nil {
			detail = fmt.Sprintf("user=%s until=%s", u.ID, formatUntil(m.Until))
		} else {
			detail = u.ID
		}
		added := false
		if memberOf(g, u.ID) {
			// Re-adding a member whose temporary access expired (in a group
			// the evaluator doesn't manage) confirms the membership.
			changed, err := s.regranted(group, u.ID, time.Now())
			if err != nil {
				return err
			}
			if !changed {
				return refuse("%s is already a member of %s", u.ID, group)
			}
		} else {
			if err := s.LLDAP.AddUserToGroup(ctx, u.ID, g.ID); err != nil {
				return err
			}
			added = true
			if _, err := s.regranted(group, u.ID, time.Now()); err != nil {
				return err
			}
		}
		if m.Until == nil {
			return nil
		}
		var scratch string
		if err := s.setMemberExpiry(ctx, group, u.ID, m.Until, &scratch); err != nil {
			if !added {
				return err
			}
			// Don't leave a membership without the end it was given.
			if rerr := s.LLDAP.RemoveUserFromGroup(ctx, u.ID, g.ID); rerr != nil {
				return fmt.Errorf("%s was added to %s but setting the end failed (%v) and removing them failed too (%v): remove them by hand", u.ID, group, err, rerr)
			}
			return fmt.Errorf("setting the end failed, %s not added to %s: %w", u.ID, group, err)
		}
		return nil
	})
}

// RemoveMember removes username from group, drops their expiry there and
// their grace entry (a later re-add starts clean), and signs them out of
// Keycloak so the removal takes effect at the next token refresh.
func (s *Service) RemoveMember(ctx context.Context, c *Caller, group, username string) (*Result, error) {
	res := newResult()
	username = strings.TrimSpace(username)
	action := "group.remove_member"
	detail := username
	var removed, handRemoved string
	err := s.runAs(ctx, c, permAdmin, &action, group, &detail, func() error {
		if err := s.checkTarget(username); err != nil {
			return err
		}
		var cfg *Config
		if s.Store != nil {
			var err error
			if cfg, err = s.loadConfig(); err != nil {
				return err
			}
		}
		if s.handAdded(cfg, group) {
			// Contract §9.7: on a rule group this removes the person's
			// "added by hand" entry (RemoveException's audit); the
			// evaluator (Settle) takes them out and signs them out.
			edetail := "remove user=" + username
			found, err := s.removeEntry(cfg, group, username, func(ex Exception) bool { return ex.Include }, &edetail)
			if err != nil || found {
				action, detail = "group.exception", edetail
				if err == nil {
					handRemoved = strings.ToLower(username)
				}
				return err
			}
		}
		sn, err := s.load(ctx)
		if err != nil {
			return err
		}
		g, err := sn.group(group)
		if err != nil {
			return err
		}
		u, err := sn.user(username)
		if err != nil {
			return err
		}
		if s.handAdded(cfg, group) {
			ge := s.evalGroup(cfg.Groups[group], ruleDirectory(cfg, sn), sn, time.Now())
			if ge.matched[strings.ToLower(u.ID)] && !ge.exclude[strings.ToLower(u.ID)] {
				return refuse("%s matches the rule of %s: keep them out instead", u.ID, group)
			}
		}
		if !memberOf(g, u.ID) {
			return notFound("%s is not a member of %s", u.ID, group)
		}
		if group == lldap.AdminGroup {
			if strings.EqualFold(u.ID, c.User) {
				return refuse("you can't remove yourself from %s", lldap.AdminGroup)
			}
			if err := s.checkNotLastAdmin(sn, u.ID); err != nil {
				return err
			}
		}
		if err := s.LLDAP.RemoveUserFromGroup(ctx, u.ID, g.ID); err != nil {
			return err
		}
		removed = u.ID
		if s.Store != nil {
			cfg, err := s.loadConfig()
			if err == nil {
				changed := cfg.clearGrace(group, u.ID)
				if gc := cfg.Groups[group]; gc != nil {
					for k := range gc.Expiry {
						if strings.EqualFold(k, u.ID) {
							delete(gc.Expiry, k)
							changed = true
						}
					}
					tidy(cfg, group)
				}
				if changed {
					if err = s.saveConfig(cfg); err == nil {
						detail += " expiry_dropped=true"
					}
				}
			}
			if err != nil {
				res.Warnings = append(res.Warnings, fmt.Sprintf("%s was removed from %s, but dropping their expiry there in directory.yaml failed (a re-add may inherit it): %v", u.ID, group, err))
			}
		}
		return nil
	})
	// removed is set only once the LLDAP removal succeeded: sign them out
	// even if writing the audit entry failed afterwards.
	if removed != "" {
		s.logoutAll(ctx, []string{removed}, res)
	}
	if s.MemberRemoved != nil {
		if removed != "" {
			s.MemberRemoved(group, strings.ToLower(removed), callerName(c))
		} else if handRemoved != "" && err == nil {
			s.MemberRemoved(group, handRemoved, callerName(c))
		}
	}
	if err != nil {
		return res, err
	}
	return res, nil
}

// callerName is c's lowercase username ("" without one).
func callerName(c *Caller) string {
	if c == nil {
		return ""
	}
	return strings.ToLower(c.User)
}

// SSHGroups are the groups SSH access uses (Service.SSHGroups).
type SSHGroups struct {
	// Granting: every group used by a grant.
	Granting []string
	// Privileged: the groups of privileged grants.
	Privileged []string
}
