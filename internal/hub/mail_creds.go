package hub

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/http"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"howett.net/plist"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/mailprovider"
	"github.com/portcullis/hub/internal/state"
)

// Mail passwords (contract §5.1 "Mail passwords", §13.16, §19.6): created
// by the person only on the Sign-in page, behind a fresh sign-in under
// the people core template; shown once; Stalwart holds the hash; the Hub
// keeps metadata rows in state.yaml mail_credentials.

// Mail ports the clients use (contract §19.2).
const (
	mailIMAPSPort       = 993
	mailSubmissionsPort = 465
	mailSubmissionPort  = 587
)

var (
	// errNoMail is the one 404 for anyone not in mail_users (and while
	// mail is off), the same body for every case.
	errNoMail = &StatusError{Status: http.StatusNotFound, Err: errors.New("not found: no mailbox for this account")}
	// errMailDown: mail isn't running (contract §19.9).
	errMailDown = &StatusError{Status: http.StatusServiceUnavailable, Err: errors.New("mail isn't running right now")}
	// errMailNotReady: the mailbox isn't in mailctl's applied state yet.
	errMailNotReady = &StatusError{Status: http.StatusServiceUnavailable, Err: errors.New("your mailbox isn't ready yet: try again in a minute")}
	// errNoMailPassword: no such password of the caller's.
	errNoMailPassword = &StatusError{Status: http.StatusNotFound, Err: errors.New("not found: no such mail password")}
)

// IsMailUnavailable: err is one of mail's fixed 503s (mail isn't
// running, the mailbox isn't ready), whose text the routes pass on.
func IsMailUnavailable(err error) bool {
	return errors.Is(err, errMailDown) || errors.Is(err, errMailNotReady) || errors.Is(err, errMailSecret)
}

// MailSecretProblem is the doctor's and Settings → Mail's text when a
// provider is wired but the Hub has no usable API secret for it.
const MailSecretProblem = "Mail can't be managed: the Hub's secret for the wired mail provider is missing or too short"

// errMailSecret: every mail write answers it while the secret is bad.
var errMailSecret = &StatusError{Status: http.StatusServiceUnavailable, Err: errors.New(MailSecretProblem)}

// mailSecretInvalid: the slot is open and a provider is wired in normal
// mode, but its API client has no usable secret (the file missing,
// unreadable or under 32 characters), read again at every call. Nothing
// wired, a void owed or a hold are other states (the routes answer 503
// "mail isn't running right now"; the settings stay editable).
func (h *Hub) mailSecretInvalid() bool {
	if !h.mailOn() {
		return false
	}
	h.mu.RLock()
	var api MailAPI
	wired := false
	if p := h.st.Mail.Provider; p != nil && h.mailModeLocked(p.Instance) == mailNormal {
		wired = true
		api = h.mailProviderAPILocked()
	}
	h.mu.RUnlock()
	return wired && (api == nil || api.Available() != nil)
}

// mailWriteGuard refuses a mail write while the secret is bad (503).
func (h *Hub) mailWriteGuard() error {
	if h.mailSecretInvalid() {
		return errMailSecret
	}
	return nil
}

// MailPasswordView is one mail password as people and admins see it
// (contract §19.9). Never a secret.
type MailPasswordView struct {
	ID        string     `json:"id"`
	Label     string     `json:"label"`
	CreatedAt time.Time  `json:"created_at"`
	ExpiresAt *time.Time `json:"expires_at"`
	LastUsed  *time.Time `json:"last_used"`
	// Status: active | voided (reset by a restore, or the mail server
	// changed) | unconfirmed (an administrator's view while the provider
	// can't be read: never shown as active).
	Status string `json:"status"`
	// VoidedReason says why a voided password ended (contract §19.9).
	VoidedReason string `json:"voided_reason,omitempty"`
	// State is Status and VoidedReason as one code (contract §19.9):
	// active | unconfirmed | reset_by_restore | provider_changed. The new
	// UI reads it; Status and VoidedReason stay for the old UI.
	State string `json:"state"`
	// VoidedOn (Plan 9e) is the day of the provider change (YYYY-MM-DD,
	// UTC), set only with State provider_changed, so the new UI never
	// reads VoidedReason's text.
	VoidedOn string `json:"voided_on,omitempty"`
}

// MailPasswordView.State values.
const (
	MailPasswordActive          = "active"
	MailPasswordUnconfirmed     = "unconfirmed"
	MailPasswordResetByRestore  = "reset_by_restore"
	MailPasswordProviderChanged = "provider_changed"
)

// MyMailView is GET /api/me/mail.
type MyMailView struct {
	Addresses   []string           `json:"addresses"`
	Server      string             `json:"server"`
	IMAPS       int                `json:"imaps"`
	Submissions int                `json:"submissions"`
	Submission  int                `json:"submission"`
	Username    string             `json:"username"`
	Passwords   []MailPasswordView `json:"passwords"`
	// MaxPasswords (Plan 9e) is the most active mail passwords a person
	// may have (mailprovider.MaxActivePasswords; create refuses past it).
	MaxPasswords int `json:"max_passwords"`
}

// CreatedMailPassword is a new mail password: the only copy of Password
// and of the profile carrying it. The caller zeroes both (Zero) once it
// has written its one answer.
type CreatedMailPassword struct {
	ID           string
	Password     []byte
	MobileConfig []byte
}

// Zero wipes the password and the profile.
func (c *CreatedMailPassword) Zero() {
	if c == nil {
		return
	}
	for i := range c.Password {
		c.Password[i] = 0
	}
	for i := range c.MobileConfig {
		c.MobileConfig[i] = 0
	}
}

// mailAccount is the caller's account in the document the directory
// builds now (nil, errNoMail: not in mail_users or mail off).
func (h *Hub) mailAccount(ctx context.Context, user string) (*mailprovider.Account, *mailprovider.MailState, error) {
	if h.mailClient() == nil {
		return nil, nil, errNoMail
	}
	doc, err := h.mailBuild(ctx)
	if err != nil {
		if _, ok := err.(*StatusError); ok {
			return nil, nil, err
		}
		// No document (the primary domain isn't on): nobody has mail.
		return nil, nil, errNoMail
	}
	for i := range doc.Accounts {
		if doc.Accounts[i].Username == user {
			return &doc.Accounts[i], doc, nil
		}
	}
	return nil, nil, errNoMail
}

// mailUp: mailctl reachable with the base plan in place (else 503).
func (h *Hub) mailUp(ctx context.Context) (MailAPI, error) {
	if h.mailSecretInvalid() {
		return nil, errMailSecret
	}
	api := h.mailClient()
	if api == nil {
		return nil, errMailDown
	}
	st, err := api.State(ctx)
	if err != nil || !st.Bootstrap {
		return nil, errMailDown
	}
	return api, nil
}

// MyMail is the caller's mail section (GET /api/me/mail): 404 for anyone
// not in mail_users or while mail is off; 503 when mailctl can't be
// read. Reconciles the caller's rows first.
func (h *Hub) MyMail(ctx context.Context, user string) (*MyMailView, error) {
	user = strings.ToLower(user)
	acct, _, err := h.mailAccount(ctx, user)
	if err != nil {
		return nil, err
	}
	api, err := h.mailUp(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.reconcileMailPasswords(ctx, api, user, acct.UUID); err != nil {
		return nil, err
	}
	return &MyMailView{Addresses: acct.Addresses, Server: h.mailCore().Hostname, IMAPS: mailIMAPSPort, Submissions: mailSubmissionsPort,
		Submission: mailSubmissionPort, Username: acct.Addresses[0], Passwords: h.MailPasswords(user, acct.UUID),
		MaxPasswords: mailprovider.MaxActivePasswords}, nil
}

// MailPasswords are user's active and voided mail passwords (metadata
// only), newest first: only the rows created under uuid, the person's
// current account (a re-created username never sees the former holder's).
func (h *Hub) MailPasswords(user, uuid string) []MailPasswordView {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := []MailPasswordView{}
	for _, c := range h.st.MailCredentials[strings.ToLower(user)] {
		if uuid == "" || c.UUID != uuid {
			continue
		}
		status, why, st, voidedOn := "", "", "", ""
		switch {
		case c.Active():
			status, st = "active", MailPasswordActive
		case c.Reason == state.MailCredentialReasonVoidRestore:
			status, why, st = "voided", "reset by a restore", MailPasswordResetByRestore
		case c.Reason == state.MailCredentialReasonProviderChanged:
			on := ""
			if c.RevokedAt != nil {
				on = c.RevokedAt.UTC().Format("2006-01-02")
			}
			status, why, st, voidedOn = "voided", "the mail server changed on "+on+": create a new mail password", MailPasswordProviderChanged, on
		default:
			continue
		}
		out = append(out, MailPasswordView{ID: c.ID, Label: c.Label, CreatedAt: c.CreatedAt, ExpiresAt: c.ExpiresAt, Status: status, VoidedReason: why, State: st, VoidedOn: voidedOn})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out
}

// mailLabelProblem: 1–64 characters on one line.
func mailLabelProblem(label string) string {
	n := utf8.RuneCountInString(label)
	if !utf8.ValidString(label) || n < 1 || n > 64 || strings.TrimSpace(label) == "" {
		return "the label must be 1 to 64 characters"
	}
	for _, r := range label {
		if r < 0x20 || r == 0x7f || r == ' ' || r == ' ' {
			return "the label must be one line of text"
		}
	}
	return ""
}

// mailExpiry is expiry's end time from now (nil: none).
func mailExpiry(expiry string, now time.Time) (*time.Time, bool) {
	var t time.Time
	switch expiry {
	case "none":
		return nil, true
	case "90d":
		t = now.Add(90 * 24 * time.Hour)
	case "1y":
		t = now.AddDate(1, 0, 0)
	default:
		return nil, false
	}
	return &t, true
}

func newMailCredentialID() string {
	var b [8]byte
	rand.Read(b[:])
	return "m" + hex.EncodeToString(b[:])
}

// CreateMailPassword creates one of user's mail passwords. Checks, in
// contract order (§5.1; the proof is consumed only at step 7): 1. the
// refusal limit (429); 2. mail running (503); 3. the caller in mail_users
// (the shared 404); 4. label and expiry (400); 5. fewer than 5 active
// (409); 6. the uuid (503); 7. the fresh-auth proof under the people core
// template (403 / 503); 8. mailctl; 9. the row, the audit, the answer.
func (h *Hub) CreateMailPassword(ctx context.Context, user, label, expiry string, p freshauth.Proof) (*CreatedMailPassword, error) {
	user = strings.ToLower(user)
	if !h.entryLimit.reserve(user, h.entryClock()) {
		return nil, errEntryLimited
	}
	cc, err := h.createMailPassword(ctx, user, label, expiry, p)
	h.entryLimit.release(user, h.entryClock(), isRefusal(err))
	return cc, err
}

func (h *Hub) createMailPassword(ctx context.Context, user, label, expiry string, p freshauth.Proof) (*CreatedMailPassword, error) {
	// 2. Mail running.
	api, err := h.mailUp(ctx)
	if err != nil {
		return nil, err
	}
	// 3. In mail_users (an unexpired membership; never the LLDAP admin).
	if h.mailClient() == nil {
		return nil, errNoMail
	}
	m, err := h.membership(ctx)
	if err != nil {
		return nil, err
	}
	if _, in := m.Users[user][MailUsersGroup]; !in || m.Expired[user][MailUsersGroup] || user == mailNeverAccount {
		return nil, errNoMail
	}
	// 4. Label and expiry.
	if why := mailLabelProblem(label); why != "" {
		return nil, statusErr(http.StatusBadRequest, "%s", why)
	}
	now := h.mailNow()
	expires, ok := mailExpiry(expiry, now)
	if !ok {
		return nil, statusErr(http.StatusBadRequest, "expiry must be none, 90d or 1y")
	}
	// 5. Fewer than 5 active (the rows reconciled with mailctl first;
	// only the current account's rows count).
	uuid := m.UUIDs[user]
	if uuid != "" {
		if err := h.reconcileMailPasswords(ctx, api, user, uuid); err != nil {
			return nil, err
		}
		if n := len(h.activeMailRowsOf(user, uuid)); n >= mailprovider.MaxActivePasswords {
			return nil, statusErr(http.StatusConflict, "at most 5 mail passwords: revoke one first")
		}
	}
	// 6. The uuid (503), then the account in the document the directory
	// builds now (a reserved username has none: not ready).
	if uuid == "" {
		return nil, statusErr(http.StatusServiceUnavailable, "Users & Groups gave no account id for %s: try again later", user)
	}
	acct, _, err := h.mailAccount(ctx, user)
	if err != nil || acct.UUID != uuid {
		return nil, errMailNotReady
	}
	// The username's former account is still being removed: a pending
	// mass removal names it, or the last document mailctl accepted lists
	// it under another uuid (controller ruling, fail closed).
	if h.mailStillRemoving(user, uuid) {
		return nil, errMailStillRemoving(user)
	}
	// 7. The fresh-auth proof, governed by the people core template (the
	// Sign-in page's), audited with the reason only.
	if _, reason, err := h.checkFreshAuth(ctx, govCore("people"), p, user); err != nil {
		h.auditOp(directory.Human(user), "mail_credential.create", user, "reason="+reason, err)
		return nil, err
	}
	// The create and the mail sync take the same lock: under it, the
	// membership and the pending removal are checked again, so a removal
	// can't be refused (and its passwords revoked) between the check and
	// the create (L1).
	h.mailState.pass.Lock()
	defer h.mailState.pass.Unlock()
	// Then the person's lock (after the sync lock: the lock order), held
	// through the row: no reconcile judges the rows meanwhile.
	unlock := h.mailPersonLock(user)
	defer unlock()
	m2, err := h.membership(ctx)
	if err != nil {
		return nil, err
	}
	if _, in := m2.Users[user][MailUsersGroup]; !in || m2.Expired[user][MailUsersGroup] || m2.UUIDs[user] != uuid {
		return nil, errNoMail
	}
	if h.mailStillRemoving(user, uuid) {
		return nil, errMailStillRemoving(user)
	}
	// 8. mailprovider.
	created, err := api.CreateCredential(ctx, user, uuid, label, expires)
	if err != nil {
		created.Secret.Zero()
		var ae *mailprovider.APIError
		if errors.As(err, &ae) && ae.Kind == mailprovider.ErrorKindAccountMismatch {
			return nil, errMailStillRemoving(user)
		}
		switch mailprovider.StatusOf(err) {
		case http.StatusConflict:
			return nil, statusErr(http.StatusConflict, "at most 5 mail passwords: revoke one first")
		case http.StatusBadRequest:
			return nil, statusErr(http.StatusBadRequest, "the label or expiry was refused")
		case http.StatusNotFound:
			return nil, errMailNotReady
		}
		log.Printf("mail: creating a mail password for %s: %v", user, err)
		return nil, errMailDown
	}
	// 9. The row, the audit, the answer.
	row := state.MailCredential{ID: newMailCredentialID(), StalwartID: created.ID, Label: label, UUID: acct.UUID,
		CreatedAt: created.CreatedAt.UTC(), ExpiresAt: created.ExpiresAt, CreatedBy: user}
	h.mu.Lock()
	// An older active row with the same Stalwart id and creation time
	// can't stand for a live password any more (the id was reused within
	// one second): it ends, so no row ever matches two passwords.
	for i, c := range h.st.MailCredentials[user] {
		if c.Active() && c.StalwartID == row.StalwartID && c.CreatedAt.Equal(row.CreatedAt) {
			t := now
			h.st.MailCredentials[user][i].RevokedAt, h.st.MailCredentials[user][i].Reason = &t, state.MailCredentialReasonMissing
		}
	}
	h.st.MailCredentials[user] = append(h.st.MailCredentials[user], row)
	saveErr := h.saveStateLocked()
	h.mu.Unlock()
	if saveErr != nil {
		// Never a password the Hub can't list: take it back.
		if rerr := api.RevokeCredential(context.WithoutCancel(ctx), uuid, created.ID); rerr != nil {
			log.Printf("mail: taking back %s's unrecorded mail password %s failed: %v", user, created.ID, rerr)
		}
		created.Secret.Zero()
		return nil, saveErr
	}
	// LAN-only (contract §19.6): the new credential must be limited to
	// exactly the Local networks, else it is taken back and refused.
	if h.mailCore().SubmissionLAN {
		lctx, cancel := context.WithTimeout(ctx, mailCallTimeout)
		live, lerr := api.Credentials(lctx, uuid)
		cancel()
		var mine []mailprovider.Credential
		for _, c := range live {
			if c.ID == created.ID && c.CreatedAt.Equal(created.CreatedAt) {
				mine = append(mine, c)
			}
		}
		// R-HH2: the password is never returned unless the new
		// credential is verified limited; a take-back the provider
		// doesn't confirm keeps the row and voids the provider.
		refused := lerr != nil || len(mine) != 1
		if refused {
			if rerr := h.mailRevokeBounded(ctx, api, uuid, created.ID); rerr != nil {
				log.Printf("mail: taking back %s's unverified mail password %s failed: %v", user, created.ID, rerr)
				h.mailFailClosed(user + "'s unverified mail password can't be taken back")
			} else {
				h.mailEndRowsOf(user, uuid, mailprovider.Credential{ID: created.ID, CreatedAt: created.CreatedAt}, "lan-only")
			}
		} else if wider, _ := h.checkAllowedIPs(ctx, api, user, uuid, mine); wider > 0 {
			refused = true
		}
		if refused {
			created.Secret.Zero()
			return nil, statusErr(http.StatusServiceUnavailable, "mail passwords can't be limited to the local networks right now: try again later")
		}
	}
	h.auditOp(directory.Human(user), "mail_credential.create", user, fmt.Sprintf("id=%s label_length=%d", row.ID, utf8.RuneCountInString(label)), nil)
	pw := []byte(created.Secret)
	prof, err := mobileConfig(h.mailCore().Hostname, acct.Addresses[0], acct.DisplayName, label, pw)
	if err != nil {
		log.Printf("mail: the configuration profile for %s failed: %v", user, err)
		prof = nil
	}
	return &CreatedMailPassword{ID: row.ID, Password: pw, MobileConfig: prof}, nil
}

// activeMailRowsOf are user's active rows created under uuid.
func (h *Hub) activeMailRowsOf(user, uuid string) []state.MailCredential {
	var out []state.MailCredential
	for _, c := range h.activeMailRows(user) {
		if c.UUID == uuid {
			out = append(out, c)
		}
	}
	return out
}

// activeMailRows are user's active rows.
func (h *Hub) activeMailRows(user string) []state.MailCredential {
	h.mu.RLock()
	defer h.mu.RUnlock()
	var out []state.MailCredential
	for _, c := range h.st.MailCredentials[user] {
		if c.Active() {
			out = append(out, c)
		}
	}
	return out
}

// matchLive is the live password row c stands for: the same Stalwart id
// and created_at, under the uuid the row was created with (a reused id
// never revives a row).
func matchLive(c state.MailCredential, uuid string, live []mailprovider.Credential) bool {
	if c.UUID != uuid {
		return false
	}
	for _, l := range live {
		if l.ID == c.StalwartID && l.CreatedAt.Equal(c.CreatedAt) {
			return true
		}
	}
	return false
}

// reconcileMailPasswords matches user's active rows with mailctl's live
// passwords (contract §19.11). A row ends only once mailctl confirmed its
// password is gone:
//   - the current account's (uuid): no longer in mailctl's live list →
//     void_restore (a restore since it was created) or missing (logged);
//   - a former holder's (another uuid; uuid "" = no current account):
//     revoke_leave only when mailFormerGone (the last accepted document
//     no longer lists that uuid, no pending removal names it, and
//     mailctl's revoke answered 204); otherwise nothing changes;
//   - an expired one (Stalwart enforces the expiry): expired.
//
// It holds user's mail credential lock (mailPersonLock), so a create or
// revoke never lands between the live list and the rows it ends; and it
// ends only rows that were in state.yaml before the list was read (a row
// recorded after it stays for the next reconcile: Hub-side order, no
// clock comparison between the Hub and mailctl).
func (h *Hub) reconcileMailPasswords(ctx context.Context, api MailAPI, user, uuid string) error {
	return h.reconcileMailPasswordsWith(ctx, api, user, uuid, nil)
}

// reconcileMailPasswordsWith is reconcileMailPasswords with mailctl's
// status already read (nil: read when needed).
func (h *Hub) reconcileMailPasswordsWith(ctx context.Context, api MailAPI, user, uuid string, st *mailprovider.Status) error {
	unlock := h.mailPersonLock(user)
	defer unlock()
	rows0 := h.activeMailRows(user)
	if len(rows0) == 0 {
		return nil
	}
	before := map[string]bool{}
	for _, c := range rows0 {
		before[c.ID] = true
	}
	var live []mailprovider.Credential
	if uuid != "" {
		var err error
		live, err = api.Credentials(ctx, uuid)
		if mailprovider.StatusOf(err) == http.StatusNotFound {
			live, err = nil, nil
		}
		if err != nil {
			return errMailDown
		}
		// LAN-only (contract §19.6): a credential wider than the Local
		// networks is revoked now; its row has ended.
		if _, ids := h.checkAllowedIPs(ctx, api, user, uuid, live); len(ids) > 0 {
			live = slices.DeleteFunc(live, func(c mailprovider.Credential) bool { return slices.Contains(ids, c.ID) })
			rows0 = h.activeMailRows(user)
			before = map[string]bool{}
			for _, c := range rows0 {
				before[c.ID] = true
			}
		}
	}
	if h.mailReconcileHook != nil {
		h.mailReconcileHook(user)
	}
	now := h.mailNow()
	needStatus := false
	gone := map[string]bool{} // former holders' rows mailctl confirmed gone
	for _, c := range rows0 {
		switch {
		case c.ExpiresAt != nil && !now.Before(*c.ExpiresAt):
		case c.UUID != uuid:
			if h.mailFormerGone(ctx, api, user, c) {
				gone[c.ID] = true
			}
		case !matchLive(c, uuid, live):
			needStatus = true
		}
	}
	var restoredAt *time.Time
	if needStatus {
		if st == nil {
			v, err := api.Status(ctx)
			if err != nil {
				return errMailDown
			}
			st = &v
		}
		restoredAt = st.RestoredAt
	}
	h.mu.Lock()
	rows := h.st.MailCredentials[user]
	voided, changed := 0, false
	for i := range rows {
		c := &rows[i]
		if !c.Active() || !before[c.ID] {
			// Recorded after the list was read: not judged now.
			continue
		}
		switch {
		case c.ExpiresAt != nil && !now.Before(*c.ExpiresAt):
			c.Reason = state.MailCredentialReasonExpired
		case c.UUID != uuid:
			if !gone[c.ID] {
				continue
			}
			// The former holder of the username: mailctl confirmed it.
			c.Reason = state.MailCredentialReasonRevokeLeave
		case matchLive(*c, uuid, live):
			continue
		case restoredAt != nil && restoredAt.After(c.CreatedAt):
			c.Reason = state.MailCredentialReasonVoidRestore
			voided++
		default:
			c.Reason = state.MailCredentialReasonMissing
			log.Printf("mail: %s's mail password %s has no Stalwart password and no restore since it was created: ended (missing)", user, c.ID)
		}
		t := now
		c.RevokedAt = &t
		changed = true
	}
	var saveErr error
	if changed {
		saveErr = h.saveStateLocked()
	}
	h.mu.Unlock()
	if voided > 0 {
		h.auditOp(directory.Human("hub"), "mail_credential.void_restore", user, fmt.Sprintf("count=%d", voided), nil)
	}
	return saveErr
}

// mailFormerGone: a former holder's row c (user's, under another uuid)
// stands for no password any more — mailctl accepted the removal (the
// last accepted document no longer lists c's uuid), no pending removal
// names it, and mailctl's revoke of it in that account answered 204.
// Anything unknown (no baseline, mailctl unreachable): false.
func (h *Hub) mailFormerGone(ctx context.Context, api MailAPI, user string, c state.MailCredential) bool {
	if c.UUID == "" {
		return false
	}
	h.mu.RLock()
	p := h.st.Mail.PendingRemoval
	pending := p != nil && slices.ContainsFunc(p.Accounts, func(a state.MailPendingAccount) bool { return a.UUID == c.UUID })
	h.mu.RUnlock()
	if pending {
		return false
	}
	s := &h.mailState
	s.mu.Lock()
	last := s.last
	s.mu.Unlock()
	if last == nil {
		last, _ = h.loadMailLast()
	}
	if last == nil || slices.ContainsFunc(last.Accounts, func(a mailprovider.Account) bool { return a.UUID == c.UUID }) {
		return false
	}
	if err := api.RevokeCredential(ctx, c.UUID, c.StalwartID); err != nil {
		log.Printf("mail: revoking %s's former mail password %s: %v", user, c.ID, err)
		return false
	}
	return true
}

// mailPersonLock takes user's mail credential lock and returns its
// unlock. Reconcile, create and revoke serialise per person on it. Lock
// order: the sync lock (mailState.pass) → this → h.mu; never the
// reverse (nothing holding it takes the sync lock).
func (h *Hub) mailPersonLock(user string) func() {
	s := &h.mailState
	s.mu.Lock()
	if s.personMu == nil {
		s.personMu = map[string]*sync.Mutex{}
	}
	m := s.personMu[user]
	if m == nil {
		m = &sync.Mutex{}
		s.personMu[user] = m
	}
	s.mu.Unlock()
	m.Lock()
	return m.Unlock
}

// mailRestoreEvery: how often mailctl's restored_at is compared with the
// restore last handled.
const mailRestoreEvery = 60 * time.Second

// mailReconcileConcurrency bounds the people reconciled at once.
const mailReconcileConcurrency = 4

// mailReconcileTimeout bounds one background reconcile.
const mailReconcileTimeout = 5 * time.Minute

// mailReconcileSoon (after every sync pass) starts the background
// reconcile when it is due — the start-time one (reconAll, after the
// first accepted document, until it succeeds) or the restore check
// (first, then every mailRestoreEvery) — and returns the sleep until the
// next check. It never holds the sync lock: one run at a time (a run
// asked for while one runs follows it).
func (h *Hub) mailReconcileSoon(api MailAPI) time.Duration {
	now := h.mailNow()
	s := &h.mailState
	s.mu.Lock()
	due := s.reconAll || s.restoreAt.IsZero() || !now.Before(s.restoreAt.Add(mailRestoreEvery))
	if !due {
		next := s.restoreAt.Add(mailRestoreEvery).Sub(now)
		s.mu.Unlock()
		return max(next, time.Second)
	}
	s.restoreAt = now
	if s.reconRunning {
		s.reconAgain = true
		s.mu.Unlock()
		return mailRestoreEvery
	}
	s.reconRunning = true
	s.reconWG.Add(1)
	s.mu.Unlock()
	h.goBackground(func() {
		defer s.reconWG.Done()
		for {
			ctx, cancel := context.WithTimeout(context.Background(), mailReconcileTimeout)
			h.mailRestoreReconcile(ctx, api)
			cancel()
			s.mu.Lock()
			again := s.reconAgain
			s.reconAgain = false
			s.reconRunning = again
			s.mu.Unlock()
			if !again {
				return
			}
		}
	})
	return mailRestoreEvery
}

// mailRestoreReconcile is one background run: everyone's rows are
// reconciled when the start-time reconcile is wanted, or when mailctl's
// restored_at is later than the restore last handled (state.yaml
// mail.restore_handled: a restore once handled never re-runs it at
// start). Each is recorded only when every person reconciled, so a
// failure retries on the next check.
func (h *Hub) mailRestoreReconcile(ctx context.Context, api MailAPI) {
	s := &h.mailState
	s.mu.Lock()
	all := s.reconAll
	s.mu.Unlock()
	st, err := api.Status(ctx)
	if err != nil {
		return
	}
	h.mu.RLock()
	handled := h.st.Mail.RestoreHandled
	h.mu.RUnlock()
	restore := st.RestoredAt != nil && (handled == nil || st.RestoredAt.After(*handled))
	if !all && !restore {
		return
	}
	// The senders' passwords too (§19.14): a restored provider lost them.
	serr := h.mailVerifySenders(ctx, api)
	if serr != nil {
		log.Printf("mail: checking the mail senders' passwords (retrying): %v", serr)
	}
	if !h.reconcileAllMailPasswords(ctx, api, &st) || serr != nil {
		return
	}
	if all {
		s.mu.Lock()
		s.reconAll, s.reconciled = false, true
		s.mu.Unlock()
	}
	if restore {
		h.mu.Lock()
		t := st.RestoredAt.UTC()
		prev := h.st.Mail.RestoreHandled
		h.st.Mail.RestoreHandled = &t
		if err := h.saveStateLocked(); err != nil {
			h.st.Mail.RestoreHandled = prev
			log.Printf("mail: recording the restore handled failed (it runs again): %v", err)
		}
		h.mu.Unlock()
	}
}

// reconcileAllMailPasswords reconciles everyone with active rows (at
// most mailReconcileConcurrency at once, each under their own lock), with
// mailctl's status st read once (nil: each reads it when needed): true
// when every person reconciled.
func (h *Hub) reconcileAllMailPasswords(ctx context.Context, api MailAPI, st *mailprovider.Status) bool {
	m, err := h.membership(ctx)
	if err != nil {
		log.Printf("mail: reconciling the mail passwords: the directory can't be read: %v", err)
		return false
	}
	h.mu.RLock()
	users := make([]string, 0, len(h.st.MailCredentials))
	for u := range h.st.MailCredentials {
		users = append(users, u)
	}
	h.mu.RUnlock()
	sort.Strings(users)
	var failed atomic.Bool
	var wg sync.WaitGroup
	sem := make(chan struct{}, mailReconcileConcurrency)
	for _, u := range users {
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			if err := h.reconcileMailPasswordsWith(ctx, api, u, m.UUIDs[u], st); err != nil {
				log.Printf("mail: reconciling %s's mail passwords: %v", u, err)
				failed.Store(true)
			}
		}()
	}
	wg.Wait()
	return !failed.Load()
}

// mailMarkLeft ends the active rows created under each removed account's
// uuid (revoke_leave: the holder left mail_users, was deleted or
// re-created), audited with the count.
func (h *Hub) mailMarkLeft(removed map[string]string) {
	now := h.mailNow()
	users := make([]string, 0, len(removed))
	for u := range removed {
		users = append(users, u)
	}
	sort.Strings(users)
	for _, u := range users {
		h.mu.Lock()
		n := 0
		rows := h.st.MailCredentials[u]
		for i := range rows {
			if rows[i].Active() && rows[i].UUID == removed[u] {
				t := now
				rows[i].RevokedAt, rows[i].Reason = &t, state.MailCredentialReasonRevokeLeave
				n++
			}
		}
		if n > 0 {
			h.saveLocked()
		}
		h.mu.Unlock()
		if n > 0 {
			h.auditOp(directory.Human("hub"), "mail_credential.revoke_leave", u, fmt.Sprintf("count=%d", n), nil)
		}
	}
}

// RevokeOwnMailPassword revokes one of the caller's mail passwords (by
// the Hub's id): 204 also when it was already gone; another person's id
// is 404.
func (h *Hub) RevokeOwnMailPassword(ctx context.Context, user, id string) error {
	user = strings.ToLower(user)
	return h.revokeMailPassword(ctx, user, id, directory.Human(user))
}

// AdminRevokeMailPassword revokes one of user's mail passwords for an
// administrator or a sign_in_help holder (the route checks who; contract
// §19.9). Admins revoke, never create.
func (h *Hub) AdminRevokeMailPassword(ctx context.Context, user, id string, actor directory.Actor) error {
	if strings.TrimSpace(actor.User) == "" {
		return statusErr(http.StatusBadRequest, "no signed-in user to audit the change as")
	}
	return h.revokeMailPassword(ctx, strings.ToLower(user), id, actor)
}

func (h *Hub) revokeMailPassword(ctx context.Context, user, id string, actor directory.Actor) (err error) {
	defer func() {
		if err != nil && isRefusal(err) {
			return
		}
		h.auditOp(actor, "mail_credential.revoke", user, "id="+id+" actor="+actor.User, err)
	}()
	unlock := h.mailPersonLock(user)
	defer unlock()
	h.mu.RLock()
	var row *state.MailCredential
	for _, c := range h.st.MailCredentials[user] {
		if c.ID == id {
			c := c
			row = &c
		}
	}
	h.mu.RUnlock()
	if row == nil {
		return errNoMailPassword
	}
	if !row.Active() {
		return nil
	}
	// The username's current account (it may have been re-created with a
	// new uuid since the row was made).
	m, err := h.membership(ctx)
	if err != nil {
		return err
	}
	cur := m.UUIDs[user]
	if cur == "" {
		// The username isn't known (yet): decide nothing (fail closed).
		return errMailNotReady
	}
	api, err := h.mailUp(ctx)
	if err != nil {
		return err
	}
	if cur != row.UUID {
		// The row's holder is gone (the username was re-created): revoke
		// it in the former account (by its uuid, parked or not); the row
		// ends only on mailctl's 204.
		if err := api.RevokeCredential(ctx, row.UUID, row.StalwartID); err != nil {
			log.Printf("mail: revoking %s's former mail password %s: %v", user, id, err)
			return errMailNotReady
		}
		return h.endMailRow(user, id, actor.User, state.MailCredentialReasonRevokeLeave)
	}
	// Delete only the password this row stands for: a reused Stalwart id
	// may name a newer password now.
	live, lerr := api.Credentials(ctx, cur)
	if lerr != nil && mailprovider.StatusOf(lerr) != http.StatusNotFound {
		return errMailDown
	}
	if matchLive(*row, cur, live) {
		// Marked only after mailctl destroyed it; a failure leaves the
		// row active (503).
		if err := api.RevokeCredential(ctx, row.UUID, row.StalwartID); err != nil {
			log.Printf("mail: revoking %s's mail password %s: %v", user, id, err)
			return errMailDown
		}
	}
	// Not live (mailctl's list is the confirmation: it is gone already).
	saveErr := h.endMailRow(user, id, actor.User, state.MailCredentialReasonRevoked)
	// Stalwart keeps sessions opened with it alive: restart mail.
	h.goBackground(func() {
		rctx, cancel := context.WithTimeout(context.Background(), mailRestartTimeout+5*time.Second)
		defer cancel()
		h.mailRestart(rctx, "a revoked mail password")
	})
	return saveErr
}

// mobileConfig is an unsigned Apple configuration profile for the
// account (com.apple.mail.managed: IMAP host:993 SSL, SMTP host:465 SSL,
// the login for both, the password for both). The password is never put
// in a Go string: the profile is rendered with a random slot and the
// password's XML-escaped bytes copied into a fresh buffer; every
// intermediate buffer is zeroed.
func mobileConfig(host, login, displayName, label string, pw []byte) ([]byte, error) {
	var slotB [16]byte
	rand.Read(slotB[:])
	slot := "PORTCULLIS-SLOT-" + hex.EncodeToString(slotB[:])
	uuid := func() string {
		var b [16]byte
		rand.Read(b[:])
		b[6] = b[6]&0x0f | 0x40
		b[8] = b[8]&0x3f | 0x80
		x := hex.EncodeToString(b[:])
		return strings.ToUpper(x[0:8] + "-" + x[8:12] + "-" + x[12:16] + "-" + x[16:20] + "-" + x[20:])
	}
	if displayName == "" {
		displayName = login
	}
	acct := map[string]any{
		"PayloadType":                            "com.apple.mail.managed",
		"PayloadVersion":                         1,
		"PayloadIdentifier":                      "portcullis.mail." + login + ".account",
		"PayloadUUID":                            uuid(),
		"PayloadDisplayName":                     "Mail: " + login,
		"EmailAccountDescription":                login + " (" + label + ")",
		"EmailAccountName":                       displayName,
		"EmailAccountType":                       "EmailTypeIMAP",
		"EmailAddress":                           login,
		"IncomingMailServerAuthentication":       "EmailAuthPassword",
		"IncomingMailServerHostName":             host,
		"IncomingMailServerPortNumber":           mailIMAPSPort,
		"IncomingMailServerUseSSL":               true,
		"IncomingMailServerUsername":             login,
		"IncomingPassword":                       slot,
		"OutgoingMailServerAuthentication":       "EmailAuthPassword",
		"OutgoingMailServerHostName":             host,
		"OutgoingMailServerPortNumber":           mailSubmissionsPort,
		"OutgoingMailServerUseSSL":               true,
		"OutgoingMailServerUsername":             login,
		"OutgoingPassword":                       slot,
		"OutgoingPasswordSameAsIncomingPassword": true,
	}
	prof := map[string]any{
		"PayloadContent":     []any{acct},
		"PayloadDisplayName": "Mail for " + login,
		"PayloadIdentifier":  "portcullis.mail." + login,
		"PayloadType":        "Configuration",
		"PayloadUUID":        uuid(),
		"PayloadVersion":     1,
	}
	tmpl, err := plist.MarshalIndent(prof, plist.XMLFormat, "  ")
	if err != nil {
		return nil, err
	}
	// esc never grows (5 bytes per input byte at most), so no abandoned
	// copy; it is zeroed on every path.
	var esc bytes.Buffer
	esc.Grow(len(pw) * 5)
	defer func() {
		b := esc.Bytes()
		b = b[:cap(b)]
		for i := range b {
			b[i] = 0
		}
	}()
	for _, c := range pw {
		switch c {
		case '&':
			esc.WriteString("&amp;")
		case '<':
			esc.WriteString("&lt;")
		case '>':
			esc.WriteString("&gt;")
		default:
			if c < 0x20 || c == 0x7f {
				return nil, errors.New("the password has a control byte")
			}
			esc.WriteByte(c)
		}
	}
	// One allocation of the final size (bytes.ReplaceAll counts first).
	return bytes.ReplaceAll(tmpl, []byte(slot), esc.Bytes()), nil
}

// endMailRow ends user's active row id with reason (by: revoked_by).
func (h *Hub) endMailRow(user, id, by, reason string) error {
	now := h.mailNow()
	h.mu.Lock()
	defer h.mu.Unlock()
	rows := h.st.MailCredentials[user]
	for i := range rows {
		if rows[i].ID == id && rows[i].Active() {
			rows[i].RevokedAt, rows[i].RevokedBy, rows[i].Reason = &now, by, reason
		}
	}
	return h.saveStateLocked()
}

// errMailStillRemoving: the username's former account is still being
// removed.
func errMailStillRemoving(user string) error {
	return statusErr(http.StatusConflict, "mail for %s is still being removed: try again after the removal", user)
}

// mailStillRemoving: user is in the pending mass removal, or the last
// accepted document lists user under a uuid other than uuid.
func (h *Hub) mailStillRemoving(user, uuid string) bool {
	h.mu.RLock()
	p := h.st.Mail.PendingRemoval
	if p != nil {
		for _, a := range p.Accounts {
			if a.Username == user {
				h.mu.RUnlock()
				return true
			}
		}
	}
	h.mu.RUnlock()
	s := &h.mailState
	s.mu.Lock()
	last := s.last
	s.mu.Unlock()
	if last == nil {
		last, _ = h.loadMailLast()
	}
	if last != nil {
		for _, a := range last.Accounts {
			if a.Username == user && a.UUID != uuid {
				return true
			}
		}
	}
	return false
}
