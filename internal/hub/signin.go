package hub

// Settings → Sign-in (contract §8.1, plan D1–D3, D11, D12): the methods,
// the templates, the default and the core pages' picks, with the "in use"
// and "method needed" refusals. Writers plan on a copy of state.SignIn under
// the read lock, plan again under the write lock (the result must be the
// same: instance picks change outside signInMu), save once (a failed save
// is undone in memory), write the policy file and audit after mu.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"reflect"
	"slices"
	"strings"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/fidomds"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/signin"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Blocked is a person who can't meet a template, and why: "no method yet"
// or "<Short> + <Short> only" (blockedFor).
type Blocked struct {
	User string `json:"user"`
	Why  string `json:"why"`
}

// UseRef is one use of a template: the default, a core page or an
// instance's own pick.
type UseRef struct {
	Kind string `json:"kind"` // UseDefault | UseCore | UseInstance
	ID   string `json:"id"`
	Name string `json:"name"`
}

// UseRef kinds.
const (
	UseDefault  = "default"
	UseCore     = "core"
	UseInstance = "instance"
)

// SignInMethodView is one method row of Settings → Sign-in.
type SignInMethodView struct {
	ID        signin.Method `json:"id"`
	Label     string        `json:"label"`
	Tenths    int           `json:"tenths"`
	On        bool          `json:"on"`
	Available bool          `json:"available"`
	// People: how many of the directory's people have it set up
	// (methodPeopleLocked); -1 while unknown.
	People int `json:"people"`
	// OffBlocked: why switching it off would be refused ("" = it can
	// be): a hint for the page; the switch runs the full checks.
	OffBlocked string `json:"off_blocked,omitempty"`
	// OffBlockedCode: OffBlocked's reason, set with it: last_admin_method
	// | needed_by_template.
	OffBlockedCode string `json:"off_blocked_code,omitempty"`
}

// SignInTemplateView is one template of Settings → Sign-in. Sentence and
// Score describe the rule as the switches leave it; Problem says why it
// can't be met ("" when it can).
type SignInTemplateView struct {
	ID       string       `json:"id"`
	Name     string       `json:"name"`
	Rule     signin.Node  `json:"rule"`
	Sentence string       `json:"sentence"`
	Score    signin.Score `json:"score"`
	Problem  string       `json:"problem,omitempty"`
	Enabled  bool         `json:"enabled"`
	BuiltIn  bool         `json:"built_in"`
	UsedBy   []UseRef     `json:"used_by"`
}

// SignInView is Settings → Sign-in (GET /api/signin).
type SignInView struct {
	Methods []SignInMethodView `json:"methods"`
	// PeopleTotal is how many people the directory has (the People
	// page's; a method's People is out of it); -1 while the inventory or
	// the directory couldn't be read (methodPeopleLocked).
	PeopleTotal int                  `json:"people_total"`
	Templates   []SignInTemplateView `json:"templates"`
	Default     string               `json:"default"`
	Core        map[string]string    `json:"core"`
	AddStronger bool                 `json:"add_stronger"`
	// MDS is the FIDO list's status; MDSWarning is set while it is stale
	// or unavailable (mdsWarning).
	MDS        fidomds.Status `json:"mds"`
	MDSWarning string         `json:"mds_warning,omitempty"`
	// CoreWarnings (T17): core page key (hub / people) → a warning shown
	// next to its pick; a key is set only when the pick has a way in made
	// only of password and totp.
	CoreWarnings map[string]string `json:"core_warnings"`
	// The limits view's keys (limits, ceiling_days, effective, warning;
	// contract §8.1 "Limits").
	LimitsView
}

// TemplateInput is a template save or preview: its name and source rule.
type TemplateInput struct {
	Name string      `json:"name"`
	Rule signin.Node `json:"rule"`
}

// SignInChange is a committed sign-in change: the new view, the enabled
// instances whose TLS option moved (tierChangesLocked: their override is
// rendered again and they restart) and warnings.
type SignInChange struct {
	View     *SignInView `json:"view"`
	Restarts []string    `json:"restarts"`
	Warnings []string    `json:"warnings"`
}

// TemplatePreview is a template draft's sentence, score and who it would
// affect (the people of the apps and core pages using it who can't meet
// the draft, signin_people.go); nothing is stored.
type TemplatePreview struct {
	Sentence string        `json:"sentence"`
	Score    signin.Score  `json:"score"`
	Affected []AffectedApp `json:"affected"`
	Problem  string        `json:"problem,omitempty"`
	// PeopleUnknown says why Affected couldn't be worked out ("" = it
	// was).
	PeopleUnknown string `json:"people_unknown,omitempty"`
	// Unusable are the parts of the draft the switches make unmeetable
	// (signin.Unusable: the editor greys them out); Groups every group's
	// score, top group first, depth first (the editor's per-group
	// scores; a group that can't be met scores 0).
	Unusable []signin.Path `json:"unusable"`
	Groups   []GroupScore  `json:"groups"`
	// CodeOnly (T2, P5): the group the editor marks when the draft has a
	// way in made of an authenticator code alone ([] = none).
	CodeOnly []signin.Path `json:"code_only"`
}

// GroupScore is the score of the draft's group at Path (signin.Path:
// item indexes from the top group; [] is the top group).
type GroupScore struct {
	Path   signin.Path `json:"path"`
	Tenths int         `json:"tenths"`
}

// groupScores scores every group of a valid source rule n under on.
func groupScores(n signin.Node, on map[signin.Method]bool) []GroupScore {
	out := []GroupScore{}
	var walk func(n signin.Node, at signin.Path)
	walk = func(n signin.Node, at signin.Path) {
		if n.Op == "" {
			return
		}
		out = append(out, GroupScore{Path: slices.Clone(at), Tenths: signin.ScoreOf(n, on).Tenths})
		for i, it := range n.Items {
			walk(it, append(slices.Clone(at), i))
		}
	}
	walk(n, signin.Path{})
	return out
}

// AffectedApp is an app (Kind UseInstance, Instance its id) or a core
// page (Kind UseCore, Instance its key) whose people can't all meet a
// template.
type AffectedApp struct {
	Kind     string    `json:"kind"`
	Instance string    `json:"instance"`
	Name     string    `json:"name"`
	Blocked  []Blocked `json:"blocked"`
}

// coreSignInLabels name the core pages (state.CoreSignInKeys).
var coreSignInLabels = map[string]string{
	"portal": "Portal", "hub": "Hub", "people": "People", "directory": "Directory",
	"metrics": "Metrics", "traefik": "Traefik",
}

// ── reads ────────────────────────────────────────────────

// SignInView is Settings → Sign-in.
func (h *Hub) SignInView(ctx context.Context) (*SignInView, error) {
	// The people counts: the cached inventory (read once if there is
	// none yet); unknown stays -1.
	_, _ = h.inventoryBase(ctx, false)
	h.mu.RLock()
	v := h.signInViewLocked()
	h.mu.RUnlock()
	h.addOffHints(ctx, v)
	return v, nil
}

// compiledLocked is template id's compiled rule while it is enabled and
// can be met with the switched-on methods; every writer of a published
// rule goes through it (fail closed: anything else is no rule).
func (h *Hub) compiledLocked(id string) (signin.Node, bool) {
	return compiledIn(h.st.SignIn, id)
}

// compiledIn is compiledLocked under sign-in section si.
func compiledIn(si state.SignIn, id string) (signin.Node, bool) {
	t, ok := si.Templates[id]
	if !ok || !t.Enabled {
		return signin.Node{}, false
	}
	c, err := signin.Compile(t.Rule, si.MethodsOn())
	if err != nil {
		return signin.Node{}, false
	}
	return c, true
}

// templateForInstanceLocked is instance t's template: its own pick, else
// the default.
func (h *Hub) templateForInstanceLocked(t *templates.Template) string {
	if pick := h.st.Instances[t.ID].SignInTemplate; pick != "" {
		return pick
	}
	return h.st.SignIn.Default
}

func (h *Hub) signInViewLocked() *SignInView {
	si := h.st.SignIn
	on := si.MethodsOn()
	people, total := h.methodPeopleLocked()
	v := &SignInView{Default: si.Default, Core: maps.Clone(si.Core), AddStronger: si.AddStronger, MDS: h.mdsStatus(), PeopleTotal: total, LimitsView: h.limitsViewLocked()}
	v.MDSWarning = h.mdsWarning(v.MDS)
	v.CoreWarnings = map[string]string{}
	for _, k := range h.weakCoreKeysLocked() {
		v.CoreWarnings[k] = coreCodeWarning
	}
	for _, m := range signin.Methods {
		info, _ := signin.InfoOf(m)
		v.Methods = append(v.Methods, SignInMethodView{ID: m, Label: info.Label, Tenths: info.Tenths, On: on[m], Available: info.Available, People: people[m]})
	}
	for _, id := range templateOrder(si) {
		t := si.Templates[id]
		sentence, score, problem := describeRule(t.Rule, on)
		v.Templates = append(v.Templates, SignInTemplateView{ID: id, Name: t.Name, Rule: t.Rule, Sentence: sentence, Score: score, Problem: problem,
			Enabled: t.Enabled, BuiltIn: t.BuiltIn, UsedBy: h.usesLocked(si, id)})
	}
	return v
}

// coreWarnedKeys are the core pages CoreWarnings checks (the ones an
// admin opens: the Hub and People).
var coreWarnedKeys = []string{"hub", "people"}

// weakCoreKeysLocked lists the core pages whose pick has a way in made
// only of password and totp (CoreWarnings' keys; Settings attention
// counts them). Caller holds mu (read).
func (h *Hub) weakCoreKeysLocked() []string {
	var out []string
	for _, k := range coreWarnedKeys {
		if _, rule, why := h.governingLocked(govCore(k)); why == "" && phishableOnly(rule) {
			out = append(out, k)
		}
	}
	return out
}

// coreCodeWarning is CoreWarnings' text (contract §8.1).
const coreCodeWarning = "The Hub can be opened with a password and a code: both can be phished"

// phishableOnly reports whether compiled rule c has an alternative made
// only of password and totp (and at least the code: a password alone is
// the password warning's business).
func phishableOnly(c signin.Node) bool {
	alts, err := signin.Alternatives(c)
	if err != nil {
		return false
	}
	for _, a := range alts {
		if slices.Contains(a, signin.TOTP) && !slices.ContainsFunc(a, func(m signin.Method) bool { return m != signin.TOTP && m != signin.Password }) {
			return true
		}
	}
	return false
}

// describeRule is a source rule's sentence and score with the switches
// as they are, and why it can't be met ("" when it can).
func describeRule(rule signin.Node, on map[signin.Method]bool) (string, signin.Score, string) {
	u, err := signin.Usable(rule, on)
	switch {
	case errors.Is(err, signin.ErrUnmeetable):
		return signin.Sentence(rule), signin.ScoreOf(rule, on), "it can't be met with the sign-in methods that are switched on"
	case err != nil:
		return signin.Sentence(rule), signin.ScoreOf(rule, on), "the rule isn't valid: " + err.Error()
	}
	return signin.Sentence(u), signin.ScoreOf(rule, on), ""
}

// templateOrder lists the templates: the built-ins in their order, then
// the admins' own by id.
func templateOrder(si state.SignIn) []string {
	var out []string
	for _, b := range signin.Builtins() {
		if _, ok := si.Templates[b.ID]; ok {
			out = append(out, b.ID)
		}
	}
	for _, id := range slices.Sorted(maps.Keys(si.Templates)) {
		if !si.Templates[id].BuiltIn {
			out = append(out, id)
		}
	}
	return out
}

// usesLocked lists what uses template id under si: the default, core pages
// that pick it, and every instance (enabled or not) whose own pick it is —
// or whose pre-restore pick it is while a restore runs.
func (h *Hub) usesLocked(si state.SignIn, id string) []UseRef {
	out := []UseRef{}
	if si.Default == id {
		out = append(out, UseRef{Kind: UseDefault, ID: "default", Name: "the default"})
	}
	for _, k := range state.CoreSignInKeys {
		if si.Core[k] == id {
			out = append(out, UseRef{Kind: UseCore, ID: k, Name: coreSignInLabels[k]})
		}
	}
	for _, iid := range slices.Sorted(maps.Keys(h.st.Instances)) {
		e := h.st.Instances[iid]
		// A restoring instance's pre-restore pick too: its rollback puts
		// it back.
		if e.SignInTemplate != id && !(e.State == state.InstanceRestoring && e.PreRestorePick == id) {
			continue
		}
		name := iid
		if t := h.findLocked(iid); t != nil {
			name = instanceName(t)
		}
		out = append(out, UseRef{Kind: UseInstance, ID: iid, Name: name})
	}
	return out
}

func useNames(uses []UseRef) string {
	names := make([]string, len(uses))
	for i, u := range uses {
		names[i] = u.Name
	}
	return strings.Join(names, ", ")
}

// ── writers ──────────────────────────────────────────────

// signInPlan is a planned change: the next sign-in section and the audit
// detail; changed false = nothing to do (no save, no audit).
type signInPlan struct {
	next    state.SignIn
	detail  string
	changed bool
}

// changeSignIn runs a sign-in writer (see the file comment). plan reads
// h.st under mu (either lock) and never changes it; attempt is the audit
// detail of a refusal.
func (h *Hub) changeSignIn(actor directory.Actor, action, target, attempt string, plan func() (signInPlan, error)) (ch *SignInChange, err error) {
	detail := ""
	defer func() {
		if err != nil {
			h.auditSignIn(actor, action, target, attempt, err)
		} else if detail != "" {
			h.auditSignIn(actor, action, target, detail, nil)
		}
	}()
	if actor.User == "" {
		return nil, statusErr(http.StatusUnauthorized, "changing the sign-in settings needs a signed-in admin")
	}
	h.signInMu.Lock()
	defer h.signInMu.Unlock()
	h.mu.RLock()
	p, err := plan()
	if err == nil && !p.changed {
		v := h.signInViewLocked()
		h.mu.RUnlock()
		h.addOffHints(context.Background(), v)
		return &SignInChange{View: v, Restarts: []string{}, Warnings: []string{}}, nil
	}
	var aiOff map[string][]string
	var cur state.SignIn
	if err == nil {
		aiOff = h.signInAIOffLocked(p.next)
		cur = h.st.SignIn.Clone()
	}
	h.mu.RUnlock()
	if err != nil {
		return nil, err
	}
	// The lockout guard (D17), outside mu, before anything changes: a
	// refusal leaves AI support as it is and commits nothing.
	lockWarn, err := h.lockoutCheck(context.Background(), cur, p.next)
	if err != nil {
		return nil, err
	}
	// AI support goes off first where the change makes an instance's
	// template certificate-only (contract §8.1, G43; audited ai.disable):
	// a switch-off that fails refuses the change, nothing saved.
	warnings := lockoutWarnings(lockWarn)
	if warnings == nil {
		warnings = []string{}
	}
	for _, id := range slices.Sorted(maps.Keys(aiOff)) {
		if err := h.switchAIOff(context.Background(), id, aiOff[id], actor, aiCertOffDetail); err != nil {
			var oe *OpError
			if !errors.As(err, &oe) {
				return nil, fmt.Errorf("the sign-in settings were not changed: switching AI support off on %s first failed: %w", id, err)
			}
			// Off in state and in the gate already; the rest is recorded.
			warnings = append(warnings, fmt.Sprintf("%s: switching AI support off: %s", id, h.redactUnitError(id, err)))
		}
		warnings = append(warnings, aiOffWarning(id, aiOff[id]))
	}
	if h.signInBetweenPlans != nil {
		h.signInBetweenPlans()
	}
	h.mu.Lock()
	again, err := plan()
	if err != nil {
		h.mu.Unlock()
		return nil, err
	}
	// Password records change outside signInMu (RecordPassword), and so
	// does the impersonation switch: the commit keeps the current ones,
	// whatever the plan copied.
	p.next.Passwords = maps.Clone(h.st.SignIn.Passwords)
	if p.next.Passwords == nil {
		p.next.Passwords = map[string]state.PasswordRecord{}
	}
	again.next.Passwords = p.next.Passwords
	// The impersonation switch too (SetImpersonationAllowed, F3).
	p.next.ImpersonationOff = h.st.SignIn.ImpersonationOff
	again.next.ImpersonationOff = p.next.ImpersonationOff
	if !reflect.DeepEqual(again, p) {
		h.mu.Unlock()
		return nil, statusErr(http.StatusConflict, "the sign-in settings changed meanwhile: try again")
	}
	// Never commit a certificate-only template with a companion on.
	if on := h.signInAIOffLocked(p.next); len(on) > 0 {
		h.mu.Unlock()
		return nil, statusErr(http.StatusConflict, "AI support was switched on meanwhile for %s, whose sign-in template the change would make certificate-only: try again", strings.Join(slices.Sorted(maps.Keys(on)), ", "))
	}
	prev := h.st.SignIn
	restarts := h.tierChangesLocked(prev, p.next)
	h.st.SignIn = p.next
	if err := h.saveStateLocked(); err != nil {
		h.st.SignIn = prev
		h.mu.Unlock()
		return nil, err
	}
	// The TLS option moved (D18): the override now, the restart through
	// the delivery engine (owed, background).
	for _, id := range restarts {
		if t := h.findLocked(id); t != nil {
			if err := h.generateOverrideLocked(t, h.st.Settings[id]); err != nil {
				log.Printf("signin: %s: override: %v", id, err)
				warnings = append(warnings, fmt.Sprintf("%s: the override couldn't be written: %s", id, h.redactUnitError(id, err)))
			}
		}
	}
	v := h.signInViewLocked()
	h.mu.Unlock()
	detail = p.detail
	h.addOffHints(context.Background(), v)
	ch = &SignInChange{View: v, Restarts: restarts, Warnings: warnings}
	if werr := h.WritePolicy(); werr != nil {
		log.Printf("signin: %s: policy file: %v", action, werr)
		ch.Warnings = append(ch.Warnings, "the policy file couldn't be written: "+werr.Error())
	}
	for _, id := range restarts {
		h.queueDelivery(id, TriggerSave, settings.EffectRestart, 0)
	}
	return ch, nil
}

func onOff(b bool) string {
	if b {
		return "on"
	}
	return "off"
}

// methodNeedersLocked is why switched-on method m can't be switched off
// under cur because enabled templates need it ("" = none does): "no way
// in would be left for <templates>; change them first", and the
// templates' ids. Caller holds mu.
func (h *Hub) methodNeedersLocked(cur state.SignIn, m signin.Method) (string, []string) {
	methods := cur.MethodsOn()
	var needers, ids []string
	for _, id := range templateOrder(cur) {
		t := cur.Templates[id]
		if !t.Enabled || !slices.Contains(signin.Needs(t.Rule, methods), m) {
			continue
		}
		ids = append(ids, id)
		uses := h.usesLocked(cur, id)
		if len(uses) == 0 {
			needers = append(needers, fmt.Sprintf("%q (not in use: disable it)", t.Name))
		} else {
			needers = append(needers, fmt.Sprintf("%q (used by %s)", t.Name, useNames(uses)))
		}
	}
	if len(needers) == 0 {
		return "", nil
	}
	return "no way in would be left for " + strings.Join(needers, ", ") + "; change them first", ids
}

// The off_blocked_code values (SignInMethodView.OffBlockedCode).
const (
	OffBlockedLastAdmin = KindLastAdminMethod  // no administrator could sign in to the Hub without it
	OffBlockedTemplate  = "needed_by_template" // an enabled template needs it (methodNeedersLocked)
)

// templateUseRefs is uses as an in-use refusal's users: core pages as
// core_page, instances as instance. The default isn't a user the
// contract's kinds name: it stays in the text only.
func templateUseRefs(uses []UseRef) []InUseRef {
	var out []InUseRef
	for _, u := range uses {
		switch u.Kind {
		case UseCore:
			out = append(out, InUseRef{Kind: "core_page", ID: u.ID})
		case UseInstance:
			out = append(out, InUseRef{Kind: "instance", ID: u.ID})
		}
	}
	return out
}

// addOffHints fills each switched-on method's OffBlocked in v: the
// templates that need it, else — from the cached inventory and the
// administrators (best effort: unreadable = no hint) — that no
// administrator could sign in to the Hub without it. A hint only: the
// switch itself runs the full checks (SetMethod, lockoutCheck).
func (h *Hub) addOffHints(ctx context.Context, v *SignInView) {
	if v == nil {
		return
	}
	h.mu.RLock()
	cur := h.st.SignIn.Clone()
	for i := range v.Methods {
		if mv := &v.Methods[i]; mv.On {
			if why, _ := h.methodNeedersLocked(cur, mv.ID); why != "" {
				mv.OffBlocked, mv.OffBlockedCode = why, OffBlockedTemplate
			}
		}
	}
	h.mu.RUnlock()
	inv := h.cachedInventory()
	if inv == nil {
		return
	}
	mem, err := h.membership(ctx)
	if err != nil {
		return
	}
	admins := unexpiredMembers(mem, lldap.AdminGroup)
	bRule, bOK := compiledIn(cur, hubTemplateIn(cur))
	if ableAdmins(inv, admins, bRule, bOK, cur.MethodsOn()) == 0 {
		return // already none: the switch warns instead (lockoutCheck)
	}
	for i := range v.Methods {
		mv := &v.Methods[i]
		if !mv.On || mv.OffBlocked != "" {
			continue
		}
		after := cur.Clone()
		after.Methods[string(mv.ID)] = false
		aRule, aOK := compiledIn(after, hubTemplateIn(after))
		if ableAdmins(inv, admins, aRule, aOK, after.MethodsOn()) == 0 {
			mv.OffBlocked = "the administrators sign in to the Hub with it: without it none could; set up another method the Hub's template accepts first"
			mv.OffBlockedCode = OffBlockedLastAdmin
		}
	}
}

// SetMethod switches method m on or off for the whole server: 404 for an
// unknown method and 409 while an
// enabled template needs m (D3; the refusal lists them and their uses).
func (h *Hub) SetMethod(ctx context.Context, m signin.Method, on bool, actor directory.Actor) (*SignInChange, error) {
	// A refusal is audited as the switch it would have made; an unknown
	// method has no state to come from: only the attempted one.
	attempt := onOff(!on) + " -> " + onOff(on)
	if _, ok := signin.InfoOf(m); !ok {
		attempt = onOff(on)
	}
	return h.changeSignIn(actor, "signin.method", clip(string(m), 64), attempt, func() (signInPlan, error) {
		info, ok := signin.InfoOf(m)
		if !ok {
			return signInPlan{}, statusErr(http.StatusNotFound, "unknown sign-in method %q", clip(string(m), 64))
		}
		cur := h.st.SignIn
		if cur.Methods[string(m)] == on {
			return signInPlan{}, nil
		}
		if !on {
			if why, ids := h.methodNeedersLocked(cur, m); why != "" {
				return signInPlan{}, InUse(http.StatusConflict, refsOf("template", ids), "%s can't be switched off: %s", info.Label, why)
			}
		}
		next := cur.Clone()
		next.Methods[string(m)] = on
		return signInPlan{next: next, detail: onOff(!on) + " -> " + onOff(on), changed: true}, nil
	})
}

// checkTemplateName is the template name rule (D12, state.CheckSignInName:
// the one Load applies too).
func checkTemplateName(name string) error {
	if why := state.CheckSignInName(name); why != "" {
		return statusErr(http.StatusBadRequest, "template name: %s (%s)", why, VisibleText(clipRunes(name, 64)))
	}
	return nil
}

func checkTemplateID(id string) error {
	if !state.SignInTemplateIDRe.MatchString(id) {
		return statusErr(http.StatusBadRequest, "template id %q: lowercase letters, digits and -, starting with a letter, at most 32", clip(id, 64))
	}
	return nil
}

func checkTemplateInput(in TemplateInput) error {
	if err := checkTemplateName(in.Name); err != nil {
		return err
	}
	if err := signin.Validate(in.Rule); err != nil {
		return statusErr(http.StatusBadRequest, "rule: %v", err)
	}
	return nil
}

func sameRule(a, b signin.Node) bool {
	x, err1 := json.Marshal(a)
	y, err2 := json.Marshal(b)
	return err1 == nil && err2 == nil && string(x) == string(y)
}

// SaveTemplate creates (create) or updates template id: 400 for a bad id,
// name or rule, 409 for an existing id on create, 404 for an unknown one
// on update, 409 when an enabled template (a new one is enabled) would be
// left with no way in.
func (h *Hub) SaveTemplate(ctx context.Context, id string, in TemplateInput, create bool, actor directory.Actor) (*SignInChange, error) {
	attempt := "update"
	if create {
		attempt = "create"
	}
	return h.changeSignIn(actor, "signin.template", clip(id, 64), attempt, func() (signInPlan, error) {
		if err := checkTemplateID(id); err != nil {
			return signInPlan{}, err
		}
		if err := checkTemplateInput(in); err != nil {
			return signInPlan{}, err
		}
		cur := h.st.SignIn
		old, exists := cur.Templates[id]
		switch {
		case create && exists:
			return signInPlan{}, statusErr(http.StatusConflict, "a template with id %s already exists", id)
		case !create && !exists:
			return signInPlan{}, statusErr(http.StatusNotFound, "no sign-in template %s", id)
		}
		t := old
		if create {
			t = state.SignInTemplate{Enabled: true}
		}
		t.Name, t.Rule = in.Name, state.CloneNode(in.Rule)
		if t.Enabled {
			if _, err := signin.Compile(t.Rule, cur.MethodsOn()); err != nil {
				return signInPlan{}, statusErr(http.StatusConflict, "%q can't be met with the sign-in methods that are switched on (%v): switch on a method it names or change the rule", t.Name, err)
			}
		}
		var parts []string
		if create {
			parts = append(parts, "created: "+signin.Sentence(t.Rule))
		} else {
			if old.Name != t.Name {
				parts = append(parts, fmt.Sprintf("name %q -> %q", old.Name, t.Name))
			}
			if !sameRule(old.Rule, t.Rule) {
				parts = append(parts, fmt.Sprintf("rule %q -> %q", signin.Sentence(old.Rule), signin.Sentence(t.Rule)))
			}
			if len(parts) == 0 {
				return signInPlan{}, nil
			}
		}
		next := cur.Clone()
		next.Templates[id] = t
		return signInPlan{next: next, detail: strings.Join(parts, "; "), changed: true}, nil
	})
}

// SetTemplateEnabled enables or disables template id: 404 unknown; off
// is 409 while it is in use, on is 409 while it can't be met.
func (h *Hub) SetTemplateEnabled(ctx context.Context, id string, on bool, actor directory.Actor) (*SignInChange, error) {
	return h.changeSignIn(actor, "signin.template_enabled", clip(id, 64), onOff(!on)+" -> "+onOff(on), func() (signInPlan, error) {
		cur := h.st.SignIn
		t, ok := cur.Templates[id]
		if !ok {
			return signInPlan{}, statusErr(http.StatusNotFound, "no sign-in template %s", clip(id, 64))
		}
		if t.Enabled == on {
			return signInPlan{}, nil
		}
		if !on {
			if uses := h.usesLocked(cur, id); len(uses) > 0 {
				return signInPlan{}, InUse(http.StatusConflict, templateUseRefs(uses), "%q is in use by %s: pick another template there first", t.Name, useNames(uses))
			}
		} else if _, err := signin.Compile(t.Rule, cur.MethodsOn()); err != nil {
			return signInPlan{}, statusErr(http.StatusConflict, "%q can't be met with the sign-in methods that are switched on (%v): switch on a method it names or change the rule", t.Name, err)
		}
		next := cur.Clone()
		t.Enabled = on
		next.Templates[id] = t
		return signInPlan{next: next, detail: onOff(!on) + " -> " + onOff(on), changed: true}, nil
	})
}

// DeleteTemplate deletes an admin's template: 404 unknown, 409 for a
// built-in or a template in use.
func (h *Hub) DeleteTemplate(ctx context.Context, id string, actor directory.Actor) error {
	_, err := h.changeSignIn(actor, "signin.template_delete", clip(id, 64), "delete", func() (signInPlan, error) {
		cur := h.st.SignIn
		t, ok := cur.Templates[id]
		if !ok {
			return signInPlan{}, statusErr(http.StatusNotFound, "no sign-in template %s", clip(id, 64))
		}
		if t.BuiltIn {
			return signInPlan{}, statusErr(http.StatusConflict, "%q is a built-in template: it can be disabled, not deleted", t.Name)
		}
		if uses := h.usesLocked(cur, id); len(uses) > 0 {
			return signInPlan{}, InUse(http.StatusConflict, templateUseRefs(uses), "%q is in use by %s: pick another template there first", t.Name, useNames(uses))
		}
		next := cur.Clone()
		delete(next.Templates, id)
		return signInPlan{next: next, detail: fmt.Sprintf("deleted %q: %s", t.Name, signin.Sentence(t.Rule)), changed: true}, nil
	})
	return err
}

// pickable refuses a template id that can't be picked: 404
// unknown, 409 disabled.
func pickable(si state.SignIn, id string) error {
	t, ok := si.Templates[id]
	if !ok {
		return statusErr(http.StatusNotFound, "no sign-in template %s", clip(id, 64))
	}
	if !t.Enabled {
		return statusErr(http.StatusConflict, "%q is disabled: enable it first", t.Name)
	}
	return nil
}

// SetDefaultTemplate makes template id the default: 404 unknown, 409
// disabled.
func (h *Hub) SetDefaultTemplate(ctx context.Context, id string, actor directory.Actor) (*SignInChange, error) {
	return h.changeSignIn(actor, "signin.default", "default", "-> "+clip(id, 64), func() (signInPlan, error) {
		cur := h.st.SignIn
		if err := pickable(cur, id); err != nil {
			return signInPlan{}, err
		}
		if cur.Default == id {
			return signInPlan{}, nil
		}
		next := cur.Clone()
		next.Default = id
		return signInPlan{next: next, detail: cur.Default + " -> " + id, changed: true}, nil
	})
}

func coreName(id string) string {
	if id == "" {
		return "default"
	}
	return id
}

// SetCoreTemplate sets core page key's template (id "" = the default): 400
// for an unknown key, 404 unknown template, 409 disabled.
func (h *Hub) SetCoreTemplate(ctx context.Context, key, id string, actor directory.Actor) (*SignInChange, error) {
	return h.changeSignIn(actor, "signin.core", clip(key, 64), "-> "+coreName(clip(id, 64)), func() (signInPlan, error) {
		if !slices.Contains(state.CoreSignInKeys, key) {
			return signInPlan{}, statusErr(http.StatusBadRequest, "%q is not a core page that takes a template (%s)", clip(key, 64), strings.Join(state.CoreSignInKeys, ", "))
		}
		cur := h.st.SignIn
		if id != "" {
			if err := pickable(cur, id); err != nil {
				return signInPlan{}, err
			}
		}
		if cur.Core[key] == id {
			return signInPlan{}, nil
		}
		next := cur.Clone()
		next.Core[key] = id
		return signInPlan{next: next, detail: coreName(cur.Core[key]) + " -> " + coreName(id), changed: true}, nil
	})
}

// SetAddStronger sets the "adding a stronger method" switch.
func (h *Hub) SetAddStronger(on bool, actor directory.Actor) error {
	_, err := h.changeSignIn(actor, "signin.add_stronger", "add_stronger", onOff(!on)+" -> "+onOff(on), func() (signInPlan, error) {
		cur := h.st.SignIn
		if cur.AddStronger == on {
			return signInPlan{}, nil
		}
		next := cur.Clone()
		next.AddStronger = on
		return signInPlan{next: next, detail: onOff(!on) + " -> " + onOff(on), changed: true}, nil
	})
	return err
}

// PreviewTemplate is a draft's sentence and score with the switches as
// they are (id and name optional; checked when given). Nothing is stored.
func (h *Hub) PreviewTemplate(ctx context.Context, id string, in TemplateInput) (*TemplatePreview, error) {
	if id != "" {
		if err := checkTemplateID(id); err != nil {
			return nil, err
		}
	}
	if in.Name != "" {
		if err := checkTemplateName(in.Name); err != nil {
			return nil, err
		}
	}
	// A code-only draft previews (200) with its problem and the group to
	// mark (T2); any other invalid rule is 400.
	codeOnly := []signin.Path{}
	var coe *signin.CodeOnlyError
	if err := signin.Validate(in.Rule); errors.As(err, &coe) {
		codeOnly = append(codeOnly, slices.Clone(coe.At))
	} else if err != nil {
		return nil, statusErr(http.StatusBadRequest, "rule: %v", err)
	}
	// Who it affects: the uses of template id (none for a new one),
	// judged against the draft as the switches compile it.
	var m *directory.Membership
	var inv *Inventory
	why := ""
	if id != "" {
		m, inv, why = h.signInPeople(ctx)
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	si := h.st.SignIn
	on := si.MethodsOn()
	sentence, score, problem := describeRule(in.Rule, on)
	unusable := signin.Unusable(in.Rule, on)
	if unusable == nil {
		unusable = []signin.Path{}
	}
	p := &TemplatePreview{Sentence: sentence, Score: score, Affected: []AffectedApp{}, Problem: problem, Unusable: unusable, Groups: groupScores(in.Rule, on), CodeOnly: codeOnly}
	if len(codeOnly) > 0 {
		// Nobody is judged against a rule that can't be saved.
		p.Problem = coe.Error()
		return p, nil
	}
	if _, exists := si.Templates[id]; id == "" || !exists {
		return p, nil
	}
	if why != "" {
		p.PeopleUnknown = why
		return p, nil
	}
	compiled, err := signin.Compile(in.Rule, on)
	if err != nil {
		compiled = signin.Node{} // no way in: everybody is blocked
	}
	p.Affected = h.affectedLocked(si, id, compiled, m, inv)
	return p, nil
}

// ensureSignIn fills a state's missing sign-in defaults (Init) and saves
// them when anything was missing, or when state.yaml has no sign_in
// section yet (the seeded built-ins are persisted).
func (h *Hub) ensureSignIn() {
	h.mu.Lock()
	defer h.mu.Unlock()
	before := h.st.SignIn.Clone()
	h.st.EnsureSignIn()
	if h.st.SignInMissing() || !reflect.DeepEqual(before, h.st.SignIn) {
		if err := h.saveStateLocked(); err != nil {
			log.Printf("signin: %v", err)
		}
	}
}
