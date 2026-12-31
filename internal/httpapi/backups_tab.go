package httpapi

import (
	"errors"
	"log"
	"net/http"

	"github.com/portcullis/hub/internal/hub"
)

// The Backups tab's reads (contract §11.7; design 2026-12-18): Hub
// listener only, admins only (delegates 403), Cache-Control: no-store on
// every answer, refusals included. Read twins core_backup_status and
// backup_schedules (class R).

// handleCoreBackups is GET /api/backups/core: the core backup's last
// local and offsite success as far as the Hub can read them
// (hub.CoreBackupStatus; an unreadable record is its error, never "none").
func (s *Server) handleCoreBackups(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	writeJSON(w, s.Hub.CoreBackupStatus(r.Context()))
}

// handleBackupSchedules is GET /api/backups/schedules: each server's
// scheduled instance backups and the next slot (hub.BackupSchedules).
func (s *Server) handleBackupSchedules(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	writeJSON(w, s.Hub.BackupSchedules())
}

// navCounts is GET /api/nav-counts's body.
type navCounts struct {
	Backups      *navBackups `json:"backups"`                 // nil when the caller can't read Backups
	Doctor       *navDoctor  `json:"doctor"`                  // nil when the caller can't read the doctor (folderAdmin)
	BackupsError string      `json:"backups_error,omitempty"` // that source couldn't be read
	DoctorError  string      `json:"doctor_error,omitempty"`  // that source couldn't be read
	// Settings: the Settings tabs' attention (hub.SettingsAttention);
	// nil when it can't be read (settings_error says so).
	Settings      *hub.SettingsAttention `json:"settings"`
	SettingsError string                 `json:"settings_error,omitempty"`
}

type navBackups struct {
	CoreStale        bool `json:"core_stale"`
	CoreOverdue      bool `json:"core_overdue"`
	SkippedSchedules int  `json:"skipped_schedules"`
	// Items: what the Backups badge counts (its count is len(items)) and
	// the Backups page lists (hub.BackupsAttention).
	Items []hub.AttentionItem `json:"items"`
}

type navDoctor struct {
	Problems int `json:"problems"`
	Warnings int `json:"warnings"`
}

// handleNavCounts is GET /api/nav-counts: the navigation bar's badge counts
// (Hub listener only, admins only, Cache-Control: no-store). Each source is
// read with its own handler's authorization rules; a failing source never
// fails the whole answer.
func (s *Server) handleNavCounts(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}

	v := navCounts{}

	// Backups: admins only (like handleCoreBackups and handleBackupSchedules).
	core := s.Hub.CoreBackupStatus(r.Context())
	schedules := s.Hub.BackupSchedules()
	var skipped int
	for _, sc := range schedules {
		if sc.Skipped {
			skipped++
		}
	}
	v.Backups = &navBackups{
		CoreStale:        core.Stale,
		CoreOverdue:      core.Overdue,
		SkippedSchedules: skipped,
		Items:            hub.BackupsAttention(core, schedules),
	}
	// A core status that can't be read: its flags are unknown (false),
	// backups_error says why (contract §11.7: a failing source sets its
	// *_error); the UI then shows no Backups badge.
	v.BackupsError = core.Error

	// Doctor: folderAdmin or higher (like handleDoctor), which is admins only.
	// Since the route itself is admins only, everyone who reaches here can read the doctor.
	// A run of the last 10 s (Hub.DoctorCounts; GET /api/doctor itself is
	// never cached).
	problems, warnings, err := s.Hub.DoctorCounts(r.Context())
	if err != nil {
		v.DoctorError = navDoctorError(err)
	} else {
		v.Doctor = &navDoctor{Problems: problems, Warnings: warnings}
	}

	// Settings: admins only (like the Settings reads), so everyone who
	// reaches here. Cached state only; a tab whose read fails is 0 (the
	// Hub logs why), and a read that fails as a whole is null with
	// settings_error's fixed sentence.
	v.Settings, v.SettingsError = s.navSettings(r)

	writeJSON(w, v)
}

// navSettingsError is settings_error's fixed sentence (the error itself
// is logged, never sent).
const navSettingsError = "The Settings counts couldn't be read right now."

// navSettings is nav-counts' settings: nil and navSettingsError when the
// read fails as a whole (a panic past the per-tab recovery).
func (s *Server) navSettings(r *http.Request) (a *hub.SettingsAttention, why string) {
	defer func() {
		if p := recover(); p != nil {
			log.Printf("nav-counts: the Settings counts couldn't be read: %v", p)
			a, why = nil, navSettingsError
		}
	}()
	v := s.Hub.SettingsAttention(r.Context())
	return &v, ""
}

// navDoctorError is doctor_error's fixed sentence for err: the error's own
// text (paths, hosts) never reaches the page; it is logged instead.
func navDoctorError(err error) string {
	if errors.Is(err, hub.ErrDoctorNoPeople) {
		return "Users & Groups is not available."
	}
	log.Printf("nav-counts: the doctor couldn't run: %v", err)
	return "The doctor couldn't run right now."
}
