package httpapi

import (
	"net/http"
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
