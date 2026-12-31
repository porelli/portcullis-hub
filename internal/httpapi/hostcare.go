package httpapi

import (
	"io"
	"net/http"

	"github.com/portcullis/hub/internal/freshauth"
	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/jsonstrict"
)

// The host care API (contract §21.16; Hub listener, administrators only,
// behind the proxy-secret, read-only-while-impersonated and CSRF guards;
// bodies strict JSON; every answer no-store). {id} is "primary", a worker
// id or a node name; the Hub knows which of them it has host care for.

func (s *Server) registerHostCare(mux routeMux) {
	mux.HandleFunc("GET /api/servers/{id}/hostcare", s.handleHostCare)
	mux.HandleFunc("PUT /api/servers/{id}/hostcare/settings", s.handleHostCareSettings)
	mux.HandleFunc("POST /api/servers/{id}/hostcare/reboot", s.handleHostCareReboot)
	mux.HandleFunc("PUT /api/servers/{id}/hostcare/node", s.handleHostCareNode)
}

// hostCareNodeBody is PUT …/hostcare/node's body: {"enabled": false} only.
type hostCareNodeBody struct {
	Enabled bool `json:"enabled"`
}

const hostCareNodeUsage = `{"enabled": false}`

// handleHostCareNode turns a Kubernetes node's host care off through
// nodeadm (§21.16, U2): 204, audited host.node_disabled. {"enabled":
// true} is refused (400, audited): host care is turned on on the node.
func (s *Server) handleHostCareNode(w http.ResponseWriter, r *http.Request) {
	noStore(w) // every answer, refusals included
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := serverIDOf(w, r, true)
	if !ok {
		return
	}
	// The key is required and never null (jsonstrict): a missing one
	// must not read as false.
	var b hostCareNodeBody
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	if err != nil || jsonstrict.Decode(raw, &b) != nil {
		http.Error(w, "body must be "+hostCareNodeUsage, http.StatusBadRequest)
		return
	}
	if b.Enabled {
		err = s.Hub.RefuseHostCareOn(requestActor(r), id)
	} else {
		err = s.Hub.TurnOffHostCare(r.Context(), requestActor(r), id)
	}
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// hostCareFields is hostcare.View without its MarshalJSON, which, embedded,
// would drop fresh_auth.
type hostCareFields hostcare.View

// hostCareAnswer is GET /api/servers/{id}/hostcare: §21.16's keys exactly.
type hostCareAnswer struct {
	hostCareFields
	FreshAuth *freshauth.AuthorizeInfo `json:"fresh_auth"`
}

func (s *Server) handleHostCare(w http.ResponseWriter, r *http.Request) {
	noStore(w) // every answer, refusals included
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := serverIDOf(w, r, true)
	if !ok {
		return
	}
	v, err := s.Hub.HostCare(r.Context(), id)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	if v.Windows == nil {
		v.Windows = []hostcare.WindowEntry{} // never null
	}
	writeJSON(w, hostCareAnswer{hostCareFields(v), s.Hub.AdminFreshAuthInfo()})
}

const hostCareSettingsUsage = `{"mode": "A"|"B"|"C", "window": {"days": ["mon", …], "start": "HH:MM", "minutes": 60-360}, "grace_days": 1-90, "updates": "security"|"all"}`

// hostCareSettingsSaved is PUT …/hostcare/settings' answer.
type hostCareSettingsSaved struct {
	Seq uint64 `json:"seq"`
}

func (s *Server) handleHostCareSettings(w http.ResponseWriter, r *http.Request) {
	noStore(w) // every answer, refusals included
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := serverIDOf(w, r, true)
	if !ok {
		return
	}
	var b hub.SettingsInput
	if !decodeStrict(w, r, &b, hostCareSettingsUsage) {
		return
	}
	seq, err := s.Hub.SetHostCareSettings(r.Context(), requestActor(r), id, b)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSON(w, hostCareSettingsSaved{Seq: seq})
}

// hostCareRebootBody is POST …/hostcare/reboot's body.
type hostCareRebootBody struct {
	When string `json:"when"`
	freshBody
}

const hostCareRebootUsage = `{"when": "now"|"window", ` + freshUsage + `}`

// hostCareRebootAccepted is POST …/hostcare/reboot's 202.
type hostCareRebootAccepted struct {
	RequestID string `json:"request_id"`
}

func (s *Server) handleHostCareReboot(w http.ResponseWriter, r *http.Request) {
	noStore(w) // every answer, refusals included
	if !s.adminOnly(w, r) {
		return
	}
	id, ok := serverIDOf(w, r, true)
	if !ok {
		return
	}
	var b hostCareRebootBody
	if !decodeStrict(w, r, &b, hostCareRebootUsage) {
		return
	}
	// A bad when never spends the proof.
	if b.When != "now" && b.When != "window" {
		http.Error(w, "body must be "+hostCareRebootUsage, http.StatusBadRequest)
		return
	}
	if !s.fresh(w, r, "host.reboot_request", id, b.freshBody) {
		return
	}
	req, err := s.Hub.RequestHostReboot(r.Context(), requestActor(r), id, b.When)
	if err != nil {
		writeAPIErr(w, err)
		return
	}
	writeJSONStatus(w, http.StatusAccepted, hostCareRebootAccepted{RequestID: req})
}
