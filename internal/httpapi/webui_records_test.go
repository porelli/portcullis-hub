package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

// mustJSON marshals v (map keys sorted).
func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// recCanonJSON is s re-marshalled (keys sorted).
func recCanonJSON(t *testing.T, s string) string {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(s), &v); err != nil {
		t.Fatalf("%v: %s", err, s)
	}
	return mustJSON(t, v)
}

// recordsJS is settings.js's records block (between its markers) with the
// helpers it uses, the panel's state of a Samba-like records option
// (shares) and body as the test's script.
func recordsJS(t *testing.T, body string) string {
	t.Helper()
	js := webAsset(t, "settings.js")
	block := jsBlock(t, js, "  // ── records (§13.19)", "  // ── end records\n")
	helpers := ""
	for _, fn := range []string{
		"  function sizeBytes(v) {", "  function durSeconds(v) {", "  function canonical(o, raw) {",
		"  function folderRefOf(v) {", "  function folderPickHtml(st, o, ref) {", "  function pathHint(st, o) {",
		"  function editorHtml(st, o, v, where, uid, extra) {",
	} {
		helpers += jsBlock(t, js, fn, "\n  }\n")
	}
	return nodeEsc + `
const SIZE_MULT = { B: 1, KiB: 2 ** 10, MiB: 2 ** 20, GiB: 2 ** 30, TiB: 2 ** 40, PiB: 2 ** 50 };
const SIZE_UNITS = ['MiB', 'GiB', 'TiB'];
const DUR_MULT = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
const DUR_UNITS = [['s', 'seconds']];
const jsonEq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
global.window = { PortcullisFolders: {} };
` + helpers + block + `
const shares = { key: 'shares', label: 'Shared folders', type: 'records', applies: 'live', max_items: 3,
  record: { label: 'Share', title: 'name', requires_any: ['readers', 'writers'], fields: [
    { key: 'folder', label: 'Folder', type: 'path', required: true, folder_only: true, target: { service: 'smb', mount: '/shares/{id}' } },
    { key: 'name', label: 'Share name', type: 'string', required: true },
    { key: 'readers', label: 'Readers', type: 'groups' },
    { key: 'read_only', label: 'Read-only', type: 'bool', default: false },
    { key: 'limit', label: 'Limit', type: 'size', allow_unlimited: true },
  ] } };
const panel = { records: { shares: { rev: 'r1', items: [
  { id: 'aaaaaaaa', position: 1, title: 'Family', values: { folder: 'folder:family', name: 'Family', readers: ['family', 'kids'], read_only: true },
    group_ids: { readers: { family: 7, kids: 8 } }, served: true, mounts: { folder: '/shares/aaaaaaaa' } },
  { id: 'bbbbbbbb', position: 2, title: '', values: { name: '<b>x</b>' }, group_ids: {}, served: false, why: 'Folder is required', mounts: { folder: '/shares/bbbbbbbb' } },
] } } };
const st = { id: 'samba', panel, opts: { shares }, errors: {}, records: {}, folders: [{ id: 'family', name: 'Family photos', path: '/srv/family' }] };
st.records.shares = recordsFrom(shares, panel.records.shares);
` + body
}

// TestRecordsBodyJS: the records part of a save — nothing while the draft
// is the stored state; otherwise the rev the panel read, the WHOLE order
// (every kept record with all its non-folder values; a folder value is
// never sent: it changes only through an assignment), the group ids the
// panel showed for the names still there, and the removed ids.
func TestRecordsBodyJS(t *testing.T) {
	var got []any
	nodeJSON(t, recordsJS(t, `
const out = [recordsBody(st)];
const r = st.records.shares;
r.items[1].values.readers = ['family', 'ops'];
out.push(recordsBody(st));
r.items[0].values.readers = ['kids'];
r.items.reverse();
out.push(recordsBody(st));
r.removed.push(r.items.shift().id);
out.push(recordsBody(st));
console.log(JSON.stringify(out));
`), &got)
	js := func(i int) string { return mustJSON(t, got[i]) }
	if got[0] != nil {
		t.Errorf("unchanged draft sends records: %s", js(0))
	}
	for i, want := range []string{
		`{"shares":{"items":[{"id":"aaaaaaaa","values":{"name":"Family","read_only":true,"readers":["family","kids"]},"group_ids":{"readers":{"family":7,"kids":8}}},{"id":"bbbbbbbb","values":{"name":"\u003cb\u003ex\u003c/b\u003e","readers":["family","ops"]}}],"rev":"r1"}}`,
		`{"shares":{"items":[{"id":"bbbbbbbb","values":{"name":"\u003cb\u003ex\u003c/b\u003e","readers":["family","ops"]}},{"id":"aaaaaaaa","values":{"name":"Family","read_only":true,"readers":["kids"]},"group_ids":{"readers":{"kids":8}}}],"rev":"r1"}}`,
		`{"shares":{"items":[{"id":"aaaaaaaa","values":{"name":"Family","read_only":true,"readers":["kids"]},"group_ids":{"readers":{"kids":8}}}],"remove":["bbbbbbbb"],"rev":"r1"}}`,
	} {
		if g := js(i + 1); g != recCanonJSON(t, want) {
			t.Errorf("body %d:\n got %s\nwant %s", i+1, g, want)
		}
	}
}

// TestRecordAddedJS: a record the one-step add reserved is stored at
// once: the draft gets it (empty) with the new rev and it doesn't make the
// draft dirty; a draft edit made before the add is kept.
func TestRecordAddedJS(t *testing.T) {
	var got []any
	nodeJSON(t, recordsJS(t, `
const r = st.records.shares;
r.items[0].values.name = 'Fam';
recordAdded(shares, r, { id: 'cccccccc', rev: 'r2' });
const out = [recordsBody(st), r.items.map(i => i.id)];
r.items[0].values.name = 'Family';
out.push(recordsBody(st));
console.log(JSON.stringify(out));
`), &got)
	if b := mustJSON(t, got[0]); !strings.Contains(b, `"rev":"r2"`) || !strings.Contains(b, `"name":"Fam"`) || !strings.Contains(b, `{"id":"cccccccc","values":{}}`) {
		t.Errorf("body after the add = %s", b)
	}
	if ids := mustJSON(t, got[1]); ids != `["aaaaaaaa","bbbbbbbb","cccccccc"]` {
		t.Errorf("order = %s", ids)
	}
	if got[2] != nil {
		t.Errorf("the reserved record alone makes the draft dirty: %s", mustJSON(t, got[2]))
	}
}

// TestRecordsHtmlJS: one card per record in the draft's order, titled
// "<label> <n> · <title>" (escaped; "Untitled" without one), its served
// state as stored, move and remove buttons (the ends disabled), a
// folder-only path field as a shared-folder pick (no custom path), its
// mount with the record id, the removed records with Undo, and Add
// disabled at max_items.
func TestRecordsHtmlJS(t *testing.T) {
	var got []string
	nodeJSON(t, recordsJS(t, `
const a = recordsHtml(st, shares);
st.records.shares.removed.push(st.records.shares.items.pop().id);
const b = recordsHtml(st, shares);
recordAdded(shares, st.records.shares, { id: 'cccccccc', rev: 'r2' });
recordAdded(shares, st.records.shares, { id: 'dddddddd', rev: 'r3' });
const c = recordsHtml(st, shares);
console.log(JSON.stringify([a, b, c]));
`), &got)
	a, b, c := got[0], got[1], got[2]
	for _, want := range []string{
		`Share 1 · Family`, `Share 2 · &lt;b&gt;x&lt;/b&gt;`,
		`data-record="aaaaaaaa"`, `data-record="bbbbbbbb"`,
		`Not served: Folder is required`,
		`data-action="record-up" data-key="shares" data-id="aaaaaaaa" aria-label="Move Share 1 up" disabled`,
		`data-action="record-down" data-key="shares" data-id="bbbbbbbb" aria-label="Move Share 2 down" disabled`,
		`data-action="record-remove" data-key="shares" data-id="bbbbbbbb"`,
		`data-folder-pick data-key="shares/aaaaaaaa/folder"`, `Choose a shared folder…`, `Shared folder: Family photos`,
		`<code>/shares/aaaaaaaa</code>`,
		`data-key="shares/aaaaaaaa/name" data-where="record"`,
		`Add share</button>`,
	} {
		if !strings.Contains(a, want) {
			t.Errorf("cards: no %q in\n%s", want, a)
		}
	}
	if strings.Contains(a, "<b>x</b>") || strings.Contains(a, "Custom path") {
		t.Errorf("unescaped value or a custom path for a folder-only field:\n%s", a)
	}
	if strings.Contains(a, `data-action="record-add" data-key="shares" disabled`) {
		t.Errorf("Add disabled below max_items")
	}
	if !strings.Contains(b, `data-action="record-undo" data-key="shares" data-id="bbbbbbbb"`) || strings.Contains(b, `data-record="bbbbbbbb"`) {
		t.Errorf("a removed record: no Undo or still a card:\n%s", b)
	}
	if !strings.Contains(c, `Share 2 · <em>Untitled</em>`) || !strings.Contains(c, `Not served: new: fill it in and save`) {
		t.Errorf("a reserved record isn't an untitled, unserved card:\n%s", c)
	}
	if !strings.Contains(c, `data-action="record-add" data-key="shares" disabled`) || !strings.Contains(c, "At most 3 shares") {
		t.Errorf("Add enabled at max_items:\n%s", c)
	}
}

// TestRecordEditJS: an edit lands in the record's values (an empty text
// clears the field), and a server error naming a field — by its address,
// or as "<Label> <n>: <field label>" (n the position in the draft's
// order) — is shown at that field.
func TestRecordEditJS(t *testing.T) {
	var got []any
	nodeJSON(t, recordsJS(t, `
const fo = recordFieldOption(st, shares, 'bbbbbbbb', shares.record.fields[1]);
recordEdit(st, fo, { value: 'Scans' });
const v1 = st.records.shares.items[1].values.name;
recordEdit(st, fo, { value: null, empty: true });
const v2 = 'name' in st.records.shares.items[1].values;
const k = recordErrorKey(st, 'setting shares/bbbbbbbb/name: the name home is reserved');
const l = recordErrorKey(st, 'setting shares/zzzzzzzz/name: x');
const m = recordErrorKey(st, 'setting shares: Share 2: Share name: "home" is reserved');
const n = recordErrorKey(st, 'setting shares: Share 9: Share name: x');
const cl = [changedLabel(st, 'shares/aaaaaaaa'), changedLabel(st, 'shares/bbbbbbbb/name'), changedLabel(st, 'shares/zzzzzzzz'), changedLabel(st, 'shares')];
const mount = recordFieldOption(st, shares, 'bbbbbbbb', shares.record.fields[0]).target.mount;
console.log(JSON.stringify([v1, v2, k, l, mount, recordLabel(st, 'shares/bbbbbbbb/name'), m, n, cl]));
`), &got)
	if mustJSON(t, got) != `["Scans",false,"shares/bbbbbbbb/name",null,"/shares/bbbbbbbb","Share 2 › Share name","shares/bbbbbbbb/name",null,["Shared folders › Family","Share 2 › Share name","Shared folders › Share zzzzzzzz","Shared folders"]]` {
		t.Errorf("got %s", mustJSON(t, got))
	}
}
