package hub

import (
	"cmp"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/servers"
)

const (
	// hostCareOpsEvery is how often the running operations are written
	// even when nothing changed (contract §21.5).
	hostCareOpsEvery = time.Minute
	// hostCareMaxOps is §21.5's limit on running-ops.json's ops.
	hostCareMaxOps = 256
)

// hostCareState is host care's memory in this process.
type hostCareState struct {
	// seq is the last settings seq this process wrote (contract §21.3),
	// under hostcareMu.
	seq uint64
	// unreadableMu guards unreadable, each server's last unreadable status
	// class logged (absent while its status reads).
	unreadableMu sync.Mutex
	unreadable   map[string]string
}

// hostCarePrimary is the primary's host care files (contract §21.1). Only
// a status the primary's own host care wrote is read.
func (h *Hub) hostCarePrimary() hostcare.Source {
	return hostcare.NewFileSource(h.cfg.HostCareDir, h.cfg.HostCareStatusFile, os.Getgid(), h.now,
		hostcare.ExpectWriter("primary", "primary"))
}

// ErrUnknownServer refuses a server id host care knows nothing of.
var ErrUnknownServer = &StatusError{Status: http.StatusNotFound, Err: errors.New("unknown server")}

// HostCareSource is server's host care: on a Docker or Podman Hub the
// primary's files ("primary" only); on a Kubernetes Hub a cluster node's,
// through nodeadm (any node name: a name nodeadm doesn't list reads as
// unknown). The Kubernetes "primary" is no host: the install host is one
// of the nodes.
func (h *Hub) HostCareSource(server string) (hostcare.Source, error) {
	if h.kubeOn() {
		if server == servers.PrimaryID || servers.ValidID(server) != nil {
			return nil, ErrUnknownServer
		}
		return hostcare.NewNodeadmSource(hubNodeadm{h}, server, h.now), nil
	}
	if server != servers.PrimaryID {
		return nil, ErrUnknownServer
	}
	return h.hostCarePrimary(), nil
}

// HostCare is server's host care as GET /api/servers/{id}/hostcare shows it
// (contract §21.16), without fresh_auth. Kernel groups keep the status's
// container_id.
func (h *Hub) HostCare(ctx context.Context, server string) (hostcare.View, error) {
	src, err := h.HostCareSource(server)
	if err != nil {
		return hostcare.View{}, err
	}
	return h.hostCareStatus(ctx, src)
}

// hostCareStatus is src's status. An unreadable one logs its class (no
// path) once per change of class; a readable one makes the next class news.
func (h *Hub) hostCareStatus(ctx context.Context, src hostcare.Source) (hostcare.View, error) {
	v, err := src.Status(ctx)
	if err != nil {
		if _, kube := src.(*hostcare.NodeadmSource); kube {
			return v, hostCareKubeErr(v.Server, err)
		}
		return v, err
	}
	class := ""
	if v.State == hostcare.Unreadable {
		class = cmp.Or(v.Err, "unknown")
	}
	m := &h.hostcare
	m.unreadableMu.Lock()
	changed := class != m.unreadable[v.Server]
	if class == "" {
		delete(m.unreadable, v.Server)
	} else {
		if m.unreadable == nil {
			m.unreadable = map[string]string{}
		}
		m.unreadable[v.Server] = class
	}
	m.unreadableMu.Unlock()
	if changed && class != "" {
		log.Printf("host care: can't read the status on %s: %s", v.Server, class)
	}
	return v, nil
}

// SettingsInput is the body of a settings save (§21.16).
type SettingsInput struct {
	Mode      string          `json:"mode"`
	Window    hostcare.Window `json:"window"`
	GraceDays int             `json:"grace_days"`
	Updates   string          `json:"updates"`
}

// SetHostCareSettings writes server's settings.json with the next seq and
// returns that seq (§21.3). On Kubernetes they are the cluster's, in
// nodeadm, whichever node's id the save names (§21.16), audited with
// server=cluster. Saves and refusals are audited.
func (h *Hub) SetHostCareSettings(ctx context.Context, a directory.Actor, server string, in SettingsInput) (uint64, error) {
	in.Window.Days = sortedDays(in.Window.Days)
	var seq uint64
	var err error
	target := server
	if h.kubeOn() {
		target = "cluster"
		if _, err = h.HostCareSource(server); err == nil {
			seq, err = h.writeClusterHostCareSettings(ctx, a, server, in)
		}
	} else {
		seq, err = h.writeHostCareSettings(ctx, a, server, in)
	}
	h.auditHostCareSettings(a, target, seq, in, err)
	if err != nil {
		return 0, err
	}
	return seq, nil
}

// sortedDays is days Monday first (a copy).
func sortedDays(days []string) []string {
	days = slices.Clone(days)
	slices.SortStableFunc(days, func(x, y string) int { return weekdayIndex(x) - weekdayIndex(y) })
	return days
}

// auditHostCareSettings is a settings save's audit line (host.settings).
func (h *Hub) auditHostCareSettings(a directory.Actor, server string, seq uint64, in SettingsInput, err error) {
	h.auditOp(a, "host.settings", clipRunes(server, 128), clipRunes(fmt.Sprintf(
		"server=%s seq=%d mode=%s window=%s@%s+%d grace=%d updates=%s", server, seq, in.Mode,
		strings.Join(in.Window.Days, ","), in.Window.Start, in.Window.Minutes, in.GraceDays, in.Updates), 600), err)
}

// weekdayIndex orders days Monday first, as the host sorts them (§21.3).
func weekdayIndex(day string) int {
	return slices.Index([]string{"mon", "tue", "wed", "thu", "fri", "sat", "sun"}, day)
}

// writeHostCareSettings also returns the seq it chose when the write is
// refused (0 for an unknown server), for the audit.
func (h *Hub) writeHostCareSettings(ctx context.Context, a directory.Actor, server string, in SettingsInput) (uint64, error) {
	src, err := h.HostCareSource(server)
	if err != nil {
		return 0, err
	}
	h.hostcareMu.Lock()
	defer h.hostcareMu.Unlock()
	view, err := h.hostCareStatus(ctx, src)
	if err != nil {
		return 0, err
	}
	last := h.hostcare.seq
	if view.Status != nil && view.Status.Settings.Seq != nil {
		last = max(last, *view.Status.Settings.Seq)
	}
	// The Hub's own file counts even when the host refused it, and after a
	// restart while the status can't be read.
	written, err := src.SettingsSeq(ctx)
	if err != nil {
		return 0, fmt.Errorf("cannot read the last host care settings: %s", hostCareErrClass(err))
	}
	last = max(last, written)
	s := hostcare.Settings{V: 1, Seq: last + 1, Mode: in.Mode, Window: in.Window, GraceDays: in.GraceDays,
		Updates: in.Updates, WrittenAt: hostCareTime(h.now()), Actor: a.User}
	if err := s.Validate(); err != nil {
		return s.Seq, statusErr(http.StatusBadRequest, "invalid host care settings: %w", err)
	}
	if view.State == hostcare.Off {
		return s.Seq, hostCareWriteErr(server, hostcare.ErrOff)
	}
	// Nothing says which seq the host applied (enable wrote its own): a
	// guess would be refused as seq_not_newer after the admin saw "Saved".
	if view.State == hostcare.Unreadable && last == 0 {
		return 0, &StatusError{Status: http.StatusConflict, Err: errors.New("can't read host care's status on " +
			server + ": the next settings number is unknown; try again once host care reports")}
	}
	if err := src.WriteSettings(ctx, s); err != nil {
		return s.Seq, hostCareWriteErr(server, err)
	}
	h.hostcare.seq = s.Seq
	return s.Seq, nil
}

// RequestHostReboot asks server's host care for a reboot, "now" or in the
// next "window" (§21.4), and returns the request's id. Requests and refusals
// are audited. The 24 h limit is host care's to apply.
func (h *Hub) RequestHostReboot(ctx context.Context, a directory.Actor, server, when string) (string, error) {
	id, err := h.writeHostRebootRequest(ctx, a, server, when)
	h.auditOp(a, "host.reboot_request", clipRunes(server, 128),
		clipRunes(fmt.Sprintf("server=%s when=%s id=%s", server, when, id), 600), err)
	if err != nil {
		return "", err
	}
	return id, nil
}

// writeHostRebootRequest also returns the id of a request it refused to
// write ("" for an unknown server), for the audit.
func (h *Hub) writeHostRebootRequest(ctx context.Context, a directory.Actor, server, when string) (string, error) {
	src, err := h.HostCareSource(server)
	if err != nil {
		return "", err
	}
	var b [8]byte
	rand.Read(b[:]) // never fails (crypto/rand)
	r := hostcare.Request{V: 1, ID: hex.EncodeToString(b[:]), At: hostCareTime(h.now()), Actor: a.User}
	switch when {
	case "now":
		r.Kind = "reboot_now"
	case "window":
		r.Kind = "reboot_window"
	}
	if err := r.Validate(); err != nil {
		return r.ID, statusErr(http.StatusBadRequest, "invalid host care reboot request: %w", err)
	}
	view, err := h.hostCareStatus(ctx, src)
	if err != nil {
		return r.ID, err
	}
	if view.State == hostcare.Off { // no status file (§21.16)
		return r.ID, hostCareWriteErr(server, hostcare.ErrOff)
	}
	if err := src.WriteRequest(ctx, r); err != nil {
		if _, kube := src.(*hostcare.NodeadmSource); kube {
			return r.ID, hostCareKubeErr(server, err)
		}
		return r.ID, hostCareWriteErr(server, err)
	}
	return r.ID, nil
}

// hostCareWriteErr is a failed write as its caller sees it: 409 while host
// care is off, else the error's class without its paths.
func hostCareWriteErr(server string, err error) error {
	if errors.Is(err, hostcare.ErrOff) {
		return &StatusError{Status: http.StatusConflict, Err: &wrappedErr{err: hostcare.ErrOff,
			msg: "host care is off on " + server + ": enable it on the host with ./portcullis host enable"}}
	}
	return fmt.Errorf("cannot write host care's input: %s", hostCareErrClass(err))
}

// RunningOps is §21.5's document: every running operation record, sorted by
// key, the first 256 (more still read as running: the list isn't empty).
func (h *Hub) RunningOps() hostcare.RunningOps {
	o := hostcare.RunningOps{V: 1, WrittenAt: hostCareTime(h.now()), Ops: []hostcare.Op{}}
	h.opsMu.Lock()
	defer h.opsMu.Unlock()
	keys := make([]string, 0, len(h.ops))
	for key, r := range h.ops {
		if r.Running {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	for _, key := range keys[:min(len(keys), hostCareMaxOps)] {
		r := h.ops[key]
		o.Ops = append(o.Ops, readableOp(hostcare.Op{OpID: r.OpID, Op: r.Op, Key: key, StartedAt: hostCareTime(r.At)}, o.WrittenAt))
	}
	return o
}

// readableOp is op with every field the readers refuse (§21.5) replaced,
// never left out: one bad record would stop the whole document from being
// written (leaving an older, maybe empty one), and a skipped one would read
// as idle.
func readableOp(op hostcare.Op, now time.Time) hostcare.Op {
	for {
		var de *hostcare.DocError
		if !errors.As(hostcare.RunningOps{V: 1, WrittenAt: now, Ops: []hostcare.Op{op}}.Validate(), &de) {
			return op
		}
		switch de.ID {
		case "bad_op_id":
			op.OpID = "0000000000000000"
		case "bad_op":
			op.Op = "hub_op"
		case "bad_key":
			op.Key = "_hub"
		case "bad_time":
			op.StartedAt = now
		default:
			return op
		}
	}
}

// hostCareTime is t in §21.1's grammar: UTC, whole seconds.
func hostCareTime(t time.Time) time.Time { return t.UTC().Truncate(time.Second) }

// notifyHostCareOps says an op record changed; it never blocks.
func (h *Hub) notifyHostCareOps() {
	select {
	case h.hostcareOpsChanged <- struct{}{}:
	default:
	}
}

// RunHostCareOps writes the running operations for host care at the start,
// on every op record change and every minute (contract §21.5). While host
// care is off nothing is written or created.
func (h *Hub) RunHostCareOps(ctx context.Context) {
	t := time.NewTicker(hostCareOpsEvery)
	defer t.Stop()
	h.runHostCareOps(ctx, t.C, h.hostcareOpsChanged, nil)
}

// runHostCareOps is RunHostCareOps' loop: a pass at the start, then one per
// tick and per changed. passed, when not nil, is called after every pass,
// before the loop waits again (the tests' sign that no pass is running).
func (h *Hub) runHostCareOps(ctx context.Context, tick <-chan time.Time, changed <-chan struct{}, passed func()) {
	src := h.hostCarePrimary()
	push := func() error { return src.PushRunningOps(ctx, h.RunningOps()) }
	if h.kubeOn() {
		push = func() error { return h.pushNodeadmOps(ctx) }
	}
	logged := map[string]bool{} // error classes logged since the last write
	for {
		// ErrOff is the normal state with host care off: not logged.
		switch err := push(); {
		case err == nil:
			clear(logged) // recovered: a class that returns is news again
		case !errors.Is(err, hostcare.ErrOff):
			if c := hostCareErrClass(err); !logged[c] {
				logged[c] = true
				log.Printf("host care: cannot write the running operations: %s", c)
			}
		}
		if passed != nil {
			passed()
		}
		select {
		case <-ctx.Done():
			return
		case <-tick:
		case <-changed:
		}
	}
}

// hostCareErrClass is a write error's kind without its paths (a temporary
// file's name differs at every try).
func hostCareErrClass(err error) string {
	var le *os.LinkError
	var pe *fs.PathError
	switch {
	case errors.As(err, &le):
		return le.Op + ": " + le.Err.Error()
	case errors.As(err, &pe):
		return pe.Op + ": " + pe.Err.Error()
	}
	return err.Error()
}
