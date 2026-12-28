package hub

// Who has which sign-in method (contract §8.1 "Inventory and warnings",
// plan D13, D16): passkeys from Keycloak (credential type → kind),
// YubiKey and browser certificates from enroll, passwords from the Hub's
// own records.
// A source that fails leaves its methods unknown, and unknown never
// counts: not in the blocked lists, not in the lockout guard. The policy
// file's `people` (page text only) comes from here too.

import (
	"context"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/invite"
	"github.com/portcullis/hub/internal/keycloak"
	"github.com/portcullis/hub/internal/lldap"
	"github.com/portcullis/hub/internal/signin"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// PersonMethods is one person's set-up sign-in methods, canonical order.
// CertsKnown false: their certificates (YubiKey and browser, one source)
// couldn't be read (none counted). Disabled: the account is disabled in
// Keycloak (no method at all).
type PersonMethods struct {
	User       string          `json:"user"`
	Methods    []signin.Method `json:"methods"`
	CertsKnown bool            `json:"certs_known"`
	Disabled   bool            `json:"disabled,omitempty"`
}

// Inventory is everyone's set-up methods as of At (the last good
// Keycloak read). A person absent from People is not known: no method
// counts for them.
type Inventory struct {
	At     time.Time                `json:"at"`
	People map[string]PersonMethods `json:"people"`
}

// SignInSources are where the inventory comes from (SetSignInSources):
// Keycloak's passkeys (keycloak.Client.SignInCredentials) and enroll's
// certificates (invite.Client.Certificates). nil Passkeys: not known at
// all (the lockout guard answers 503); nil Certificates: certificates
// unknown. PasskeyLabel renames one of a person's passkeys
// (keycloak.Client.SetPasskeyLabel: Keycloak's own userLabel, the old
// label back); nil: renaming is unavailable (503).
type SignInSources struct {
	Passkeys     func(ctx context.Context) (map[string][]keycloak.PasskeyCredential, error)
	Certificates func(ctx context.Context) ([]invite.CertRecord, error)
	PasskeyLabel func(ctx context.Context, username, credentialID, label string) (string, error)
	// AuthenticatorLabel renames one of a person's authenticator apps
	// (keycloak.Client.SetAuthenticatorLabel); nil: unavailable (503).
	AuthenticatorLabel func(ctx context.Context, username, credentialID, label string) (string, error)
	// PersonPasskeys reads one person's entry of Passkeys
	// (keycloak.Client.UserSignInCredentials: found false = unknown, nil
	// keys = disabled); nil: a forced re-read is a full one.
	PersonPasskeys func(ctx context.Context, username string) ([]keycloak.PasskeyCredential, bool, error)
}

// SetSignInSources wires the inventory's sources (main: Keycloak and
// enroll). The cached inventory is dropped.
func (h *Hub) SetSignInSources(src SignInSources) {
	c := &h.signInInv
	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()
	c.mu.Lock()
	defer c.mu.Unlock()
	c.src, c.base, c.err, c.tried = src, nil, nil, time.Time{}
	c.gen++
}

// inventoryMinAge: an on-demand refresh runs at most once per 30 s (D16).
const inventoryMinAge = 30 * time.Second

// inventoryTimeout bounds one refresh (both sources).
const inventoryTimeout = 20 * time.Second

// inventoryCache is the last refresh. refreshMu serialises refreshes
// (held across the Keycloak and enroll calls, never with h.mu); mu is a
// leaf lock over the fields, taken under h.mu by peopleMethodsLocked.
type inventoryCache struct {
	refreshMu sync.Mutex
	mu        sync.Mutex
	src       SignInSources
	base      *invBase
	err       error     // the last refresh's error (nil: it worked)
	tried     time.Time // when the last refresh ran (zero: stale, refresh on the next fresh read)
	// gen counts MarkInventoryStale / SetSignInSources calls: a refresh
	// that saw it move while it loaded leaves tried zero (its data may
	// predate the change), so a mark is never lost.
	gen uint64
	// dirty: people Keycloak's events show a method change for since the
	// cached read (markPersonDirty); a fresh read reloads for them at most
	// once per inventoryCoalesce (dirtyLoad: the last such load), so a
	// burst of events is one reload.
	dirty     map[string]bool
	dirtyLoad time.Time
	// evSeen: per person, the newest Keycloak credential event (Keycloak's
	// clock) already acted on: an event marks a person once.
	evSeen map[string]time.Time
	// personMu: one one-person read per person at a time (refreshPerson).
	personMu map[string]*sync.Mutex
	// forcedAt: the last forced full re-read before a refusal (no
	// PersonPasskeys source): at most one per freshRecheckGap overall.
	forcedAt time.Time
	now      func() time.Time
}

// inventoryCoalesce: dirty marks reload the inventory at most once per
// 5 s across everyone.
const inventoryCoalesce = 5 * time.Second

// invBase is a refresh's result without the passwords (those are read
// from state.yaml whenever the inventory is used, so a recorded password
// counts at once).
type invBase struct {
	at         time.Time
	passkeys   map[string][]signin.Method // every enabled user Keycloak listed with readable credentials
	disabled   map[string]bool            // users disabled in Keycloak: no method at all
	certs      map[string][]signin.Method // users → yubikey_cert / browser_cert for their unexpired, unrevoked certificates
	certsKnown bool
	// keys: user → their passkeys as Keycloak listed them (the Sign-in
	// page's rows); records: enroll's certificate records as listed
	// (revoked and expired included), nil while certificates are unknown.
	keys    map[string][]keycloak.PasskeyCredential
	records []invite.CertRecord
	// uuids: lowercase user → LLDAP account uuid at the refresh (nil: the
	// directory couldn't be read — no password counts).
	uuids map[string]string
	// people: the directory's people at the refresh, lowercase — the
	// People page's set (directory.Membership.Users: every LLDAP user but
	// the Hub's service account); nil = the directory couldn't be read.
	// Only the counts (methodPeopleLocked) are limited to them: the
	// inventory itself keeps every account Keycloak lists, so the
	// lockout guard and the blocked lists, which name their people from
	// the directory, judge each with what Keycloak really holds.
	people map[string]bool
	// read: people read on their own since (refreshPerson) → when.
	read map[string]time.Time
}

// readAt is when u's methods were last read: their own read, else the
// refresh.
func (b *invBase) readAt(u string) time.Time {
	if t, ok := b.read[u]; ok && t.After(b.at) {
		return t
	}
	return b.at
}

// setUserKeys records u's (lowercase) Keycloak list in b: nil = disabled.
func setUserKeys(b *invBase, u string, list []keycloak.PasskeyCredential) {
	delete(b.disabled, u)
	delete(b.passkeys, u)
	delete(b.keys, u)
	if list == nil {
		b.disabled[u] = true
		return
	}
	if ownPasswordRefused(u) {
		// admin, portcullis-hub and every portcullis-* name never
		// use an authenticator app (T4): never counted, never listed.
		list = slices.DeleteFunc(slices.Clone(list), func(pk keycloak.PasskeyCredential) bool { return pk.Type == string(signin.TOTP) })
	}
	ms := []signin.Method{}
	for _, pk := range list {
		m := signin.Method(pk.Type)
		if _, ok := signin.InfoOf(m); ok && !slices.Contains(ms, m) {
			ms = append(ms, m)
		}
	}
	b.passkeys[u] = ms
	b.keys[u] = slices.Clone(list)
}

func (c *inventoryCache) clock() time.Time {
	if c.now != nil {
		return c.now()
	}
	return time.Now()
}

// noPasswordAccounts never sign in with a password (the extension's
// password form refuses them, D5/D13): the Hub never counts one.
var noPasswordAccounts = map[string]bool{"admin": true, "portcullis-hub": true}

// errInventoryUnknown: no Keycloak source is wired.
var errInventoryUnknown = errors.New("Keycloak isn't configured")

// SignInInventory is everyone's set-up methods. fresh: refreshed unless
// the last refresh ran less than 30 s ago (its result, or its error, is
// returned then); else the cached inventory — refreshed when there is none
// yet, and while the last refresh failed its error (retried once it is
// 30 s old): stale data is never served as known. An error means Keycloak
// couldn't be read: nothing is known.
func (h *Hub) SignInInventory(ctx context.Context, fresh bool) (*Inventory, error) {
	base, err := h.inventoryBase(ctx, fresh)
	if err != nil {
		return nil, err
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	return composeInventory(base, h.st.SignIn.Passwords), nil
}

// inventoryBase is SignInInventory without the passwords.
func (h *Hub) inventoryBase(ctx context.Context, fresh bool) (*invBase, error) {
	c := &h.signInInv
	if fresh {
		h.refreshDirtyPeople(ctx)
	}
	c.refreshMu.Lock()
	defer c.refreshMu.Unlock()
	now := c.clock()
	c.mu.Lock()
	base, err, tried, src, gen := c.base, c.err, c.tried, c.src, c.gen
	recent := !tried.IsZero() && now.Sub(tried) < inventoryMinAge
	// Dirty marks reload everyone only without a one-person read (with
	// one, refreshDirtyPeople has read them before this).
	dirtyDue := fresh && src.PersonPasskeys == nil && len(c.dirty) > 0 && (c.dirtyLoad.IsZero() || now.Sub(c.dirtyLoad) >= inventoryCoalesce)
	switch {
	case recent && !dirtyDue && err != nil:
		c.mu.Unlock()
		return nil, err
	case recent && !dirtyDue, !fresh && err == nil && base != nil:
		c.mu.Unlock()
		return base, nil
	}
	// This load covers every dirty mark made so far (marks made while it
	// loads stay for the next one).
	dirty := c.dirty
	c.dirty = nil
	if len(dirty) > 0 {
		c.dirtyLoad = now
	}
	c.mu.Unlock()
	base, err = h.loadInventory(ctx, src, now)
	c.mu.Lock()
	c.err = err
	if err == nil {
		carryPersonReads(c.base, base, now.UTC())
		c.base = base
	} else {
		for u := range dirty {
			c.markDirtyLocked(u)
		}
	}
	if c.gen == gen {
		c.tried = now
	} else {
		// Marked stale while loading: this result may predate the
		// change; the next fresh read loads again.
		c.tried = time.Time{}
	}
	c.mu.Unlock()
	if err != nil {
		log.Printf("signin: who has which method is unknown: %v", err)
		return nil, err
	}
	return base, nil
}

// cachedInventory is the cached inventory without any refresh: nil while
// there is none or the last refresh failed.
func (h *Hub) cachedInventory() *Inventory {
	c := &h.signInInv
	c.mu.Lock()
	base, err := c.base, c.err
	c.mu.Unlock()
	if base == nil || err != nil {
		return nil
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	return composeInventory(base, h.st.SignIn.Passwords)
}

// currentBase is the cached base, nil while there is none or the
// last refresh failed. Takes the inventory's leaf lock.
func (c *inventoryCache) currentBase() *invBase {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.err != nil {
		return nil
	}
	return c.base
}

// dirtyPeopleMax bounds the people read on their own per
// inventoryCoalesce for dirty marks (the rest wait for the next window).
const dirtyPeopleMax = 16

// refreshDirtyPeople reads the dirty people one by one (refreshPerson)
// when the one-person source is wired, at most dirtyPeopleMax per
// inventoryCoalesce across everyone; a failed read stays dirty. Without
// that source (or without a cached base) the full reload covers them.
func (h *Hub) refreshDirtyPeople(ctx context.Context) {
	c := &h.signInInv
	now := c.clock()
	c.mu.Lock()
	read := c.src.PersonPasskeys
	if read == nil || c.base == nil || c.err != nil || len(c.dirty) == 0 ||
		(!c.dirtyLoad.IsZero() && now.Sub(c.dirtyLoad) < inventoryCoalesce) {
		c.mu.Unlock()
		return
	}
	c.dirtyLoad = now
	users := make([]string, 0, len(c.dirty))
	for u := range c.dirty {
		users = append(users, u)
	}
	slices.Sort(users)
	if len(users) > dirtyPeopleMax {
		users = users[:dirtyPeopleMax]
	}
	for _, u := range users {
		delete(c.dirty, u)
	}
	c.mu.Unlock()
	for _, u := range users {
		if !h.refreshPerson(ctx, read, u) {
			h.markPersonDirty(u)
		}
	}
}

func (c *inventoryCache) markDirtyLocked(u string) {
	if c.dirty == nil {
		c.dirty = map[string]bool{}
	}
	c.dirty[u] = true
}

// markPersonDirty records that Keycloak shows a method change for u
// (lowercase) since the cached read: the next fresh read reloads, at most
// once per inventoryCoalesce across everyone (never on its own).
func (h *Hub) markPersonDirty(u string) {
	c := &h.signInInv
	c.mu.Lock()
	c.markDirtyLocked(u)
	c.mu.Unlock()
}

// refreshPerson reads u's (lowercase) Keycloak entry on its own and
// patches it into the cached inventory (a copy: readers keep theirs).
// False: nothing cached to patch (the page's own read is the full one),
// or the read failed (their methods stay as they were).
//
// The Keycloak read holds neither refreshMu nor mu (only u's own lock: one
// read per person at a time): the patch is applied under mu to whatever
// base is current then (copy-on-write). A full load that started before
// the read keeps it (inventoryBase carries newer person reads over).
func (h *Hub) refreshPerson(ctx context.Context, read func(context.Context, string) ([]keycloak.PasskeyCredential, bool, error), u string) bool {
	c := &h.signInInv
	c.mu.Lock()
	ok := c.base != nil && c.err == nil
	if c.personMu == nil {
		c.personMu = map[string]*sync.Mutex{}
	}
	pm := c.personMu[u]
	if pm == nil {
		pm = &sync.Mutex{}
		c.personMu[u] = pm
	}
	c.mu.Unlock()
	if !ok {
		return false
	}
	pm.Lock()
	defer pm.Unlock()
	at := c.clock().UTC()
	rctx, cancel := context.WithTimeout(ctx, inventoryTimeout)
	defer cancel()
	list, found, err := read(rctx, u)
	if err != nil {
		log.Printf("signin: %s's sign-in methods couldn't be read again: %v", u, err)
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	base := c.base
	if base == nil || c.err != nil {
		return false
	}
	nb := patchPerson(base, u, found, list, at)
	c.base = nb
	return true
}

// patchPerson is a copy of base with u's Keycloak entry replaced (found
// false: unknown) as read at at.
func patchPerson(base *invBase, u string, found bool, list []keycloak.PasskeyCredential, at time.Time) *invBase {
	nb := *base
	nb.passkeys, nb.keys, nb.disabled, nb.read = maps.Clone(base.passkeys), maps.Clone(base.keys), maps.Clone(base.disabled), maps.Clone(base.read)
	if nb.read == nil {
		nb.read = map[string]time.Time{}
	}
	if found {
		setUserKeys(&nb, u, list)
	} else {
		delete(nb.passkeys, u)
		delete(nb.keys, u)
		delete(nb.disabled, u)
	}
	nb.read[u] = at
	return &nb
}

// carryPersonReads copies into nb (a full load started at start) every
// person read on their own after start in old: theirs is newer.
func carryPersonReads(old, nb *invBase, start time.Time) {
	if old == nil {
		return
	}
	for u, t := range old.read {
		if !t.After(start) {
			continue
		}
		if nb.read == nil {
			nb.read = map[string]time.Time{}
		}
		delete(nb.passkeys, u)
		delete(nb.keys, u)
		delete(nb.disabled, u)
		if v, ok := old.passkeys[u]; ok {
			nb.passkeys[u] = v
		}
		if v, ok := old.keys[u]; ok {
			nb.keys[u] = v
		}
		if old.disabled[u] {
			nb.disabled[u] = true
		}
		nb.read[u] = t
	}
}

// MarkInventoryStale makes the next fresh read refresh at once (the
// directory changed: a passkey removed, an account created or deleted).
// Non-blocking; the cached inventory stays for the non-fresh readers.
func (h *Hub) MarkInventoryStale() {
	c := &h.signInInv
	c.mu.Lock()
	c.tried = time.Time{}
	c.gen++
	c.mu.Unlock()
}

// loadInventory reads both sources and the directory's account uuids (no
// lock held but refreshMu).
func (h *Hub) loadInventory(ctx context.Context, src SignInSources, now time.Time) (*invBase, error) {
	if src.Passkeys == nil {
		return nil, errInventoryUnknown
	}
	ctx, cancel := context.WithTimeout(ctx, inventoryTimeout)
	defer cancel()
	keys, err := src.Passkeys(ctx)
	if err != nil {
		return nil, err
	}
	b := &invBase{at: now.UTC(), passkeys: map[string][]signin.Method{}, disabled: map[string]bool{}, certs: map[string][]signin.Method{},
		keys: map[string][]keycloak.PasskeyCredential{}}
	for u, list := range keys {
		setUserKeys(b, strings.ToLower(u), list)
	}
	// Password records count only for the account they were set for.
	if m, merr := h.membership(ctx); merr != nil {
		log.Printf("signin: the directory can't be read: no password counts until it can: %v", merr)
	} else {
		b.uuids = maps.Clone(m.UUIDs)
		b.people = make(map[string]bool, len(m.Users))
		for u := range m.Users {
			b.people[strings.ToLower(u)] = true
		}
	}
	if src.Certificates != nil {
		certs, cerr := src.Certificates(ctx)
		switch {
		case cerr == nil:
			b.certsKnown = true
			b.records = slices.Clone(certs)
			for _, r := range certs {
				m, ok := certMethod(r, now)
				if !ok {
					continue
				}
				u := strings.ToLower(r.User)
				if !slices.Contains(b.certs[u], m) {
					b.certs[u] = append(b.certs[u], m)
				}
			}
		case errors.Is(cerr, invite.ErrNoCertAPI):
			log.Printf("signin: enroll has no certificates API: certificates are unknown (they never count)")
		default:
			log.Printf("signin: certificates are unknown (they never count): %v", cerr)
		}
	}
	return b, nil
}

// certMethod is the sign-in method record r counts as at now (contract
// §8.1, D29): kind yubikey → yubikey_cert, browser → browser_cert, only
// while it is valid (not before NotBefore, before NotAfter) and not
// revoked. Any other kind, or no user, never counts.
func certMethod(r invite.CertRecord, now time.Time) (signin.Method, bool) {
	if r.Revoked || strings.TrimSpace(r.User) == "" || !r.NotAfter.After(now) || r.NotBefore.After(now) {
		return "", false
	}
	switch r.Kind {
	case invite.KindYubiKey:
		return signin.YubiKeyCert, true
	case invite.KindBrowser:
		return signin.BrowserCert, true
	}
	return "", false
}

// composeInventory is base plus the Hub's password records: only those
// set for the person's current LLDAP account (uuid), never for
// noPasswordAccounts. A disabled account has no method at all.
func composeInventory(b *invBase, passwords map[string]state.PasswordRecord) *Inventory {
	inv := &Inventory{At: b.at, People: map[string]PersonMethods{}}
	have := map[string]map[signin.Method]bool{}
	add := func(u string, m signin.Method) {
		if have[u] == nil {
			have[u] = map[signin.Method]bool{}
		}
		if m != "" {
			have[u][m] = true
		}
	}
	for u, ms := range b.passkeys {
		add(u, "")
		for _, m := range ms {
			add(u, m)
		}
	}
	for u, ms := range b.certs {
		for _, m := range ms {
			add(u, m)
		}
	}
	for u, rec := range passwords {
		lu := strings.ToLower(u)
		if noPasswordAccounts[lu] || rec.UUID == "" || b.uuids[lu] != rec.UUID {
			continue
		}
		add(lu, signin.Password)
	}
	for u := range b.disabled {
		have[u] = map[signin.Method]bool{}
	}
	for u, set := range have {
		pm := PersonMethods{User: u, Methods: []signin.Method{}, CertsKnown: b.certsKnown, Disabled: b.disabled[u]}
		for _, m := range signin.Methods {
			if set[m] {
				pm.Methods = append(pm.Methods, m)
			}
		}
		inv.People[u] = pm
	}
	return inv
}

// peopleMethodsLocked is each known person's switched-on set-up methods
// (the policy file's people, page text only); nil = not known, nobody
// listed. Caller holds mu (takes the inventory's leaf lock).
func (h *Hub) peopleMethodsLocked() map[string][]signin.Method {
	base := h.signInInv.currentBase()
	if base == nil {
		return nil
	}
	on := h.st.SignIn.MethodsOn()
	out := map[string][]signin.Method{}
	for u, pm := range composeInventory(base, h.st.SignIn.Passwords).People {
		ms := []signin.Method{}
		for _, m := range pm.Methods {
			if on[m] {
				ms = append(ms, m)
			}
		}
		out[u] = ms
	}
	return out
}

// methodPeopleLocked is how many of the directory's people (the People
// page's: invBase.people) have each method set up, and how many people
// that is. Accounts only Keycloak has (made in Keycloak, a client's
// service account, a stale copy) never count. -1 while unknown: no
// inventory, the last refresh failed, or it couldn't read the directory
// (everything); yubikey_cert and browser_cert while certificates are
// unknown. Caller holds mu.
func (h *Hub) methodPeopleLocked() (map[signin.Method]int, int) {
	out := map[signin.Method]int{}
	base := h.signInInv.currentBase()
	for _, m := range signin.Methods {
		out[m] = -1
	}
	if base == nil || base.people == nil {
		return out, -1
	}
	for _, m := range signin.Methods {
		out[m] = 0
	}
	if !base.certsKnown {
		out[signin.YubiKeyCert] = -1
		out[signin.BrowserCert] = -1
	}
	for u, pm := range composeInventory(base, h.st.SignIn.Passwords).People {
		if !base.people[u] {
			continue
		}
		for _, m := range pm.Methods {
			if out[m] >= 0 {
				out[m]++
			}
		}
	}
	return out, len(base.people)
}

// ── warnings ─────────────────────────────────────────────

// blockedWhy says what a blocked person has: "methods unknown" (not in
// the inventory), "account disabled", "no method yet", or their methods'
// short names, "password + synced passkey only"; while their certificates
// are unknown, "certificates unknown" instead of "no method yet", else
// "; certificates unknown" after the methods.
func blockedWhy(pm PersonMethods, known bool) string {
	switch {
	case !known:
		return "methods unknown"
	case pm.Disabled:
		return "account disabled"
	case len(pm.Methods) == 0 && !pm.CertsKnown:
		return "certificates unknown"
	case len(pm.Methods) == 0:
		return "no method yet"
	}
	names := make([]string, 0, len(pm.Methods))
	for _, m := range pm.Methods {
		info, _ := signin.InfoOf(m)
		names = append(names, info.Short)
	}
	why := strings.Join(names, " + ") + " only"
	if !pm.CertsKnown {
		why += "; certificates unknown"
	}
	return why
}

// blockedFor lists, sorted, the users who can't meet compiled with the
// methods they have set up that are switched on (on); a person the
// inventory doesn't know (or a nil inventory) has none (unknown never
// counts).
func blockedFor(inv *Inventory, users []string, compiled signin.Node, on map[signin.Method]bool) []Blocked {
	out := []Blocked{}
	seen := map[string]bool{}
	for _, u := range slices.Sorted(slices.Values(users)) {
		u = strings.ToLower(u)
		if seen[u] {
			continue
		}
		seen[u] = true
		pm, known := PersonMethods{}, false
		if inv != nil {
			pm, known = inv.People[u]
		}
		if !meets(pm, compiled, on) {
			out = append(out, Blocked{User: u, Why: blockedWhy(pm, known)})
		}
	}
	return out
}

// meets reports whether pm's switched-on methods meet compiled.
func meets(pm PersonMethods, compiled signin.Node, on map[signin.Method]bool) bool {
	have := map[signin.Method]bool{}
	for _, m := range pm.Methods {
		if on[m] {
			have[m] = true
		}
	}
	return signin.Satisfied(compiled, have)
}

// unexpiredMembers is group g's members in m without expired memberships.
func unexpiredMembers(m *directory.Membership, g string) []string {
	var out []string
	for _, u := range m.Groups[g].Members {
		if !m.Expired[u][g] {
			out = append(out, u)
		}
	}
	return out
}

// instanceSignInUsers are the people instance t's template applies to:
// the unexpired members of its access and admin groups (every user when
// it has no access group).
func instanceSignInUsers(t *templates.Template, m *directory.Membership) []string {
	var out []string
	if g := accessGroupOf(t); g == "" {
		out = slices.Collect(maps.Keys(m.Users))
	} else {
		out = unexpiredMembers(m, g)
	}
	if a := t.Manifest.Auth.AdminGroup; a != "" && t.Stamped {
		out = append(out, unexpiredMembers(m, a)...)
	}
	return out
}

// coreSignInUsers are the people core page key's template applies to:
// lldap_admin for the consoles, everyone for the portal and people.
func coreSignInUsers(key string, m *directory.Membership) []string {
	switch key {
	case "people", "portal":
		return slices.Collect(maps.Keys(m.Users))
	}
	return unexpiredMembers(m, lldap.AdminGroup)
}

// TemplateChoice is a template an instance can pick.
type TemplateChoice struct {
	ID       string       `json:"id"`
	Name     string       `json:"name"`
	Sentence string       `json:"sentence"`
	Score    signin.Score `json:"score"`
	Default  bool         `json:"default"`
}

// InstanceSignInView is an instance's Settings → sign-in part (GET
// /api/instances/{id}/signin): its template (own pick, else the
// default: Inherits), what it can pick, and who can't meet it.
// TakesTemplate false: the app has no Portcullis sign-in template (its
// own login, a client certificate or no sign-in), nothing else is set.
// PeopleUnknown says why Blocked couldn't be worked out ("" = it was).
type InstanceSignInView struct {
	Instance      string           `json:"instance"`
	Name          string           `json:"name"`
	TakesTemplate bool             `json:"takes_template"`
	Template      string           `json:"template"`
	Inherits      bool             `json:"inherits"`
	Default       string           `json:"default"`
	Choices       []TemplateChoice `json:"choices"`
	Blocked       []Blocked        `json:"blocked"`
	PeopleUnknown string           `json:"people_unknown,omitempty"`
}

// signInPeople is the membership and inventory the warnings need, read
// outside mu; why is "" when both were read.
func (h *Hub) signInPeople(ctx context.Context) (*directory.Membership, *Inventory, string) {
	m, err := h.membership(ctx)
	if err != nil {
		return nil, nil, "Users & Groups can't be read: " + err.Error()
	}
	inv, err := h.SignInInventory(ctx, false)
	if err != nil {
		return m, nil, "the sign-in methods people have set up can't be read: " + err.Error()
	}
	return m, inv, ""
}

// InstanceSignIn is instance id's sign-in view: 404 for an unknown
// instance.
func (h *Hub) InstanceSignIn(ctx context.Context, id string) (*InstanceSignInView, error) {
	h.mu.RLock()
	known := h.findLocked(id) != nil
	h.mu.RUnlock()
	if !known {
		return nil, statusErr(http.StatusNotFound, "no instance %s", clip(id, 64))
	}
	m, inv, why := h.signInPeople(ctx)
	h.mu.RLock()
	defer h.mu.RUnlock()
	t := h.findLocked(id)
	if t == nil {
		return nil, statusErr(http.StatusNotFound, "no instance %s", clip(id, 64))
	}
	si := h.st.SignIn
	on := si.MethodsOn()
	v := &InstanceSignInView{Instance: id, Name: instanceName(t), Default: si.Default, Choices: []TemplateChoice{}, Blocked: []Blocked{}}
	acc := h.accessLocked(t)
	if !acc.Capability.Templates {
		return v, nil
	}
	v.TakesTemplate, v.Template, v.Inherits = true, acc.Template, acc.Inherits
	for _, tid := range templateOrder(si) {
		tm := si.Templates[tid]
		if _, ok := compiledIn(si, tid); !ok {
			continue
		}
		sentence, score, _ := describeRule(tm.Rule, on)
		v.Choices = append(v.Choices, TemplateChoice{ID: tid, Name: tm.Name, Sentence: sentence, Score: score, Default: tid == si.Default})
	}
	switch {
	case why != "":
		v.PeopleUnknown = why
	case acc.Rule == nil:
		// Unpublishable: nobody gets in (fail closed).
		v.Blocked = blockedFor(inv, instanceSignInUsers(t, m), signin.Node{}, on)
	default:
		v.Blocked = blockedFor(inv, instanceSignInUsers(t, m), *acc.Rule, on)
	}
	return v, nil
}

// affectedLocked lists the apps and core pages that use template id under
// si (enabled instances that take a template, explicitly or through the
// default; core pages) whose people can't all meet compiled. Caller holds
// mu.
func (h *Hub) affectedLocked(si state.SignIn, id string, compiled signin.Node, m *directory.Membership, inv *Inventory) []AffectedApp {
	out := []AffectedApp{}
	on := si.MethodsOn()
	for _, k := range state.CoreSignInKeys {
		pick := si.Core[k]
		if pick == "" {
			pick = si.Default
		}
		if pick != id {
			continue
		}
		if b := blockedFor(inv, coreSignInUsers(k, m), compiled, on); len(b) > 0 {
			out = append(out, AffectedApp{Kind: UseCore, Instance: k, Name: coreSignInLabels[k], Blocked: b})
		}
	}
	for i := range h.instances {
		t := &h.instances[i]
		if !t.Enabled {
			continue
		}
		acc := h.accessWith(t, si, h.st.Instances[t.ID].SignInTemplate, h.st.SignInMode[t.ID])
		if !acc.Capability.Templates || acc.Template != id {
			continue
		}
		if b := blockedFor(inv, instanceSignInUsers(t, m), compiled, on); len(b) > 0 {
			out = append(out, AffectedApp{Kind: UseInstance, Instance: t.ID, Name: instanceName(t), Blocked: b})
		}
	}
	return out
}

// ── password records ─────────────────────────────────────

// RecordPassword records that actor set user's LLDAP password through the
// Hub (directory.Service.PasswordSet, called outside the directory's lock;
// D13: only these count), bound to uuid — the LLDAP account the directory
// changed, read in that same mutation (empty = an error and no record, so
// it never counts). The bootstrap admin and the service account are never
// recorded (password sign-in is refused for them). Never given the
// password.
func (h *Hub) RecordPassword(user, uuid, actor string) error {
	u := strings.ToLower(strings.TrimSpace(user))
	if u == "" || noPasswordAccounts[u] {
		return nil
	}
	if uuid == "" {
		return fmt.Errorf("Users & Groups gave no account id for %s", u)
	}
	h.MarkInventoryStale()
	h.mu.Lock()
	defer h.mu.Unlock()
	prev, had := h.st.SignIn.Passwords[u]
	if h.st.SignIn.Passwords == nil {
		h.st.SignIn.Passwords = map[string]state.PasswordRecord{}
	}
	h.st.SignIn.Passwords[u] = state.PasswordRecord{SetAt: h.signInInv.clock().UTC(), SetBy: actor, UUID: uuid}
	if err := h.saveStateLocked(); err != nil {
		if had {
			h.st.SignIn.Passwords[u] = prev
		} else {
			delete(h.st.SignIn.Passwords, u)
		}
		return err
	}
	return nil
}

// forgetPassword drops user's password record (the account was deleted:
// a new account under the name has no Hub-set password).
func (h *Hub) forgetPassword(user string) []string {
	u := strings.ToLower(user)
	h.mu.Lock()
	defer h.mu.Unlock()
	prev, ok := h.st.SignIn.Passwords[u]
	if !ok {
		return nil
	}
	delete(h.st.SignIn.Passwords, u)
	if err := h.saveStateLocked(); err != nil {
		h.st.SignIn.Passwords[u] = prev
		return []string{"forgetting " + u + "'s password record failed: " + err.Error()}
	}
	return nil
}

// ── refresh with the directory sync ──────────────────────

// TriggerInventoryRefresh asks runInventorySync for a refresh soon
// (non-blocking, coalesced; RunDirectorySync calls it after every policy
// write).
func (h *Hub) TriggerInventoryRefresh() {
	select {
	case h.invKick <- struct{}{}:
	default:
	}
}

// runInventorySync refreshes the inventory on each kick, at most once per
// inventoryMinAge (a kick inside it waits for the rest), and rewrites the
// policy file when the published people changed. It never delays a
// policy write: the directory sync only kicks it.
func (h *Hub) runInventorySync(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-h.invKick:
		}
		c := &h.signInInv
		c.mu.Lock()
		tried := c.tried
		c.mu.Unlock()
		if wait := inventoryMinAge - c.clock().Sub(tried); !tried.IsZero() && wait > 0 {
			select {
			case <-ctx.Done():
				return
			case <-time.After(wait):
			}
		}
		h.mu.RLock()
		before := h.peopleMethodsLocked()
		h.mu.RUnlock()
		if _, err := h.inventoryBase(ctx, true); err != nil {
			continue
		}
		h.mu.RLock()
		after := h.peopleMethodsLocked()
		h.mu.RUnlock()
		if !maps.EqualFunc(before, after, slices.Equal) || (before == nil) != (after == nil) {
			h.writePolicyLogged()
		}
	}
}

// AuthenticatorMethodOn reports whether the totp method is switched on
// (directory.Service.AuthenticatorMethodOn: setup links with an
// authenticator app).
func (h *Hub) AuthenticatorMethodOn() bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.st.SignIn.MethodsOn()[signin.TOTP]
}

// PasswordMethodOn reports whether the password sign-in method is switched
// on (directory.Service.PasswordMethodOn: password onboarding is refused
// while it is off).
func (h *Hub) PasswordMethodOn() bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.st.SignIn.MethodsOn()[signin.Password]
}
