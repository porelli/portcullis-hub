package hostcare

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"
)

// A worker's host care is carried by its agent (contract §17.4 NEW (host
// care)): the Hub reads the status and writes the three documents through
// the agent's /v1/hostcare/… routes. Everything the agent answers is
// untrusted: the status is capped and strictly decoded here again.

// ErrOlderAgent: a worker's agent answered a host care route with its
// catch-all 404, a route it doesn't serve: it is older than the Hub. Never
// a guess: nothing else is pushed to it.
var ErrOlderAgent = errors.New("the worker's agent is older than the Hub")

// ErrServerOffline: the worker isn't ready, so nothing reaches its agent.
var ErrServerOffline = errors.New("server offline")

// AgentHostCare is a worker agent's host care routes (the Hub's agent
// backend). Each Put is 204 → nil, a 409 "host care is off on this server"
// → an error that is ErrOff, the agent's catch-all 404 → ErrOlderAgent.
// HostCareStatus is the status bytes as the agent sent them, never more
// than MaxStatus+1 (nil, nil: no status, 204).
type AgentHostCare interface {
	HostCarePutSettings(ctx context.Context, s Settings) error
	HostCarePutRequest(ctx context.Context, r Request) error
	HostCarePutRunningOps(ctx context.Context, o RunningOps) error
	HostCareStatus(ctx context.Context) ([]byte, error)
}

// workerCallTimeout bounds one agent call (a stalled worker never holds a
// page or the servers loop).
const workerCallTimeout = 15 * time.Second

// WorkerSource is one worker's Source. Its memory (the last good view, the
// last documents pushed, the seq) lives in this process only: a restarted
// Hub starts from the worker's status.
type WorkerSource struct {
	server string
	// agent is the worker's agent while the server is ready (ready false:
	// offline, enrolling, revoked); a ready server whose runtime has no
	// host care routes is a nil agent (older than the Hub).
	agent func() (AgentHostCare, bool)
	now   func() time.Time

	mu sync.Mutex
	// last is the last view read with a status (On or Stale), nil after a
	// read said off or older.
	last *View
	// read is the State of the last read through the agent ("" before
	// one, and while the server is offline).
	read State
	// off: a write answered 409 "off". Pushes wait for a status written
	// after offWritten (the last status's written_at at the 409).
	off        bool
	offWritten time.Time
	// settings, request and seq are the last documents this process
	// pushed (View.PendingSettings / PendingRequest) and the highest seq.
	settings *Settings
	request  *Request
	seq      uint64
}

var _ Source = (*WorkerSource)(nil)

// NewWorkerSource is server's Source through agent (looked up at every
// call: the backend changes with the control certificate).
func NewWorkerSource(server string, agent func() (AgentHostCare, bool), now func() time.Time) *WorkerSource {
	return &WorkerSource{server: server, agent: agent, now: now}
}

// Status asks the agent. 204 is Off; the agent's catch-all 404 OlderAgent;
// a status that fails the cap, the strict decode or isn't this worker's
// (carrier worker, server the id) Unreadable, as is any failed call. While
// the server isn't ready it is the last good view as Stale with Err
// "server offline", or Unreadable "server offline" without one; never On.
func (w *WorkerSource) Status(ctx context.Context) (View, error) {
	now := w.now().UTC().Truncate(time.Second)
	a, ready := w.agent()
	if !ready {
		w.mu.Lock()
		defer w.mu.Unlock()
		w.read = ""
		v := View{Server: w.server, State: Unreadable, ReadAt: now, Err: ErrServerOffline.Error(), Windows: []WindowEntry{}}
		if w.last != nil {
			v = *w.last
			v.State, v.Err = Stale, ErrServerOffline.Error()
		}
		v.PendingSettings, v.PendingRequest = w.pendingLocked(v.Status, now)
		return v, nil
	}
	v := View{Server: w.server, State: Off, ReadAt: now, Windows: []WindowEntry{}}
	if a == nil {
		v.State = OlderAgent
	} else {
		cctx, cancel := context.WithTimeout(ctx, workerCallTimeout)
		b, err := a.HostCareStatus(cctx)
		cancel()
		switch {
		case errors.Is(err, ErrOlderAgent):
			v.State = OlderAgent
		case err != nil:
			v.State, v.Err = Unreadable, workerClass(err)
		case b == nil:
		default:
			s, err := w.decode(b)
			if err != nil {
				v.State, v.Err = Unreadable, workerClass(err)
			} else {
				v.State, v.Status = freshness(s, now), &s
			}
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	w.read = v.State
	switch v.State {
	case On, Stale:
		kept := v
		w.last = &kept
		if w.off && v.Status.WrittenAt.After(w.offWritten) {
			w.off = false
		}
	case Off, OlderAgent:
		w.last = nil
		// Any status from now on is a later one.
		w.offWritten = time.Time{}
	}
	v.PendingSettings, v.PendingRequest = w.pendingLocked(v.Status, now)
	return v, nil
}

// decode is the strict decode of the agent's answer (too_large over the
// cap: read max+1 by the backend, refused here again), from this worker
// only.
func (w *WorkerSource) decode(b []byte) (Status, error) {
	s, err := DecodeStatus(b)
	if err == nil && (s.Carrier != "worker" || s.Server != w.server) {
		return Status{}, errWrongServer
	}
	return s, err
}

// workerClass is a failed read's kind: a reader id, or a fixed class (the
// agent's words never reach a log or a page from here).
func workerClass(err error) string {
	var de *DocError
	switch {
	case errors.As(err, &de):
		return de.ID
	case errors.Is(err, errWrongServer):
		return errWrongServer.Error()
	case errors.Is(err, context.DeadlineExceeded):
		return "agent_timeout"
	}
	return "agent_failed"
}

// pendingLocked is the pushed documents the status doesn't show dealt with
// (FileSource's rules). Copies: the caller may keep or change them.
func (w *WorkerSource) pendingLocked(status *Status, now time.Time) (*Settings, *Request) {
	s, r := pendingOf(status, w.settings, w.request, now)
	if s != nil {
		c := *s
		c.Window.Days = slices.Clone(s.Window.Days)
		s = &c
	}
	if r != nil {
		c := *r
		r = &c
	}
	return s, r
}

// PushWanted says whether the servers loop pushes the running operations:
// the last read (while ready) said host care is on (On, or Stale by age),
// and no 409 "off" came since.
func (w *WorkerSource) PushWanted() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return (w.read == On || w.read == Stale) && !w.off
}

// call runs one write through the agent and notes what its answer says
// about host care there.
func (w *WorkerSource) call(ctx context.Context, put func(context.Context, AgentHostCare) error) error {
	a, ready := w.agent()
	if !ready {
		return ErrServerOffline
	}
	if a == nil {
		return ErrOlderAgent
	}
	cctx, cancel := context.WithTimeout(ctx, workerCallTimeout)
	err := put(cctx, a)
	cancel()
	w.mu.Lock()
	defer w.mu.Unlock()
	switch {
	case errors.Is(err, ErrOff):
		w.off = true
		w.offWritten = time.Time{}
		if w.last != nil && w.last.Status != nil {
			w.offWritten = w.last.Status.WrittenAt
		}
	case errors.Is(err, ErrOlderAgent):
		w.read, w.last = OlderAgent, nil
	}
	return err
}

// WriteSettings pushes s; once accepted it is the pending settings.
func (w *WorkerSource) WriteSettings(ctx context.Context, s Settings) error {
	err := w.call(ctx, func(c context.Context, a AgentHostCare) error { return a.HostCarePutSettings(c, s) })
	if err == nil {
		w.mu.Lock()
		c := s
		c.Window.Days = slices.Clone(s.Window.Days)
		w.settings, w.seq = &c, max(w.seq, s.Seq)
		w.mu.Unlock()
	}
	return err
}

// WriteRequest pushes r; once accepted it is the pending request.
func (w *WorkerSource) WriteRequest(ctx context.Context, r Request) error {
	err := w.call(ctx, func(c context.Context, a AgentHostCare) error { return a.HostCarePutRequest(c, r) })
	if err == nil {
		w.mu.Lock()
		c := r
		w.request = &c
		w.mu.Unlock()
	}
	return err
}

// PushRunningOps pushes o. A 409 "off" stops PushWanted until a later
// status says on; an older agent stops it until a status reads.
func (w *WorkerSource) PushRunningOps(ctx context.Context, o RunningOps) error {
	return w.call(ctx, func(c context.Context, a AgentHostCare) error { return a.HostCarePutRunningOps(c, o) })
}

// SettingsSeq is the highest of the last good status's settings.seq, its
// settings.refused.seq, and the last seq this process pushed (R9): a
// restored Hub without memory takes the status's.
func (w *WorkerSource) SettingsSeq(context.Context) (uint64, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	seq := w.seq
	if w.last != nil && w.last.Status != nil {
		st := w.last.Status.Settings
		if st.Seq != nil {
			seq = max(seq, *st.Seq)
		}
		if st.Refused != nil && st.Refused.Seq != nil {
			seq = max(seq, *st.Refused.Seq)
		}
	}
	return seq, nil
}
