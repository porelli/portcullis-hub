package hub

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Records (contract §13.19, plan 2026-12-08): the smbfixture's shares
// option (max_items 4, delivered to the tsv people file, folder at
// /records/{id}).

// item is one RecordItemInput (id "" = new) with JSON values.
func item(id string, kv ...any) RecordItemInput {
	return RecordItemInput{ID: id, Values: vals(kv...)}
}

// sharesRev is the stored shares revision of smbID.
func sharesRev(f *fixture) string {
	f.h.mu.RLock()
	defer f.h.mu.RUnlock()
	return recordsRev(f.h.st.Settings[smbID], "shares")
}

func storedShares(f *fixture) state.InstanceSettings {
	f.h.mu.RLock()
	defer f.h.mu.RUnlock()
	return f.h.st.Settings[smbID].Clone()
}

// saveShares saves the shares order items (and removals).
func saveShares(f *fixture, items []RecordItemInput, remove ...string) (*SaveResult, error) {
	return f.h.SaveSettings(smbID, SettingsUpdate{Records: map[string]RecordsChange{"shares": {Rev: sharesRev(f), Items: items, Remove: remove}}}, directory.Human("root"))
}

func TestRecordsSaveAssignsStableIDs(t *testing.T) {
	c := credSvcFixture(t)
	f := c.f
	res, err := saveShares(f, []RecordItemInput{item("", "name", "Family", "readers", []string{"users_" + smbID}), item("", "name", "Scans")})
	if err != nil {
		t.Fatal(err)
	}
	ids := res.Records["shares"].IDs
	if len(ids) != 2 || !templates.RecordIDRe.MatchString(ids[0]) || ids[0] == ids[1] {
		t.Fatalf("ids = %v", ids)
	}
	s := storedShares(f)
	if s.Values[templates.Address("shares", ids[0], "name")] != "Family" || s.Types[templates.Address("shares", ids[0], "name")] != templates.TypeString {
		t.Errorf("values = %v types = %v", s.Values, s.Types)
	}
	if _, bound := s.GroupIDs[templates.Address("shares", ids[0], "readers")]["users_"+smbID]; !bound {
		t.Errorf("readers not id-bound: %v", s.GroupIDs)
	}
	// Scans has no readers or writers: stored, incomplete, a warning.
	if !slices.ContainsFunc(res.Warnings, func(w string) bool { return strings.Contains(w, "Share 2 (Scans) isn't served yet") }) {
		t.Errorf("warnings = %v", res.Warnings)
	}
	// A rename and a reorder keep the ids.
	res, err = saveShares(f, []RecordItemInput{item(ids[1], "name", "Scans", "writers", []string{"users_" + smbID}), item(ids[0], "name", "Household", "readers", []string{"users_" + smbID})})
	if err != nil {
		t.Fatal(err)
	}
	if got := res.Records["shares"].IDs; !slices.Equal(got, []string{ids[1], ids[0]}) {
		t.Errorf("after rename + move ids = %v, want %v", got, []string{ids[1], ids[0]})
	}
	if s := storedShares(f); s.Values[templates.Address("shares", ids[0], "name")] != "Household" {
		t.Errorf("rename not stored: %v", s.Values)
	}
	// Address keys are never taken through values.
	if _, err := f.h.SaveSettings(smbID, SettingsUpdate{Values: vals(templates.Address("shares", ids[0], "name"), "X")}, directory.Human("root")); errStatus(err) != 400 {
		t.Errorf("an address in values: %v, want 400", err)
	}
	if _, err := f.h.SaveSettings(smbID, SettingsUpdate{Values: vals("shares", []any{})}, directory.Human("root")); errStatus(err) != 400 {
		t.Errorf("a records option in values: %v, want 400", err)
	}
}

func TestRecordsFailClosedRemoval(t *testing.T) {
	c := credSvcFixture(t)
	f := c.f
	res, err := saveShares(f, []RecordItemInput{item("", "name", "Family"), item("", "name", "Scans")})
	if err != nil {
		t.Fatal(err)
	}
	ids := res.Records["shares"].IDs
	// A partial list never deletes: 400 naming the record.
	_, err = saveShares(f, []RecordItemInput{item(ids[0], "name", "Family")})
	if errStatus(err) != 400 || !strings.Contains(err.Error(), "record Share 2 (Scans) ("+ids[1]+") is missing: list it in remove") {
		t.Errorf("missing id: %v", err)
	}
	// A stale revision is 409.
	_, err = f.h.SaveSettings(smbID, SettingsUpdate{Records: map[string]RecordsChange{"shares": {Rev: "stale", Items: []RecordItemInput{item(ids[0], "name", "Family"), item(ids[1], "name", "Scans")}}}}, directory.Human("root"))
	if errStatus(err) != 409 || !strings.Contains(err.Error(), "changed since you opened the panel") {
		t.Errorf("stale rev: %v", err)
	}
	// An unknown id is 409 (removed meanwhile).
	_, err = saveShares(f, []RecordItemInput{item(ids[0], "name", "Family"), item(ids[1], "name", "Scans"), item("aaaaaaaa", "name", "Ghost")})
	if errStatus(err) != 409 {
		t.Errorf("unknown id: %v", err)
	}
	// Removing: the values go, the id is a tombstone, never drawn again.
	if _, err := saveShares(f, []RecordItemInput{item(ids[0], "name", "Family")}, ids[1]); err != nil {
		t.Fatal(err)
	}
	s := storedShares(f)
	for k := range s.Values {
		if strings.HasPrefix(k, "shares/"+ids[1]+"/") {
			t.Errorf("removed record's value %s left", k)
		}
	}
	if !slices.Contains(s.RecordTombstones["shares"], ids[1]) || s.HasRecord("shares", ids[1]) {
		t.Errorf("tombstones = %v records = %v", s.RecordTombstones, s.Records)
	}
	if taken := takenRecordIDs(s, "shares"); !taken[ids[1]] || !taken[ids[0]] {
		t.Errorf("taken = %v", taken)
	}
	for range 200 {
		if id, _ := newRecordID(map[string]bool{ids[1]: true}); id == ids[1] {
			t.Fatal("a tombstoned id was drawn")
		}
	}
}

func TestRecordsUniqueReservedAndCap(t *testing.T) {
	c := credSvcFixture(t)
	f := c.f
	_, err := saveShares(f, []RecordItemInput{item("", "name", "Family"), item("", "name", "FAMILY")})
	if errStatus(err) != 400 || !strings.Contains(err.Error(), "Share 2 (FAMILY): Share name: already used by share 1 (Family)") {
		t.Errorf("case-folded duplicate: %v", err)
	}
	_, err = saveShares(f, []RecordItemInput{item("", "name", "Homes")})
	if errStatus(err) != 400 || !strings.Contains(err.Error(), "Share 1: Share name") || !strings.Contains(err.Error(), "reserved") {
		t.Errorf("reserved name: %v", err)
	}
	_, err = saveShares(f, []RecordItemInput{item("", "name", "Bad;Name")})
	if errStatus(err) != 400 {
		t.Errorf("pattern: %v", err)
	}
	five := []RecordItemInput{item("", "name", "A"), item("", "name", "B"), item("", "name", "C"), item("", "name", "D"), item("", "name", "E")}
	if _, err := saveShares(f, five); errStatus(err) != 409 || !strings.Contains(err.Error(), "at most 4 shares") {
		t.Errorf("over the cap: %v", err)
	}
	// A folder value can't be set through a save (an assignment does it),
	// nor a hand-typed host path on a folder_only field.
	if _, err := saveShares(f, []RecordItemInput{item("", "name", "A", "folder", "folder:photos")}); errStatus(err) != 409 {
		t.Errorf("folder value in a save: %v", err)
	}
	if _, err := saveShares(f, []RecordItemInput{item("", "name", "A", "folder", "/srv/photos")}); errStatus(err) != 400 || !strings.Contains(err.Error(), "uses shared folders") {
		t.Errorf("host path on folder_only: %v", err)
	}
	if _, err := saveShares(f, []RecordItemInput{item("", "nope", "x")}); errStatus(err) != 400 {
		t.Errorf("an unknown field: %v", err)
	}
}

func TestRecordsReserveOneStep(t *testing.T) {
	c := credSvcFixture(t)
	f := c.f
	rev := sharesRev(f)
	added, err := f.h.AddRecord(smbID, "shares", rev, directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	if !templates.RecordIDRe.MatchString(added.ID) || added.Rev == rev || added.Rev != sharesRev(f) {
		t.Errorf("added = %+v (rev before %s)", added, rev)
	}
	s := storedShares(f)
	if !s.HasRecord("shares", added.ID) {
		t.Fatalf("not stored: %v", s.Records)
	}
	// Incomplete: not served, the panel says why.
	p, err := f.h.SettingsPanel(context.Background(), smbID)
	if err != nil {
		t.Fatal(err)
	}
	rv := p.Records["shares"]
	if len(rv.Items) != 1 || rv.Items[0].Served || !strings.Contains(rv.Items[0].Why, "Folder is required") || rv.Items[0].Mounts["folder"] != "/records/"+added.ID {
		t.Errorf("panel records = %+v", rv)
	}
	// A stale rev, and the cap.
	if _, err := f.h.AddRecord(smbID, "shares", rev, directory.Human("root")); errStatus(err) != 409 {
		t.Errorf("stale add: %v", err)
	}
	for range 3 {
		if _, err := f.h.AddRecord(smbID, "shares", sharesRev(f), directory.Human("root")); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.h.AddRecord(smbID, "shares", sharesRev(f), directory.Human("root")); errStatus(err) != 409 {
		t.Errorf("fifth add: %v, want 409", err)
	}
	if _, err := f.h.AddRecord(smbID, "connect_address", sharesRev(f), directory.Human("root")); errStatus(err) != 400 {
		t.Errorf("not a records option: %v", err)
	}
	if a := c.audit.find("settings.record_add"); len(a) < 4 {
		t.Errorf("record_add audits = %v", a)
	}
}

func TestRecordsDataFileAndHook(t *testing.T) {
	e := treeFixture(t)
	f := e.f
	e.people.addGroup("office_milan", "alice", "bob", "carol")
	addFolder(t, f, e.d, "photos", "Photos", "/srv/photos", 60001)
	res, err := saveShares(f, []RecordItemInput{
		item("", "name", "Family", "readers", []string{"office_milan"}, "writers", []string{"users_" + smbID}, "comment", "Our photos"),
		item("", "name", "Scans"), // incomplete: left out
	})
	if err != nil {
		t.Fatal(err)
	}
	id := res.Records["shares"].IDs[0]
	// A served record needs its folder (an assignment sets it).
	setStored(f, smbID, templates.Address("shares", id, "folder"), "folder:photos")
	settle(f)
	if _, err := f.h.Deliver(context.Background(), smbID, TriggerMembership); err != nil {
		t.Fatal(err)
	}
	settle(f)
	lines := tsvLines(t, f, smbID)
	for _, want := range []string{
		"record\tshares\t" + id + "\t@position\t1",
		"record\tshares\t" + id + "\t@folder.mount\t/records/" + id,
		"record\tshares\t" + id + "\t@folder.gid\t60001",
		"record\tshares\t" + id + "\t@folder.read_only\tfalse",
		"record\tshares\t" + id + "\tname\tFamily",
		"record\tshares\t" + id + "\treaders\talice,bob",
		"record\tshares\t" + id + "\twriters\talice,bob,root",
		"record\tshares\t" + id + "\tcomment\tOur photos",
	} {
		if !slices.Contains(lines, want) {
			t.Errorf("people.tsv lacks %q:\n%s", want, strings.Join(lines, "\n"))
		}
	}
	for _, l := range lines {
		if strings.Contains(l, "Scans") || strings.Contains(l, "carol") {
			t.Errorf("unexpected line %q", l)
		}
	}
	// A value its field refuses (a tab: a control character) leaves that
	// record out whole (the tsv file couldn't carry it either);
	// the other stays.
	f.h.mu.Lock()
	st := f.h.st.Settings[smbID].Clone()
	other := res.Records["shares"].IDs[1]
	st.Values[templates.Address("shares", other, "name")] = "Scans"
	st.Values[templates.Address("shares", other, "readers")] = []any{"office_milan"}
	st.GroupIDs[templates.Address("shares", other, "readers")] = map[string]int{"office_milan": f.h.st.Settings[smbID].GroupIDs[templates.Address("shares", id, "readers")]["office_milan"]}
	st.Values[templates.Address("shares", other, "folder")] = "folder:photos/scans"
	st.Values[templates.Address("shares", other, "comment")] = "tab\there"
	f.h.st.Settings[smbID] = st
	f.h.mu.Unlock()
	if _, err := f.h.Deliver(context.Background(), smbID, TriggerMembership); err != nil {
		t.Fatal(err)
	}
	settle(f)
	lines = tsvLines(t, f, smbID)
	if !slices.Contains(lines, "record\tshares\t"+id+"\tname\tFamily") || slices.ContainsFunc(lines, func(l string) bool { return strings.Contains(l, other) }) {
		t.Errorf("bad record not left out alone:\n%s", strings.Join(lines, "\n"))
	}
}

func TestRecordsEffects(t *testing.T) {
	c := credSvcFixture(t)
	f := c.f
	res, err := saveShares(f, []RecordItemInput{item("", "name", "Family", "readers", []string{"users_" + smbID}), item("", "name", "Scans", "readers", []string{"users_" + smbID})})
	if err != nil {
		t.Fatal(err)
	}
	ids := res.Records["shares"].IDs
	if res.Effect == "restart" {
		t.Errorf("records without a mount restart: %v", res.Effect)
	}
	// A rename is live; a read_only change restarts (the mount changes);
	// a reorder is live.
	res, err = saveShares(f, []RecordItemInput{item(ids[1], "name", "Scans", "readers", []string{"users_" + smbID}), item(ids[0], "name", "Household", "readers", []string{"users_" + smbID})})
	if err != nil {
		t.Fatal(err)
	}
	if res.Effect == "restart" {
		t.Errorf("rename + move: effect %s", res.Effect)
	}
	res, err = saveShares(f, []RecordItemInput{item(ids[1], "name", "Scans", "readers", []string{"users_" + smbID}), item(ids[0], "name", "Household", "readers", []string{"users_" + smbID}, "read_only", true)})
	if err != nil {
		t.Fatal(err)
	}
	if res.Effect != "restart" {
		t.Errorf("read_only change: effect %s, want restart", res.Effect)
	}
	// The audit: the add, the move, the field changes under addresses.
	if len(c.audit.find("settings.record_add")) != 2 || len(c.audit.find("settings.record_move")) == 0 {
		t.Errorf("audits add=%v move=%v", c.audit.find("settings.record_add"), c.audit.find("settings.record_move"))
	}
	if !slices.ContainsFunc(c.audit.find("settings.change"), func(l string) bool { return strings.Contains(l, "shares/"+ids[0]+"/name") }) {
		t.Errorf("settings.change by address missing: %v", c.audit.find("settings.change"))
	}
	if _, err := saveShares(f, []RecordItemInput{item(ids[0], "name", "Household", "readers", []string{"users_" + smbID}, "read_only", true)}, ids[1]); err != nil {
		t.Fatal(err)
	}
	if a := c.audit.find("settings.record_remove"); len(a) != 1 || !strings.Contains(a[0], "Scans") {
		t.Errorf("record_remove = %v", a)
	}
}

func TestRecordsPreviewLines(t *testing.T) {
	c := credSvcFixture(t)
	f := c.f
	res, err := saveShares(f, []RecordItemInput{item("", "name", "Family", "readers", []string{"users_" + smbID})})
	if err != nil {
		t.Fatal(err)
	}
	id := res.Records["shares"].IDs[0]
	p, err := f.h.PreviewSettings(context.Background(), smbID, SettingsUpdate{Records: map[string]RecordsChange{"shares": {Rev: sharesRev(f),
		Items: []RecordItemInput{item("", "name", "Scans", "writers", []string{"users_" + smbID}), item(id, "name", "Household", "readers", []string{"users_" + smbID})}}}})
	if err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(p.Records, "\n")
	for _, want := range []string{"Adds share Scans", "Renames share Family → Household", "Moves share Household from position 1 to 2 (no restart)"} {
		if !strings.Contains(joined, want) {
			t.Errorf("preview lacks %q:\n%s", want, joined)
		}
	}
	p, err = f.h.PreviewSettings(context.Background(), smbID, SettingsUpdate{Records: map[string]RecordsChange{"shares": {Rev: sharesRev(f), Items: []RecordItemInput{}, Remove: []string{id}}}})
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Records) != 1 || !strings.Contains(p.Records[0], "Removes share Family: 3 people lose it") {
		t.Errorf("removal preview = %v", p.Records)
	}
	// The plan hash covers records: another order, another hash.
	u1 := SettingsUpdate{Records: map[string]RecordsChange{"shares": {Rev: sharesRev(f), Items: []RecordItemInput{item(id, "name", "A", "readers", []string{"users_" + smbID})}}}}
	u2 := SettingsUpdate{Records: map[string]RecordsChange{"shares": {Rev: sharesRev(f), Items: []RecordItemInput{item(id, "name", "B", "readers", []string{"users_" + smbID})}}}}
	p1, err1 := f.h.PreviewSettings(context.Background(), smbID, u1)
	p2, err2 := f.h.PreviewSettings(context.Background(), smbID, u2)
	if err1 != nil || err2 != nil || p1.PlanHash == p2.PlanHash {
		t.Errorf("plan hashes %s %s (%v %v)", p1.PlanHash, p2.PlanHash, err1, err2)
	}
}

func TestRecordGroupPurgedAndRevoked(t *testing.T) {
	c := credSvcFixture(t)
	f := c.f
	c.people.addGroup("office_milan", "alice", "bob")
	res, err := saveShares(f, []RecordItemInput{item("", "name", "Family", "readers", []string{"office_milan"})})
	if err != nil {
		t.Fatal(err)
	}
	id := res.Records["shares"].IDs[0]
	settle(f)
	// The record's expanded readers are watched like an option's: a
	// removal from the group is a removal.
	m, err := f.h.membership(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	f.h.mu.RLock()
	exp := f.h.expandedMembersLocked(f.h.findLocked(smbID), m)
	f.h.mu.RUnlock()
	if got := exp[templates.Address("shares", id, "readers")]; !slices.Equal(got, []string{"alice", "bob"}) {
		t.Errorf("expanded readers = %v (%v)", got, exp)
	}
}

func TestRecordsPrune(t *testing.T) {
	c := credSvcFixture(t)
	f := c.f
	res, err := saveShares(f, []RecordItemInput{item("", "name", "Family", "comment", "x")})
	if err != nil {
		t.Fatal(err)
	}
	id := res.Records["shares"].IDs[0]
	// A value of a record that isn't stored, and a field the template
	// doesn't have, go at the next prune.
	f.h.mu.Lock()
	s := f.h.st.Settings[smbID].Clone()
	s.Values[templates.Address("shares", "zzzzzzzz", "name")] = "Ghost"
	s.Values[templates.Address("shares", id, "gone")] = "x"
	s.Records["nope"] = []state.Record{{ID: "aaaaaaaa"}}
	f.h.st.Settings[smbID] = s
	f.h.pruneSettingsLocked()
	s = f.h.st.Settings[smbID].Clone()
	f.h.mu.Unlock()
	if _, ok := s.Values[templates.Address("shares", "zzzzzzzz", "name")]; ok {
		t.Error("a value of a record not stored survived")
	}
	if _, ok := s.Values[templates.Address("shares", id, "gone")]; ok {
		t.Error("a removed field's value survived")
	}
	if _, ok := s.Records["nope"]; ok {
		t.Error("records of an option that isn't records survived")
	}
	if s.Values[templates.Address("shares", id, "name")] != "Family" {
		t.Errorf("a valid record value was pruned: %v", s.Values)
	}
}

func TestRecordsMountsInOverride(t *testing.T) {
	e := treeFixture(t)
	f := e.f
	addFolder(t, f, e.d, "photos", "Photos", "/srv/photos", 60001)
	res, err := saveShares(f, []RecordItemInput{item("", "name", "Family", "readers", []string{"users_" + smbID}), item("", "name", "Archive", "readers", []string{"users_" + smbID}, "read_only", true)})
	if err != nil {
		t.Fatal(err)
	}
	ids := res.Records["shares"].IDs
	setStored(f, smbID, templates.Address("shares", ids[0], "folder"), "folder:photos/family", templates.Address("shares", ids[1], "folder"), "folder:photos/archive")
	f.h.mu.RLock()
	ov, err := f.h.renderOverrideLocked(f.h.findLocked(smbID), f.h.st.Settings[smbID])
	f.h.mu.RUnlock()
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"source: \"/srv/photos/family\"\n        target: \"/records/" + ids[0] + "\"\n        read_only: false",
		"source: \"/srv/photos/archive\"\n        target: \"/records/" + ids[1] + "\"\n        read_only: true",
		"create_host_path: false",
	} {
		if !strings.Contains(ov, want) {
			t.Errorf("override lacks %q:\n%s", want, ov)
		}
	}
	// The assignment engine takes a record address; an unknown record is 400.
	if _, err := f.h.PreviewAssign(context.Background(), "photos", AssignRequest{Uses: []FolderUse{{Instance: smbID, Key: templates.Address("shares", "aaaaaaaa", "folder")}}}); errStatus(err) != 400 {
		t.Errorf("assign to a record not stored: %v", err)
	}
	uses := f.h.Folders()
	var labels []string
	for _, fv := range uses {
		for _, u := range fv.Uses {
			labels = append(labels, u.Key+"="+u.Label)
		}
	}
	if !slices.Contains(labels, templates.Address("shares", ids[0], "folder")+"=Shared folders › Family › Folder") {
		t.Errorf("folder uses = %v", labels)
	}
	// Removing a record ends its folder use in the same save, deletes no
	// file, and is audited with the folder.
	if _, err := saveShares(f, []RecordItemInput{item(ids[1], "name", "Archive", "readers", []string{"users_" + smbID}, "read_only", true)}, ids[0]); err != nil {
		t.Fatal(err)
	}
	if s := storedShares(f); s.Values[templates.Address("shares", ids[0], "folder")] != nil {
		t.Errorf("removed record's folder value left: %v", s.Values)
	}
	if a := e.audit.find("settings.record_remove"); len(a) != 1 || !strings.Contains(a[0], "stopped serving shared folder photos") {
		t.Errorf("record_remove = %v", a)
	}
	// A folder value sent changed in a save is 409; sent as stored is fine.
	_, err = saveShares(f, []RecordItemInput{{ID: ids[1], Values: map[string]json.RawMessage{"name": json.RawMessage(`"Archive"`), "folder": json.RawMessage(`"folder:photos/other"`)}}})
	if errStatus(err) != 409 {
		t.Errorf("changed folder value in a save: %v", err)
	}
	if _, err = saveShares(f, []RecordItemInput{{ID: ids[1], Values: map[string]json.RawMessage{"name": json.RawMessage(`"Archive"`), "folder": json.RawMessage(`"folder:photos/archive"`)}}}); err != nil {
		t.Errorf("folder value as stored: %v", err)
	}
}

// find are the entries of action as "target detail" lines.
func (a *fakeAudit) find(action string) []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	var out []string
	for _, e := range a.entries {
		if e.Action == action {
			out = append(out, e.Target+" "+e.Detail)
		}
	}
	return out
}
