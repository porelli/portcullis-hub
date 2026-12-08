package hub

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/settings"
	"github.com/portcullis/hub/internal/templates"
)

// Data files (contract §13.7, spec call 14): <appfiles>/<id>/<name>/
// <name>.json (0640: the reader runs as root or with group 10001) and,
// when the file carries secret options, <name>.secrets.json (0600: root
// or uid 10001 only) in the same directory. The override bind-mounts the
// directory read-only at the file's mount, never the single file: an
// atomic rename gives the file a new inode, which a file bind mount would
// not show until the container restarts.

// Modes of the data file tree.
const (
	appFilesDirMode = 0750
	dataFileMode    = 0640
	secretsFileMode = 0600
)

// appFilesDir is instance id's data file root (Hub side).
func (h *Hub) appFilesDir(id string) string { return filepath.Join(h.cfg.AppFilesDir, id) }

// dataFileDir is the directory of data file name (mounted at its mount).
func (h *Hub) dataFileDir(id, name string) string { return filepath.Join(h.appFilesDir(id), name) }

func (h *Hub) dataFilePath(id, name string) string {
	return filepath.Join(h.dataFileDir(id, name), name+".json")
}

// dataFilePathOf is data file f's path: <name>.json, or <name>.tsv for
// format tsv (§13.7).
func (h *Hub) dataFilePathOf(id string, f *templates.DataFile) string {
	return filepath.Join(h.dataFileDir(id, f.Name), f.FileName())
}

// otherFormatPath is f's file in the format f doesn't use (removed when
// f is written: a format change leaves no stale file behind).
func (h *Hub) otherFormatPath(id string, f *templates.DataFile) string {
	other := templates.DataFile{Name: f.Name, Format: templates.FormatTSV}
	if f.EffectiveFormat() == templates.FormatTSV {
		other.Format = templates.FormatJSON
	}
	return h.dataFilePathOf(id, &other)
}

func (h *Hub) secretsFilePath(id, name string) string {
	return filepath.Join(h.dataFileDir(id, name), name+".secrets.json")
}

// forgetDeliveries removes instance id's data files and delivery state
// (delete; <data>/settings/<id>/ goes with removeSecrets), holding its
// delivery lock: a run in progress finishes first, a queued one is
// dropped.
func (h *Hub) forgetDeliveries(id string) error {
	if !templates.ValidID(id) {
		return nil
	}
	l := h.deliverLock(id)
	l.Lock()
	defer l.Unlock()
	h.deliveryMu.Lock()
	if q := h.queued[id]; q != nil && q.stop != nil {
		q.stop()
	}
	delete(h.queued, id)
	delete(h.deliveryStatus, id)
	delete(h.hookStuck, id)
	delete(h.hookExecs, id)
	delete(h.lastTrigger, id)
	h.deliveryMu.Unlock()
	if err := fsutil.Remove(h.deliveredPath(id)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	h.forgetOwed(id)
	return fsutil.RemoveAll(h.appFilesDir(id))
}

// dataFileMounts are t's data file directories as override volume
// entries per service: "<host appfiles>/<id>/<name>:<mount>:ro" ($
// escaped as $$: compose interpolates the override).
func (h *Hub) dataFileMounts(t *templates.Template) map[string][]string {
	out := map[string][]string{}
	for _, f := range sortedFiles(t) {
		if f.Service == "" || f.Mount == "" || !templates.ValidID(t.ID) {
			continue
		}
		// The data files' directory on the engine's host (a worker's
		// <data>/appfiles for a placed instance).
		host := path.Join(h.appFilesHostFor(t.ID), t.ID, f.Name)
		if h.relabelFor(t.ID) {
			out[f.Service] = append(out[f.Service], relabelBindEntry(host, f.Mount, true))
			continue
		}
		vol := composeLiteral(host) + ":" + composeLiteral(f.Mount) + ":ro"
		b, _ := json.Marshal(vol)
		out[f.Service] = append(out[f.Service], string(b))
	}
	// The AI page's ai-providers directory (§3.2, Task 23).
	if svc, entry := h.providersFileMount(t); entry != "" {
		out[svc] = append(out[svc], entry)
	}
	return out
}

// fileDeliveries are o's deliveries into data file name.
func fileDeliveries(o *templates.Option, name string) []templates.Delivery {
	var out []templates.Delivery
	for _, d := range o.Delivery {
		if d.File != nil && d.File.Name == name {
			out = append(out, d)
		}
	}
	return out
}

// fileNeedsPeople: data file name carries per-person, per-group or
// person-entered values (it needs the directory).
func fileNeedsPeople(t *templates.Template, name string) bool {
	opts := t.Manifest.Options()
	for i := range opts {
		ds := fileDeliveries(&opts[i], name)
		if opts[i].EffectiveScope() != templates.ScopeInstance && len(ds) > 0 {
			return true
		}
		if len(ds) > 0 && recordsExpand(&opts[i]) {
			return true // the members of its records' groups
		}
		for j := range ds {
			if expandsMembers(&ds[j]) {
				return true // the members of its groups
			}
		}
	}
	return false
}

// filesNeedPeople: some data file of t needs the directory.
func filesNeedPeople(t *templates.Template) bool {
	for _, f := range t.Manifest.Files {
		if fileNeedsPeople(t, f.Name) {
			return true
		}
	}
	return false
}

// buildFilesLocked renders every data file of t (sorted by name) from
// state and snapshot m (nil: the directory unavailable — files that need
// it are skipped, not built). Caller holds mu (read).
func (h *Hub) buildFilesLocked(t *templates.Template, m *directory.Membership) []fileOutput {
	var out []fileOutput
	var people map[string]map[string]settings.Resolved
	var secrets map[string]string
	var secretsErr error
	secretsRead := false
	for _, f := range sortedFiles(t) {
		o := fileOutput{file: f, people: fileNeedsPeople(t, f.Name)}
		if o.people && m == nil {
			o.skip = SkipDirectory
			out = append(out, o)
			continue
		}
		if o.people && people == nil {
			people = h.resolvePeopleLocked(t, m)
			_, idless := h.fileMembersLocked(t, m)
			logIdless(t, idless)
		}
		if !secretsRead && fileHasSecret(t, f.Name) {
			secrets, secretsErr = h.secretValues(t.ID)
			secretsRead = true
		}
		if fileHasSecret(t, f.Name) && secretsErr != nil {
			o.err = secretsErr
			out = append(out, o)
			continue
		}
		o.data, o.secrets, o.err = h.renderDataFileLocked(t, f.Name, m, people, secrets)
		if o.err == nil {
			// The data bytes and whether a secrets file goes with them —
			// never the secrets (fileOnDisk compares those bytes).
			sum := sha256.New()
			sum.Write(o.data)
			if o.secrets != nil {
				sum.Write([]byte{1})
			} else {
				sum.Write([]byte{0})
			}
			o.hash = hex.EncodeToString(sum.Sum(nil))
		}
		out = append(out, o)
	}
	// The AI page's ai-providers.json (unit file:ai-providers; the name is
	// reserved, so no template file shares it).
	if o, ok := h.providersFileOutputLocked(t); ok {
		out = append(out, o)
	}
	return out
}

// fileHasSecret: an instance secret option delivers into file name.
func fileHasSecret(t *templates.Template, name string) bool {
	opts := t.Manifest.Options()
	for i := range opts {
		if (opts[i].Type == templates.TypeSecret || recordsHaveSecret(&opts[i])) && len(fileDeliveries(&opts[i], name)) > 0 {
			return true
		}
	}
	return false
}

// renderDataFileLocked renders data file name of t: instance values,
// per-person values of the population (UNRESOLVED values omitted, fail
// closed), group records whose group id matches snapshot m, and the
// secrets file (nil when the file carries no secret option). Errors
// never carry a secret. Caller holds mu (read).
func (h *Hub) renderDataFileLocked(t *templates.Template, name string, m *directory.Membership, people map[string]map[string]settings.Resolved, secrets map[string]string) (data, secretsDoc []byte, err error) {
	doc, sec, err := h.renderDocLocked(t, docTarget{
		deliveries: func(o *templates.Option) []templates.Delivery { return fileDeliveries(o, name) },
		field:      func(d *templates.Delivery) string { return d.File.Field },
	}, m, people, secrets)
	if err != nil {
		return nil, nil, err
	}
	if f := dataFileOf(t, name); f != nil && f.EffectiveFormat() == templates.FormatTSV {
		if sec != nil {
			// Refused at discovery: secrets go only to a JSON file's
			// secrets file.
			return nil, nil, fmt.Errorf("data file %s: a tsv file can't carry secret options", name)
		}
		dropUncarriedRecords(t, &doc)
		if data, err = settings.EncodeTSV(doc); err != nil {
			return nil, nil, fmt.Errorf("data file %s: %w", name, err)
		}
		return data, nil, nil
	}
	if data, err = json.MarshalIndent(doc, "", "  "); err != nil {
		return nil, nil, err
	}
	data = append(data, '\n')
	if sec != nil {
		if secretsDoc, err = json.MarshalIndent(settings.SecretsFileDoc{Version: settings.DataFileVersion, Instance: t.ID, Secrets: sec}, "", "  "); err != nil {
			return nil, nil, errors.New("the secrets file could not be encoded")
		}
		secretsDoc = append(secretsDoc, '\n')
	}
	return data, secretsDoc, nil
}

// dataFileOf is t's data file name, or nil.
func dataFileOf(t *templates.Template, name string) *templates.DataFile {
	for i := range t.Manifest.Files {
		if t.Manifest.Files[i].Name == name {
			return &t.Manifest.Files[i]
		}
	}
	return nil
}

// docTarget is what a rendered document carries: an option's deliveries
// into it, and a per-person delivery's field ("" = the option key).
type docTarget struct {
	deliveries func(o *templates.Option) []templates.Delivery
	field      func(d *templates.Delivery) string
}

// renderDocLocked renders the document (a data file, a hook's stdin) of
// target: instance values, per-person values of the population, group
// records matching snapshot m, and the set secret options' values (sec:
// nil when target carries no secret option). Shared by data files and
// hooks. Caller holds mu (read).
func (h *Hub) renderDocLocked(t *templates.Template, target docTarget, m *directory.Membership, people map[string]map[string]settings.Resolved, secrets map[string]string) (doc settings.DataFileDoc, sec map[string]string, err error) {
	doc = settings.NewDataFileDoc(t.ID)
	s := h.st.Settings[t.ID]
	opts := t.Manifest.Options()
	var entryPop *Population // the person-entered population, once
	// The members the document carries (F9: with person_id options, only
	// those holding their ids; with a verified_email option delivered
	// into it, only those with a verified email, §13.7), once.
	emailOnly := targetCarriesVerifiedEmail(t, target)
	var members []string
	var inFile map[string]bool
	carried := func() ([]string, map[string]bool) {
		if inFile == nil && m != nil {
			members, _ = h.fileMembersLocked(t, m)
			if emailOnly {
				members = withVerifiedEmail(members, m)
			}
			inFile = map[string]bool{}
			for _, u := range members {
				inFile[u] = true
			}
		}
		return members, inFile
	}
	// Some members are left out of the document (no id, no verified
	// email).
	filtered := len(personIDOptions(t)) > 0 || emailOnly
	for i := range opts {
		o := &opts[i]
		ds := target.deliveries(o)
		if len(ds) == 0 {
			continue
		}
		if o.Type == templates.TypeRecords {
			if o.Record != nil {
				h.renderRecordsLocked(t, o, s, m, carried, secrets, &doc, &sec)
			}
			continue
		}
		switch o.EffectiveScope() {
		case templates.ScopeInstance:
			if isGroupOption(o) && optionExpands(o) {
				// expand_members (§13.5): the bound groups' members in the
				// population; every delivery of such an option expands
				// (the validator allows it on file deliveries only).
				if m == nil {
					continue
				}
				users, _ := carried()
				users = h.boundMembersLocked(t, o, s, m, users)
				for _, d := range ds {
					if !expandsMembers(&d) {
						v, ok := h.effectiveValue(t, o, s)
						if !ok {
							continue
						}
						r, err := settings.RenderDelivery(o, v, &d)
						if err != nil {
							return doc, nil, fmt.Errorf("setting %s: %w", o.Key, err)
						}
						doc.Values[o.Key] = r.JSON
						continue
					}
					r, err := renderExpanded(o, users, &d)
					if err != nil {
						return doc, nil, fmt.Errorf("setting %s: %w", o.Key, err)
					}
					doc.Values[o.Key] = r.JSON
				}
				continue
			}
			if o.Type == templates.TypeSecret {
				if sec == nil {
					sec = map[string]string{}
				}
				if _, set := s.Secrets[o.Key]; set && secrets[o.Key] != "" {
					sec[o.Key] = secrets[o.Key]
				}
				continue
			}
			v, ok := h.effectiveValue(t, o, s)
			if !ok {
				continue
			}
			if str, isStr := v.(string); isStr && o.Type == templates.TypePath && strings.HasPrefix(str, folderPrefix) {
				continue // a mount, not a value
			}
			for _, d := range ds {
				r, err := settings.RenderDelivery(o, v, &d)
				if err != nil {
					return doc, nil, fmt.Errorf("setting %s: %w", o.Key, err)
				}
				doc.Values[o.Key] = r.JSON
			}
		case templates.ScopePerson:
			if o.Type == templates.TypePersonID {
				// The Hub's id for each member (allocated before the
				// render: ensurePersonIDs).
				users, _ := carried()
				for _, user := range users {
					id, ok := h.personIDForLocked(o.Pool, user, m.UUIDs[user])
					if !ok {
						continue
					}
					for _, d := range ds {
						field := target.field(&d)
						if field == "" {
							field = o.Key
						}
						if doc.People[user] == nil {
							doc.People[user] = map[string]any{}
						}
						doc.People[user][field] = id
					}
				}
				continue
			}
			if o.Type == templates.TypeVerifiedEmail {
				// The member's verified email at this snapshot (never
				// an admin value); a member without one isn't carried.
				users, _ := carried()
				for _, user := range users {
					email := m.VerifiedEmails[user]
					if email == "" {
						continue
					}
					for _, d := range ds {
						field := target.field(&d)
						if field == "" {
							field = o.Key
						}
						if doc.People[user] == nil {
							doc.People[user] = map[string]any{}
						}
						doc.People[user][field] = email
					}
				}
				continue
			}
			_, in := carried()
			for _, user := range sortedUsers(people) {
				if filtered && !in[user] {
					continue // no id or no verified email: left out of the file (F9, §13.7)
				}
				res, ok := people[user][o.Key]
				if !ok || res.Value == nil {
					// No value, or UNRESOLVED (ReasonFailClosed): omitted.
					continue
				}
				for _, d := range ds {
					r, err := settings.RenderDelivery(o, res.Value, &d)
					if err != nil {
						log.Printf("settings: %s: %s: the value of %s doesn't render (%v): omitted", t.ID, o.Key, user, err)
						continue
					}
					field := target.field(&d)
					if field == "" {
						field = o.Key
					}
					if doc.People[user] == nil {
						doc.People[user] = map[string]any{}
					}
					doc.People[user][field] = r.JSON
				}
			}
		case templates.ScopeGroup:
			if !h.typeMatchesLocked(t, o.Key, o) {
				continue
			}
			recs := h.groupRecordsOut(t, o, s.Groups[o.Key], m)
			for _, d := range ds {
				list := make([]settings.GroupRecordOut, 0, len(recs))
				for _, r := range recs {
					rd, err := settings.RenderDelivery(o, r.Value, &d)
					if err != nil {
						return doc, nil, fmt.Errorf("setting %s: group %s: %w", o.Key, r.Group, err)
					}
					list = append(list, settings.GroupRecordOut{Group: r.Group, Value: rd.JSON})
				}
				doc.Groups[o.Key] = list
			}
		case templates.ScopePersonEntered:
			// The entries section: population members whose uuid
			// matches, sorted by user (call 32); never under people.
			if m == nil {
				continue
			}
			if entryPop == nil {
				p := h.entryPopulationLocked(t, m)
				entryPop = &p
			}
			entries := h.deliveredEntriesLocked(t, o.Key, *entryPop, m.UUIDs)
			for _, d := range ds {
				list := make([]settings.EntryOut, 0, len(entries))
				for _, e := range entries {
					if emailOnly && m.VerifiedEmails[e.User] == "" {
						continue // no verified email: left out of the file (§13.7)
					}
					r, err := settings.RenderDelivery(o, e.Value, &d)
					if err != nil {
						log.Printf("settings: %s: %s: the value of %s doesn't render (%v): omitted", t.ID, o.Key, e.User, err)
						continue
					}
					list = append(list, settings.EntryOut{User: e.User, Value: r.JSON})
				}
				field := target.field(&d)
				if field == "" {
					field = o.Key
				}
				doc.Entries[field] = list
			}
		}
	}
	return doc, sec, nil
}

func sortedUsers(p map[string]map[string]settings.Resolved) []string {
	out := make([]string, 0, len(p))
	for u := range p {
		out = append(out, u)
	}
	slices.Sort(out)
	return out
}

// fileOnDisk: o's data file (and secrets file, or its absence) is on
// disk exactly as o would write it.
func (h *Hub) fileOnDisk(id string, o fileOutput) bool {
	b, err := os.ReadFile(h.dataFilePathOf(id, &o.file))
	if err != nil || !bytes.Equal(b, o.data) {
		return false
	}
	s, err := os.ReadFile(h.secretsFilePath(id, o.file.Name))
	if o.secrets == nil {
		return errors.Is(err, os.ErrNotExist)
	}
	return err == nil && bytes.Equal(s, o.secrets)
}

// writeDataFile writes o atomically: the data file 0640, the secrets
// file 0600 (removed when the file no longer carries a secret option),
// their directories 0750. Errors carry no content.
func (h *Hub) writeDataFile(id string, o fileOutput) error {
	if !templates.ValidID(id) {
		return fmt.Errorf("invalid instance id")
	}
	for _, d := range []string{h.cfg.AppFilesDir, h.appFilesDir(id), h.dataFileDir(id, o.file.Name)} {
		if err := fsutil.MkdirAll(d, appFilesDirMode); err != nil {
			return fmt.Errorf("data file %s: %w", o.file.Name, err)
		}
	}
	for _, d := range []string{h.appFilesDir(id), h.dataFileDir(id, o.file.Name)} {
		if err := fsutil.Chmod(d, appFilesDirMode); err != nil {
			return fmt.Errorf("data file %s: %w", o.file.Name, err)
		}
	}
	// The secrets first: a reader never sees new values next to old
	// secrets for longer than it must.
	sp := h.secretsFilePath(id, o.file.Name)
	if o.secrets != nil {
		if err := fsutil.WriteFileAtomic(sp, o.secrets, secretsFileMode); err != nil {
			return fmt.Errorf("writing the secrets file of %s failed", o.file.Name)
		}
	} else if err := fsutil.Remove(sp); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("removing the secrets file of %s: %w", o.file.Name, err)
	}
	if err := fsutil.WriteFileAtomic(h.dataFilePathOf(id, &o.file), o.data, dataFileMode); err != nil {
		return fmt.Errorf("writing data file %s: %w", o.file.Name, err)
	}
	if err := fsutil.Remove(h.otherFormatPath(id, &o.file)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("removing the old data file of %s: %w", o.file.Name, err)
	}
	return nil
}
