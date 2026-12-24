package hub

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/directory"
)

// Step states (contract §11.7 "The op record").
const (
	StepWaiting = "waiting"
	StepRunning = "running"
	StepDone    = "done"
	StepFailed  = "failed"
	StepStopped = "stopped" // cut short by a Stop or by a Hub stop
	StepUndone  = "undone"  // its effect reversed by a Stop's undo
)

// UndoPrefix starts the key of every undo step a Stop appends
// ("undo:down", "undo:volumes", …).
const UndoPrefix = "undo:"

// Kinds of Created entries (Progress.Created).
const (
	CreatedVolumes         = "volumes"
	CreatedKeycloakClients = "keycloak_clients"
	CreatedGroups          = "groups"
)

// progressThrottle: a running step's percent and detail are written at
// most this often (contract §11.7); every other change at once.
const progressThrottle = 500 * time.Millisecond

// detailMax clips a step's detail (one line, redacted first).
const detailMax = 300

// VolumeProgress is one volume of a backup or restore step (Step.Volumes).
type VolumeProgress struct {
	Volume     string `json:"volume"` // the engine volume name, e.g. pc-nextcloud-family_data
	DoneBytes  int64  `json:"done_bytes"`
	TotalBytes int64  `json:"total_bytes"` // 0 = unknown
}

// Step is one step of an operation's op record.
type Step struct {
	Key       string     `json:"key"`
	Label     string     `json:"label"`
	State     string     `json:"state"`
	Percent   *int       `json:"percent,omitempty"`
	Detail    string     `json:"detail,omitempty"`
	StartedAt *time.Time `json:"started_at,omitempty"`
	EndedAt   *time.Time `json:"ended_at,omitempty"`
	// OpID: a batch's per-app step only (update_batch, db_upgrade_batch):
	// the op id of that app's own operation once it was accepted (Link);
	// absent for an app skipped before its operation started.
	OpID string `json:"op_id,omitempty"`
	// Images: a pull step only (a start's images, an update's or a
	// database upgrade's pull): one entry per image, in the detail's order.
	Images []ImagePull `json:"images,omitempty"`
	// Volumes: a backup or restore step (volume:<key> or volumes): one
	// entry per volume being copied.
	Volumes []VolumeProgress `json:"volumes,omitempty"`
	// Outcome: a batch's per-app step only, once that app's turn ended
	// (Outcome*); the detail says the same in words.
	Outcome string `json:"outcome,omitempty"`
	// Changes: a batch's per-app step only, when its outcome is
	// OutcomeUpdated (Updated): what changed, the app's UpdateView having
	// none left once it is updated.
	Changes []UpdateChange `json:"changes,omitempty"`
}

// ImagePull is one image of a pull step (Step.Images).
type ImagePull struct {
	Ref   string `json:"ref"`   // the detail's name for it (no digest), redacted like the detail
	State string `json:"state"` // ImageWaiting, ImagePulling, …
	Done  int64  `json:"done"`  // bytes
	Total int64  `json:"total"` // bytes; 0 until known
	Sized bool   `json:"sized"` // Total is known
}

// An image's states (ImagePull.State; contract §11.7 "The op record").
const (
	ImageWaiting   = "waiting"
	ImagePulling   = "pulling"
	ImageDone      = "done"
	ImageLeft      = "left" // left to compose's create (a start's)
	ImageFailed    = "failed"
	ImageCancelled = "cancelled" // another image's failure cancelled it
	ImageBackoff   = "backoff"   // the worker said wait (a 429)
)

// A batch's per-app outcomes (Step.Outcome; contract §11.7).
const (
	OutcomeUpdated    = "updated" // the database batch's "upgraded" too
	OutcomeFailed     = "failed"
	OutcomeSkipped    = "skipped"
	OutcomeNotStarted = "not_started"
	OutcomeStopped    = "stopped"
)

// Created is what an operation made, written as it happens: a Stop
// undoes exactly these entries (nothing is inferred at Stop time).
type Created struct {
	Volumes         []string `json:"volumes"`
	KeycloakClients []string `json:"keycloak_clients"`
	Groups          []string `json:"groups"`
}

// MarshalJSON writes the three lists always, possibly empty.
func (c Created) MarshalJSON() ([]byte, error) {
	type plain Created
	p := plain(c)
	for _, l := range []*[]string{&p.Volumes, &p.KeycloakClients, &p.Groups} {
		if *l == nil {
			*l = []string{}
		}
	}
	return json.Marshal(p)
}

func (c *Created) clone() *Created {
	if c == nil {
		return nil
	}
	return &Created{Volumes: slices.Clone(c.Volumes), KeycloakClients: slices.Clone(c.KeycloakClients), Groups: slices.Clone(c.Groups)}
}

// Progress reports an operation's steps into its op record (recordOp:
// memory and <data>/ops/<id>.json). A nil *Progress is valid: every
// method is a no-op (progressFrom of a context without one).
//
// Nothing is written before the operation is accepted (startAsync's
// ready): a refusal leaves no record. Details are redacted with the
// instance's secretRedactor when written; so, like finishOp, its methods
// must never be called with h.mu held.
type Progress struct {
	h      *Hub
	id, op string

	mu sync.Mutex
	// rec is the running record, details unredacted (only written
	// copies are redacted).
	rec    OpRecord
	live   bool // accepted: changes are written
	closed bool // ended: nothing is written any more
	// cancel cancels the operation's context (cancelOp).
	cancel context.CancelFunc
	// stopper: the admin whose Stop was accepted (cancelOp; with via /
	// client) — the undo acts as them (an enable's undo:groups).
	stopper directory.Actor
	// finishing: the operation passed its commit gate (CloseStop): a Stop
	// is refused "finishing" from then on.
	finishing bool
	// The percent throttle.
	lastWrite  time.Time
	dirty      bool
	flushArmed bool
	// extra: the values the errors it was given carry for redaction
	// (secretsOf: a restore's archive secrets), redacted from every
	// detail together with the instance's set.
	extra []string
	// warns: the warnings reported while it runs (Warn, WarnCoded,
	// AddWarnings), unredacted, each text once — the one list the
	// record's Warnings and WarningDetails are built from (rec's stay
	// empty).
	warns []OpWarning
	// prior: a default instance's settings before its first create
	// (createEntry), for the create's undo; never written.
	prior *priorSettings
}

// setPriorSettings keeps what createEntry answered for the undo.
func (p *Progress) setPriorSettings(prior *priorSettings) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.prior = prior
}

// priorSettings is what setPriorSettings kept (nil: none).
func (p *Progress) priorSettings() *priorSettings {
	if p == nil {
		return nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.prior
}

// newProgress is the reporter for op on id with its planned steps (each
// "waiting" unless set). steps nil: an operation that reports no
// progress and can't be stopped.
func (h *Hub) newProgress(id, op string, steps []Step) *Progress {
	p := &Progress{h: h, id: id, op: op}
	p.rec.Op = op
	if steps != nil {
		p.rec.Steps = make([]Step, len(steps))
		copy(p.rec.Steps, steps)
		for i := range p.rec.Steps {
			if p.rec.Steps[i].State == "" {
				p.rec.Steps[i].State = StepWaiting
			}
		}
		p.rec.Created = &Created{}
		p.rec.Stoppable = true
	}
	return p
}

type progressKey struct{}

// withProgress is ctx carrying p.
func withProgress(ctx context.Context, p *Progress) context.Context {
	return context.WithValue(ctx, progressKey{}, p)
}

// progressFrom is the operation's reporter in ctx (nil: none; its
// methods are then no-ops).
func progressFrom(ctx context.Context) *Progress {
	if ctx == nil {
		return nil
	}
	p, _ := ctx.Value(progressKey{}).(*Progress)
	return p
}

func (p *Progress) now() time.Time {
	if p.h != nil && p.h.progressNow != nil {
		return p.h.progressNow().UTC()
	}
	return time.Now().UTC()
}

// stepLocked is key's step; add: append it (label = key) when missing.
func (p *Progress) stepLocked(key string, add bool) *Step {
	for i := range p.rec.Steps {
		if p.rec.Steps[i].Key == key {
			return &p.rec.Steps[i]
		}
	}
	if !add {
		return nil
	}
	p.rec.Steps = append(p.rec.Steps, Step{Key: key, Label: key, State: StepWaiting})
	return &p.rec.Steps[len(p.rec.Steps)-1]
}

// stoppedLocked settles a running step for a Stop: stopped; a batch's
// per-app step (the app whose turn it was) also gets OutcomeStopped —
// that app's own operation runs on to its end, on its own record.
func (p *Progress) stoppedLocked(s *Step, t time.Time) {
	s.State = StepStopped
	s.EndedAt = &t
	if p.op == OpUpdateBatch || p.op == OpDBUpgradeBatch {
		s.Outcome = OutcomeStopped
	}
}

// frozen: a step a Stop (or the undo) already settled — the forward
// work still unwinding never changes it again.
func frozen(s *Step) bool { return s.State == StepStopped || s.State == StepUndone }

// AddStep appends a waiting step (an undo step, "undo:<name>") unless
// key is listed.
func (p *Progress) AddStep(key, label string) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.stepLocked(key, false) != nil {
		return
	}
	s := p.stepLocked(key, true)
	if label != "" {
		s.Label = label
	}
	p.writeLocked()
}

// Start marks key running (appended when not planned).
func (p *Progress) Start(key string) {
	if p == nil {
		return
	}
	p.mu.Lock()
	s := p.stepLocked(key, true)
	// While a Stop's undo runs, no forward step starts any more (only
	// the undo's own steps).
	idle := p.rec.Stopping && s.State == StepWaiting && !strings.HasPrefix(key, UndoPrefix)
	if !frozen(s) && !idle {
		t := p.now()
		s.State, s.StartedAt, s.EndedAt, s.Percent, s.Detail, s.Images, s.Outcome, s.Changes = StepRunning, &t, nil, nil, "", nil, "", nil
		p.writeLocked()
	}
	p.mu.Unlock()
	if p.h != nil && p.h.testHookStepStart != nil {
		p.h.testHookStepStart(p.op, key)
	}
}

// Percent sets a running step's percentage (clamped to 0–100) and its
// one-line detail; written at most every progressThrottle (the last
// value is flushed after it).
func (p *Progress) Percent(key string, pct int, detail string) {
	p.percent(key, pct, detail, nil, nil, false, false)
}

// Images is Percent for a pull step, with its images: one entry per
// image (Step.Images, copied), written with the percent and the detail.
func (p *Progress) Images(key string, pct int, detail string, images []ImagePull) {
	p.percent(key, pct, detail, images, nil, true, false)
}

// Volumes sets a running step's percentage, detail, and per-volume progress
// (Step.Volumes, copied); written at most every progressThrottle like Percent.
func (p *Progress) Volumes(key string, pct int, detail string, vols []VolumeProgress) {
	p.percent(key, pct, detail, nil, vols, false, true)
}

// VolumesThrottled is DetailThrottled with the step's per-volume progress
// (Step.Volumes, copied); Percent is left as it is (a backup's volume
// copy stays indeterminate). Written at most every progressThrottle.
func (p *Progress) VolumesThrottled(key, detail string, vols []VolumeProgress) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	s := p.stepLocked(key, false)
	if s == nil || s.State != StepRunning {
		return
	}
	s.Detail = detail
	s.Volumes = slices.Clone(vols)
	p.throttledLocked()
}

func (p *Progress) percent(key string, pct int, detail string, images []ImagePull, vols []VolumeProgress, withImages, withVolumes bool) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	s := p.stepLocked(key, false)
	if s == nil || (s.State != StepRunning && s.State != StepWaiting) {
		return
	}
	pct = min(max(pct, 0), 100)
	s.Percent, s.Detail = &pct, detail
	if withImages {
		s.Images = slices.Clone(images)
	}
	if withVolumes {
		s.Volumes = slices.Clone(vols)
	}
	if s.State == StepWaiting {
		// A change of state is written at once; only the percent and
		// detail of a running step are throttled.
		t := p.now()
		s.State, s.StartedAt = StepRunning, &t
		p.writeLocked()
		return
	}
	p.throttledLocked()
}

// Outcome sets a batch's per-app step's outcome (Outcome*) and its
// detail (the same in words), written at once; a step a Stop already
// settled keeps its own (OutcomeStopped, stoppedLocked).
func (p *Progress) Outcome(key, outcome, detail string) {
	p.outcome(key, outcome, detail, nil)
}

// Updated is Outcome(key, OutcomeUpdated, detail) with what changed
// (Step.Changes, copied; its refs redacted when written, like the detail:
// a batch's caller redacts them with the app's set first, appChanges).
func (p *Progress) Updated(key, detail string, changes []UpdateChange) {
	p.outcome(key, OutcomeUpdated, detail, changes)
}

func (p *Progress) outcome(key, outcome, detail string, changes []UpdateChange) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if s := p.stepLocked(key, false); s != nil && !frozen(s) {
		s.Outcome, s.Detail, s.Changes = outcome, detail, slices.Clone(changes)
		p.writeLocked()
	}
}

// Detail sets a step's one-line detail (no percent), written at once.
func (p *Progress) Detail(key, detail string) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if s := p.stepLocked(key, false); s != nil && !frozen(s) {
		s.Detail = detail
		p.writeLocked()
	}
}

// Link records on a batch's step key the op id of the operation it
// started for that step (the app's own update or db_upgrade, once
// accepted), written at once. Also on a step a Stop already settled: it
// only says where that app's own record is. An op id that isn't 16
// lowercase hex digits, or a key that isn't planned, changes nothing.
func (p *Progress) Link(key, opID string) {
	if p == nil || !OpIDRe.MatchString(opID) {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if s := p.stepLocked(key, false); s != nil && s.OpID != opID {
		s.OpID = opID
		p.writeLocked()
	}
}

// planned is p when key is one of its steps, else nil (a nil reporter's
// methods are no-ops): code shared by several operations reports a step
// only into the one that planned it (Start would append it).
func (p *Progress) planned(key string) *Progress {
	if p.Has(key) {
		return p
	}
	return nil
}

// stopActor is the admin whose Stop was accepted.
func (p *Progress) stopActor() directory.Actor {
	if p == nil {
		return directory.Actor{}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.stopper
}

// snapshot is a copy of the running record (steps and created cloned,
// details unredacted).
func (p *Progress) snapshot() OpRecord {
	p.mu.Lock()
	defer p.mu.Unlock()
	r := p.rec
	r.Created = p.rec.Created.clone()
	r.Steps = slices.Clone(p.rec.Steps)
	r.Before = maps.Clone(p.rec.Before)
	return r
}

// Done marks key done (a measured step at 100 %).
func (p *Progress) Done(key string) {
	if p == nil {
		return
	}
	p.endLocked(key, StepDone, nil)
}

// Fail marks key failed; err's text is its detail.
func (p *Progress) Fail(key string, err error) {
	if p == nil {
		return
	}
	p.endLocked(key, StepFailed, err)
}

// Undone marks a forward step whose effect an undo step reversed.
func (p *Progress) Undone(key string) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if s := p.stepLocked(key, false); s != nil {
		s.State = StepUndone
		p.writeLocked()
	}
}

// SetScanResult stores the numeric scan result in the operation record
// (doctor scan only).
func (p *Progress) SetScanResult(scan *ScanResult) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.rec.Scan = scan
	p.writeLocked()
}

func (p *Progress) endLocked(key, state string, err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	s := p.stepLocked(key, true)
	if frozen(s) {
		return
	}
	t := p.now()
	if s.StartedAt == nil {
		s.StartedAt = &t
	}
	s.State, s.EndedAt = state, &t
	if state == StepDone && s.Percent != nil {
		hundred := 100
		s.Percent = &hundred
	}
	if err != nil {
		p.extra = append(p.extra, secretsOf(err)...)
		s.Detail = err.Error()
	}
	p.writeLocked()
}

// DetailThrottled sets a running step's one-line detail like Percent
// does, without a percentage (an indeterminate step: a backup's volume
// copy, whose size isn't known): written at most every progressThrottle.
func (p *Progress) DetailThrottled(key, detail string) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	s := p.stepLocked(key, false)
	if s == nil || s.State != StepRunning {
		return
	}
	s.Detail = detail
	p.throttledLocked()
}

// Redact adds values to redact from every detail and warning of the
// record from now on (a restore's archive secrets, a deleted instance's
// values once its files are gone), like the extras of the errors it is
// given.
func (p *Progress) Redact(values []string) {
	if p == nil || len(values) == 0 {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.extra = append(p.extra, values...)
}

// RolledBack marks the record rolled_back (a stopped restore was rolled
// back from its pre-restore backup, §11.6): kept in the stopped record.
func (p *Progress) RolledBack() {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.rec.RolledBack = true
	p.writeLocked()
}

// Has: key is one of the operation's steps (planned or added).
func (p *Progress) Has(key string) bool {
	if p == nil {
		return false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.stepLocked(key, false) != nil
}

// Warn adds a warning (code "other") to the operation's record, written
// at once and kept in its final record after the operation's own
// warnings (once each; redacted like the details).
func (p *Progress) Warn(text string) {
	p.AddWarnings(OpWarning{Code: "other", Text: text})
}

// WarnCoded is Warn with a code and what the warning concerns (opt's
// Setting, Path, Volume; its Text and Code are set from text and code).
func (p *Progress) WarnCoded(code, text string, opt OpWarning) {
	opt.Code, opt.Text = code, text
	p.AddWarnings(opt)
}

// AddWarnings adds coded warnings (a result's, e.g. RestoreResult's
// WarningDetails) in order, each text once, written at once. The final
// record codes each of the operation's own warnings with the entry of the
// same text (else "other"): Warnings and WarningDetails are both built
// from these entries (recordLocked, finish).
func (p *Progress) AddWarnings(ws ...OpWarning) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	added := false
	for _, w := range ws {
		if w.Text == "" || slices.ContainsFunc(p.warns, func(x OpWarning) bool { return x.Text == w.Text }) {
			continue
		}
		if w.Code == "" {
			w.Code = "other"
		}
		p.warns = append(p.warns, w)
		added = true
	}
	if added {
		p.writeLocked()
	}
}

// mergeWarnings is a final record's warning entries: own (the
// operation's answer) in its order, each the reported entry with its text
// (else code "other"), then the reported ones own doesn't name.
func mergeWarnings(own []string, reported []OpWarning) []OpWarning {
	var all []OpWarning
	for _, w := range own {
		d := OpWarning{Text: w, Code: "other"}
		if i := slices.IndexFunc(reported, func(x OpWarning) bool { return x.Text == w }); i >= 0 {
			d = reported[i]
		}
		all = append(all, d)
	}
	for _, d := range reported {
		if !slices.Contains(own, d.Text) {
			all = append(all, d)
		}
	}
	return all
}

// redactWarnings is ws as written: each entry's text and path redacted
// and clipped once; Warnings[i] is WarningDetails[i].Text.
func redactWarnings(redact func(string) string, ws []OpWarning) ([]string, []OpWarning) {
	texts := make([]string, len(ws))
	details := make([]OpWarning, len(ws))
	for i, w := range ws {
		w.Text = clipRunes(redact(w.Text), 600)
		if w.Path != "" {
			w.Path = clipRunes(redact(w.Path), 600)
		}
		texts[i], details[i] = w.Text, w
	}
	return texts, details
}

// Created records something the operation made (kind CreatedVolumes,
// CreatedKeycloakClients or CreatedGroups), persisted at once: a Stop —
// also of an interrupted operation — undoes exactly these.
func (p *Progress) Created(kind, name string) {
	if p == nil || name == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.rec.Created == nil {
		p.rec.Created = &Created{}
	}
	var l *[]string
	switch kind {
	case CreatedVolumes:
		l = &p.rec.Created.Volumes
	case CreatedKeycloakClients:
		l = &p.rec.Created.KeycloakClients
	case CreatedGroups:
		l = &p.rec.Created.Groups
	default:
		log.Printf("ops: %s %s: unknown created kind %q (%s)", p.op, p.id, kind, name)
		return
	}
	if slices.Contains(*l, name) {
		return
	}
	*l = append(*l, name)
	p.writeLocked()
}

// Before records what a Stop puts back (key → value), persisted at once
// (OpRecord.Before): an undo — also of an interrupted record — reads it
// from the record.
func (p *Progress) Before(key, value string) {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.rec.Before == nil {
		p.rec.Before = map[string]string{}
	}
	if v, ok := p.rec.Before[key]; ok && v == value {
		return
	}
	p.rec.Before[key] = value
	p.writeLocked()
}

// NoReturn marks the operation past its point of no return
// (point_of_no_return true, stoppable false). When a Stop was accepted
// first it changes nothing: cancelOp cancels the context under the same
// lock, so a caller checks ctx.Err() right after NoReturn and undoes
// instead of going on.
func (p *Progress) NoReturn() {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.rec.Stopping {
		return
	}
	p.rec.PointOfNoReturn, p.rec.Stoppable = true, false
	p.writeLocked()
}

// CloseStop is the commit gate of an operation that can't be undone
// once it commits (an enable's commit): false when a Stop was accepted
// first (the caller runs the undo instead of committing); else the
// operation is no longer stoppable (stoppable false, written) and a
// Stop is refused 409 "finishing" — atomically with cancelOp, under
// p.mu. Idempotent; a nil reporter (no Stop possible) is true.
func (p *Progress) CloseStop() bool {
	if p == nil {
		return true
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.rec.Stopping {
		return false
	}
	if !p.finishing {
		p.finishing = true
		p.rec.Stoppable = false
		p.writeLocked()
	}
	return true
}

// Stopping: a Stop was accepted (the operation runs its undo).
func (p *Progress) Stopping() bool {
	if p == nil {
		return false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.rec.Stopping
}

// throttledLocked writes now when the last write is progressThrottle
// old, else once that much has passed.
func (p *Progress) throttledLocked() {
	if !p.live || p.closed {
		return
	}
	wait := progressThrottle - p.now().Sub(p.lastWrite)
	if wait <= 0 {
		p.writeLocked()
		return
	}
	p.dirty = true
	if p.flushArmed {
		return
	}
	p.flushArmed = true
	after := realAfterFunc
	if p.h != nil && p.h.progressAfter != nil {
		after = p.h.progressAfter
	}
	after(wait, p.flush)
}

func (p *Progress) flush() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.flushArmed = false
	if p.dirty {
		p.writeLocked()
	}
}

// writeLocked stores the record (redacted) once the operation is
// accepted and until it ended.
func (p *Progress) writeLocked() {
	if !p.live || p.closed {
		return
	}
	// Never over another operation's running record (finish).
	p.h.recordOpUnlessOther(p.id, p.recordLocked())
	p.lastWrite, p.dirty = p.now(), false
}

// recordLocked is the record as written: a copy whose step details are
// redacted (secretRedactor, then one line, then clipped).
func (p *Progress) recordLocked() OpRecord {
	r := p.rec
	r.Created = p.rec.Created.clone()
	r.Before = maps.Clone(p.rec.Before)
	if p.rec.Steps != nil {
		r.Steps = make([]Step, len(p.rec.Steps))
		copy(r.Steps, p.rec.Steps)
	}
	// Copy Scan if present
	if p.rec.Scan != nil {
		scan := *p.rec.Scan
		scan.SkippedPaths = slices.Clone(p.rec.Scan.SkippedPaths)
		r.Scan = &scan
	}
	var redact func(string) string
	r.Warnings, r.WarningDetails = nil, nil
	if len(p.warns) > 0 {
		redact = p.h.secretRedactor(p.id, p.extra)
		r.Warnings, r.WarningDetails = redactWarnings(redact, p.warns)
	}
	for i := range r.Steps {
		s := &r.Steps[i]
		if s.Percent != nil {
			v := *s.Percent
			s.Percent = &v
		}
		if s.Detail == "" && s.Images == nil && s.Changes == nil {
			continue
		}
		if redact == nil {
			redact = p.h.secretRedactor(p.id, p.extra)
		}
		if s.Detail != "" {
			s.Detail = clipRunes(oneLine(redact(s.Detail)), detailMax)
		}
		if s.Images != nil {
			imgs := make([]ImagePull, len(s.Images))
			for j, im := range s.Images {
				im.Ref = clipRunes(oneLine(redact(im.Ref)), detailMax)
				imgs[j] = im
			}
			s.Images = imgs
		}
		if s.Changes != nil {
			chs := make([]UpdateChange, len(s.Changes))
			for j, c := range s.Changes {
				c.From, c.To = clipRunes(oneLine(redact(c.From)), detailMax), clipRunes(oneLine(redact(c.To)), detailMax)
				c.Advisories = slices.Clone(c.Advisories)
				chs[j] = c
			}
			s.Changes = chs
		}
	}
	return r
}

// oneLine joins s's lines with spaces.
func oneLine(s string) string {
	return strings.Join(strings.Fields(strings.NewReplacer("\r", " ", "\n", " ").Replace(s)), " ")
}

// begin accepts the operation: running since now, written from here on.
func (p *Progress) begin(opID, actor string, cancel context.CancelFunc) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.rec.OpID, p.rec.Actor, p.rec.At, p.rec.Running = opID, actor, p.now(), true
	p.cancel = cancel
	p.live = true
	// The lock is held: this operation's record replaces whatever is
	// there (a finished one, or one an earlier operation is still
	// writing after its lock release).
	p.h.recordOp(p.id, p.recordLocked())
	p.lastWrite = p.now()
}

// finish merges the operation's progress into its final record r and
// writes it; nothing is written after it. Steps still running end
// stopped (a Stop was accepted) or failed (an error); an operation that
// stopped (contract §11.7 "Stopped") is ok false with no error, one
// whose undo failed keeps the error and stays stoppable.
func (p *Progress) finish(r OpRecord, err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	cur := p.recordLocked()
	stopping := cur.Stopping
	stopped := stopping && isStopErr(err)
	undoFailed := stopping && err != nil && !stopped
	end := p.now()
	for i := range cur.Steps {
		s := &cur.Steps[i]
		if s.State != StepRunning {
			continue
		}
		switch {
		case stopping && !strings.HasPrefix(s.Key, UndoPrefix):
			p.stoppedLocked(s, end) // sets State, EndedAt and Outcome
		case err != nil && !stopped:
			s.State, s.EndedAt = StepFailed, &end
		default:
			s.State, s.EndedAt = StepDone, &end
		}
	}
	r.OpID, r.Steps, r.Created, r.Before, r.Scan = cur.OpID, cur.Steps, cur.Created, cur.Before, cur.Scan
	// The final warnings (r.Warnings in: the operation's own answer; any
	// r.WarningDetails in is ignored): one entry list (mergeWarnings) is
	// redacted like the record's (a restore's archive secrets: Redact, the
	// errors' extras) and feeds both lists, so WarningDetails[i].Text ==
	// Warnings[i] by construction.
	r.WarningDetails = nil
	if all := mergeWarnings(r.Warnings, p.warns); len(all) > 0 {
		r.Warnings, r.WarningDetails = redactWarnings(p.h.secretRedactor(p.id, p.extra), all)
	}
	r.StoppedBy, r.StoppedAt, r.PointOfNoReturn = cur.StoppedBy, cur.StoppedAt, cur.PointOfNoReturn
	r.Running, r.Stopping, r.Stoppable, r.Interrupted = false, false, false, false
	switch {
	case stopped:
		// A stopped restore rolled back from its pre-restore backup keeps
		// rolled_back (RolledBack); nothing else does.
		r.OK, r.Error, r.Output, r.Hint, r.HintAction, r.Status, r.RolledBack = false, "", "", "", "", 0, cur.RolledBack
	case undoFailed:
		// The undo failed: Stop again retries it.
		r.Stoppable = cur.Steps != nil
	}
	p.closed = true
	// fn released the instance's lock before returning: another
	// operation may already have accepted and written its running
	// record. Never overwrite it (its poller and the busy answer read
	// it); this operation's outcome is then only logged.
	if !p.h.recordOpUnlessOther(p.id, r) {
		log.Printf("ops: %s %s (%s) ended (ok=%v %s) after another operation started; its record is kept", p.op, p.id, r.OpID, r.OK, r.Error)
	}
}

// liveRecord is the record as written (recordLocked) while the
// operation is accepted and not ended; false otherwise.
func (p *Progress) liveRecord() (OpRecord, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.live || p.closed {
		return OpRecord{}, false
	}
	return p.recordLocked(), true
}

// stopAccepted: a Stop of this operation was accepted.
func (p *Progress) stopAccepted() bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.rec.StoppedAt != nil
}

// isStopErr: the operation ended because its context was cancelled by
// a Stop (its undo done).
func isStopErr(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, ErrStopped)
}

// ErrStopped is what an operation returns once a Stop's undo finished
// (as context.Canceled does).
var ErrStopped = statusErr(409, "the operation was stopped")

// opRun is a running operation in the stop registry (Hub.opRuns, keyed
// by the record's key — the instance id): its op id and its reporter
// (whose cancel cancels its context; the stopping actor is the record's
// stopped_by).
type opRun struct {
	opID string
	p    *Progress
}

func (h *Hub) registerOp(key string, run *opRun) {
	h.opRunsMu.Lock()
	defer h.opRunsMu.Unlock()
	if h.opRuns == nil {
		h.opRuns = map[string]*opRun{}
	}
	h.opRuns[key] = run
}

func (h *Hub) unregisterOp(key string, run *opRun) {
	h.opRunsMu.Lock()
	defer h.opRunsMu.Unlock()
	if h.opRuns[key] == run {
		delete(h.opRuns, key)
	}
}

// cancelOp accepts a Stop of id's running operation by actor: the
// record gets stopping, stopped_by and stopped_at, its running steps
// become stopped, and the operation's context is cancelled (it then
// runs its undo). 409 when nothing runs, when the operation is past its
// point of no return, when it can't be stopped or is already stopping;
// 401 without an actor. The HTTP route and the audit are StopOp's.
func (h *Hub) cancelOp(id string, actor directory.Actor) error {
	return h.cancelOpExpect(id, actor, "")
}

// cancelOpExpect is cancelOp of operation expectedOpID only ("" = any):
// another one running is ErrOpChanged, judged under p.mu, so a Stop never
// lands on an operation its caller didn't see.
func (h *Hub) cancelOpExpect(id string, actor directory.Actor, expectedOpID string) error {
	_, err := h.cancelOpRecord(id, actor, expectedOpID)
	return err
}

// cancelOpRecord is cancelOpExpect answering the stopping record as it was
// written under p.mu, before the cancel (HA follow-ups 4, item 5: the
// Stop's answer was read back after the cancel, and an operation that
// ended its undo at once — CI runs 47574781745 TestStopOpTool,
// 47523611384 TestBusyAndStopRoutes — answered "stopped", not stopping).
func (h *Hub) cancelOpRecord(id string, actor directory.Actor, expectedOpID string) (*OpRecord, error) {
	if actor.User == "" {
		return nil, statusErr(401, "no acting user")
	}
	h.opRunsMu.Lock()
	run := h.opRuns[id]
	h.opRunsMu.Unlock()
	if run == nil {
		return nil, statusErr(409, "no operation is running on %s", id)
	}
	p := run.p
	p.mu.Lock()
	defer p.mu.Unlock()
	switch {
	case expectedOpID != "" && p.rec.OpID != expectedOpID:
		return nil, ErrOpChanged
	case !p.live || p.closed || !p.rec.Running:
		return nil, statusErr(409, "no operation is running on %s", id)
	case p.rec.Stopping:
		return nil, statusErr(409, "the %s of %s is already stopping", p.op, id)
	case p.finishing:
		return nil, statusErr(409, "the %s of %s is finishing — it can no longer be stopped", p.op, id)
	case p.rec.PointOfNoReturn:
		return nil, statusErr(409, "the %s of %s is past the point of no return — finishing", p.op, id)
	case !p.rec.Stoppable:
		return nil, statusErr(409, "the %s of %s can't be stopped", p.op, id)
	}
	t := p.now()
	p.rec.Stopping, p.rec.Stoppable, p.rec.StoppedBy, p.rec.StoppedAt = true, false, actor.User, &t
	p.stopper = actor
	for i := range p.rec.Steps {
		if s := &p.rec.Steps[i]; s.State == StepRunning {
			p.stoppedLocked(s, t)
		}
	}
	p.writeLocked()
	stopping := p.recordLocked()
	// Under p.mu: a NoReturn after this sees Stopping, one before it was
	// refused above.
	if p.cancel != nil {
		p.cancel()
	}
	return &stopping, nil
}
