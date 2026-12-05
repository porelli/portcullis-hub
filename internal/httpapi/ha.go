package httpapi

import (
	"net/http"

	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hub"
)

// The HA page (contract §20.1 "The HA page"): Settings → High
// availability, Hub listener, administrators, Kubernetes only (409 "high
// availability needs Kubernetes" elsewhere: Docker and Podman don't
// change). Read-only: GET /api/ha is the checklist, the live state and
// the command. Turning HA on is CLI-only (`./portcullis ha enable`, D5):
// there is no enable route, so POST /api/ha/enable is a 404. MCP tool
// ha_status (R); the CLI twin is GET /host/ha (hostctl.go).

func (s *Server) registerHA(mux routeMux) {
	mux.HandleFunc("GET /api/ha", s.handleHA)
	mux.HandleFunc("POST /api/ha/maintenance", s.handleHAMaintenance)
}

// haMaintenanceBody is POST /api/ha/maintenance's (†: a fresh sign-in).
type haMaintenanceBody struct {
	Node    string `json:"node"`
	On      bool   `json:"on"`
	Confirm bool   `json:"confirm"`
	freshBody
}

const haMaintenanceUsage = `{"node": "<node>", "on": true|false, "confirm": true|false, ` + freshUsage + `}`

// handleHAMaintenance turns a node's maintenance mode on or off
// (administrators, a fresh sign-in, audited ha.maintenance).
func (s *Server) handleHAMaintenance(w http.ResponseWriter, r *http.Request) {
	noStore(w)
	if !s.adminOnly(w, r) {
		return
	}
	var b haMaintenanceBody
	if !decodeStrict(w, r, &b, haMaintenanceUsage) {
		return
	}
	noStore(w)
	if !s.fresh(w, r, "ha.maintenance", b.Node, b.freshBody) {
		return
	}
	s.rec("HAMaintenance", b.Node)
	a, err := s.Hub.HAMaintenance(r.Context(), requestActor(r), b.Node, b.On, b.Confirm)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, a)
}

func (s *Server) handleHA(w http.ResponseWriter, r *http.Request) {
	if !s.adminOnly(w, r) {
		return
	}
	noStore(w)
	v, err := s.Hub.HA(r.Context())
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	// The page's maintenance action needs a fresh sign-in: its parameters
	// beside the view (the host twin and the MCP tool answer the view).
	writeJSON(w, struct {
		*hub.HAView
		FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
	}{v, s.Hub.AdminFreshAuthInfo()})
}
