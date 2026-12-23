package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/hub"
)

// Instance settings (contract §13, Task 13): Hub listener only (never
// people), admins only (adminOnly: delegates 403; without Users & Groups
// nobody can be checked, 503 — settings need Users & Groups), no
// X-Forwarded-User 401, proxy-secret + CSRF like every route. Secret
// values are write-only: never in an answer, an error or a log — a body
// that doesn't decode gets a fixed message, never the decoder's.

// settingsBodyMax bounds a settings body.
const settingsBodyMax = 256 << 10

func (s *Server) registerSettings(mux routeMux) {
	mux.HandleFunc("GET /api/instances/{id}/settings", s.handleSettingsPanel)
	mux.HandleFunc("PUT /api/instances/{id}/settings", s.handleSaveSettings)
	mux.HandleFunc("POST /api/instances/{id}/settings/preview", s.handlePreviewSettings)
	mux.HandleFunc("POST /api/instances/{id}/settings/retry", s.handleRetryDeliveries)
	// The one-step add of a record (§13.12, §13.20, ruling R10).
	mux.HandleFunc("POST /api/instances/{id}/settings/records/{key}", s.handleAddRecord)
	// Person-entered values (Task 15A): admins view them in the panel,
	// set one with admin_override, and can always clear one.
	mux.HandleFunc("PUT /api/instances/{id}/settings/entries/{key}/{user}", s.handlePutEntry)
	mux.HandleFunc("DELETE /api/instances/{id}/settings/entries/{key}/{user}", s.handleDeleteEntry)
}

// handlePutEntry sets a person's value as the admin (the option needs
// admin_override: else 403) → 200 hub.EntryRow.
func (s *Server) handlePutEntry(w http.ResponseWriter, r *http.Request) {
	id, ok := s.settingsAdmin(w, r)
	if !ok {
		return
	}
	v, ok := readEntryBody(w, r)
	if !ok {
		return
	}
	row, err := s.setEntry(r.Context(), requestActor(r), id, r.PathValue("key"), r.PathValue("user"), v)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	noStore(w)
	writeJSON(w, row)
}

// handleDeleteEntry clears a person's value as the admin → 204.
func (s *Server) handleDeleteEntry(w http.ResponseWriter, r *http.Request) {
	id, ok := s.settingsAdmin(w, r)
	if !ok {
		return
	}
	if err := s.clearEntry(r.Context(), requestActor(r), id, r.PathValue("key"), r.PathValue("user")); err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// setEntry is the admin's entry save (route and set_person_value);
// audited settings.person_value by the Hub.
func (s *Server) setEntry(ctx context.Context, a directory.Actor, id, key, user string, v json.RawMessage) (*hub.EntryRow, error) {
	s.rec("SetEntryAsAdmin", id, key, user, string(v))
	return s.Hub.SetEntryAsAdmin(ctx, id, key, user, v, a)
}

// clearEntry is the admin's entry clear (route and clear_person_value).
func (s *Server) clearEntry(ctx context.Context, a directory.Actor, id, key, user string) error {
	s.rec("ClearEntryAsAdmin", id, key, user)
	return s.Hub.ClearEntryAsAdmin(ctx, id, key, user, a)
}

// settingsBody is the PUT / preview body. It is only decoded: omitempty
// marks the keys a body may leave out (the OpenAPI schema's optional
// ones, TestOpenAPISettingsExpertSchemas).
type settingsBody struct {
	Values   map[string]json.RawMessage       `json:"values,omitempty"`
	ValueIDs map[string]map[string]int        `json:"value_group_ids,omitempty"`
	Person   map[string]hub.PersonChange      `json:"person,omitempty"`
	Groups   map[string][]hub.GroupValueInput `json:"groups,omitempty"`
	Secrets  map[string]secretBody            `json:"secrets,omitempty"`
	Ports    map[string]string                `json:"ports,omitempty"`
	// SignInTemplate: the instance's sign-in template pick ("" = the
	// default; absent = unchanged).
	SignInTemplate *string          `json:"sign_in_template,omitempty"`
	PublicAccess   *json.RawMessage `json:"public_access,omitempty"` // true | false | "default"
	PublicMode     *string          `json:"public_mode,omitempty"`
	PublicTokens   *[]string        `json:"public_tokens,omitempty"`
	SignIn         *string          `json:"sign_in,omitempty"`
	// Records: records options' changes (§13.12).
	Records map[string]recordsBody `json:"records,omitempty"`
}

// recordsBody is one records option's change: the panel's rev, the whole
// desired order and the removed ids.
type recordsBody struct {
	Rev    string           `json:"rev"`
	Items  []recordItemBody `json:"items"`
	Remove []string         `json:"remove,omitempty"`
}

// recordItemBody is one record of the order (no id = new).
type recordItemBody struct {
	ID       string                     `json:"id,omitempty"`
	Values   map[string]json.RawMessage `json:"values"`
	GroupIDs map[string]map[string]int  `json:"group_ids,omitempty"`
	Secrets  map[string]secretBody      `json:"secrets,omitempty"`
}

// secretBody is one secret change: exactly one of value, generate, clear
// (the Hub checks it).
type secretBody struct {
	Value    *string `json:"value,omitempty"`
	Generate bool    `json:"generate,omitempty"`
	Clear    bool    `json:"clear,omitempty"`
}

// settingsUsage is the fixed message of a body that doesn't decode.
const settingsUsage = `body must be {"values": {"<key>": <value>}, "value_group_ids": {"<key>": {"<group>": <id>}}, "person": {"<key>": {"default", "resolve", "rows": [{"group", "value", "group_id"}]}}, ` +
	`"groups": {"<key>": [{"group", "value", "group_id"}]}, "secrets": {"<key>": {"value" | "generate": true | "clear": true}}, ` +
	`"ports": {"<KEY>": "<port>"}, "sign_in_template": "<template id>" | "", "public_access": true | false | "default", "public_mode", "public_tokens", "sign_in", ` +
	`"records": {"<key>": {"rev", "items": [{"id", "values": {"<field>": <value>}, "group_ids", "secrets"}], "remove": ["<id>"]}}}`

// settingsAdmin: a signed-in admin (no user 401; see adminOnly).
func (s *Server) settingsAdmin(w http.ResponseWriter, r *http.Request) (string, bool) {
	if requestActor(r).User == "" {
		http.Error(w, "no signed-in user (X-Forwarded-User)", http.StatusUnauthorized)
		return "", false
	}
	if !s.adminOnly(w, r) {
		return "", false
	}
	return instanceID(w, r)
}

// readSettingsBody decodes a settings body (unknown fields refused,
// 256 KiB); a failure answers settingsUsage, never echoing the body.
func readSettingsBody(w http.ResponseWriter, r *http.Request) (hub.SettingsUpdate, bool) {
	var b settingsBody
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, settingsBodyMax))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&b); err != nil || dec.Decode(&struct{}{}) != io.EOF {
		http.Error(w, settingsUsage, http.StatusBadRequest)
		return hub.SettingsUpdate{}, false
	}
	u := hub.SettingsUpdate{
		Values:         b.Values,
		ValueGroupIDs:  b.ValueIDs,
		Person:         b.Person,
		Groups:         b.Groups,
		Ports:          b.Ports,
		SignInTemplate: b.SignInTemplate,
		PublicMode:     b.PublicMode,
		PublicTokens:   b.PublicTokens,
		SignIn:         b.SignIn,
	}
	if len(b.Records) > 0 {
		u.Records = make(map[string]hub.RecordsChange, len(b.Records))
		for k, rb := range b.Records {
			rc := hub.RecordsChange{Rev: rb.Rev, Remove: rb.Remove, Items: make([]hub.RecordItemInput, 0, len(rb.Items))}
			for _, it := range rb.Items {
				in := hub.RecordItemInput{ID: it.ID, Values: it.Values, GroupIDs: it.GroupIDs}
				if len(it.Secrets) > 0 {
					in.Secrets = make(map[string]hub.SecretChange, len(it.Secrets))
					for f, sc := range it.Secrets {
						in.Secrets[f] = hub.SecretChange{Value: sc.Value, Generate: sc.Generate, Clear: sc.Clear}
					}
				}
				rc.Items = append(rc.Items, in)
			}
			u.Records[k] = rc
		}
	}
	if len(b.Secrets) > 0 {
		u.Secrets = make(map[string]hub.SecretChange, len(b.Secrets))
		for k, sc := range b.Secrets {
			u.Secrets[k] = hub.SecretChange{Value: sc.Value, Generate: sc.Generate, Clear: sc.Clear}
		}
	}
	if b.PublicAccess != nil {
		var on bool
		switch raw := bytes.TrimSpace(*b.PublicAccess); {
		case string(raw) == `"default"`:
			u.PublicAccessDefault = true
		case json.Unmarshal(raw, &on) == nil:
			u.PublicAccess = &on
		default:
			http.Error(w, `public_access must be true, false or "default"`, http.StatusBadRequest)
			return hub.SettingsUpdate{}, false
		}
	}
	return u, true
}

func (s *Server) handleSettingsPanel(w http.ResponseWriter, r *http.Request) {
	id, ok := s.settingsAdmin(w, r)
	if !ok {
		return
	}
	p, err := s.Hub.SettingsPanel(r.Context(), id)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	noStore(w)
	writeJSON(w, p)
}

// handleSaveSettings answers the SaveResult {effect, changed, warnings,
// deliveries}. A sign-in mode change (or refused change) is audited as
// app.sign_in, besides the Hub's settings.change entries.
func (s *Server) handleSaveSettings(w http.ResponseWriter, r *http.Request) {
	id, ok := s.settingsAdmin(w, r)
	if !ok {
		return
	}
	u, ok := readSettingsBody(w, r)
	if !ok {
		return
	}
	res, err := s.saveSettings(requestActor(r), id, u)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, res)
}

// saveSettings is the settings save's work (route; save_settings,
// set_policy, set_sign_in_mode, set_public_access): the Hub audits
// settings.change; a sign-in mode change (or refused change) is audited
// app.sign_in too.
func (s *Server) saveSettings(a directory.Actor, id string, u hub.SettingsUpdate) (*hub.SaveResult, error) {
	s.rec("SaveSettings", id, u)
	before := s.Hub.SignInMode(id)
	res, err := s.Hub.SaveSettings(id, u, a)
	if u.SignIn != nil && (err != nil || s.Hub.SignInMode(id) != before) {
		aerr := err
		if u.PublicTokens != nil {
			aerr = hub.PublicTokenAuditErr(err) // never a token in the audit
		}
		s.auditSignInAs(a, id, before, *u.SignIn, aerr)
	}
	return res, err
}

// handlePreviewSettings: what saving the body would do (nothing stored).
func (s *Server) handlePreviewSettings(w http.ResponseWriter, r *http.Request) {
	id, ok := s.settingsAdmin(w, r)
	if !ok {
		return
	}
	u, ok := readSettingsBody(w, r)
	if !ok {
		return
	}
	p, err := s.Hub.PreviewSettings(r.Context(), id, u)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	noStore(w)
	writeJSON(w, p)
}

// handleRetryDeliveries runs the instance's deliveries again (audited
// settings.retry); the body is ignored.
func (s *Server) handleRetryDeliveries(w http.ResponseWriter, r *http.Request) {
	id, ok := s.settingsAdmin(w, r)
	if !ok {
		return
	}
	rep, err := s.retryDeliveries(r.Context(), requestActor(r), id)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	writeJSON(w, rep)
}

// retryDeliveries is the panel's Retry (route and retry_deliveries);
// audited settings.retry by the Hub.
func (s *Server) retryDeliveries(ctx context.Context, a directory.Actor, id string) (*hub.DeliveryReport, error) {
	s.rec("RetryDeliveries", id)
	return s.Hub.RetryDeliveries(ctx, id, a)
}

// handleAddRecord is the one-step add (ruling R10): body {"rev": "<the
// panel's records revision>"} → 200 {id, rev}; audited
// settings.record_add by the Hub.
func (s *Server) handleAddRecord(w http.ResponseWriter, r *http.Request) {
	id, ok := s.settingsAdmin(w, r)
	if !ok {
		return
	}
	var b addRecordBody
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&b); err != nil || dec.Decode(&struct{}{}) != io.EOF {
		http.Error(w, `body must be {"rev": "<the panel's records revision>"}`, http.StatusBadRequest)
		return
	}
	res, err := s.addRecord(requestActor(r), id, r.PathValue("key"), b.Rev)
	if err != nil {
		writeErr(w, err, http.StatusInternalServerError)
		return
	}
	noStore(w)
	writeJSON(w, res)
}

// addRecordBody is the one-step add's body.
type addRecordBody struct {
	Rev string `json:"rev"`
}

// addRecord is the one-step add's work (route only: the MCP adds records
// through save_settings).
func (s *Server) addRecord(a directory.Actor, id, key, rev string) (*hub.RecordAdded, error) {
	s.rec("AddRecord", id, key, rev)
	return s.Hub.AddRecord(id, key, rev, a)
}
