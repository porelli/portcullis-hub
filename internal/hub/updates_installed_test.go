package hub

import (
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/directory"
)

// App updates act on installed instances only (listed's rule, the Apps
// page's): a template's default instance nobody installed — or whose
// install was deleted — gets no template-revision record, isn't in the
// Updates fleet or its counts, and no batch, window or single update
// runs on it (it would pull its images, back it up and leave an update
// record that lists it on the Apps page).

func wikiManifest() string {
	r := strings.NewReplacer("Grafana", "Wiki", "users_grafana", "users_wiki", "admin_grafana", "admin_wiki", "GRAFANA_PORT", "WIKI_PORT", "default: 3300", "default: 3301")
	return "instances: multi\n" + r.Replace(grafanaManifest)
}

func wikiCompose(img string) string {
	c := strings.ReplaceAll(updCompose(img), "grafana", "wiki")
	return strings.Replace(c, "Host(`wiki.${PORTCULLIS_DOMAIN:-x}`)", "Host(`${PORTCULLIS_HOST_WIKI:-wiki.portcullis.local}`)", 1)
}

// addWiki commits the wiki template (on img) upstream.
func (f *syncFixture) addWiki(t *testing.T, img string) {
	t.Helper()
	writeFile(t, filepath.Join(f.upstream, "wiki", "manifest.yaml"), wikiManifest())
	f.commitFile(t, "wiki/compose.yml", wikiCompose(img))
}

// newWikiFixture: newUpdFixture's grafana (enabled) and a wiki template
// nobody installed, both in the git source at the start.
func newWikiFixture(t *testing.T) (*syncFixture, *Hub) {
	t.Helper()
	f := newSyncFixture(t, grafanaManifest)
	writeFile(t, filepath.Join(f.upstream, "grafana", "compose.yml"), updCompose(updOldImage))
	git(t, f.upstream, "commit", "-qam", "pin")
	f.addWiki(t, updOldImage)
	git(t, f.clone, "pull", "-q", "--ff-only")
	return f, f.start(t, false)
}

func hasRevision(h *Hub, id string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	_, ok := h.st.Revisions[id]
	return ok
}

func listedIDs(h *Hub) []string {
	var out []string
	for _, v := range h.Instances() {
		out = append(out, v.ID)
	}
	return out
}

func fleetIDs(h *Hub) []string {
	var out []string
	for _, u := range h.Updates().Instances {
		out = append(out, u.Instance)
	}
	return out
}

func TestUpdatesRecordOnlyInstalledAtStart(t *testing.T) {
	_, h := newWikiFixture(t)
	if h.Template("wiki") == nil {
		t.Fatal("wiki isn't in the catalog")
	}
	if !hasRevision(h, "grafana") {
		t.Fatal("the installed grafana has no record")
	}
	if hasRevision(h, "wiki") {
		t.Fatal("the never-installed wiki got a template-revision record")
	}
	if got := strings.Join(fleetIDs(h), ","); got != "grafana" {
		t.Fatalf("fleet %s, want grafana only", got)
	}
}

// The test server's case: "Update all" (and the window) over a source
// whose new version changes both templates updates only the installed
// one; the never-installed one gets no op record, so it stays off the
// Apps page.
func TestUpdatesBatchSkipsNeverInstalled(t *testing.T) {
	u := newUpdOp(t)
	u.f.addWiki(t, updOldImage)
	u.h.SyncSourcesAs(SyncAPI)
	// The next version changes both (the sync records before its pull).
	u.f.commitFile(t, "wiki/compose.yml", wikiCompose(updNewImage))
	u.bump(false)
	if hasRevision(u.h, "wiki") {
		t.Fatal("the sync recorded the never-installed wiki")
	}
	l := u.h.Updates()
	if got := strings.Join(fleetIDs(u.h), ","); got != "grafana" {
		t.Fatalf("fleet %s, want grafana only", got)
	}
	if l.Counts[UpdateAvailable] != 1 || l.Counts[UpdateCurrent] != 0 {
		t.Fatalf("counts %+v", l.Counts)
	}
	if _, err := u.h.UpdateViewOf("wiki"); errStatus(err) != 404 {
		t.Fatalf("wiki's view: %v", err)
	}
	a, err := u.h.StartUpdateBatch("major", updAdmin)
	if err != nil {
		t.Fatal(err)
	}
	rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
	if !rec.OK || rec.Result["updated"] != "grafana" || rec.Result["skipped"] != "" {
		t.Fatalf("batch %+v", rec)
	}
	for _, s := range rec.Steps {
		if strings.Contains(s.Key, "wiki") {
			t.Fatalf("the batch planned wiki: %+v", rec.Steps)
		}
	}
	if r := u.h.LastOp("wiki"); r != nil {
		t.Fatalf("wiki got a record: %+v", r)
	}
	if got := strings.Join(listedIDs(u.h), ","); got != "grafana" {
		t.Fatalf("Apps page %s, want grafana only", got)
	}
}

func TestUpdatesWindowSkipsNeverInstalled(t *testing.T) {
	u := newUpdOp(t)
	u.f.addWiki(t, updOldImage)
	u.h.SyncSourcesAs(SyncAPI)
	u.f.commitFile(t, "wiki/compose.yml", wikiCompose(updNewImage))
	u.bump(false)
	now := time.Date(2026, 12, 10, 3, 30, 0, 0, time.Local)
	u.h.srvT.now = func() time.Time { return now }
	a := u.h.autoUpdatesTick(now)
	if a == nil {
		t.Fatal("the window didn't run")
	}
	rec := waitOp(t, u.h, opKeyUpdates, a.OpID)
	if !rec.OK || rec.Result["updated"] != "grafana" || len(rec.Steps) != 1 {
		t.Fatalf("batch %+v", rec)
	}
	if r := u.h.LastOp("wiki"); r != nil {
		t.Fatalf("wiki got a record: %+v", r)
	}
}

// A single update (the API, the AI tool) of a never-installed instance is
// unknown (404): nothing pulled, backed up or recorded. Its mode and pause
// are unknown too.
func TestUpdateRefusesNeverInstalled(t *testing.T) {
	_, h := newWikiFixture(t)
	for name, err := range map[string]error{
		"preview": func() error { _, err := h.UpdatePreviewOf("wiki"); return err }(),
		"check":   h.CheckUpdate("wiki", UpdateRequest{PlanHash: "x"}),
		"start":   func() error { _, err := h.StartUpdate("wiki", UpdateRequest{PlanHash: "x"}, updAdmin); return err }(),
		"mode":    h.SetUpdateMode("wiki", "manual", updAdmin),
		"resume":  h.ResumeUpdates("wiki", updAdmin),
	} {
		if errStatus(err) != 404 {
			t.Errorf("%s: %v, want 404", name, err)
		}
	}
	if r := h.LastOp("wiki"); r != nil {
		t.Fatalf("wiki got a record: %+v", r)
	}
	h.mu.RLock()
	_, mode := h.st.UpdateModes["wiki"]
	h.mu.RUnlock()
	if mode || hasRevision(h, "wiki") {
		t.Fatal("state changed for wiki")
	}
	if got := strings.Join(listedIDs(h), ","); got != "grafana" {
		t.Fatalf("Apps page %s", got)
	}
}

// Becoming installed records the revision then (not only at the next
// sync or start).
func TestUpdatesRecordWhenInstalled(t *testing.T) {
	f, h := newWikiFixture(t)
	if _, err := h.EnableAs("wiki", directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	h.mu.RLock()
	rec, ok := h.st.Revisions["wiki"]
	h.mu.RUnlock()
	if !ok || rec.Commit != git(t, f.clone, "rev-parse", "HEAD") || rec.Template != "wiki" || rec.Images["web"] != updOldImage {
		t.Fatalf("record %v %+v", ok, rec)
	}
	if got := strings.Join(fleetIDs(h), ","); got != "grafana,wiki" {
		t.Fatalf("fleet %s", got)
	}
	// A created instance too.
	if _, err := h.CreateInstanceAs(CreateRequest{Template: "wiki", ID: "wiki-b", Label: "B"}, directory.Human("root")); err != nil {
		t.Fatal(err)
	}
	if !hasRevision(h, "wiki-b") {
		t.Fatal("the created wiki-b has no record")
	}
}

// A deleted default instance (its finished delete record) is no longer
// installed: no record comes back at a start or a sync, so an update
// can't put it back on the Apps page.
func TestUpdatesDeletedDefaultIsNotRecordedAgain(t *testing.T) {
	_, h := newWikiFixture(t)
	// The drift adopt's synchronous enable records it too.
	if err := h.Enable("wiki"); err != nil {
		t.Fatal(err)
	}
	if !hasRevision(h, "wiki") {
		t.Fatal("enabled, not recorded")
	}
	// What a delete leaves (delete.go): no enable, state entry or
	// app-update record, a finished delete record.
	h.mu.Lock()
	h.st.SetEnabled("wiki", false)
	delete(h.st.Revisions, "wiki")
	h.rebuildLocked()
	h.mu.Unlock()
	h.recordOp("wiki", OpRecord{Op: OpDelete, OK: true, At: time.Now().UTC()})
	h.recordRevisions()
	h.SyncSourcesAs(SyncAPI)
	if hasRevision(h, "wiki") {
		t.Fatal("the deleted wiki was recorded again")
	}
	if got := strings.Join(fleetIDs(h), ","); got != "grafana" {
		t.Fatalf("fleet %s", got)
	}
}

// Database upgrades: a never-installed default instance has no upgrade
// (preview 404) and isn't in the Updates page's databases or the batch,
// even with a stale data-version record.
func TestDBUpgradeIgnoresNeverInstalled(t *testing.T) {
	f := vikFixture(t, 18, "[17, 18]", "[17]")
	setDataVersion(f.h, "vik", 17, pg17Img, "/var/lib/postgresql/data")
	if _, err := f.h.DBUpgradePreview("vik"); errStatus(err) != 404 {
		t.Fatalf("preview: %v", err)
	}
	if err := f.h.CheckDBUpgrade("vik", DBUpgradeRequest{}); errStatus(err) != 404 {
		t.Fatalf("check: %v", err)
	}
	if d := f.h.Updates().Databases; len(d) != 0 {
		t.Fatalf("databases %+v", d)
	}
	if p := f.h.DBUpgradeBatchPreview(); len(p.Items) != 0 || p.PlanHash != "" {
		t.Fatalf("batch %+v", p)
	}
	markInstalled(f.h, "vik")
	if p := f.h.DBUpgradeBatchPreview(); len(p.Items) != 1 || p.Items[0].Instance != "vik" {
		t.Fatalf("installed: batch %+v", p)
	}
}
