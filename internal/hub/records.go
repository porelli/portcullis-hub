package hub

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Records (contract §13.20, plan 2026-12-08): a records option's records
// are stored as InstanceSettings.Records[key] (the order and the ids) and
// their field values flat under setting addresses <key>/<id>/<field>
// (calls C1). optionByKey resolves an address to the field acting as an
// option (templates.FieldOption), so the folder, group, purge and audit
// paths that key on option keys key on addresses unchanged.

// recordsOption is t's records option key, or nil.
func recordsOption(t *templates.Template, key string) *templates.Option {
	o := plainOptionByKey(t, key)
	if o == nil || o.Type != templates.TypeRecords || o.Record == nil {
		return nil
	}
	return o
}

// addressOption is the record field address addr of t acting as an
// option (nil: not an address of t's records options). It doesn't say
// whether the record is stored.
func addressOption(t *templates.Template, addr string) *templates.Option {
	key, id, field, ok := templates.ParseAddress(addr)
	if !ok {
		return nil
	}
	rec := recordsOption(t, key)
	if rec == nil {
		return nil
	}
	f := rec.RecordField(field)
	if f == nil {
		return nil
	}
	return templates.FieldOption(rec, f, id)
}

// mountOptionsFor are t's options the override mounts: the manifest's
// path options (mountOptions) and, per stored record of s in order, each
// path field.
func mountOptionsFor(t *templates.Template, s state.InstanceSettings) []*templates.Option {
	out := mountOptions(t)
	for _, rec := range t.Manifest.RecordsOptions() {
		for _, r := range s.Records[rec.Key] {
			for i := range rec.Record.Fields {
				f := &rec.Record.Fields[i]
				if f.Type == templates.TypePath && f.Target != nil {
					out = append(out, templates.FieldOption(rec, f, r.ID))
				}
			}
		}
	}
	return out
}

// recordIDEncoding: lowercase RFC 4648 base32 without padding.
var recordIDEncoding = base32.NewEncoding("abcdefghijklmnopqrstuvwxyz234567").WithPadding(base32.NoPadding)

// newRecordID draws a record id (40 random bits) not in taken.
func newRecordID(taken map[string]bool) (string, error) {
	for range 16 {
		var b [5]byte
		if _, err := rand.Read(b[:]); err != nil {
			return "", err
		}
		id := recordIDEncoding.EncodeToString(b[:])
		if !taken[id] {
			return id, nil
		}
	}
	return "", fmt.Errorf("no free record id")
}

// takenRecordIDs are option key's stored and removed ids in s.
func takenRecordIDs(s state.InstanceSettings, key string) map[string]bool {
	out := map[string]bool{}
	for _, r := range s.Records[key] {
		out[r.ID] = true
	}
	for _, id := range s.RecordTombstones[key] {
		out[id] = true
	}
	return out
}

// recordsRev is option key's records revision in s (call C3): a digest of
// the order and the records' values other than folder values (a folder
// assignment doesn't make an open panel stale).
func recordsRev(s state.InstanceSettings, key string) string {
	type rec struct {
		ID     string         `json:"id"`
		Values map[string]any `json:"values"`
	}
	var l []rec
	for _, r := range s.Records[key] {
		p := state.RecordPrefix(key, r.ID)
		vals := map[string]any{}
		for k, v := range s.Values {
			if strings.HasPrefix(k, p) && !isFolderValue(v) {
				vals[strings.TrimPrefix(k, p)] = v
			}
		}
		l = append(l, rec{ID: r.ID, Values: vals})
	}
	b, _ := json.Marshal(l)
	sum := sha256.Sum256(append([]byte(key+"\x00"), b...))
	return hex.EncodeToString(sum[:12])
}

// recordTitle is record id's heading: its title field's value, else ""
// (the panel shows "Untitled <label>").
func (h *Hub) recordTitle(t *templates.Template, s state.InstanceSettings, rec *templates.Option, id string) string {
	if rec.Record.Title == "" {
		return ""
	}
	o := addressOption(t, templates.Address(rec.Key, id, rec.Record.Title))
	if o == nil {
		return ""
	}
	if v, ok := h.effectiveValue(t, o, s); ok {
		if str, _ := v.(string); str != "" {
			return str
		}
	}
	return ""
}

// recordName is how messages name record id: "Share 2 (Scans)", or
// "Share 2" without a title.
func (h *Hub) recordName(t *templates.Template, s state.InstanceSettings, rec *templates.Option, id string, pos int) string {
	n := fmt.Sprintf("%s %d", rec.Record.Label, pos)
	if title := h.recordTitle(t, s, rec, id); title != "" {
		n += " (" + title + ")"
	}
	return n
}

// recordProblem is why stored record id of rec isn't delivered ("" = it
// is complete and valid, §13.20): a required field without a value, an
// unmet requires / requires_any, a value its field no longer accepts.
func (h *Hub) recordProblem(t *templates.Template, s state.InstanceSettings, rec *templates.Option, id string) string {
	has := map[string]bool{}
	for i := range rec.Record.Fields {
		f := &rec.Record.Fields[i]
		addr := templates.Address(rec.Key, id, f.Key)
		o := addressOption(t, addr)
		if raw, stored := s.Values[addr]; stored && raw != nil && !(f.Type == templates.TypePath && isFolderValue(raw)) {
			if typ := s.Types[addr]; typ != "" && typ != f.Type {
				return f.Label + ": its type changed"
			}
			if _, err := h.kinds.Parse(o, raw); err != nil {
				return f.Label + ": " + err.Error()
			}
		}
		v, ok := h.effectiveValue(t, o, s)
		has[f.Key] = ok && !settingsEmpty(v) && v != false
		if f.Type == templates.TypeSecret {
			_, has[f.Key] = s.Secrets[addr]
		}
		if f.Type == templates.TypeBool {
			has[f.Key] = ok
		}
	}
	for i := range rec.Record.Fields {
		f := &rec.Record.Fields[i]
		if f.Required && !has[f.Key] {
			return f.Label + " is required"
		}
		if has[f.Key] {
			for _, r := range f.Requires {
				if !has[r] {
					if rf := rec.RecordField(r); rf != nil {
						return f.Label + " needs " + rf.Label
					}
				}
			}
		}
	}
	if len(rec.Record.RequiresAny) > 0 {
		var labels []string
		found := false
		for _, k := range rec.Record.RequiresAny {
			found = found || has[k]
			if rf := rec.RecordField(k); rf != nil {
				labels = append(labels, rf.Label)
			}
		}
		if !found {
			return "needs " + strings.Join(labels, " or ")
		}
	}
	return ""
}

// recordServed: stored record id of rec is complete and valid.
func (h *Hub) recordServed(t *templates.Template, s state.InstanceSettings, rec *templates.Option, id string) bool {
	return h.recordProblem(t, s, rec, id) == ""
}

// RecordView is one stored record as the panel shows it: its id and
// position, title, its values (canonical; folder values as stored; never
// secrets: their metadata in Secrets), the group ids its group fields
// are bound to, whether it is served (else Why), and the container path
// of each path field.
type RecordView struct {
	ID       string                    `json:"id"`
	Position int                       `json:"position"`
	Title    string                    `json:"title"`
	Values   map[string]any            `json:"values"`
	GroupIDs map[string]map[string]int `json:"group_ids"`
	Secrets  map[string]SecretView     `json:"secrets"`
	Served   bool                      `json:"served"`
	Why      string                    `json:"why,omitempty"`
	Mounts   map[string]string         `json:"mounts"`
}

// RecordsView is a records option in the panel: its records in order and
// the revision a save sends back (rev).
type RecordsView struct {
	Rev   string       `json:"rev"`
	Items []RecordView `json:"items"`
}

// recordsViewsLocked are t's records options as the panel shows them.
// Caller holds mu.
func (h *Hub) recordsViewsLocked(t *templates.Template, s state.InstanceSettings) map[string]RecordsView {
	out := map[string]RecordsView{}
	for _, rec := range t.Manifest.RecordsOptions() {
		rv := RecordsView{Rev: recordsRev(s, rec.Key), Items: []RecordView{}}
		for i, r := range s.Records[rec.Key] {
			v := RecordView{ID: r.ID, Position: i + 1, Title: h.recordTitle(t, s, rec, r.ID), Values: map[string]any{},
				GroupIDs: map[string]map[string]int{}, Secrets: map[string]SecretView{}, Mounts: map[string]string{}}
			for fi := range rec.Record.Fields {
				f := &rec.Record.Fields[fi]
				addr := templates.Address(rec.Key, r.ID, f.Key)
				if f.Type == templates.TypeSecret {
					if m, ok := s.Secrets[addr]; ok {
						v.Secrets[f.Key] = SecretView{Set: true, UpdatedAt: &m.UpdatedAt, Generated: m.Generated}
					} else {
						v.Secrets[f.Key] = SecretView{}
					}
					continue
				}
				if raw, ok := s.Values[addr]; ok && raw != nil {
					v.Values[f.Key] = raw
				}
				if ids := s.GroupIDs[addr]; len(ids) > 0 {
					v.GroupIDs[f.Key] = ids
				}
				if f.Type == templates.TypePath && f.Target != nil {
					v.Mounts[f.Key] = strings.Replace(f.Target.Mount, templates.RecordIDPlaceholder, r.ID, 1)
				}
			}
			v.Why = h.recordProblem(t, s, rec, r.ID)
			v.Served = v.Why == ""
			rv.Items = append(rv.Items, v)
		}
		out[rec.Key] = rv
	}
	return out
}

// recordHasMount: stored record id of rec has a path value (a mount) or
// a device value: adding or removing it changes the containers.
func recordHasMount(t *templates.Template, s state.InstanceSettings, rec *templates.Option, id string) bool {
	for i := range rec.Record.Fields {
		f := &rec.Record.Fields[i]
		if f.Type != templates.TypePath && f.Type != templates.TypeDevice {
			continue
		}
		if v, ok := s.Values[templates.Address(rec.Key, id, f.Key)]; ok && v != nil && v != "" {
			return true
		}
	}
	return false
}

// recordFolderOf is the shared folder id a stored record's path fields
// use ("" = none).
func recordFolders(s state.InstanceSettings, rec *templates.Option, id string) []string {
	var out []string
	for i := range rec.Record.Fields {
		f := &rec.Record.Fields[i]
		if f.Type != templates.TypePath {
			continue
		}
		if fid, _, ok, _ := folderRefOf(s.Values[templates.Address(rec.Key, id, f.Key)]); ok && !slices.Contains(out, fid) {
			out = append(out, fid)
		}
	}
	return out
}

// recordBool is the effective bool value of field of the record that
// address addr belongs to (false when unset or not a bool).
func (h *Hub) recordBool(t *templates.Template, s state.InstanceSettings, addr, field string) bool {
	key, id, _, ok := templates.ParseAddress(addr)
	if !ok {
		return false
	}
	o := addressOption(t, templates.Address(key, id, field))
	if o == nil || o.Type != templates.TypeBool {
		return false
	}
	v, ok := h.effectiveValue(t, o, s)
	b, _ := v.(bool)
	return ok && b
}

// recordDeviceEntries are, per service, the override devices: entries of
// t's stored records in order ("<path>:<path>:r|rw", each path once).
func (h *Hub) recordDeviceEntries(t *templates.Template, s state.InstanceSettings) map[string][]string {
	out := map[string][]string{}
	seen := map[string]bool{}
	for _, rec := range t.Manifest.RecordsOptions() {
		for _, r := range s.Records[rec.Key] {
			if !h.recordServed(t, s, rec, r.ID) {
				continue
			}
			for i := range rec.Record.Fields {
				f := &rec.Record.Fields[i]
				if f.Type != templates.TypeDevice || f.Target == nil {
					continue
				}
				o := templates.FieldOption(rec, f, r.ID)
				v, ok := h.effectiveValue(t, o, s)
				p, _ := v.(string)
				if !ok || p == "" || templates.DeviceRefusal(p) != "" || seen[f.Target.Service+"\x00"+p] {
					continue
				}
				seen[f.Target.Service+"\x00"+p] = true
				perm := "r"
				if f.Mode == "rw" {
					perm = "rw"
				}
				b, _ := json.Marshal(composeLiteral(p) + ":" + composeLiteral(p) + ":" + perm)
				out[f.Target.Service] = append(out[f.Target.Service], string(b))
			}
		}
	}
	return out
}

// recordFieldEffect: a change of record field addr's effect on a running
// instance: a mount, a device or a read_only_from field restarts (the
// containers change); otherwise the field's applies.
func recordFieldEffect(t *templates.Template, addr string, o *templates.Option) string {
	if o.Type == templates.TypePath || o.Type == templates.TypeDevice {
		return settings.EffectRestart
	}
	if key, _, field, ok := templates.ParseAddress(addr); ok {
		if rec := recordsOption(t, key); rec != nil {
			for i := range rec.Record.Fields {
				if fd := rec.Record.Fields[i].Folder; fd != nil && fd.ReadOnlyFrom == field {
					return settings.EffectRestart
				}
			}
		}
	}
	return settings.EffectOf(o.EffectiveApplies())
}

// useLabelLocked is how a folder use names setting key of t: the
// option's label, or for a record field "Shared folders › Family ›
// Folder" (the record's title, else "Share 2"). Caller holds mu.
func (h *Hub) useLabelLocked(t *templates.Template, s state.InstanceSettings, key string, o *templates.Option) string {
	rk, rid, _, ok := templates.ParseAddress(key)
	if !ok || t == nil {
		return o.Label
	}
	rec := recordsOption(t, rk)
	if rec == nil {
		return o.Label
	}
	name := h.recordTitle(t, s, rec, rid)
	if name == "" {
		name = fmt.Sprintf("%s %d", rec.Record.Label, s.RecordPosition(rk, rid))
	}
	return rec.Label + " › " + name + " › " + o.Label
}

// recordInputsLocked are the doctor's record_invalid inputs: every
// stored record of an enabled instance that isn't delivered. Caller
// holds mu (read).
func (h *Hub) recordInputsLocked() []doctor.RecordIn {
	var out []doctor.RecordIn
	for _, id := range h.st.Enabled {
		t := h.findLocked(id)
		if t == nil {
			continue
		}
		s := h.st.Settings[id]
		for _, rec := range t.Manifest.RecordsOptions() {
			for i, r := range s.Records[rec.Key] {
				if why := h.recordProblem(t, s, rec, r.ID); why != "" {
					out = append(out, doctor.RecordIn{Instance: id, App: appName(t), Key: rec.Key, ID: r.ID, Name: h.recordName(t, s, rec, r.ID, i+1), Why: why})
				}
			}
		}
	}
	return out
}
