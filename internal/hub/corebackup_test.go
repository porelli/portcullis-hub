package hub

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
)

// coreRunText is a backup_<kind>.prom as core's _backup_metrics writes it.
func coreRunText(kind string, at time.Time, dur float64, size int64) string {
	return fmt.Sprintf(`# HELP portcullis_backup_last_success_timestamp_seconds Unix time of the last successful backup.
# TYPE portcullis_backup_last_success_timestamp_seconds gauge
portcullis_backup_last_success_timestamp_seconds{kind="%[1]s"} %[2]d
# HELP portcullis_backup_duration_seconds Duration of the last successful backup.
# TYPE portcullis_backup_duration_seconds gauge
portcullis_backup_duration_seconds{kind="%[1]s"} %[3]g
# HELP portcullis_backup_size_bytes Size of the last successful local backup.
# TYPE portcullis_backup_size_bytes gauge
portcullis_backup_size_bytes{kind="%[1]s"} %[4]d
`, kind, at.Unix(), dur, size)
}

// coreConfigText is a backup_config.prom as core's backup_config_metrics
// writes it (next zero: no timer sample).
func coreConfigText(at time.Time, offsite int, next time.Time) string {
	s := fmt.Sprintf(`# HELP portcullis_backup_config_timestamp_seconds x
# TYPE portcullis_backup_config_timestamp_seconds gauge
portcullis_backup_config_timestamp_seconds %d
# HELP portcullis_backup_offsite_configured x
# TYPE portcullis_backup_offsite_configured gauge
portcullis_backup_offsite_configured %d
# HELP portcullis_backup_timer_next_run_timestamp_seconds x
# TYPE portcullis_backup_timer_next_run_timestamp_seconds gauge
`, at.Unix(), offsite)
	if !next.IsZero() {
		s += fmt.Sprintf("portcullis_backup_timer_next_run_timestamp_seconds %d\n", next.Unix())
	}
	return s
}

// coreFixture is a fixture whose clock is now and whose textfile dir is
// <project>/monitoring/textfile (not created).
func coreFixture(t *testing.T, now time.Time) (*fixture, string) {
	t.Helper()
	f := newFixture(t)
	f.h.srvT.now = func() time.Time { return now }
	return f, filepath.Join(f.project, "monitoring", "textfile")
}

func TestCoreBackupNoDirectory(t *testing.T) {
	f, _ := coreFixture(t, time.Now())
	st := f.h.CoreBackupStatus(context.Background())
	if st.Source != CoreBackupNone || st.Local != nil || st.Offsite != nil || st.Error != "" || st.Destination != nil || st.ConfigReported {
		t.Errorf("no directory: %+v", st)
	}
}

func TestCoreBackupNoFiles(t *testing.T) {
	f, dir := coreFixture(t, time.Now())
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(dir, "status.prom"), "portcullis_status_ok 1\n")
	st := f.h.CoreBackupStatus(context.Background())
	if st.Source != CoreBackupTextfile || st.Local != nil || st.Offsite != nil || st.Error != "" || st.ConfigReported || st.Destination != nil || st.NextRun != nil {
		t.Errorf("no files (an old core, never backed up): %+v", st)
	}
}

func TestCoreBackupValues(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	f, dir := coreFixture(t, now)
	local, off := now.Add(-9*time.Hour), now.Add(-8*time.Hour)
	writeFile(t, filepath.Join(dir, "backup_local.prom"), coreRunText("local", local, 42.5, 123456))
	writeFile(t, filepath.Join(dir, "backup_offsite.prom"), coreRunText("offsite", off, 300, 99))
	st := f.h.CoreBackupStatus(context.Background())
	if st.Error != "" || st.Source != CoreBackupTextfile {
		t.Fatalf("%+v", st)
	}
	if st.Local == nil || !st.Local.LastSuccess.Equal(local) || *st.Local.DurationS != 42.5 || *st.Local.Size != 123456 {
		t.Errorf("local %+v", st.Local)
	}
	if st.Offsite == nil || !st.Offsite.LastSuccess.Equal(off) || *st.Offsite.DurationS != 300 || *st.Offsite.Size != 99 {
		t.Errorf("offsite %+v", st.Offsite)
	}
	// An older core: no backup_config.prom → not reported.
	if st.ConfigReported || st.Destination != nil || st.NextRun != nil || st.ConfigAt != nil {
		t.Errorf("old core: %+v", st)
	}

	// A core that reports: offsite configured, the timer's next run.
	next := now.Add(15 * time.Hour)
	writeFile(t, filepath.Join(dir, "backup_config.prom"), coreConfigText(off, 1, next))
	st = f.h.CoreBackupStatus(context.Background())
	if st.Error != "" || !st.ConfigReported || st.Destination == nil || !*st.Destination || st.NextRun == nil || !st.NextRun.Equal(next) || st.ConfigAt == nil || !st.ConfigAt.Equal(off) {
		t.Errorf("new core: %+v", st)
	}
	// No offsite, no timer.
	writeFile(t, filepath.Join(dir, "backup_config.prom"), coreConfigText(off, 0, time.Time{}))
	st = f.h.CoreBackupStatus(context.Background())
	if st.Error != "" || !st.ConfigReported || st.Destination == nil || *st.Destination || st.NextRun != nil {
		t.Errorf("no offsite, no timer: %+v", st)
	}
	// A next run in the past (the file wasn't rewritten since) still reads.
	writeFile(t, filepath.Join(dir, "backup_config.prom"), coreConfigText(off, 1, now.Add(-2*time.Hour)))
	if st = f.h.CoreBackupStatus(context.Background()); st.Error != "" || st.NextRun == nil {
		t.Errorf("past next run: %+v", st)
	}
}

func TestCoreBackupRefusals(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	ok := coreRunText("local", now.Add(-time.Hour), 1, 1)
	for name, c := range map[string]struct{ file, body, want string }{
		"malformed":     {"backup_local.prom", "portcullis_backup_last_success_timestamp_seconds{kind=\"local\" 5\n", "isn't valid metrics text"},
		"oversized":     {"backup_local.prom", ok + "# " + strings.Repeat("x", coreTextfileMax) + "\n", "larger than 64 KiB"},
		"future":        {"backup_local.prom", coreRunText("local", now.Add(time.Hour), 1, 1), "in the future"},
		"before 2020":   {"backup_local.prom", coreRunText("local", time.Date(2019, 1, 1, 0, 0, 0, 0, time.UTC), 1, 1), "before 2020"},
		"wrong kind":    {"backup_local.prom", coreRunText("offsite", now.Add(-time.Hour), 1, 1), "isn't labelled kind=local"},
		"missing size":  {"backup_offsite.prom", strings.Split(coreRunText("offsite", now.Add(-time.Hour), 1, 1), "# HELP portcullis_backup_size_bytes")[0], "holds no portcullis_backup_size_bytes"},
		"two samples":   {"backup_local.prom", ok + "portcullis_backup_size_bytes{kind=\"other\"} 1\n", ""},
		"negative size": {"backup_local.prom", coreRunText("local", now.Add(-time.Hour), 1, -5), "isn't a byte count"},
		"config flag":   {"backup_config.prom", strings.Replace(coreConfigText(now, 1, time.Time{}), "configured 1", "configured 2", 1), "isn't 0 or 1"},
		"config at":     {"backup_config.prom", strings.Replace(coreConfigText(now, 1, time.Time{}), "portcullis_backup_config_timestamp_seconds 1", "x 1", 1), "holds no portcullis_backup_config_timestamp_seconds"},
		"config future": {"backup_config.prom", coreConfigText(now.Add(time.Hour), 1, time.Time{}), "in the future"},
		"next far":      {"backup_config.prom", coreConfigText(now, 1, now.Add(500*24*time.Hour)), "isn't plausible"},
		"config labels": {"backup_config.prom", strings.Replace(coreConfigText(now, 1, time.Time{}), "configured 1", "configured{x=\"y\"} 1", 1), "has labels"},
	} {
		t.Run(name, func(t *testing.T) {
			f, dir := coreFixture(t, now)
			writeFile(t, filepath.Join(dir, c.file), c.body)
			st := f.h.CoreBackupStatus(context.Background())
			if st.Error == "" || !strings.Contains(st.Error, c.want) || st.Local != nil || st.Offsite != nil || st.Destination != nil {
				t.Errorf("%s: %+v (want an error with %q, nothing else)", name, st, c.want)
			}
			if strings.Contains(st.Error, f.project) {
				t.Errorf("the error names a host path: %s", st.Error)
			}
		})
	}
}

func TestCoreBackupSymlinkEscapes(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	f, dir := coreFixture(t, now)
	outside := filepath.Join(t.TempDir(), "elsewhere.prom")
	writeFile(t, outside, coreRunText("local", now.Add(-time.Hour), 1, 1))
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "backup_local.prom")); err != nil {
		t.Fatal(err)
	}
	st := f.h.CoreBackupStatus(context.Background())
	if st.Error == "" || st.Local != nil {
		t.Errorf("a symlink out of the directory must be refused: %+v", st)
	}
	// A FIFO never blocks the read; it is refused.
	if err := os.Remove(filepath.Join(dir, "backup_local.prom")); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(filepath.Join(dir, "backup_offsite.prom"), 0644); err != nil {
		t.Fatal(err)
	}
	done := make(chan CoreBackupStatus, 1)
	go func() { done <- f.h.CoreBackupStatus(context.Background()) }()
	select {
	case st = <-done:
		if !strings.Contains(st.Error, "isn't a regular file") {
			t.Errorf("fifo: %+v", st)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("a FIFO blocked the read")
	}
}

func TestCoreBackupHonoursConfigDir(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	f, _ := coreFixture(t, now)
	dir := t.TempDir()
	f.h.cfg.CoreTextfileDir = dir
	writeFile(t, filepath.Join(dir, "backup_local.prom"), coreRunText("local", now.Add(-time.Hour), 1, 1))
	if st := f.h.CoreBackupStatus(context.Background()); st.Local == nil || st.Error != "" {
		t.Errorf("HUB_CORE_TEXTFILE_DIR: %+v", st)
	}
}

func TestCoreBackupKubernetes(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	f, dir := coreFixture(t, now)
	// A textfile is never read on Kubernetes.
	writeFile(t, filepath.Join(dir, "backup_local.prom"), coreRunText("local", now.Add(-time.Hour), 1, 1))
	f.h.cfg.Runtime = runtime.KindKubernetes
	f.h.cfg.BackupDestination = true
	f.h.ha.lastBackup = func(context.Context) (*time.Time, error) { return nil, nil }
	st := f.h.CoreBackupStatus(context.Background())
	if st.Source != CoreBackupKubernetes || st.Local != nil || st.Offsite != nil || st.Error != "" || st.Destination == nil || !*st.Destination || st.ConfigReported {
		t.Errorf("nil: %+v", st)
	}
	last := now.Add(-3 * time.Hour)
	f.h.ha.lastBackup = func(context.Context) (*time.Time, error) { return &last, nil }
	st = f.h.CoreBackupStatus(context.Background())
	if st.Offsite == nil || !st.Offsite.LastSuccess.Equal(last) || st.Offsite.DurationS != nil || st.Offsite.Size != nil || st.Error != "" {
		t.Errorf("a time: %+v", st)
	}
	f.h.ha.lastBackup = func(context.Context) (*time.Time, error) {
		return nil, errors.New("portcullis-backup-status's last_success isn't an RFC 3339 time")
	}
	st = f.h.CoreBackupStatus(context.Background())
	if !strings.Contains(st.Error, "RFC 3339") || st.Offsite != nil {
		t.Errorf("an error: %+v", st)
	}
	future := now.Add(time.Hour)
	f.h.ha.lastBackup = func(context.Context) (*time.Time, error) { return &future, nil }
	if st = f.h.CoreBackupStatus(context.Background()); !strings.Contains(st.Error, "in the future") || st.Offsite != nil {
		t.Errorf("future: %+v", st)
	}
	f.h.cfg.BackupDestination = false
	f.h.ha.lastBackup = func(context.Context) (*time.Time, error) { return nil, nil }
	if st = f.h.CoreBackupStatus(context.Background()); st.Destination == nil || *st.Destination {
		t.Errorf("no destination: %+v", st)
	}
}

func TestNextScheduleSlot(t *testing.T) {
	loc := time.FixedZone("X", 3600)
	now := time.Date(2026, 12, 18, 10, 30, 0, 0, loc) // a Friday
	at := func(d, h int) time.Time { return time.Date(2026, 12, d, h, 0, 0, 0, loc) }
	for name, c := range map[string]struct {
		s    state.BackupSchedule
		done string
		want time.Time
	}{
		"off":                  {state.BackupSchedule{Mode: "off"}, "", time.Time{}},
		"empty":                {state.BackupSchedule{}, "", time.Time{}},
		"daily later today":    {state.BackupSchedule{Mode: "daily", Hour: 14}, "", at(18, 14)},
		"daily passed":         {state.BackupSchedule{Mode: "daily", Hour: 3}, "", at(19, 3)},
		"daily this hour":      {state.BackupSchedule{Mode: "daily", Hour: 10}, "", at(18, 10)},
		"daily this hour done": {state.BackupSchedule{Mode: "daily", Hour: 10}, "2026-12-18 10", at(19, 10)},
		"weekly sunday":        {state.BackupSchedule{Mode: "weekly", Hour: 2, Weekday: 0}, "", at(20, 2)},
		"weekly friday passed": {state.BackupSchedule{Mode: "weekly", Hour: 2, Weekday: 5}, "", at(25, 2)},
	} {
		got := nextScheduleSlot(c.s, now, c.done)
		if c.want.IsZero() {
			if got != nil {
				t.Errorf("%s: %v, want none", name, got)
			}
			continue
		}
		if got == nil || !got.Equal(c.want) {
			t.Errorf("%s: %v, want %v", name, got, c.want)
		}
	}
}

func TestBackupSchedules(t *testing.T) {
	f := newFixture(t)
	f.h.mu.Lock()
	f.h.st.PrimaryBackups = state.BackupSchedule{Mode: "daily", Hour: 3}
	f.h.st.Servers = map[string]state.Server{
		"w1":   {Name: "Worker 1", State: ServerReady, BackupSchedule: state.BackupSchedule{Mode: "weekly", Hour: 1, Weekday: 2}},
		"gone": {Name: "Gone", State: ServerRevoked},
		"w2":   {Name: "Worker 2", State: "offline"},
	}
	f.h.mu.Unlock()
	got := f.h.BackupSchedules()
	var ids []string
	for _, v := range got {
		ids = append(ids, v.Server+":"+v.Schedule.Mode+":"+v.State)
		if (v.Schedule.Mode == "off") != (v.NextRun == nil) {
			t.Errorf("%s: next run %v for mode %s", v.Server, v.NextRun, v.Schedule.Mode)
		}
	}
	if strings.Join(ids, " ") != "primary:daily:ready w1:weekly:ready w2:off:offline" {
		t.Errorf("schedules %v (a revoked server is left out, an unset mode is off)", ids)
	}
}

// TestBackupInCore tests InCoreOf, the Go port of web/backups.js inCore (84–97).
// This is case-for-case with TestBackupsInCore (webui_backups_test.go:34-72).
func TestBackupInCore(t *testing.T) {
	// T(s) creates 2026-12-18 03:00:s UTC.
	T := func(s int) time.Time {
		return time.Date(2026, 12, 18, 3, 0, s, 0, time.UTC)
	}

	// Local: ended 03:00:00 after 100 s (started 02:58:20).
	// Offsite: ended 03:10:00 after 300 s (started 03:05:00), after that local run,
	// so its archive's start is the local run's.
	core := CoreBackupStatus{
		Source: CoreBackupTextfile,
		Local: &CoreBackupRun{
			LastSuccess: T(0),
			DurationS:   ptr(100.0),
			Size:        ptr(int64(1)),
		},
		Offsite: &CoreBackupRun{
			LastSuccess: T(600),
			DurationS:   ptr(300.0),
			Size:        ptr(int64(1)),
		},
	}

	// A later local-only run: the offsite one stays its own start.
	later := CoreBackupStatus{
		Source: CoreBackupTextfile,
		Local: &CoreBackupRun{
			LastSuccess: T(3600), // 04:00:00
			DurationS:   ptr(60.0),
			Size:        ptr(int64(1)),
		},
		Offsite: &CoreBackupRun{
			LastSuccess: T(600), // 03:10:00
			DurationS:   ptr(300.0),
			Size:        ptr(int64(1)),
		},
	}

	// Kubernetes: no duration, the 2 h bound.
	kube := CoreBackupStatus{
		Source: CoreBackupKubernetes,
		Offsite: &CoreBackupRun{
			LastSuccess: T(7200), // 05:00:00
			DurationS:   nil,
			Size:        nil,
		},
	}

	cases := []struct {
		name string
		at   time.Time
		core CoreBackupStatus
		want string
	}{
		{"before", T(-101), core, InCoreOffsite},         // 02:58:19
		{"atLocalStart", T(-100), core, InCoreNotYet},    // 02:58:20
		{"betweenRuns", T(100), core, InCoreNotYet},      // 03:01:40
		{"laterOffsite", T(299), later, InCoreOffsite},   // 03:04:59
		{"laterOffsiteEdge", T(300), later, InCoreLocal}, // 03:05:00
		{"laterLocal", T(3539), later, InCoreLocal},      // 03:58:59
		{"laterLocalEdge", T(3540), later, InCoreNotYet}, // 03:59:00
		{"kubeIn", T(-1), kube, InCoreOffsite},           // 02:59:59
		{"kubeEdge", T(0), kube, InCoreNotYet},           // 03:00:00
		{"never", T(0), CoreBackupStatus{Source: CoreBackupTextfile}, InCoreNotYet},
		{"err", T(0), CoreBackupStatus{Source: CoreBackupTextfile, Error: "bad"}, InCoreUnknown},
		{"none", T(0), CoreBackupStatus{Source: CoreBackupNone}, InCoreUnknown},
		{"nocore", T(0), CoreBackupStatus{}, InCoreUnknown},
		{"zeroCreatedAt", time.Time{}, core, InCoreUnknown}, // no created_at: not "offsite"
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := InCoreOf(tc.at, tc.core)
			if got != tc.want {
				t.Errorf("InCoreOf(%v, %+v) = %q, want %q", tc.at, tc.core, got, tc.want)
			}
		})
	}

}

// TestCoreBackupStaleOverdue tests the Stale and Overdue fields.
func TestCoreBackupStaleOverdue(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)

	cases := []struct {
		name        string
		status      CoreBackupStatus
		wantStale   bool
		wantOverdue bool
	}{
		{
			"local 9 h ago not stale",
			CoreBackupStatus{
				Source: CoreBackupTextfile,
				Local: &CoreBackupRun{
					LastSuccess: now.Add(-9 * time.Hour),
					DurationS:   ptr(60.0),
					Size:        ptr(int64(1)),
				},
			},
			false,
			false,
		},
		{
			"offsite 2 days ago is stale",
			CoreBackupStatus{
				Source: CoreBackupTextfile,
				Offsite: &CoreBackupRun{
					LastSuccess: now.Add(-48 * time.Hour),
					DurationS:   ptr(60.0),
					Size:        ptr(int64(1)),
					Stale:       true, // set by readCoreRun
				},
			},
			true,
			false,
		},
		{
			"local fresh but offsite stale makes status stale",
			CoreBackupStatus{
				Source: CoreBackupTextfile,
				Local: &CoreBackupRun{
					LastSuccess: now.Add(-1 * time.Hour),
					DurationS:   ptr(60.0),
					Size:        ptr(int64(1)),
					Stale:       false, // set by readCoreRun
				},
				Offsite: &CoreBackupRun{
					LastSuccess: now.Add(-48 * time.Hour),
					DurationS:   ptr(60.0),
					Size:        ptr(int64(1)),
					Stale:       true, // set by readCoreRun
				},
			},
			true,
			false,
		},
		{
			"overdue with next_run in past",
			CoreBackupStatus{
				Source:         CoreBackupTextfile,
				ConfigReported: true,
				NextRun:        ptr(now.Add(-24 * time.Hour)),
			},
			false,
			true,
		},
		{
			"kubernetes never overdue",
			CoreBackupStatus{
				Source:         CoreBackupKubernetes,
				ConfigReported: true,
				NextRun:        ptr(now.Add(-24 * time.Hour)),
			},
			false,
			false,
		},
		{
			"not overdue when config not reported",
			CoreBackupStatus{
				Source:         CoreBackupTextfile,
				ConfigReported: false,
				NextRun:        ptr(now.Add(-24 * time.Hour)),
			},
			false,
			false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			tc.status.Stale, tc.status.Overdue = coreBackupStaleOverdue(&tc.status, now)
			if tc.status.Stale != tc.wantStale {
				t.Errorf("Stale = %v, want %v", tc.status.Stale, tc.wantStale)
			}
			if tc.status.Overdue != tc.wantOverdue {
				t.Errorf("Overdue = %v, want %v", tc.status.Overdue, tc.wantOverdue)
			}
		})
	}
}

// TestCoreBackupPerRunStale tests per-run Stale flags through CoreBackupStatus
// with a textfile fixture.
func TestCoreBackupPerRunStale(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	f, dir := coreFixture(t, now)

	// Local 9 h ago (not stale), offsite 48 h ago (stale).
	localAt := now.Add(-9 * time.Hour)
	offsiteAt := now.Add(-48 * time.Hour)
	writeFile(t, filepath.Join(dir, "backup_local.prom"), coreRunText("local", localAt, 60, 1024))
	writeFile(t, filepath.Join(dir, "backup_offsite.prom"), coreRunText("offsite", offsiteAt, 300, 2048))

	st := f.h.CoreBackupStatus(context.Background())
	if st.Error != "" {
		t.Fatalf("CoreBackupStatus error: %s", st.Error)
	}
	if st.Local == nil || st.Local.Stale {
		t.Errorf("local.stale = %v, want false (9 h ago)", st.Local != nil && st.Local.Stale)
	}
	if st.Offsite == nil || !st.Offsite.Stale {
		t.Errorf("offsite.stale = %v, want true (48 h ago)", st.Offsite != nil && st.Offsite.Stale)
	}
	if !st.Stale {
		t.Errorf("status stale = false, want true (offsite is stale)")
	}
}

// TestBackupSchedulesSkipped tests the Skipped field of BackupScheduleView.
func TestBackupSchedulesSkipped(t *testing.T) {
	now := time.Now()
	nextRun := now.Add(1 * time.Hour)

	cases := []struct {
		name        string
		state       string
		nextRun     *time.Time
		wantSkipped bool
	}{
		{"unreachable with next_run is skipped", "unreachable", &nextRun, true},
		{"ready is not skipped", "ready", &nextRun, false},
		{"off with no next_run is not skipped", "ready", nil, false},
		{"offline with next_run is skipped", "offline", &nextRun, true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			skipped := scheduleSkipped(tc.state, tc.nextRun)
			if skipped != tc.wantSkipped {
				t.Errorf("scheduleSkipped(%q, %v) = %v, want %v", tc.state, tc.nextRun, skipped, tc.wantSkipped)
			}
		})
	}
}
