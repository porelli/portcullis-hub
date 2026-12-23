package hub

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Saving records (contract §13.12, §13.20): a save's records part names
// the whole desired order of each records option it changes (items) and
// the ids it removes; every stored id must be in one of the two (a
// partial list never deletes a record), and rev must be the revision the
// panel read. An item's values replace the record's values other than
// its secrets and folder values (a folder value changes only through an
// assignment). The field values become ordinary address-keyed values of
// the parsed update, so binding, audit and effects are the instance
// options' own.

// RecordsChange is one records option's part of a save.
type RecordsChange struct {
	Rev    string            `json:"rev"`
	Items  []RecordItemInput `json:"items"`
	Remove []string          `json:"remove,omitempty"`
}

// RecordItemInput is one record of a save, in the desired order: ID ""
// = a new record (the Hub assigns its id). Values replace the record's
// non-secret, non-folder values (an absent field is cleared); a folder
// value, when sent, must equal the stored one. GroupIDs: per group field
// the ids the panel showed. Secrets (never from the MCP): per secret
// field one change.
type RecordItemInput struct {
	ID       string                     `json:"id,omitempty"`
	Values   map[string]json.RawMessage `json:"values,omitempty"`
	GroupIDs map[string]map[string]int  `json:"group_ids,omitempty"`
	Secrets  map[string]SecretChange    `json:"-"`
}

// recordsPlan is a parsed RecordsChange: the desired order (new ids
// drawn at parse time, new marks them), the removals and the rev.
type recordsPlan struct {
	rev    string
	order  []string
	new    map[string]bool
	remove []string
	// folders: per stored item's path field the folder value it sent
	// (checked against the stored one under mu).
	folders map[string]string
	// cleared: the addresses of fields an item doesn't send (cleared
	// unless they hold a folder value or a secret).
	cleared []string
}

// parseRecords parses u.Records into parsed (values, group ids and
// secrets under their addresses; the plans). State-free: ids, rev and
// folder values are checked under mu (applyRecordsLocked).
func parseRecords(t *templates.Template, kinds *settings.Registry, folders FolderSource, u SettingsUpdate, out *parsedSettings) error {
	for _, key := range slices.Sorted(maps.Keys(u.Records)) {
		rc := u.Records[key]
		rec := recordsOption(t, key)
		if rec == nil {
			return fieldErr(400, settingField(clip(key, 64)), CodeUnknown, "setting %s is not a records option", clip(key, 64))
		}
		plan := &recordsPlan{rev: rc.Rev, new: map[string]bool{}, folders: map[string]string{}}
		// fieldFor is record id's field f; a new record's id is the
		// server's, unknown to the form: the records option as a whole.
		fieldFor := func(id, f string) string {
			if plan.new[id] {
				return settingField(key)
			}
			return recordField(key, id, f)
		}
		seen := map[string]bool{}
		for _, id := range rc.Remove {
			if !templates.RecordIDRe.MatchString(id) {
				return fieldErr(400, settingField(key), CodeInvalid, "setting %s: remove: %q is not a record id", key, clip(id, 16))
			}
			if seen[id] {
				return fieldErr(400, settingField(key), CodeInvalid, "setting %s: record %s is listed twice", key, id)
			}
			seen[id] = true
			plan.remove = append(plan.remove, id)
		}
		if len(rc.Items) > *rec.MaxItems {
			return fieldErr(409, settingField(key), CodeTooMany, "setting %s: at most %d %ss", key, *rec.MaxItems, strings.ToLower(rec.Record.Label))
		}
		for i, it := range rc.Items {
			pos := i + 1
			where := fmt.Sprintf("%s %d", rec.Record.Label, pos)
			id := it.ID
			if id == "" {
				var err error
				if id, err = newRecordID(seen); err != nil {
					return statusErr(500, "setting %s: %v", key, err)
				}
				plan.new[id] = true
			} else if !templates.RecordIDRe.MatchString(id) {
				return fieldErr(400, settingField(key), CodeInvalid, "setting %s: %s: %q is not a record id", key, where, clip(id, 16))
			}
			if seen[id] {
				return fieldErr(400, settingField(key), CodeInvalid, "setting %s: record %s is listed twice", key, id)
			}
			seen[id] = true
			plan.order = append(plan.order, id)
			for f := range it.Values {
				if rec.RecordField(f) == nil {
					return fieldErr(400, fieldFor(id, clip(f, 32)), CodeUnknown, "setting %s: %s: %q is not a field of the record", key, where, clip(f, 32))
				}
			}
			for f := range it.Secrets {
				if fo := rec.RecordField(f); fo == nil || fo.Type != templates.TypeSecret {
					return fieldErr(400, fieldFor(id, clip(f, 32)), CodeUnknown, "setting %s: %s: %q is not a secret field of the record", key, where, clip(f, 32))
				}
			}
			for fi := range rec.Record.Fields {
				f := &rec.Record.Fields[fi]
				addr := templates.Address(key, id, f.Key)
				o := templates.FieldOption(rec, f, id)
				label := where + ": " + f.Label
				if f.Type == templates.TypeSecret {
					if _, sent := it.Values[f.Key]; sent {
						return fieldErr(400, fieldFor(id, f.Key), CodeNotAllowed, "setting %s: %s is a secret: secret values are write-only and can't be set as a plain value", key, label)
					}
					if c, ok := it.Secrets[f.Key]; ok {
						op, err := parseSecretChange(kinds, o, c)
						if err != nil {
							_, code := fieldOf(err)
							if code == "" { // not a refusal (generating failed)
								return statusErr(errStatus(err), "setting %s: %s: %v", key, label, unwrapStatus(err))
							}
							return fieldErr(errStatus(err), fieldFor(id, f.Key), code, "setting %s: %s: %v", key, label, unwrapStatus(err))
						}
						out.secrets[addr] = op
					}
					continue
				}
				raw, sent := it.Values[f.Key]
				if !sent {
					if !plan.new[id] {
						plan.cleared = append(plan.cleared, addr)
					}
					continue
				}
				v, err := decodeRaw(raw)
				if err != nil {
					return fieldErr(400, fieldFor(id, f.Key), CodeInvalid, "setting %s: %s: %v", key, label, err)
				}
				if v == nil {
					if !plan.new[id] {
						plan.cleared = append(plan.cleared, addr)
					}
					continue
				}
				if f.Type == templates.TypePath {
					if str, ok := v.(string); ok && strings.HasPrefix(str, folderPrefix) {
						if plan.new[id] {
							return fieldErr(409, fieldFor(id, f.Key), CodeNotAllowed, "setting %s: %s: a shared folder value can't be set here: assign through Settings → Storage", key, label)
						}
						plan.folders[addr] = str
						continue
					}
					if f.FolderOnly {
						return fieldErr(400, fieldFor(id, f.Key), CodeNotAllowed, "setting %s: %s: %s uses shared folders: add one under Settings → Storage", key, label, t.Manifest.Name)
					}
				}
				pv, err := kinds.Parse(o, v)
				if err != nil {
					return fieldErr(400, fieldFor(id, f.Key), CodeInvalid, "setting %s: %s: %v", key, label, err)
				}
				out.values[addr] = pv
				if isGroupOption(o) {
					if ids := it.GroupIDs[f.Key]; len(ids) > 0 {
						if out.sentValueIDs == nil {
							out.sentValueIDs = map[string]map[string]int{}
						}
						out.sentValueIDs[addr] = ids
					}
					out.groupIDs[addr] = nil // bound by bindRowsWith
					if len(groupNames(pv)) == 0 {
						out.groupIDs[addr] = map[string]int{}
					}
				}
			}
		}
		for _, id := range plan.remove {
			if slices.Contains(plan.order, id) {
				return fieldErr(400, settingField(key), CodeInvalid, "setting %s: record %s is both kept and removed", key, id)
			}
		}
		if out.records == nil {
			out.records = map[string]*recordsPlan{}
		}
		out.records[key] = plan
	}
	return nil
}

// unwrapStatus is a StatusError's message without its status.
func unwrapStatus(err error) error {
	if fe, ok := err.(*FieldError); ok {
		err = fe.cause
	}
	if se, ok := err.(*StatusError); ok {
		return se.Err
	}
	return err
}

// recordChange is one record-level change for the audit and the
// preview: added, removed or moved.
type recordChange struct {
	action           string // settings.record_add | settings.record_remove | settings.record_move
	key, id, title   string
	from, to         int
	folders          []string
	hadMount, served bool
}

// applyRecordsLocked applies parsed's record plans to next (cur: the
// stored settings): the checks against state (rev, every stored id
// listed, no unknown id, folder values unchanged), the order, the
// removals with their values and tombstones, the cleared fields, and the
// effects. Values of the kept and new records are applied by the caller
// as ordinary values. Caller holds mu.
func (h *Hub) applyRecordsLocked(t *templates.Template, cur state.InstanceSettings, next *state.InstanceSettings, parsed *parsedSettings) (effects, own []string, changes []recordChange, err error) {
	for _, key := range slices.Sorted(maps.Keys(parsed.records)) {
		plan := parsed.records[key]
		rec := recordsOption(t, key)
		if plan.rev != recordsRev(cur, key) {
			return nil, nil, nil, fieldErr(http.StatusConflict, settingField(key), CodeStale, "the %ss changed since you opened the panel: reload it", strings.ToLower(rec.Record.Label))
		}
		listed := map[string]bool{}
		for _, id := range plan.order {
			listed[id] = true
		}
		for _, id := range plan.remove {
			if !cur.HasRecord(key, id) {
				return nil, nil, nil, fieldErr(http.StatusConflict, settingField(key), CodeStale, "setting %s: record %s is not stored (removed meanwhile?): reload the panel", key, id)
			}
			listed[id] = true
		}
		taken := takenRecordIDs(cur, key)
		for _, id := range plan.order {
			switch {
			case plan.new[id] && taken[id]:
				return nil, nil, nil, fieldErr(http.StatusConflict, settingField(key), CodeStale, "setting %s: a new record drew a used id: save again", key)
			case !plan.new[id] && !cur.HasRecord(key, id):
				return nil, nil, nil, fieldErr(http.StatusConflict, settingField(key), CodeStale, "setting %s: record %s is not stored (removed meanwhile?): reload the panel", key, id)
			}
		}
		for i, r := range cur.Records[key] {
			if !listed[r.ID] {
				return nil, nil, nil, fieldErr(http.StatusBadRequest, settingField(key), CodeRequired, "record %s (%s) is missing: list it in remove to delete it", h.recordName(t, cur, rec, r.ID, i+1), r.ID)
			}
		}
		for addr, sent := range plan.folders {
			if fmt.Sprint(cur.Values[addr]) != sent {
				return nil, nil, nil, fieldErr(http.StatusConflict, settingField(addr), CodeNotAllowed, "setting %s: a shared folder value can't change here: assign through Settings → Storage", addr)
			}
		}
		if len(plan.order) > *rec.MaxItems {
			return nil, nil, nil, fieldErr(http.StatusConflict, settingField(key), CodeTooMany, "setting %s: at most %d %ss", key, *rec.MaxItems, strings.ToLower(rec.Record.Label))
		}
		// Removals: values, secrets and the folder use go (nothing on
		// disk), the id is tombstoned.
		for _, id := range plan.remove {
			pos := cur.RecordPosition(key, id)
			c := recordChange{action: "settings.record_remove", key: key, id: id, title: h.recordTitle(t, cur, rec, id), from: pos,
				folders: recordFolders(cur, rec, id), hadMount: recordHasMount(t, cur, rec, id), served: h.recordServed(t, cur, rec, id)}
			changes = append(changes, c)
			next.DropRecordValues(key, id)
			next.AddTombstone(key, id, templates.RecordTombstoneMax)
			e := settings.EffectOf(rec.EffectiveApplies())
			own = append(own, e)
			if c.hadMount {
				e = settings.EffectRestart
			}
			effects = append(effects, e)
		}
		// Fields an item didn't send are cleared (never a folder value: it
		// changes only through an assignment).
		for _, addr := range plan.cleared {
			if isFolderValue(cur.Values[addr]) {
				continue
			}
			if _, set := parsed.values[addr]; !set {
				parsed.values[addr] = nil
				if o := optionByKey(t, addr); isGroupOption(o) {
					parsed.groupIDs[addr] = map[string]int{}
				}
			}
		}
		// The order.
		var recs []state.Record
		for i, id := range plan.order {
			recs = append(recs, state.Record{ID: id})
			switch {
			case plan.new[id]:
				changes = append(changes, recordChange{action: "settings.record_add", key: key, id: id, to: i + 1})
			case cur.RecordPosition(key, id) != i+1:
				// A move is a move only relative to the others kept: a
				// removal before it shifts nothing on its own.
				changes = append(changes, recordChange{action: "settings.record_move", key: key, id: id, title: h.recordTitle(t, cur, rec, id),
					from: cur.RecordPosition(key, id), to: i + 1})
			}
		}
		if next.Records == nil {
			next.Records = map[string][]state.Record{}
		}
		if len(recs) == 0 {
			delete(next.Records, key)
		} else {
			next.Records[key] = recs
		}
		if len(next.Records) == 0 {
			next.Records = nil
		}
		// A move: the option's own applies (no mount changes).
		for _, c := range changes {
			if c.key == key && c.action == "settings.record_move" {
				e := settings.EffectOf(rec.EffectiveApplies())
				own, effects = append(own, e), append(effects, e)
				break
			}
		}
	}
	return effects, own, changes, nil
}

// checkRecordsLocked are the cross-record rules of next after a save
// (§13.20): unique fields (case-folded where the template says), one
// device once per option, devices only where the engine can pass them.
// Errors name the record and the field (their field: the record field;
// for a record new in parsed, the records option). Caller holds mu.
func (h *Hub) checkRecordsLocked(t *templates.Template, next state.InstanceSettings, touched map[string]bool, parsed *parsedSettings) error {
	for _, rec := range t.Manifest.RecordsOptions() {
		if !touched[rec.Key] {
			continue
		}
		fieldFor := func(id, f string) string {
			if parsed == nil {
				return recordField(rec.Key, id, f)
			}
			if p := parsed.records[rec.Key]; p != nil && p.new[id] {
				return settingField(rec.Key)
			}
			return recordField(rec.Key, id, f)
		}
		recs := next.Records[rec.Key]
		for _, u := range rec.Record.Unique {
			f := rec.RecordField(u.Field)
			first := map[string]int{}
			for i, r := range recs {
				o := templates.FieldOption(rec, f, r.ID)
				v, ok := h.effectiveValue(t, o, next)
				str, _ := v.(string)
				if !ok || str == "" {
					continue
				}
				k := str
				if u.Fold == templates.FoldCase {
					k = strings.ToLower(str)
				}
				if j, dup := first[k]; dup {
					return fieldErr(400, fieldFor(r.ID, f.Key), CodeTaken, "%s: %s: already used by %s", h.recordName(t, next, rec, r.ID, i+1), f.Label,
						strings.ToLower(h.recordName(t, next, rec, recs[j].ID, j+1)[:1])+h.recordName(t, next, rec, recs[j].ID, j+1)[1:])
				}
				first[k] = i
			}
		}
		for fi := range rec.Record.Fields {
			f := &rec.Record.Fields[fi]
			if f.Type != templates.TypeDevice {
				continue
			}
			first := map[string]int{}
			for i, r := range recs {
				v, ok := h.effectiveValue(t, templates.FieldOption(rec, f, r.ID), next)
				p, _ := v.(string)
				if !ok || p == "" {
					continue
				}
				if h.compatOnFor(t.ID) {
					return fieldErr(409, fieldFor(r.ID, f.Key), CodeNotAllowed, "%s: %s: host devices can't be passed on this server's container engine (rootless Podman or Kubernetes)", h.recordName(t, next, rec, r.ID, i+1), f.Label)
				}
				if j, dup := first[p]; dup {
					return fieldErr(400, fieldFor(r.ID, f.Key), CodeInUse, "%s: %s: %s is already %s %d's", h.recordName(t, next, rec, r.ID, i+1), f.Label, p, strings.ToLower(rec.Record.Label), j+1)
				}
				first[p] = i
			}
		}
	}
	return nil
}

// recordWarnings: the save's warnings for the touched records options'
// records that aren't served ("Share 2 isn't served yet: Share name is
// required"). Caller holds mu.
func (h *Hub) recordWarningsLocked(t *templates.Template, s state.InstanceSettings, touched map[string]bool) []string {
	var out []string
	for _, rec := range t.Manifest.RecordsOptions() {
		if !touched[rec.Key] {
			continue
		}
		for i, r := range s.Records[rec.Key] {
			if why := h.recordProblem(t, s, rec, r.ID); why != "" {
				out = append(out, fmt.Sprintf("%s isn't served yet: %s", h.recordName(t, s, rec, r.ID, i+1), why))
			}
		}
	}
	return out
}

// RecordAdded is the one-step add's answer: the new record's id and the
// records revision a save then sends.
type RecordAdded struct {
	ID  string `json:"id"`
	Rev string `json:"rev"`
}

// AddRecord stores an empty record at the end of instance id's records
// option key (the one-step add, ruling R10): the admin picks its shared
// folder at once (an assignment to <key>/<id>/<field>). The record is
// incomplete, and not served, until its required fields are set. rev
// must be the panel's revision (409 when stale), the cap applies (409).
// Audited settings.record_add. An empty record has no mount: nothing is
// delivered or restarted.
func (h *Hub) AddRecord(id, key, rev string, actor directory.Actor) (res *RecordAdded, err error) {
	defer func() {
		target, detail := id+"/"+clip(key, 64), ""
		if res != nil {
			target, detail = id+"/"+key+"/"+res.ID, fmt.Sprintf("position %d (empty, not served yet)", h.recordPos(id, key, res.ID))
		}
		h.auditOp(actor, "settings.record_add", target, detail, err)
	}()
	t := h.Template(id)
	if t == nil {
		return nil, ErrNotFound
	}
	rec := recordsOption(t, key)
	if rec == nil {
		return nil, fieldErr(400, settingField(clip(key, 64)), CodeUnknown, "setting %s is not a records option", clip(key, 64))
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := h.pendingLocked(id); err != nil {
		return nil, err
	}
	cur := h.st.Settings[id]
	if rev != recordsRev(cur, key) {
		return nil, fieldErr(http.StatusConflict, settingField(key), CodeStale, "the %ss changed since you opened the panel: reload it", strings.ToLower(rec.Record.Label))
	}
	if len(cur.Records[key]) >= *rec.MaxItems {
		return nil, fieldErr(http.StatusConflict, settingField(key), CodeTooMany, "setting %s: at most %d %ss", key, *rec.MaxItems, strings.ToLower(rec.Record.Label))
	}
	rid, err := newRecordID(takenRecordIDs(cur, key))
	if err != nil {
		return nil, statusErr(500, "%v", err)
	}
	next := cur.Clone()
	if next.Records == nil {
		next.Records = map[string][]state.Record{}
	}
	next.Records[key] = append(next.Records[key], state.Record{ID: rid})
	h.st.Settings[id] = next
	h.saveLocked()
	return &RecordAdded{ID: rid, Rev: recordsRev(next, key)}, nil
}

// recordPos is record rid's position in instance id's option key.
func (h *Hub) recordPos(id, key, rid string) int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.st.Settings[id].RecordPosition(key, rid)
}

// recordsTouched: the records options parsed changes (their plans, or a
// value of one of their records).
func recordsTouched(parsed *parsedSettings) map[string]bool {
	out := map[string]bool{}
	for k := range parsed.records {
		out[k] = true
	}
	for k := range parsed.values {
		if key, _, _, ok := templates.ParseAddress(k); ok {
			out[key] = true
		}
	}
	return out
}

// recordAuditChange is c as a settingChange (its audit entry).
func recordAuditChange(c recordChange) settingChange {
	sc := settingChange{key: c.key + "/" + c.id, scope: templates.ScopeInstance, action: c.action}
	title := c.title
	if title == "" {
		title = "untitled"
	}
	switch c.action {
	case "settings.record_add":
		sc.detail = fmt.Sprintf("position %d", c.to)
	case "settings.record_remove":
		sc.detail = fmt.Sprintf("%s, position %d", title, c.from)
		if len(c.folders) > 0 {
			sc.detail += "; stopped serving shared folder " + strings.Join(c.folders, ", ") + " (no file deleted)"
		}
	case "settings.record_move":
		sc.detail = fmt.Sprintf("%s: position %d -> %d", title, c.from, c.to)
	}
	return sc
}

// recordPreviewLinesLocked says what a save does to t's records (cur →
// next; m: the directory snapshot, nil when unavailable): additions,
// removals (who loses access, the folder stays), renames and moves, with
// the restart where one follows. Caller holds mu (read).
func (h *Hub) recordPreviewLinesLocked(t *templates.Template, cur, next state.InstanceSettings, m *directory.Membership) []string {
	var out []string
	app := t.Manifest.Name
	restarts := fmt.Sprintf(" (restarts %s: everyone's open files close)", app)
	if !t.Enabled {
		restarts = ""
	}
	for _, rec := range t.Manifest.RecordsOptions() {
		label := strings.ToLower(rec.Record.Label)
		name := func(s state.InstanceSettings, id string) string {
			if title := h.recordTitle(t, s, rec, id); title != "" {
				return title
			}
			return "untitled (" + id + ")"
		}
		for _, r := range next.Records[rec.Key] {
			if cur.HasRecord(rec.Key, r.ID) {
				continue
			}
			l := "Adds " + label + " " + name(next, r.ID)
			if recordHasMount(t, next, rec, r.ID) {
				l += restarts
			}
			out = append(out, l)
		}
		for _, r := range cur.Records[rec.Key] {
			if next.HasRecord(rec.Key, r.ID) {
				continue
			}
			l := "Removes " + label + " " + name(cur, r.ID)
			if n := h.recordPeopleLocked(t, cur, rec, r.ID, m); n >= 0 {
				l += fmt.Sprintf(": %d %s lose it", n, map[bool]string{true: "person", false: "people"}[n == 1])
			}
			for _, fid := range recordFolders(cur, rec, r.ID) {
				fname := fid
				if f, ok := h.st.Folders[fid]; ok {
					fname = f.Name
				}
				l += "; shared folder " + fname + " stays as it is (no file is deleted)"
			}
			if recordHasMount(t, cur, rec, r.ID) {
				l += restarts
			}
			out = append(out, l)
		}
		for i, r := range next.Records[rec.Key] {
			if !cur.HasRecord(rec.Key, r.ID) {
				continue
			}
			if a, b := h.recordTitle(t, cur, rec, r.ID), h.recordTitle(t, next, rec, r.ID); a != b && a != "" && b != "" {
				out = append(out, fmt.Sprintf("Renames %s %s → %s: people connected to it are disconnected", label, a, b))
			}
			if p := cur.RecordPosition(rec.Key, r.ID); p != i+1 {
				out = append(out, fmt.Sprintf("Moves %s %s from position %d to %d (no restart)", label, name(next, r.ID), p, i+1))
			}
		}
	}
	return out
}

// recordPeopleLocked: how many population members a stored record's
// group fields reach (-1: the directory is unavailable). Caller holds mu.
func (h *Hub) recordPeopleLocked(t *templates.Template, s state.InstanceSettings, rec *templates.Option, id string, m *directory.Membership) int {
	if m == nil {
		return -1
	}
	members, _ := h.fileMembersLocked(t, m)
	set := map[string]bool{}
	for i := range rec.Record.Fields {
		o := templates.FieldOption(rec, &rec.Record.Fields[i], id)
		if !isGroupOption(o) {
			continue
		}
		for _, u := range h.boundMembersLocked(t, o, s, m, members) {
			set[u] = true
		}
	}
	return len(set)
}
