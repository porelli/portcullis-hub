package httpapi

import "net/http"

// The Live page's route (contract §11.13): Hub listener only,
// administrators only (a delegate's 403: the page is realm-wide), no-store.
// No MCP tool (user ruling 2026-12-18): live activity of named people
// doesn't flow into an AI's context.
func (s *Server) registerLive(mux routeMux) {
	mux.HandleFunc("GET /api/live", s.handleLive)
}

func (s *Server) handleLive(w http.ResponseWriter, r *http.Request) {
	if !s.folderAdmin(w, r) {
		return
	}
	noStore(w)
	v, err := s.Hub.Live(r.Context())
	if err != nil {
		writeErr(w, err, http.StatusServiceUnavailable)
		return
	}
	writeJSON(w, v)
}
