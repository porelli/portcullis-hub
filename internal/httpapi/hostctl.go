package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"syscall"
	"time"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/hostcare"
	"github.com/portcullis/hub/internal/hub"
	"github.com/portcullis/hub/internal/nodeadm"
)

// The host control socket (contract §16): HTTP on a Unix socket in the
// Hub's tmpfs (mode 0600), never on a TCP listener (the /host/ routes are
// 404 on all three). Its only clients are `hub vpn …` and `hub mail …`
// inside the Hub container (`./portcullis vpn …` / `mail disable` on the
// host). The audit actor is host.

// HostSocketPath is the control socket.
const HostSocketPath = "/tmp/hub-host.sock"

// hostBodyMax bounds a control request body.
const hostBodyMax = 8 << 10

// HostHandler is the control socket's routes.
func HostHandler(h *hub.Hub) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /host/vpn/devices", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			User      string `json:"user"`
			Name      string `json:"name"`
			PublicKey string `json:"public_key"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, hostBodyMax))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&b); err != nil || dec.Decode(&struct{}{}) != io.EOF {
			http.Error(w, `body must be {"user", "name", "public_key"}`, http.StatusBadRequest)
			return
		}
		cfg, err := h.HostAddVPNDevice(r.Context(), b.User, b.Name, b.PublicKey)
		if err != nil {
			hostErr(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		json.NewEncoder(w).Encode(cfg)
	})
	mux.HandleFunc("GET /host/vpn/devices", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, h.HostVPNDevices(r.Context(), r.URL.Query().Get("user")))
	})
	mux.HandleFunc("DELETE /host/vpn/devices/{id}", func(w http.ResponseWriter, r *http.Request) {
		if err := h.RemoveVPNDevice(r.Context(), directory.Human(hub.HostActor), r.PathValue("id")); err != nil {
			hostErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /host/vpn/info", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, h.VPNHostInfo(r.Context()))
	})
	// Mail (contract §19.10): `./portcullis mail disable` drains every
	// mail domain and waits for every one to be off.
	mux.HandleFunc("POST /host/mail/drain", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		json.NewEncoder(w).Encode(map[string]any{"domains": h.HostMailDrain(r.Context())})
	})
	mux.HandleFunc("GET /host/mail/domains", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, h.HostMailDomains())
	})
	// The mail provider (contract §19.10): its view with the warning,
	// and the install-and-wire of `./portcullis mail enable` (the host
	// operator's typed confirmation stands in for the fresh sign-in).
	mux.HandleFunc("GET /host/mail/provider", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, h.HostMailProviderView(r.Context()))
	})
	mux.HandleFunc("GET /host/mail/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, h.HostMailStatus(r.Context()))
	})
	mux.HandleFunc("POST /host/mail/tls", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			SPKI     []string  `json:"spki_sha256"`
			NotAfter time.Time `json:"not_after"`
		}
		if !hostBody(w, r, &b, `{"spki_sha256": ["<64 hex>", …], "not_after": "<rfc3339>"}`) {
			return
		}
		serving, err := h.HostMailTLS(r.Context(), b.SPKI, b.NotAfter)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, map[string]string{"serving_spki_sha256": serving})
	})
	mux.HandleFunc("POST /host/mail/test", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			To string `json:"to"`
		}
		if !hostBody(w, r, &b, `{"to": "<address>"}`) {
			return
		}
		q, err := h.HostMailTest(r.Context(), b.To)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, map[string]string{"queue_id": q})
	})
	mux.HandleFunc("POST /host/mail/backup", func(w http.ResponseWriter, r *http.Request) {
		archive, err := h.HostMailBackup()
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, map[string]string{"archive": archive})
	})
	mux.HandleFunc("POST /host/mail/restore", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Archive string `json:"archive"`
		}
		if !hostBody(w, r, &b, `{"archive": "<instance>/<file>.tar"}`) {
			return
		}
		op, err := h.HostMailRestore(b.Archive)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSONStatus(w, http.StatusAccepted, acceptedBody(op))
	})
	mux.HandleFunc("POST /host/mail/action", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Name   string `json:"name"`
			Domain string `json:"domain"`
		}
		if !hostBody(w, r, &b, `{"name": "dkim-rotate|dmarc-promote|mtasts-enforce", "domain": "<domain>"}`) {
			return
		}
		if err := h.MailAction(r.Context(), b.Name, b.Domain, directory.Human(hub.HostActor)); err != nil {
			hostErr(w, err)
			return
		}
		writeJSONStatus(w, http.StatusAccepted, map[string]bool{"accepted": true})
	})
	mux.HandleFunc("GET /host/mail/op", func(w http.ResponseWriter, r *http.Request) {
		rec := h.HostMailOp(r.URL.Query().Get("instance"), r.URL.Query().Get("op_id"))
		if rec == nil {
			http.Error(w, "no operation recorded", http.StatusNotFound)
			return
		}
		writeJSON(w, rec)
	})
	mux.HandleFunc("GET /host/mail/dns/main", func(w http.ResponseWriter, r *http.Request) {
		recs, rules, err := h.HostMailDNSMainWithRules(r.Context())
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, map[string]any{"records": recs, "rules": rules})
	})
	mux.HandleFunc("POST /host/mail/unwire", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Drain *bool `json:"drain"`
		}
		if !hostBody(w, r, &b, `{"drain": <bool>}`) {
			return
		}
		drain := b.Drain == nil || *b.Drain
		op, err := h.HostMailUnwire(drain)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSONStatus(w, http.StatusAccepted, acceptedBody(op))
	})
	mux.HandleFunc("POST /host/mail/install/preview", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Template string `json:"template"`
			Source   string `json:"source"`
		}
		if !hostBody(w, r, &b, `{"template", "source"}`) {
			return
		}
		pv, err := h.HostMailInstallPreview(b.Template, b.Source)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, pv)
	})
	mux.HandleFunc("POST /host/mail/install", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Template string `json:"template"`
			Source   string `json:"source"`
			Confirm  string `json:"confirm"`
		}
		if !hostBody(w, r, &b, `{"template", "source", "confirm"}`) {
			return
		}
		op, err := h.HostMailInstall(r.Context(), b.Template, b.Source, b.Confirm)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSONStatus(w, http.StatusAccepted, mailWireAccepted{acceptedBody(op), hub.MailWarning})
	})
	// SSH (contract §18): `./portcullis status`'s SSH block (read-only).
	mux.HandleFunc("GET /host/ssh/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, h.HostSSHStatus())
	})
	// `hub db core-postgres <cmd>` (`./portcullis db status|upgrade`,
	// contract §13.19 "Core databases"): the job's lines streamed as text,
	// the last "PCU exit=<n>"; refusals are plain HTTP errors. Actor host,
	// audited core.db_upgrade.
	mux.HandleFunc("POST /host/db/core-postgres", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		var b struct {
			Cmd   string `json:"cmd"`
			From  int    `json:"from"`
			To    int    `json:"to"`
			Check bool   `json:"check"`
		}
		if !hostBody(w, r, &b, `{"cmd", "from", "to", "check"}`) {
			return
		}
		fl, _ := w.(http.Flusher)
		started := false
		line := func(l string) {
			if !started {
				w.Header().Set("Content-Type", "text/plain; charset=utf-8")
				w.WriteHeader(http.StatusOK)
				started = true
			}
			io.WriteString(w, l+"\n")
			if fl != nil {
				fl.Flush()
			}
		}
		code, err := h.CorePostgres(r.Context(), hub.CorePGRequest{Cmd: b.Cmd, From: b.From, To: b.To, Check: b.Check}, directory.Human(hub.HostActor), line)
		if err != nil {
			if !started {
				hostErr(w, err)
				return
			}
			line("PCU error=" + err.Error())
			code = 1
		}
		line("PCU exit=" + strconv.Itoa(code))
	})
	if h.ClusterNodesMode() {
		// Kubernetes only (§20: nothing of it on Docker or Podman; M6).
		hostClusterNodes(mux, h)
		hostHostCare(mux, h)
	}
	return mux
}

// hostHostCare is `hub hostcare …` (contract §21.16 "Hub control
// socket"), the clients of `./portcullis host …` on the Kubernetes install
// host: off only (there is no on, U2), the cluster's settings, the nodes'
// status. Audited as the same actions as the Hub's routes, with the
// operator's actor cli:<user>.
func hostHostCare(mux *http.ServeMux, h *hub.Hub) {
	mux.HandleFunc("POST /host/hostcare/off", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		var b struct {
			Node  string `json:"node"`
			Actor string `json:"actor"`
		}
		if !hostBody(w, r, &b, `{"node": "<id>"|"*", "actor": "cli:<user>"}`) {
			return
		}
		if !hostcare.ValidCLIActor(b.Actor) {
			http.Error(w, "the actor must be cli:<user>", http.StatusBadRequest)
			return
		}
		if err := h.TurnOffHostCare(r.Context(), directory.Human(b.Actor), b.Node); err != nil {
			hostErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("PUT /host/hostcare/settings", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		doc, err := io.ReadAll(http.MaxBytesReader(w, r.Body, hostBodyMax))
		if err != nil {
			http.Error(w, "the settings document is over 8 KiB", http.StatusBadRequest)
			return
		}
		seq, err := h.SetClusterHostCareSettings(r.Context(), doc)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, map[string]uint64{"seq": seq})
	})
	mux.HandleFunc("GET /host/hostcare", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		nodes, err := h.HostCareNodes(r.Context())
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, map[string]any{"nodes": nodes})
	})
}

// hostClusterNodes are the cluster-node twins (contract §20.1; pre-flight
// P19): the running Hub does the work, so its ops, audit and Lease apply
// once. The host operator's typed confirmation stands in for the fresh
// sign-in. The code is answered once (no-store) and is never on a
// command line. Audited as hub.HostActor, like every host twin (contract
// §20.1 "The CLI twins": `./portcullis node …` through `hub servers …`;
// final review M1).
func hostClusterNodes(mux *http.ServeMux, h *hub.Hub) {
	cli := directory.Human(hub.HostActor)
	mux.HandleFunc("POST /host/servers/cluster-node", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		var b struct {
			ID      string `json:"id"`
			Name    string `json:"name"`
			Role    string `json:"role"`
			Class   string `json:"class"`
			Site    string `json:"site"`
			Ingress *bool  `json:"ingress"`
			Storage *bool  `json:"storage"`
			// The forwarded public UDP endpoint (contract §20.11).
			PublicEndpoint string `json:"public_endpoint"`
		}
		if !hostBody(w, r, &b, `{"id", "name"?, "role"?, "class"?, "site"?, "ingress"?, "storage"?, "public_endpoint"?}`) {
			return
		}
		req := hub.AddClusterNodeRequest{ID: b.ID, Name: b.Name, Role: b.Role, Class: b.Class,
			Site: b.Site, Ingress: b.Ingress, Storage: b.Storage, PublicEndpoint: b.PublicEndpoint}
		// The input first, as the HTTP route does (final review M2): only a
		// valid id is ever an audit target.
		if err := hub.CheckClusterNodeInput(req); err != nil {
			hostErr(w, err)
			return
		}
		out, code, err := h.AddClusterNode(r.Context(), cli, req)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSONStatus(w, http.StatusCreated, addedClusterNode{Code: code.Reveal(), ClusterNodeAdded: out})
	})
	mux.HandleFunc("GET /host/servers", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		writeJSON(w, map[string]any{"servers": h.Servers(r.Context())})
	})
	confirmed := func(w http.ResponseWriter, r *http.Request) (string, string, bool) {
		var b struct {
			Confirm string `json:"confirm"`
		}
		if !hostBody(w, r, &b, `{"confirm": "<id>"}`) {
			return "", "", false
		}
		return r.PathValue("id"), b.Confirm, true
	}
	mux.HandleFunc("POST /host/servers/{id}/remove", func(w http.ResponseWriter, r *http.Request) {
		id, typed, ok := confirmed(w, r)
		if !ok {
			return
		}
		op, _, err := h.RemoveClusterNode(r.Context(), cli, id, typed, nodeadm.Cooperative)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSONStatus(w, http.StatusAccepted, map[string]string{"status": "removing", "server": id, "op_id": op.OpID, "op": op.Op})
	})
	mux.HandleFunc("POST /host/servers/{id}/revoke", func(w http.ResponseWriter, r *http.Request) {
		id, typed, ok := confirmed(w, r)
		if !ok {
			return
		}
		_, parked, err := h.RemoveClusterNode(r.Context(), cli, id, typed, nodeadm.Revoke)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeRevoked(w, id, parked)
	})
	// `hub ha checklist` (`./portcullis ha status|enable`): the GET
	// /api/ha answer (contract §20.1 "The CLI twins").
	mux.HandleFunc("GET /host/ha", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		v, err := h.HA(r.Context())
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, v)
	})
	// `hub ha maintenance <node> on|off` (`./portcullis ha maintenance`):
	// actor host, audited ha.maintenance.
	mux.HandleFunc("POST /host/ha/maintenance", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		var b struct {
			Node    string `json:"node"`
			On      bool   `json:"on"`
			Confirm bool   `json:"confirm"`
		}
		if !hostBody(w, r, &b, `{"node", "on", "confirm"}`) {
			return
		}
		a, err := h.HAMaintenance(r.Context(), cli, b.Node, b.On, b.Confirm)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, a)
	})
	// `hub ha db-hold on|off` (`./portcullis db upgrade` on an HA
	// cluster): nodeadm's database-upgrade hold, actor host, audited
	// ha.db_upgrade_hold.
	mux.HandleFunc("POST /host/ha/db-hold", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		var b struct {
			On bool `json:"on"`
		}
		if !hostBody(w, r, &b, `{"on"}`) {
			return
		}
		a, err := h.HADBHold(r.Context(), cli, b.On)
		if err != nil {
			hostErr(w, err)
			return
		}
		writeJSON(w, a)
	})
	mux.HandleFunc("GET /host/servers/{id}/op", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		rec := h.ServerOp(r.PathValue("id"), r.URL.Query().Get("op_id"))
		if rec == nil {
			http.Error(w, "no operation recorded for "+r.PathValue("id"), http.StatusNotFound)
			return
		}
		writeJSON(w, rec)
	})
}

// hostBody decodes a strict control body (≤ 8 KiB, unknown fields and
// trailing data 400 with usage).
func hostBody(w http.ResponseWriter, r *http.Request, v any, usage string) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, hostBodyMax))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil || dec.Decode(&struct{}{}) != io.EOF {
		http.Error(w, "body must be "+usage, http.StatusBadRequest)
		return false
	}
	return true
}

func hostErr(w http.ResponseWriter, err error) {
	var se *hub.StatusError
	if errors.As(err, &se) {
		http.Error(w, se.Error(), se.Status)
		return
	}
	if errors.As(err, new(hub.ErrBusy)) {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	log.Printf("host socket: %v", err)
	http.Error(w, "the Hub couldn't do it: see its log", http.StatusInternalServerError)
}

// ListenHost opens the control socket at path, mode 0600 (a stale socket
// file is replaced; anything else there refuses).
func ListenHost(path string) (net.Listener, error) {
	if fi, err := os.Lstat(path); err == nil {
		if fi.Mode()&os.ModeSocket == 0 {
			return nil, errors.New(path + " exists and isn't a socket")
		}
		fsutil.Remove(path)
	}
	old := syscall.Umask(0o177)
	l, err := net.Listen("unix", path)
	syscall.Umask(old)
	if err != nil {
		return nil, err
	}
	if err := fsutil.Chmod(path, 0o600); err != nil {
		l.Close()
		return nil, err
	}
	return l, nil
}
