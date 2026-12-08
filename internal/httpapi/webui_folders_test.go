package httpapi

import (
	"encoding/json"
	"strings"
	"testing"
)

// foldersJS runs folders.js under node with body (after it).
func foldersJS(t *testing.T, body string) string {
	t.Helper()
	return nodeEval(t, "global.window = { escapeHtml: s => String(s) };\n"+webAsset(t, "folders.js")+"\n"+body)
}

// TestFolderUsedByGroupsRecords: Add shared folder's "Used by" rows are
// grouped by instance. A plain path setting is one row (its label). A
// records option's path field is one row per stored record, keyed by its
// setting address and labelled "<option> › <record title, else
// "<Label> <n>"> › <field>", from the instance's settings panel; the
// option also says to add a record in the app's Settings, and a panel
// that can't be read says the records are unknown. No numbered slot
// guessing, and never a per-person path.
func TestFolderUsedByGroupsRecords(t *testing.T) {
	out := foldersJS(t, `
const shares = { key: 'shares', label: 'Shared folders', type: 'records', record: { label: 'Share', title: 'name', fields: [
  { key: 'folder', label: 'Folder', type: 'path', folder_only: true, folder: { access: 'write', runs_as: { uid_from: 'uid' } }, target: { service: 'smb', mount: '/shares/{id}' } },
  { key: 'name', label: 'Share name', type: 'string' },
] } };
const samba = { manifest: { name: 'Samba', settings: { options: [
  { key: 'homes', label: 'Home folders', type: 'path', folder: { access: 'write', runs_as: { uid_from: 'uid', gid_from: 'uid' } } },
  shares,
] } } };
const jelly = { manifest: { name: 'Jellyfin', settings: { options: [
  { key: 'media', label: 'Media', type: 'path', description: 'Your films' },
  { key: 'extra', label: 'Extra', type: 'path' },
] } } };
window.loadCatalogInfo = async () => ({ samba, jellyfin: jelly });
const reads = [];
window.apiGet = async url => {
  reads.push(url);
  if (url === '/api/instances') return [{ id: 'samba', template: 'samba' }, { id: 'jellyfin', template: 'jellyfin' }, { id: 'smb2', template: 'samba' }];
  if (url === '/api/instances/samba/settings') return { records: { shares: { rev: 'x', items: [
    { id: 'aaaaaaaa', position: 1, title: 'Photos', values: { folder: 'folder:photos', name: 'Photos' } },
    { id: 'bbbbbbbb', position: 2, title: '', values: {} },
  ] } } };
  throw new Error('no panel');
};
const F = window.PortcullisFolders;
F.pathOptions().then(opts => {
  const groups = F.usedByGroups(opts, {}, {}, 'mine').map(g => ({ instance: g.instance, app: g.app, notes: g.notes || [],
    rows: g.rows.map(r => ({ key: r.opt.key, label: r.label })) }));
  process.stdout.write(JSON.stringify({ groups, reads }));
});`)
	var got struct {
		Groups []struct {
			Instance, App string
			Notes         []string
			Rows          []struct{ Key, Label string }
		}
		Reads []string
	}
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	rows := map[string]string{}
	notes := map[string]string{}
	var order []string
	for _, g := range got.Groups {
		order = append(order, g.Instance)
		var l []string
		for _, r := range g.Rows {
			l = append(l, r.Key+"="+r.Label)
		}
		rows[g.Instance] = strings.Join(l, "|")
		notes[g.Instance] = strings.Join(g.Notes, "|")
	}
	if strings.Join(order, ",") != "jellyfin,samba,smb2" {
		t.Errorf("groups = %v", order)
	}
	for inst, w := range map[string]string{
		"jellyfin": "media=Media|extra=Extra",
		"samba":    "shares/aaaaaaaa/folder=Shared folders › Photos › Folder|shares/bbbbbbbb/folder=Shared folders › Share 2 › Folder",
		"smb2":     "",
	} {
		if rows[inst] != w {
			t.Errorf("%s rows:\n got %s\nwant %s", inst, rows[inst], w)
		}
	}
	if notes["samba"] != "To use this folder for a new share, add one in Samba's Settings (Shared folders) and pick the folder there." {
		t.Errorf("samba notes = %q", notes["samba"])
	}
	if !strings.Contains(notes["smb2"], "couldn't be read") {
		t.Errorf("smb2 notes = %q", notes["smb2"])
	}
	if notes["jellyfin"] != "" {
		t.Errorf("jellyfin notes = %q", notes["jellyfin"])
	}
	// Only the instances with records read their panel; no homes row (F34).
	if strings.Join(got.Reads, ",") != "/api/instances,/api/instances/samba/settings,/api/instances/smb2/settings" {
		t.Errorf("reads = %v", got.Reads)
	}
	if strings.Contains(out, "homes") {
		t.Errorf("a per-person path is offered: %s", out)
	}
}

// TestFolderCollectUsesAddress: a ticked record field's use keeps its
// whole address as the key (instance ids have no slash, addresses do).
func TestFolderCollectUsesAddress(t *testing.T) {
	js := webAsset(t, "folders.js")
	fn := jsBlock(t, js, "  function collectUses(box) {", "\n  }\n")
	script := fn + `
const row = (k, sub) => ({ dataset: { fdUse: k }, querySelector: s => s === '[data-fd-tick]' ? { checked: true, disabled: false } : s === '[data-fd-sub]' ? { value: sub } : null });
const box = { querySelectorAll: () => [row('samba/shares/aaaaaaaa/folder', ''), row('jellyfin/media', '/films/')] };
console.log(JSON.stringify(collectUses(box)));
`
	var got []map[string]any
	nodeJSON(t, script, &got)
	if mustJSON(t, got) != `[{"instance":"samba","key":"shares/aaaaaaaa/folder"},{"instance":"jellyfin","key":"media","subpath":"films"}]` {
		t.Errorf("uses = %s", mustJSON(t, got))
	}
}
