package hub

import (
	"fmt"
	"log"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Records in data files and hook stdin (contract §13.7, §13.20): each
// served record of a records option delivered to the document, in the
// admin's order, with its position, its rendered fields and, per path
// field, the mount, the shared folder's gid and owner uid and the
// read-only flag. An incomplete or invalid record is left out (logged);
// the others are still delivered.

// renderRecordsLocked adds records option rec's served records to doc
// (secrets into sec under their addresses). users: the document's
// members (expand_members), nil while the directory is unavailable.
// Caller holds mu (read).
func (h *Hub) renderRecordsLocked(t *templates.Template, rec *templates.Option, s state.InstanceSettings, m *directory.Membership,
	carried func() ([]string, map[string]bool), secrets map[string]string, doc *settings.DataFileDoc, sec *map[string]string) {
	if doc.Records == nil {
		doc.Records = map[string][]settings.RecordOut{}
	}
	list := []settings.RecordOut{}
	for i, r := range s.Records[rec.Key] {
		if why := h.recordProblem(t, s, rec, r.ID); why != "" {
			log.Printf("settings: %s: record %s/%s isn't delivered: %s", t.ID, rec.Key, r.ID, why)
			continue
		}
		out, recSec, err := h.renderRecordLocked(t, rec, s, r.ID, i+1, m, carried, secrets)
		if err != nil {
			log.Printf("settings: %s: record %s/%s isn't delivered: %v", t.ID, rec.Key, r.ID, err)
			continue
		}
		for k, v := range recSec {
			if *sec == nil {
				*sec = map[string]string{}
			}
			(*sec)[k] = v
		}
		list = append(list, out)
	}
	doc.Records[rec.Key] = list
}

// renderRecordLocked renders one served record.
func (h *Hub) renderRecordLocked(t *templates.Template, rec *templates.Option, s state.InstanceSettings, id string, pos int, m *directory.Membership,
	carried func() ([]string, map[string]bool), secrets map[string]string) (settings.RecordOut, map[string]string, error) {
	out := settings.RecordOut{ID: id, Position: pos, Values: map[string]any{}, Folders: map[string]settings.RecordFolderOut{}}
	var sec map[string]string
	for i := range rec.Record.Fields {
		f := &rec.Record.Fields[i]
		o := templates.FieldOption(rec, f, id)
		switch f.Type {
		case templates.TypeSecret:
			if _, set := s.Secrets[o.Key]; set && secrets[o.Key] != "" {
				if sec == nil {
					sec = map[string]string{}
				}
				sec[o.Key] = secrets[o.Key]
			}
			continue
		case templates.TypePath:
			fo := settings.RecordFolderOut{Mount: o.Target.Mount}
			v, _ := h.effectiveValue(t, o, s)
			if fid, _, isRef, err := folderRefOf(v); isRef && err == nil {
				if fd, ok := h.st.Folders[fid]; ok {
					gid := fd.GID
					fo.GID = &gid
					if uid, ok := h.mustOwnUIDLocked(fid); ok {
						fo.UID = &uid
					}
				}
			}
			fo.ReadOnly = o.FolderAccess() == templates.FolderRead || o.EffectiveMode() == "ro" ||
				o.Folder != nil && o.Folder.ReadOnlyFrom != "" && h.recordBool(t, s, o.Key, o.Folder.ReadOnlyFrom)
			out.Folders[f.Key] = fo
			continue
		}
		d := o.Delivery[0]
		if isGroupOption(o) && optionExpands(o) {
			if m == nil {
				return out, nil, fmt.Errorf("%s: the directory is unavailable", f.Key)
			}
			users, _ := carried()
			r, err := renderExpanded(o, h.boundMembersLocked(t, o, s, m, users), &d)
			if err != nil {
				return out, nil, fmt.Errorf("%s: %w", f.Key, err)
			}
			out.Values[f.Key] = r.JSON
			continue
		}
		v, ok := h.effectiveValue(t, o, s)
		if !ok {
			continue
		}
		r, err := settings.RenderDelivery(o, v, &d)
		if err != nil {
			return out, nil, fmt.Errorf("%s: %w", f.Key, err)
		}
		out.Values[f.Key] = r.JSON
	}
	return out, sec, nil
}

// recordsExpand: some group field of records option o expands members
// (its file then needs the directory).
func recordsExpand(o *templates.Option) bool {
	if o.Type != templates.TypeRecords || o.Record == nil {
		return false
	}
	for i := range o.Record.Fields {
		if rd := o.Record.Fields[i].Render; rd != nil && rd.ExpandMembers {
			return true
		}
	}
	return false
}

// recordsHaveSecret: records option o has a secret field.
func recordsHaveSecret(o *templates.Option) bool {
	if o.Type != templates.TypeRecords || o.Record == nil {
		return false
	}
	for i := range o.Record.Fields {
		if o.Record.Fields[i].Type == templates.TypeSecret {
			return true
		}
	}
	return false
}

// dropUncarriedRecords leaves out of doc every record a tsv file can't
// carry (a tab in a value, say), logged with its id (§13.7).
func dropUncarriedRecords(t *templates.Template, doc *settings.DataFileDoc) {
	for key, recs := range doc.Records {
		kept := recs[:0]
		for _, r := range recs {
			if _, err := settings.RecordTSVLines(key, r); err != nil {
				log.Printf("settings: %s: record %s/%s isn't delivered: the tsv file can't carry it (%v)", t.ID, key, r.ID, err)
				continue
			}
			kept = append(kept, r)
		}
		doc.Records[key] = kept
	}
}
