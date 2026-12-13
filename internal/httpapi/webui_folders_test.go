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

// TestFolderUsedByReadOnly: the folder dialog lists a folder's uses read
// only, each linking to its app's Settings, and offers no tick box,
// subfolder or "allow writing" input (assigning happens in the app's
// Settings). A folder without uses says how to use it; nothing names an
// app the folder doesn't serve.
func TestFolderUsedByReadOnly(t *testing.T) {
	out := foldersJS(t, `
const F = window.PortcullisFolders;
const used = F.usedByHtml({ id: 'family', uses: [
  { instance: 'samba', key: 'shares/aaaaaaaa/folder', label: 'Shared folders › Family › Folder', subpath: 'kids' },
  { instance: 'jellyfin', key: 'libraries/bbbbbbbb/folder', label: 'Libraries › Films › Folder', read_only: true },
] });
const none = F.usedByHtml({ id: 'empty', uses: [] });
process.stdout.write(JSON.stringify({ used, none }));`)
	var got struct{ Used, None string }
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	for _, w := range []string{
		`href="#apps/samba/settings"`, `Shared folders › Family › Folder`, `<code>kids</code>`, `(read/write)`,
		`href="#apps/jellyfin/settings"`, `Libraries › Films › Folder`, `(read-only)`,
	} {
		if !strings.Contains(got.Used, w) {
			t.Errorf("uses list lacks %q: %s", w, got.Used)
		}
	}
	for _, html := range []string{got.Used, got.None} {
		for _, bad := range []string{"<input", "data-fd-tick", "allow writing", "Ticking"} {
			if strings.Contains(html, bad) {
				t.Errorf("read-only list has %q: %s", bad, html)
			}
		}
	}
	if !strings.Contains(got.None, "No app uses this folder yet") || strings.Contains(got.None, "#apps/") {
		t.Errorf("no-uses text = %s", got.None)
	}
}
