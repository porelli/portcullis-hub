package hub

import (
	"strings"
	"testing"
	"time"
)

// TestBackupsAttention: one item for a stale or overdue core backup
// (never two), one per skipped schedule, none for a core that can't be
// read, each saying what to do and where.
func TestBackupsAttention(t *testing.T) {
	old := time.Date(2026, 12, 27, 15, 6, 0, 0, time.UTC)
	fresh := time.Date(2026, 12, 30, 3, 0, 0, 0, time.UTC)
	next := time.Date(2026, 12, 31, 3, 0, 0, 0, time.UTC)
	run := func(at time.Time, stale bool) *CoreBackupRun { return &CoreBackupRun{LastSuccess: at, Stale: stale} }
	sched := []BackupScheduleView{
		{Server: "primary", Name: "primary", State: "ready", NextRun: &next},
		{Server: "nas", Name: "NAS", State: "unreachable", NextRun: &next, Skipped: true},
	}
	for _, c := range []struct {
		name   string
		core   CoreBackupStatus
		scheds []BackupScheduleView
		keys   []string
		title  string
		at     *time.Time
	}{
		{"nothing", CoreBackupStatus{Source: CoreBackupTextfile, Local: run(fresh, false)}, nil, nil, "", nil},
		{"both stale (the test server)", CoreBackupStatus{Source: CoreBackupTextfile, Local: run(old, true), Offsite: run(old.Add(-time.Hour), true), Stale: true},
			nil, []string{"core_backup"}, "The last core backup is more than 26 hours old.", &old},
		{"local only, stale", CoreBackupStatus{Source: CoreBackupTextfile, Local: run(old, true), Stale: true},
			nil, []string{"core_backup"}, "The last core backup is more than 26 hours old.", &old},
		{"offsite stale, local fresh", CoreBackupStatus{Source: CoreBackupTextfile, Local: run(fresh, false), Offsite: run(old, true), Stale: true},
			nil, []string{"core_backup"}, "The last offsite core backup is more than 26 hours old.", &old},
		{"stale and overdue: one item", CoreBackupStatus{Source: CoreBackupTextfile, Local: run(old, true), Stale: true, Overdue: true, NextRun: &fresh},
			nil, []string{"core_backup"}, "The last core backup is more than 26 hours old.", &old},
		{"overdue only", CoreBackupStatus{Source: CoreBackupTextfile, Local: run(fresh, false), Overdue: true, NextRun: &fresh},
			nil, []string{"core_backup"}, "The core backup timer's run is overdue: core hasn't reported since it was due.", &fresh},
		{"unreadable core, a skipped schedule", CoreBackupStatus{Source: CoreBackupTextfile, Error: "backup_local.prom isn't valid metrics text", Stale: true},
			sched, []string{"schedule_skipped:nas"}, "", nil},
	} {
		items := BackupsAttention(c.core, c.scheds)
		if items == nil {
			t.Errorf("%s: items nil, want []", c.name)
		}
		var keys []string
		for _, it := range items {
			keys = append(keys, it.Key)
			if it.Tone != SettingsToneWarn || it.Action == "" || it.Href == "" || it.Link == "" {
				t.Errorf("%s: %+v: warn, an action and a link", c.name, it)
			}
		}
		if strings.Join(keys, ",") != strings.Join(c.keys, ",") {
			t.Errorf("%s: keys %v, want %v", c.name, keys, c.keys)
			continue
		}
		if c.title != "" {
			it := items[0]
			if it.Title != c.title || it.Href != "/backups/?section=core" || it.At == nil || !it.At.Equal(*c.at) {
				t.Errorf("%s: %+v, want %q at %v", c.name, it, c.title, c.at)
			}
		}
	}
	it := BackupsAttention(CoreBackupStatus{}, sched)[0]
	if it.Title != "NAS's scheduled instance backups are skipped: the server is unreachable." || it.Href != "/settings/?section=servers" {
		t.Errorf("skipped: %+v", it)
	}
}
