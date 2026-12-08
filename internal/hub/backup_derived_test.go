package hub

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
)

// searchTemplate is grafana with a second, derived volume (an index the
// app rebuilds by itself, contract §3 derived_volumes).
var searchTemplate = [2]string{
	strings.NewReplacer("grafana", "search", "Grafana", "Search", "GRAFANA", "SEARCH", "urls:", "derived_volumes: [search-index]\nurls:").Replace(v2GrafanaManifest),
	strings.NewReplacer("grafana", "search", "GRAFANA", "SEARCH").Replace(strings.Replace(v2GrafanaCompose, "      - grafana-data:/var/lib/grafana\n",
		"      - grafana-data:/var/lib/grafana\n      - search-index:/var/lib/index\n", 1)) + "  search-index: {}\n",
}

func searchB(t *testing.T) *fixture {
	t.Helper()
	f := newInstanceFixtureExtra(t, nil, nil, map[string][2]string{"search": searchTemplate})
	f.h.SetAudit(&fakeAudit{})
	f.h.SetGroups(&fakeGroups{})
	simulateCompose(f, 472)
	if err := f.h.CreateInstance("search", "search-b", nil); err != nil {
		t.Fatal(err)
	}
	if err := f.h.Enable("search-b"); err != nil {
		t.Fatal(err)
	}
	putFiles(f, "portcullis_search-b-search-data", fakeFile{Name: "grafana.db", Mode: 0640, UID: 472, Body: "v1"})
	putFiles(f, "portcullis_search-b-search-index", fakeFile{Name: "segment", Mode: 0640, UID: 472, Body: "idx1"})
	return f
}

func TestBackupSkipsDerivedVolumes(t *testing.T) {
	f := searchB(t)
	entry, err := f.h.BackupInstance("search-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	names, data, _ := readArchive(t, archivePath(f, entry.Archive))
	if got := strings.Join(names, ","); got != "MANIFEST.json,config/env,config/instance.yaml,config/override.yml,volumes/search-data.tar" {
		t.Fatalf("members = %s (the derived volume must not be archived)", got)
	}
	var m BackupManifest
	if err := json.Unmarshal(data["MANIFEST.json"], &m); err != nil {
		t.Fatal(err)
	}
	if _, ok := m.Volumes["search-index"]; ok || len(m.Volumes) != 1 {
		t.Errorf("manifest volumes = %v", m.Volumes)
	}
	// Only the data volume was read.
	for _, hl := range f.engine.vol().helperLog {
		if _, ok := hl.Volumes["portcullis_search-b-search-index"]; ok {
			t.Errorf("a helper mounted the derived volume: %+v", hl)
		}
	}

	// A same-instance restore empties it (rebuilt by the app) without the
	// "not in the archive" warning; the data volume comes back.
	putFiles(f, "portcullis_search-b-search-data", fakeFile{Name: "grafana.db", Mode: 0640, UID: 472, Body: "v2"})
	putFiles(f, "portcullis_search-b-search-index", fakeFile{Name: "segment", Mode: 0640, UID: 472, Body: "idx2"})
	res, err := f.h.RestoreInstance("search-b", entry.Archive, directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	if files := f.engine.volumeFiles("portcullis_search-b-search-data"); files["grafana.db"].Body != "v1" {
		t.Errorf("data volume = %+v", files)
	}
	if files := f.engine.volumeFiles("portcullis_search-b-search-index"); len(files) > 1 {
		t.Errorf("derived volume not emptied: %+v", files)
	}
	for _, w := range res.Warnings {
		if strings.Contains(w, "search-index") {
			t.Errorf("warning about the derived volume: %q", w)
		}
	}
}
