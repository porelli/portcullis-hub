package hub

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"time"

	dto "github.com/prometheus/client_model/go"
	"github.com/prometheus/common/expfmt"
	"github.com/prometheus/common/model"
	"golang.org/x/sys/unix"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/servers"
	"github.com/portcullis/hub/internal/state"
)

// Core backups as the Hub can see them (contract §11.5 "Core backups",
// design docs/superpowers/specs/2026-12-18-backups-tab-design.md): the
// times `./portcullis backup` records, never the backups themselves.
//
// Docker / Podman: core's textfile metrics under the read-only /project
// mount (<PROJECT_DIR>/monitoring/textfile, Config.CoreTextfileDir):
// backup_local.prom and backup_offsite.prom (each successful run's time,
// duration and size, label kind) and, from a core that writes it,
// backup_config.prom (whether offsite is configured, the backup timer's
// next run). Kubernetes: the portcullis-backup-status ConfigMap's offsite
// time (lastCoreBackup) and HUB_BACKUP_DESTINATION. Nothing is cached:
// the files are tiny. Fail closed: an unreadable, oversized or malformed
// file, a symlink out of the directory or an implausible time is Error,
// never "never recorded". The Hub never reads /project/backups (masked:
// copies of secrets/).

// Core backup sources (CoreBackupStatus.Source).
const (
	CoreBackupTextfile   = "textfile"
	CoreBackupKubernetes = "kubernetes"
	CoreBackupNone       = "none"
)

// In core backup status (BackupEntry.InCore; from web/backups.js inCore).
const (
	InCoreOffsite = "offsite"
	InCoreLocal   = "local"
	InCoreNotYet  = "not_yet"
	InCoreUnknown = "unknown"
)

// CoreRunMax is a run's assumed length when duration_s isn't recorded (Kubernetes):
// the backup unit's TimeoutStartSec.
const CoreRunMax = 2 * time.Hour

// coreTextfileMax bounds one textfile read.
const coreTextfileMax = 64 << 10

// coreTimeFloor: a recorded time before it is implausible (error).
var coreTimeFloor = time.Date(2020, 1, 1, 0, 0, 0, 0, time.UTC)

// coreClockSkew: a recorded past time this far ahead of the Hub's clock
// still reads (the host's and the Hub's clocks may differ a little).
const coreClockSkew = 5 * time.Minute

// coreNextRunMax: a timer's next run further ahead is implausible.
const coreNextRunMax = 400 * 24 * time.Hour

// CoreBackupRun is one kind's last successful core backup. DurationS and
// Size are nil when the source doesn't record them (Kubernetes).
type CoreBackupRun struct {
	LastSuccess time.Time `json:"last_success"`
	DurationS   *float64  `json:"duration_s"`
	Size        *int64    `json:"size"`
	Stale       bool      `json:"stale"` // now − last_success > doctor.BackupStaleAfter (26 h)
}

// CoreBackupStatus is GET /api/backups/core (and core_backup_status).
// Local / Offsite nil = never recorded. Destination: whether offsite is
// configured (Kubernetes: HUB_BACKUP_DESTINATION; Docker / Podman: core's
// backup_config.prom), nil = not reported. ConfigReported: core wrote
// backup_config.prom (an older core doesn't); NextRun is then the backup
// timer's next run (nil: no timer scheduled) and ConfigAt when core wrote
// the file. Error set = nothing else is to be trusted.
type CoreBackupStatus struct {
	Source         string         `json:"source"`
	Local          *CoreBackupRun `json:"local"`
	Offsite        *CoreBackupRun `json:"offsite"`
	Destination    *bool          `json:"destination"`
	ConfigReported bool           `json:"config_reported"`
	NextRun        *time.Time     `json:"next_run"`
	ConfigAt       *time.Time     `json:"config_at"`
	Error          string         `json:"error"`
	Stale          bool           `json:"stale"`   // Local.Stale || Offsite.Stale
	Overdue        bool           `json:"overdue"` // config_reported && next_run != nil && next_run < now (never on Kubernetes)
}

// coreTextfileDir is where core's textfile metrics are read.
func (h *Hub) coreTextfileDir() string {
	if h.cfg.CoreTextfileDir != "" {
		return h.cfg.CoreTextfileDir
	}
	return filepath.Join(h.cfg.ProjectDir, "monitoring", "textfile")
}

// CoreBackupStatus reads the core backup records (see above).
func (h *Hub) CoreBackupStatus(ctx context.Context) CoreBackupStatus {
	now := h.now()
	if h.kubeOn() {
		dest := h.cfg.BackupDestination
		st := CoreBackupStatus{Source: CoreBackupKubernetes, Destination: &dest}
		t, why := h.lastCoreBackup(ctx)
		if why != "" {
			st.Error = "the backup status can't be read: " + why
			return st
		}
		if t != nil {
			if err := pastTime(*t, now); err != nil {
				st.Error = "the backup status: " + err.Error()
				return st
			}
			st.Offsite = &CoreBackupRun{LastSuccess: t.UTC()}
		}
		st.Stale, st.Overdue = coreBackupStaleOverdue(&st, now)
		return st
	}
	root, err := fsutil.OpenRoot(h.coreTextfileDir())
	if errors.Is(err, fs.ErrNotExist) {
		return CoreBackupStatus{Source: CoreBackupNone}
	}
	if err != nil {
		return CoreBackupStatus{Source: CoreBackupTextfile, Error: "the textfile directory can't be opened: " + errClass(err)}
	}
	defer root.Close()
	st := CoreBackupStatus{Source: CoreBackupTextfile}
	fail := func(err error) CoreBackupStatus {
		return CoreBackupStatus{Source: CoreBackupTextfile, Error: err.Error()}
	}
	for _, kind := range []string{"local", "offsite"} {
		run, err := readCoreRun(root, kind, now)
		if err != nil {
			return fail(err)
		}
		if kind == "local" {
			st.Local = run
		} else {
			st.Offsite = run
		}
	}
	cfg, err := readCoreConfig(root, now)
	if err != nil {
		return fail(err)
	}
	if cfg != nil {
		st.ConfigReported, st.Destination, st.NextRun, st.ConfigAt = true, &cfg.offsite, cfg.next, &cfg.at
	}
	st.Stale, st.Overdue = coreBackupStaleOverdue(&st, now)
	return st
}

// errClass is an error's kind without its path (the card names no host
// path).
func errClass(err error) string {
	var pe *fs.PathError
	if errors.As(err, &pe) {
		return pe.Err.Error()
	}
	return err.Error()
}

// readCoreTextfile is name's metric families from root; nil, nil when the
// file doesn't exist. Only a regular file of at most coreTextfileMax
// bytes inside root is read (OpenInRoot refuses a symlink out; a FIFO
// never blocks the open: O_NONBLOCK, then refused as not regular).
func readCoreTextfile(root *fsutil.Root, name string) (map[string]*dto.MetricFamily, error) {
	f, err := root.OpenFile(name, os.O_RDONLY|unix.O_NONBLOCK, 0)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("%s can't be read: %s", name, errClass(err))
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return nil, fmt.Errorf("%s can't be read: %s", name, errClass(err))
	}
	if !fi.Mode().IsRegular() {
		return nil, fmt.Errorf("%s isn't a regular file", name)
	}
	b, err := io.ReadAll(io.LimitReader(f, coreTextfileMax+1))
	if err != nil {
		return nil, fmt.Errorf("%s can't be read: %s", name, errClass(err))
	}
	if len(b) > coreTextfileMax {
		return nil, fmt.Errorf("%s is larger than %d KiB", name, coreTextfileMax>>10)
	}
	p := expfmt.NewTextParser(model.UTF8Validation)
	fams, err := p.TextToMetricFamilies(bytes.NewReader(b))
	if err != nil {
		return nil, fmt.Errorf("%s isn't valid metrics text", name)
	}
	return fams, nil
}

// coreValue is family name's one sample: with label kind = kind when kind
// isn't "", else with no labels. ok false: the family is absent or has
// no sample. Any other sample (another kind, more than one, a label it
// shouldn't have, not a gauge or untyped, not finite) is an error.
func coreValue(fams map[string]*dto.MetricFamily, file, name, kind string) (v float64, ok bool, err error) {
	mf := fams[name]
	if mf == nil || len(mf.GetMetric()) == 0 {
		return 0, false, nil
	}
	bad := func(why string) (float64, bool, error) { return 0, false, fmt.Errorf("%s: %s %s", file, name, why) }
	if t := mf.GetType(); t != dto.MetricType_GAUGE && t != dto.MetricType_UNTYPED {
		return bad("isn't a gauge")
	}
	if len(mf.GetMetric()) != 1 {
		return bad("has more than one sample")
	}
	m := mf.GetMetric()[0]
	labels := m.GetLabel()
	if kind == "" {
		if len(labels) != 0 {
			return bad("has labels")
		}
	} else if len(labels) != 1 || labels[0].GetName() != "kind" || labels[0].GetValue() != kind {
		return bad("isn't labelled kind=" + kind)
	}
	if m.GetGauge() != nil {
		v = m.GetGauge().GetValue()
	} else {
		v = m.GetUntyped().GetValue()
	}
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return bad("isn't a number")
	}
	return v, true, nil
}

// unixTime is a textfile's Unix seconds as a time.
func unixTime(v float64) time.Time {
	sec, frac := math.Modf(v)
	return time.Unix(int64(sec), int64(frac*1e9)).UTC()
}

// pastTime refuses a recorded time before coreTimeFloor or ahead of now.
func pastTime(t, now time.Time) error {
	if t.Before(coreTimeFloor) {
		return fmt.Errorf("the time %s is before 2020", t.UTC().Format(time.RFC3339))
	}
	if t.After(now.Add(coreClockSkew)) {
		return fmt.Errorf("the time %s is in the future", t.UTC().Format(time.RFC3339))
	}
	return nil
}

// Core's backup metric families.
const (
	metricBackupLast       = "portcullis_backup_last_success_timestamp_seconds"
	metricBackupDuration   = "portcullis_backup_duration_seconds"
	metricBackupSize       = "portcullis_backup_size_bytes"
	metricBackupConfigAt   = "portcullis_backup_config_timestamp_seconds"
	metricBackupOffsiteOn  = "portcullis_backup_offsite_configured"
	metricBackupTimerNext  = "portcullis_backup_timer_next_run_timestamp_seconds"
	coreBackupConfigFile   = "backup_config.prom"
	coreBackupRunFilePrefx = "backup_"
)

// readCoreRun is backup_<kind>.prom's run (nil: no file). The file holds
// the three families with label kind = kind; a missing one is an error
// (core always writes all three).
func readCoreRun(root *fsutil.Root, kind string, now time.Time) (*CoreBackupRun, error) {
	file := coreBackupRunFilePrefx + kind + ".prom"
	fams, err := readCoreTextfile(root, file)
	if err != nil || fams == nil {
		return nil, err
	}
	vals := map[string]float64{}
	for _, name := range []string{metricBackupLast, metricBackupDuration, metricBackupSize} {
		v, ok, err := coreValue(fams, file, name, kind)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, fmt.Errorf("%s holds no %s", file, name)
		}
		vals[name] = v
	}
	t := unixTime(vals[metricBackupLast])
	if err := pastTime(t, now); err != nil {
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	d, sz := vals[metricBackupDuration], vals[metricBackupSize]
	if d < 0 || d > 1e7 {
		return nil, fmt.Errorf("%s: the duration %g isn't plausible", file, d)
	}
	if sz < 0 || sz != math.Trunc(sz) || sz > 1<<62 {
		return nil, fmt.Errorf("%s: the size %g isn't a byte count", file, sz)
	}
	size := int64(sz)
	stale := now.Sub(t) > doctor.BackupStaleAfter
	return &CoreBackupRun{LastSuccess: t, DurationS: &d, Size: &size, Stale: stale}, nil
}

// coreConfig is backup_config.prom's content.
type coreConfig struct {
	at      time.Time
	offsite bool
	next    *time.Time
}

// readCoreConfig is backup_config.prom (nil: no file, an older core).
// The write time and the offsite flag (0 or 1) are required; the timer's
// next run is optional (no sample: no timer scheduled) and may be past
// (the file wasn't rewritten since: the page says so).
func readCoreConfig(root *fsutil.Root, now time.Time) (*coreConfig, error) {
	file := coreBackupConfigFile
	fams, err := readCoreTextfile(root, file)
	if err != nil || fams == nil {
		return nil, err
	}
	at, ok, err := coreValue(fams, file, metricBackupConfigAt, "")
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, fmt.Errorf("%s holds no %s", file, metricBackupConfigAt)
	}
	c := &coreConfig{at: unixTime(at)}
	if err := pastTime(c.at, now); err != nil {
		return nil, fmt.Errorf("%s: %w", file, err)
	}
	on, ok, err := coreValue(fams, file, metricBackupOffsiteOn, "")
	if err != nil {
		return nil, err
	}
	if !ok || (on != 0 && on != 1) {
		return nil, fmt.Errorf("%s: %s isn't 0 or 1", file, metricBackupOffsiteOn)
	}
	c.offsite = on == 1
	next, ok, err := coreValue(fams, file, metricBackupTimerNext, "")
	if err != nil {
		return nil, err
	}
	if ok {
		t := unixTime(next)
		if t.Before(coreTimeFloor) || t.After(now.Add(coreNextRunMax)) {
			return nil, fmt.Errorf("%s: the next run %s isn't plausible", file, t.Format(time.RFC3339))
		}
		c.next = &t
	}
	return c, nil
}

// BackupScheduleView is one server's scheduled instance backups (GET
// /api/backups/schedules, backup_schedules): the schedule (contract
// §11.5, edited under Settings → Servers), its next slot by the
// scheduler's own rules in the Hub's time zone (nil: off, or no slot
// within 8 days), the server's state and how many instances it runs.
type BackupScheduleView struct {
	Server    string               `json:"server"`
	Name      string               `json:"name"`
	State     string               `json:"state"`
	Schedule  state.BackupSchedule `json:"schedule"`
	NextRun   *time.Time           `json:"next_run"`
	Instances int                  `json:"instances"`
	Skipped   bool                 `json:"skipped"` // next_run != nil && state != "ready"
}

// BackupSchedules lists the schedules of the servers the scheduler runs
// (the primary and every worker not revoked; never a cluster node).
func (h *Hub) BackupSchedules() []BackupScheduleView {
	now := h.now().Local()
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := []BackupScheduleView{}
	for _, v := range h.serversLocked() {
		var s state.BackupSchedule
		key := ""
		if v.ID == servers.PrimaryID {
			s = h.st.PrimaryBackups
		} else {
			srv, ok := h.st.Servers[v.ID]
			if !ok || srv.ClusterNode() || srv.State == ServerRevoked || srv.Revoke != nil {
				continue
			}
			s, key = srv.BackupSchedule, v.ID
		}
		if s.Mode == "" {
			s.Mode = "off"
		}
		bv := BackupScheduleView{Server: v.ID, Name: v.Name, State: v.State, Schedule: s, Instances: len(v.Instances)}
		bv.NextRun = nextScheduleSlot(s, now, h.st.ScheduleSlots[key])
		bv.Skipped = scheduleSkipped(v.State, bv.NextRun)
		out = append(out, bv)
	}
	return out
}

// nextScheduleSlot is the start of the next hour (from now's, included)
// in which scheduleDue fires and whose slot isn't done yet; nil when off
// or none within 8 days.
func nextScheduleSlot(s state.BackupSchedule, now time.Time, done string) *time.Time {
	if s.Mode != "daily" && s.Mode != "weekly" {
		return nil
	}
	t := now.Truncate(time.Hour)
	for range 8 * 24 {
		lt := t.In(now.Location())
		if scheduleDue(s, lt) && scheduleSlot(lt) != done {
			return &lt
		}
		t = t.Add(time.Hour)
	}
	return nil
}

// InCoreOf returns whether the archive created at createdAt is covered by a
// core backup run (web/backups.js inCore, 84–97): "offsite" when the offsite
// run covers it, "local" when only local does, "not_yet" when no run does,
// "unknown" when core can't be read or the archive's time isn't known.
func InCoreOf(createdAt time.Time, core CoreBackupStatus) string {
	if createdAt.IsZero() || core.Error != "" || core.Source == CoreBackupNone || core.Source == "" {
		return InCoreUnknown
	}
	c := createdAt.Unix()

	// runStart is when the run started: last_success − duration_s (or CoreRunMax).
	runStart := func(run *CoreBackupRun) int64 {
		if run == nil {
			return 0
		}
		dur := CoreRunMax
		if run.DurationS != nil {
			dur = time.Duration(*run.DurationS * float64(time.Second))
		}
		return run.LastSuccess.Add(-dur).Unix()
	}

	offStart := runStart(core.Offsite)
	// If both local and offsite ran, and local ended before offsite succeeded,
	// the offsite run's archive includes the local copy: its start is the
	// earlier of the two.
	if core.Offsite != nil && core.Local != nil {
		locEnd := core.Local.LastSuccess.Unix()
		if locEnd <= core.Offsite.LastSuccess.Unix() {
			if ls := runStart(core.Local); ls < offStart {
				offStart = ls
			}
		}
	}

	if c < offStart {
		return InCoreOffsite
	}
	if c < runStart(core.Local) {
		return InCoreLocal
	}
	return InCoreNotYet
}

// coreBackupStaleOverdue computes the Stale and Overdue fields of a
// CoreBackupStatus and sets per-run Stale on Kubernetes runs. A run is stale
// when now − last_success > doctor.BackupStaleAfter (26 h); the status is
// stale when local or offsite is. Overdue: config_reported && next_run != nil
// && next_run < now && source != kubernetes.
func coreBackupStaleOverdue(st *CoreBackupStatus, now time.Time) (stale, overdue bool) {
	// Set per-run Stale for Kubernetes (textfile runs set it in readCoreRun).
	if st.Source == CoreBackupKubernetes && st.Offsite != nil {
		st.Offsite.Stale = now.Sub(st.Offsite.LastSuccess) > doctor.BackupStaleAfter
	}

	// Derive status stale from per-run flags.
	if st.Local != nil && st.Local.Stale {
		stale = true
	}
	if st.Offsite != nil && st.Offsite.Stale {
		stale = true
	}
	overdue = st.ConfigReported && st.NextRun != nil && st.NextRun.Before(now) && st.Source != CoreBackupKubernetes
	return stale, overdue
}

// scheduleSkipped reports whether a schedule's next run is skipped: the
// server isn't ready but has a next run scheduled.
func scheduleSkipped(state string, nextRun *time.Time) bool {
	return nextRun != nil && state != ServerReady
}
