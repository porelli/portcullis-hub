package hub

import (
	"net/url"
	"time"

	"github.com/portcullis/hub/internal/servers"
)

// Attention items (contract §11.7): every thing a navigation badge
// counts is one AttentionItem, and the page the badge leads to lists the
// same items (the UI reads both from GET /api/nav-counts). A badge's
// count is always len(items): the count and the page can't drift.

// AttentionItem is one thing that needs an administrator.
type AttentionItem struct {
	// Key is stable across reads: "<rule>" or "<rule>:<subject>".
	Key string `json:"key"`
	// Tone: warn | danger.
	Tone string `json:"tone"`
	// Title says what it is; Action what to do (plain text, the Hub's own words).
	Title  string `json:"title"`
	Action string `json:"action"`
	// Href is the Hub page where it is done; Link its words.
	Href string `json:"href"`
	Link string `json:"link"`
	// At is the time the title is about (a last backup, a due run), nil = none.
	At *time.Time `json:"at"`
}

// Where the attention items lead.
const (
	backupsCoreHref     = "/backups/?section=core"
	settingsServersHref = "/settings/?section=servers"
)

// settingsHref is a Settings tab's address.
func settingsHref(tab string) string { return "/settings/?section=" + url.QueryEscape(tab) }

// instanceHref is an instance's page, at tab when it isn't "".
func instanceHref(id, tab string) string {
	q := url.Values{"id": {id}}
	if tab != "" {
		q.Set("tab", tab)
	}
	return "/apps/instance/?" + q.Encode()
}

// Backups attention texts.
const (
	backupCoreAction = "Run ./portcullis backup on the server, and check its timer: ./portcullis backup schedule --systemd."
	backupCoreLink   = "Open the core backup"
	backupSchedLink  = "Open Settings → Servers"
)

// BackupsAttention is the Backups badge's items, from the same reads as
// the Backups page (GET /api/backups/core and /api/backups/schedules):
// one item for the core backup when it is stale or overdue, one per
// server whose next scheduled run is skipped. A core status that can't
// be read gives no core item (the page says why in its card).
func BackupsAttention(core CoreBackupStatus, scheds []BackupScheduleView) []AttentionItem {
	out := []AttentionItem{}
	if core.Error == "" && (core.Stale || core.Overdue) {
		it := AttentionItem{Key: "core_backup", Tone: SettingsToneWarn, Action: backupCoreAction, Href: backupsCoreHref, Link: backupCoreLink}
		localStale := core.Local != nil && core.Local.Stale
		offStale := core.Offsite != nil && core.Offsite.Stale
		switch {
		case localStale && offStale, localStale && core.Offsite == nil, offStale && core.Local == nil:
			last := core.Local
			if last == nil || (core.Offsite != nil && core.Offsite.LastSuccess.After(last.LastSuccess)) {
				last = core.Offsite
			}
			it.Title = "The last core backup is more than 26 hours old."
			it.At = timePtr(last.LastSuccess)
		case localStale:
			it.Title = "The last local core backup is more than 26 hours old."
			it.At = timePtr(core.Local.LastSuccess)
		case offStale:
			it.Title = "The last offsite core backup is more than 26 hours old."
			it.At = timePtr(core.Offsite.LastSuccess)
		default: // overdue only
			it.Title = "The core backup timer's run is overdue: core hasn't reported since it was due."
			if core.NextRun != nil {
				it.At = timePtr(*core.NextRun)
			}
		}
		out = append(out, it)
	}
	for _, s := range scheds {
		if !s.Skipped {
			continue
		}
		name := s.Name
		switch {
		case s.Server == servers.PrimaryID:
			name = "This server"
		case name == "":
			name = "Server " + s.Server
		}
		out = append(out, AttentionItem{
			Key:    "schedule_skipped:" + s.Server,
			Tone:   SettingsToneWarn,
			Title:  name + "'s scheduled instance backups are skipped: the server is " + s.State + ".",
			Action: "Bring the server back, or change its schedule.",
			Href:   settingsServersHref,
			Link:   backupSchedLink,
			At:     s.NextRun,
		})
	}
	return out
}

func timePtr(t time.Time) *time.Time { return &t }
