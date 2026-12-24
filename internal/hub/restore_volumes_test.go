package hub

import (
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/state"
)

// TestRestoreStepVolumes: the volumes step lists every planned volume
// with its tar's size; a finished restore has done_bytes == total_bytes
// on each.
func TestRestoreStepVolumes(t *testing.T) {
	f, _, _ := grafanaB(t)
	const data, cache = "portcullis_grafana-b-grafana-data", "portcullis_grafana-b-cache"
	f.engine.addVolume(cache, "portcullis-grafana-b", "cache", 0, fakeFile{Name: "c", Mode: 0644, Body: strings.Repeat("y", 8<<10)})
	entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	_, members, _ := readArchive(t, archivePath(f, entry.Archive))
	want := map[string]int64{data: int64(len(members["volumes/grafana-data.tar"])), cache: int64(len(members["volumes/cache.tar"]))}
	if want[data] == 0 || want[cache] == 0 {
		t.Fatalf("archive members: %v", want)
	}
	if _, err := f.h.RestoreInstance("grafana-b", entry.Archive, directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	for _, r := range []OpRecord{*f.h.LastOp("grafana-b"), opFile(t, f.h, "grafana-b")} {
		s := stepOf(r, StepVolumes)
		if s.State != StepDone || len(s.Volumes) != len(want) {
			t.Fatalf("volumes step = %+v", s)
		}
		for _, v := range s.Volumes {
			if v.TotalBytes != want[v.Volume] || v.DoneBytes != v.TotalBytes {
				t.Errorf("entry %+v, want total = done = %d", v, want[v.Volume])
			}
		}
	}
}

// checkWarningDetails: r has warnings, each with its detail (same order,
// Text == Warnings[i], a code); it answers the details by code.
func checkWarningDetails(t *testing.T, r OpRecord) map[string][]OpWarning {
	t.Helper()
	if len(r.Warnings) == 0 {
		t.Fatalf("no warnings: %+v", r)
	}
	if len(r.WarningDetails) != len(r.Warnings) {
		t.Fatalf("%d warnings, %d details: %q / %+v", len(r.Warnings), len(r.WarningDetails), r.Warnings, r.WarningDetails)
	}
	byCode := map[string][]OpWarning{}
	for i, d := range r.WarningDetails {
		if d.Text != r.Warnings[i] || d.Code == "" {
			t.Errorf("detail %d = %+v, warning %q", i, d, r.Warnings[i])
		}
		byCode[d.Code] = append(byCode[d.Code], d)
	}
	return byCode
}

// records is id's final op record in memory (what the op API answers)
// and on disk.
func records(t *testing.T, f *fixture, id string) []OpRecord {
	t.Helper()
	mem := f.h.LastOp(id)
	if mem == nil {
		t.Fatalf("%s: no op record", id)
	}
	return []OpRecord{*mem, opFile(t, f.h, id)}
}

// TestRestoreWarningCodes: real restores' warnings carry their codes and
// what they concern, beside the same texts.
func TestRestoreWarningCodes(t *testing.T) {
	t.Run("volume_emptied", func(t *testing.T) {
		f, _, _ := grafanaB(t)
		entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
		if err != nil {
			t.Fatal(err)
		}
		const cache = "portcullis_grafana-b-cache"
		f.engine.addVolume(cache, "portcullis-grafana-b", "cache", 0, fakeFile{Name: "x", Body: "later"})
		if _, err := f.h.RestoreInstance("grafana-b", entry.Archive, directory.Human("root")); err != nil {
			t.Fatal(err)
		}
		for _, r := range records(t, f, "grafana-b") {
			ds := checkWarningDetails(t, r)["volume_emptied"]
			if len(ds) != 1 || ds[0].Volume != cache || !strings.Contains(ds[0].Text, cache+" is not in the archive") {
				t.Errorf("volume_emptied = %+v", ds)
			}
		}
	})

	t.Run("database_only", func(t *testing.T) {
		files := vikFiles(18, "[17, 18]", "[17]")
		files["manifest.yaml"] = strings.Replace(files["manifest.yaml"], "    clients: [vik-init]\n", "    clients: [vik-init]\n    database_only_backup: true\n", 1)
		d := newDBOpFixture(t, files)
		rec, err := d.start(DBUpgradeRequest{Backup: ScopeDatabase})
		if err != nil || !rec.OK {
			t.Fatalf("%v %+v", err, rec)
		}
		// The asynchronous path (StartRestore), as the UI runs it.
		a, err := d.h.StartRestore("vik", rec.Result["archive"], dbAdmin)
		if err != nil {
			t.Fatal(err)
		}
		waitOp(t, d.h, "vik", a.OpID)
		for _, r := range records(t, d.fixture, "vik") {
			if ds := checkWarningDetails(t, r)["database_only"]; len(ds) != 1 || !strings.HasPrefix(ds[0].Text, "a database-only backup") {
				t.Errorf("database_only = %+v", ds)
			}
		}
	})

	t.Run("folder_ref_dropped", func(t *testing.T) {
		f, d := jellyfinFixture(t)
		simulateCompose(f, 0)
		addFolder(t, f, d, "gone", "Gone", "/srv/gone", 60002)
		setStored(f, "jellyfin", "movies", "folder:gone")
		entry, err := f.h.BackupInstance("jellyfin", directory.Human("root"))
		if err != nil {
			t.Fatal(err)
		}
		f.h.mu.Lock()
		delete(f.h.st.Folders, "gone")
		f.h.mu.Unlock()
		const text = "setting movies named shared folder gone, which doesn't exist; cleared"
		check := func(id string) {
			t.Helper()
			for _, r := range records(t, f, id) {
				ds := checkWarningDetails(t, r)["folder_ref_dropped"]
				if len(ds) != 1 || ds[0].Setting != "movies" || ds[0].Text != text {
					t.Errorf("%s: folder_ref_dropped = %+v", id, ds)
				}
			}
		}
		if _, err := f.h.RestoreInstance("jellyfin", entry.Archive, directory.Human("root")); err != nil {
			t.Fatal(err)
		}
		check("jellyfin")
		if _, err := f.h.RestoreInstanceAs(entry.Archive, "jellyfin-c", directory.Human("root")); err != nil {
			t.Fatal(err)
		}
		check("jellyfin-c")
	})

	t.Run("path_shared_and_other", func(t *testing.T) {
		f := mediaB(t, "data_dir", "/srv/nextcloud")
		entry, err := f.h.BackupInstance("media-b", directory.Human("root"))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.h.RestoreInstanceAs(entry.Archive, "media-c", directory.Human("root")); err != nil {
			t.Fatal(err)
		}
		for _, r := range records(t, f, "media-c") {
			byCode := checkWarningDetails(t, r)
			ps := byCode["path_shared"]
			if len(ps) != 1 || ps[0].Setting != "data_dir" || ps[0].Path != "/srv/nextcloud" || !strings.Contains(ps[0].Text, "/srv/nextcloud") {
				t.Errorf("path_shared = %+v", ps)
			}
			// No users & groups in this fixture: the new id's groups aren't
			// created, warned uncoded ("other").
			if os := byCode["other"]; len(os) == 0 || !strings.HasSuffix(os[0].Text, "was not created: users & groups is not available") {
				t.Errorf("other = %+v", os)
			}
		}
	})
}

// TestRestoreWarningsRedacted: a warning carrying a secret (a host path
// holding the instance's secret) is redacted in Warnings and in its
// detail's Text and Path alike — in memory and in <data>/ops/<id>.json.
func TestRestoreWarningsRedacted(t *testing.T) {
	f := mediaB(t, "data_dir", "")
	// The archived instance's secret (the archive's env): a restore
	// redacts the archive's secrets (Progress.Redact).
	const secret = "hunter2-media-secret"
	writeFile(t, f.h.envPath("media-b"), "GF_SECRET="+secret+"\n")
	if err := f.h.save("media-b", SettingsUpdate{Values: vals("data_dir", "/srv/"+secret)}); err != nil {
		t.Fatal(err)
	}
	entry, err := f.h.BackupInstance("media-b", directory.Human("root"))
	if err != nil {
		t.Fatal(err)
	}
	a, err := f.h.StartRestoreAs(entry.Archive, "media-c", directory.Human("root"), nil, "")
	if err != nil {
		t.Fatal(err)
	}
	waitOp(t, f.h, "media-c", a.OpID)
	for _, r := range records(t, f, "media-c") {
		ps := checkWarningDetails(t, r)["path_shared"]
		if len(ps) != 1 || ps[0].Setting != "data_dir" || !strings.HasPrefix(ps[0].Path, "/srv/") || ps[0].Path == "/srv/"+secret {
			t.Fatalf("path_shared = %+v", ps)
		}
		for _, s := range append(append([]string(nil), r.Warnings...), ps[0].Text, ps[0].Path) {
			if strings.Contains(s, secret) {
				t.Errorf("secret in the record: %q", s)
			}
		}
	}
}

// TestRestoreWarningsRolledBack: a restore over an unfinished one (state
// "restoring": rolled back from its pre-restore backup first) records
// that warning (rolled_back, reported while it runs) and its own
// (volume_emptied, its answer) — each once, details paired by text, on
// the synchronous and the asynchronous path.
func TestRestoreWarningsRolledBack(t *testing.T) {
	for _, async := range []bool{false, true} {
		f, _, _ := grafanaB(t)
		const cache = "portcullis_grafana-b-cache"
		entry, err := f.h.BackupInstance("grafana-b", directory.Human("root"))
		if err != nil {
			t.Fatal(err)
		}
		f.engine.addVolume(cache, "portcullis-grafana-b", "cache", 0, fakeFile{Name: "x", Body: "later"})
		first, err := f.h.RestoreInstance("grafana-b", entry.Archive, directory.Human("root"))
		if err != nil || first.PreRestoreBackup == "" {
			t.Fatal(first, err)
		}
		// Interrupted mid-restore: state.yaml still says restoring.
		f.h.mu.Lock()
		e := f.h.st.Instances["grafana-b"]
		e.State, e.Backup = state.InstanceRestoring, first.PreRestoreBackup
		f.h.st.Instances["grafana-b"] = e
		f.h.saveLocked()
		f.h.mu.Unlock()
		if async {
			a, err := f.h.StartRestore("grafana-b", entry.Archive, directory.Human("root"))
			if err != nil {
				t.Fatal(err)
			}
			waitOp(t, f.h, "grafana-b", a.OpID)
		} else if _, err := f.h.RestoreInstance("grafana-b", entry.Archive, directory.Human("root")); err != nil {
			t.Fatal(err)
		}
		for _, r := range records(t, f, "grafana-b") {
			if !r.OK {
				t.Fatalf("async=%v: %+v", async, r)
			}
			byCode := checkWarningDetails(t, r)
			if len(byCode["rolled_back"]) != 1 || !strings.Contains(byCode["rolled_back"][0].Text, "was rolled back from its pre-restore backup "+first.PreRestoreBackup) ||
				len(byCode["volume_emptied"]) != 1 || byCode["volume_emptied"][0].Volume != cache {
				t.Errorf("async=%v: details %+v", async, r.WarningDetails)
			}
			// Each text once.
			seen := map[string]bool{}
			for _, w := range r.Warnings {
				if seen[w] {
					t.Errorf("async=%v: %q twice", async, w)
				}
				seen[w] = true
			}
		}
	}
}

// mediaB is a created media-b whose template has a path setting key (a
// mount on its web service); value "" leaves it unset.
func mediaB(t *testing.T, key, value string) *fixture {
	t.Helper()
	m := strings.NewReplacer("grafana", "media", "Grafana", "Media", "GRAFANA", "MEDIA").Replace(v2GrafanaManifest) +
		"settings:\n  options:\n    - {key: " + key + ", label: Data, type: path, target: {service: web, mount: /data-dir}}\n"
	c := strings.NewReplacer("grafana", "media", "GRAFANA", "MEDIA").Replace(v2GrafanaCompose)
	f := newInstanceFixtureExtra(t, nil, nil, map[string][2]string{"media": {m, c}})
	simulateCompose(f, 0)
	if f.h.Template("media") == nil {
		t.Fatal("media not loaded")
	}
	if err := f.h.CreateInstance("media", "media-b", nil); err != nil {
		t.Fatal(err)
	}
	if value != "" {
		if err := f.h.save("media-b", SettingsUpdate{Values: vals(key, value)}); err != nil {
			t.Fatal(err)
		}
	}
	return f
}
