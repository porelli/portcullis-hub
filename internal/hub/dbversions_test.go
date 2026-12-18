package hub

import (
	"github.com/portcullis/hub/internal/templates"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/state"
)

// Data versions (contract §13.19): the pin, the held gate, the record
// after an up, the probe, the source sync's kept versions and reverts.

func vikFixture(t *testing.T, major int, runsWith, upgradeFrom string) *fixture {
	t.Helper()
	return newFixtureExtra(t, map[string]map[string]string{"vik": vikFiles(major, runsWith, upgradeFrom)}, nil)
}

func renderVik(t *testing.T, f *fixture) (string, error) {
	t.Helper()
	f.h.mu.RLock()
	defer f.h.mu.RUnlock()
	v := f.h.findLocked("vik")
	if v == nil {
		t.Fatal("vik has no view")
	}
	return f.h.renderOverrideLocked(v, f.h.st.Settings["vik"])
}

// pg17Patched is the catalogue's newer PostgreSQL 17 patch release the
// pin tests install (a Dependabot digest bump of engines.compose.yml).
const pg17Patched = "postgres:17.13-alpine@sha256:" + "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

// Pending (17 ∈ runs_with): the server and its client run the old major —
// its newest patch release from the catalogue, in the recorded image's
// flavour (security updates continue while the upgrade waits) — on the old
// mount target, with the old PGDATA.
func TestDBPinRendered(t *testing.T) {
	f := vikFixture(t, 18, "[17, 18]", "[17]")
	t.Cleanup(dbupgrade.SetEngineImageForTest("postgres", templates.PG(17), pg17Patched))
	setDataVersion(f.h, "vik", 17, pg17Img, "/var/lib/postgresql/data")
	out, err := renderVik(t, f)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out, pg17Img) || strings.Contains(out, "postgres:18") {
		t.Fatalf("pinned to the recorded image or to another major:\n%s", out)
	}
	for _, want := range []string{
		"  vik-db:\n    image: \"" + pg17Patched + "\"\n    volumes: !override\n      - \"vik-db-data:/var/lib/postgresql/data\"\n",
		"PGDATA: \"/var/lib/postgresql/data\"",
		"  vik-init:\n    image: \"" + pg17Patched + "\"\n",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("override lacks %q:\n%s", want, out)
		}
	}
	// Current data: no pin at all.
	setDataVersion(f.h, "vik", 18, pg18Img, "/var/lib/postgresql")
	out, _ = renderVik(t, f)
	if strings.Contains(out, "image:") || strings.Contains(out, "!override") || strings.Contains(out, "PGDATA") {
		t.Fatalf("pinned although current:\n%s", out)
	}
}

// The same layout (an 18 → 19 hop one day, or a template that kept its
// mount): only the image, no volumes override.
func TestDBPinSameLayout(t *testing.T) {
	f := vikFixture(t, 18, "[17, 18]", "[17]")
	t.Cleanup(dbupgrade.SetEngineImageForTest("postgres", templates.PG(17), pg17Patched))
	setDataVersion(f.h, "vik", 17, pg17Img, "/var/lib/postgresql")
	out, err := renderVik(t, f)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "image: \""+pg17Patched+"\"") || strings.Contains(out, "!override") {
		t.Fatalf("override:\n%s", out)
	}
}

// Kubernetes and workers are never pinned (P1-R5).
func TestDBPinOnlyLocal(t *testing.T) {
	f := vikFixture(t, 18, "[17, 18]", "[17]")
	setDataVersion(f.h, "vik", 17, pg17Img, "/var/lib/postgresql/data")
	f.h.mu.Lock()
	e := f.h.st.Instances["vik"]
	e.ID, e.Template, e.Server = "vik", "vik", "w1"
	f.h.st.Instances["vik"] = e
	f.h.noteInstanceServer("vik", "w1")
	f.h.mu.Unlock()
	f.h.mu.RLock()
	pins := f.h.dbPinsLocked(f.h.findLocked("vik"))
	why := f.h.dbHeldReasonLocked(f.h.findLocked("vik"))
	f.h.mu.RUnlock()
	if pins != nil || !strings.Contains(why, "upgrade the database first") {
		t.Fatalf("pins %v, held %q", pins, why)
	}
}

func prepareErr(t *testing.T, f *fixture) error {
	t.Helper()
	_, err := f.h.prepareUp(f.h.Template("vik"))
	return err
}

// Old ∉ runs_with and nothing kept: every up is refused (409).
func TestDBHeldRefusesUp(t *testing.T) {
	f := vikFixture(t, 18, "", "[17]")
	setDataVersion(f.h, "vik", 17, pg17Img, "/var/lib/postgresql/data")
	err := prepareErr(t, f)
	if errStatus(err) != 409 || !strings.Contains(err.Error(), "upgrade the database first") || !strings.Contains(err.Error(), "no longer runs on PostgreSQL 17") {
		t.Fatalf("err = %v", err)
	}
	if err := f.h.Enable("vik"); errStatus(err) != 409 {
		t.Fatalf("enable: %v", err)
	}
	// Pending without a recorded image: held too (nothing to pin).
	f2 := vikFixture(t, 18, "[17, 18]", "[17]")
	setDataVersion(f2.h, "vik", 17, "", "")
	if err := prepareErr(t, f2); errStatus(err) != 409 || !strings.Contains(err.Error(), "image isn't known") {
		t.Fatalf("err = %v", err)
	}
}

func TestDBNewerDataHeld(t *testing.T) {
	f := vikFixture(t, 18, "", "[17]")
	setDataVersion(f.h, "vik", 19, "", "")
	if err := prepareErr(t, f); errStatus(err) != 409 || !strings.Contains(err.Error(), "never lowered") {
		t.Fatalf("err = %v", err)
	}
	f.h.mu.Lock()
	f.h.st.DataVersions["vik"]["vik-db"] = state.DataVersion{Engine: "postgres", Major: templates.PG(18)}
	f.h.st.DBUpgradeFailed["vik"] = "the rollback of the database upgrade failed: restore backup vik/x.tar"
	f.h.mu.Unlock()
	if err := prepareErr(t, f); errStatus(err) != 409 || !strings.Contains(err.Error(), "restore backup") {
		t.Fatalf("failed rollback: %v", err)
	}
}

// A fresh volume: the template's major and image recorded at the first
// successful up.
func TestDBRecordAfterUp(t *testing.T) {
	f := vikFixture(t, 18, "", "[17]")
	if err := f.h.Enable("vik"); err != nil {
		t.Fatal(err)
	}
	f.h.mu.RLock()
	v, ok := f.h.st.DataVersions["vik"]["vik-db"]
	f.h.mu.RUnlock()
	if !ok || v.Major != templates.PG(18) || v.Image != pg18Img || v.DataPath != "/var/lib/postgresql" || v.Source != state.DataStart {
		t.Fatalf("recorded %+v %v", v, ok)
	}
}

// The data's own PG_VERSION wins over the record.
func TestDBProbeCorrectsRecord(t *testing.T) {
	f := vikFixture(t, 18, "[17, 18]", "[17]")
	f.engine.addVolume(vikVol, "portcullis-vik", "vik-db-data", 70, fakeFile{Name: "PG_VERSION", Mode: 0600, UID: 70, GID: 70, Body: "17\n"})
	setDataVersion(f.h, "vik", 18, pg18Img, "/var/lib/postgresql")
	err := prepareErr(t, f)
	f.h.mu.RLock()
	v := f.h.st.DataVersions["vik"]["vik-db"]
	f.h.mu.RUnlock()
	if v.Major != templates.PG(17) || v.Source != state.DataProbe || v.DataPath != "/var/lib/postgresql/data" || v.Image != "" {
		t.Fatalf("after the probe %+v", v)
	}
	// 17 with no known image: held, not started on 18.
	if errStatus(err) != 409 {
		t.Fatalf("err = %v", err)
	}
	// A versioned 18 cluster: recorded 18.
	f.engine.setVolumeFile(vikVol, "PG_VERSION", "\x00", 70)
	f.engine.setVolumeFile(vikVol, "18/docker/PG_VERSION", "18\n", 70)
	if err := prepareErr(t, f); err != nil {
		t.Fatal(err)
	}
	f.h.mu.RLock()
	v = f.h.st.DataVersions["vik"]["vik-db"]
	f.h.mu.RUnlock()
	if v.Major != templates.PG(18) || v.DataPath != "/var/lib/postgresql" {
		t.Fatalf("%+v", v)
	}
	// A stopped upgrade's journal refuses the up.
	f.engine.setVolumeFile(vikVol, dbupgrade.JournalPath, "from=17\nto=18\nstep=linked\n", 70)
	if err := prepareErr(t, f); errStatus(err) != 409 || !strings.Contains(err.Error(), "stopped part-way (step linked)") {
		t.Fatalf("journal: %v", err)
	}
}

// A setup choice that leaves the database service off skips it.
func TestDBInactiveProfileSkipped(t *testing.T) {
	files := vikFiles(18, "", "[17]")
	files["compose.yml"] = strings.Replace(files["compose.yml"], "  vik-db:\n    image: "+pg18Img+"\n", "  vik-db:\n    image: "+pg18Img+"\n    profiles: [db-postgres]\n", 1)
	files["compose.yml"] = strings.Replace(files["compose.yml"], "  web:\n    image: nginx\n", "  web:\n    image: nginx\n    environment:\n      DB: ${DATABASE:-sqlite}\n", 1)
	files["manifest.yaml"] = strings.Replace(files["manifest.yaml"], "databases:\n", `settings:
  options:
    - key: database
      label: Database
      type: enum
      scope: instance
      options:
        - {value: sqlite, label: SQLite}
        - {value: postgres, label: PostgreSQL}
      default: sqlite
      setup: true
      fixed_after_start: true
      profiles:
        sqlite: []
        postgres: [db-postgres]
databases:
`, 1)
	f := newFixtureExtra(t, map[string]map[string]string{"vik": files}, nil)
	if f.h.Template("vik") == nil {
		t.Fatal("vik doesn't load")
	}
	setDataVersion(f.h, "vik", 16, "", "")
	f.h.mu.RLock()
	n := len(f.h.dbDeclsLocked(f.h.findLocked("vik")))
	f.h.mu.RUnlock()
	if n != 0 {
		t.Fatalf("%d active declarations, the profile is off", n)
	}
	if err := prepareErr(t, f); err != nil {
		t.Fatal(err)
	}
}

// ── source sync ────────────────────────────────────────────

type dbSync struct {
	*syncFixture
	t *testing.T
}

func newDBSync(t *testing.T) *dbSync {
	t.Helper()
	f := newSyncFixture(t, grafanaManifest)
	writeTpl(t, filepath.Join(f.upstream, "vik"), vikFiles(17, "", ""))
	git(t, f.upstream, "add", ".")
	git(t, f.upstream, "commit", "-qm", "vik 17")
	git(t, f.clone, "pull", "-q", "--ff-only")
	st, err := state.Load(filepath.Join(f.data, "state.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	st.SetEnabled("vik", true)
	if err := st.Save(filepath.Join(f.data, "state.yaml")); err != nil {
		t.Fatal(err)
	}
	f.engine.addVolume(vikVol, "portcullis-vik", "vik-db-data", 70, fakeFile{Name: "PG_VERSION", Mode: 0600, UID: 70, GID: 70, Body: "17\n"})
	return &dbSync{syncFixture: f, t: t}
}

func (d *dbSync) bump(runsWith, upgradeFrom string) string {
	writeTpl(d.t, filepath.Join(d.upstream, "vik"), vikFiles(18, runsWith, upgradeFrom))
	git(d.t, d.upstream, "commit", "-qam", "vik 18")
	return git(d.t, d.upstream, "rev-parse", "HEAD")
}

func vikMajor(h *Hub) int {
	t := h.Template("vik")
	if t == nil || len(t.Manifest.Databases) == 0 {
		return 0
	}
	return t.Manifest.Databases[0].Major.N
}

// 17 ∉ the new runs_with: vik keeps its previous template version (the
// source moves on), and its upgrade's target is the new one.
func TestDBSyncKeepsPreviousVersion(t *testing.T) {
	d := newDBSync(t)
	h := d.start(t, false)
	before := git(t, d.clone, "rev-parse", "HEAD")
	after := d.bump("", "[17]")
	st := h.SyncSourcesAs(SyncAPI)
	if git(t, d.clone, "rev-parse", "HEAD") != after || !st.Sources[0].Updated || len(st.Sources[0].KeptFor) != 1 {
		t.Fatalf("status %+v", st.Sources[0])
	}
	h.mu.RLock()
	k, kept := h.st.KeptTemplates["vik"]
	rec := h.st.DataVersions["vik"]["vik-db"]
	h.mu.RUnlock()
	if !kept || k.Commit != before || k.Template != "vik" || !strings.Contains(k.Reason, "no longer runs on PostgreSQL 17") {
		t.Fatalf("kept %+v %v", k, kept)
	}
	if rec.Major != templates.PG(17) || rec.Image != pg17Img || rec.Source != state.DataTemplate {
		t.Fatalf("record %+v", rec)
	}
	if vikMajor(h) != 17 {
		t.Fatalf("vik's view runs %d, want its kept 17", vikMajor(h))
	}
	if c, _ := h.CatalogTemplate("vik"); c.Manifest.Databases[0].Major != templates.PG(18) {
		t.Fatal("the catalog didn't move on")
	}
	if !strings.Contains(string(mustRead(t, filepath.Join(d.data, "kept", "vik", "vik", "compose.yml"))), pg17Img) {
		t.Fatal("the snapshot isn't the previous version")
	}
	// The kept version starts (no pin, no hold); the view's target is 18.
	if _, err := h.prepareUp(h.Template("vik")); err != nil {
		t.Fatal(err)
	}
	dbs := h.InstanceDatabases("vik")
	if len(dbs) != 1 || dbs[0].TargetMajor != templates.PG(18) || dbs[0].DataMajor == nil || *dbs[0].DataMajor != templates.PG(17) || dbs[0].Status != dbupgrade.StatusKeep || !dbs[0].Upgradable || !strings.Contains(dbs[0].Reason, "previous template version") {
		t.Fatalf("databases %+v", dbs)
	}
	// It survives a restart.
	h2 := d.start(t, false)
	if vikMajor(h2) != 17 {
		t.Fatal("the kept version is gone after a restart")
	}
}

// 17 ∈ the new runs_with: no database keep, the source moves on; the
// instance is held on its recorded version (app updates, §11.12) and its
// update may run: once it moved, the pin keeps the old server.
func TestDBSyncPendingKeepsSource(t *testing.T) {
	d := newDBSync(t)
	h := d.start(t, false)
	d.bump("[17, 18]", "[17]")
	st := h.SyncSourcesAs(SyncAPI)
	if !st.Sources[0].Updated || len(st.Sources[0].KeptFor) != 0 || !slices.Contains(st.Sources[0].HeldFor, "vik") {
		t.Fatalf("status %+v", st.Sources[0])
	}
	if vikMajor(h) != 17 {
		t.Fatal("not held on its recorded version")
	}
	u, err := h.UpdatePreviewOf("vik")
	if err != nil {
		t.Fatal(err)
	}
	if u.Status != UpdateAvailable || len(u.Refusals) != 0 || len(u.Databases) != 1 || u.Databases[0].From != "17" || u.Databases[0].To != "18" {
		t.Fatalf("preview %+v", u)
	}
	for _, c := range u.Changes {
		if c.Service == "vik-db" && c.Change != ChangeDatabase {
			t.Fatalf("the database's major counts as the app's: %+v", c)
		}
	}
	// What the update's switch does: the pin keeps the old server.
	h.mu.Lock()
	h.dropKeptLocked("vik")
	h.rebuildLocked()
	h.mu.Unlock()
	if vikMajor(h) != 18 {
		t.Fatal("not on the new version")
	}
	h.mu.RLock()
	out, err := h.renderOverrideLocked(h.findLocked("vik"), h.st.Settings["vik"])
	h.mu.RUnlock()
	if want, _ := dbupgrade.PatchPin("postgres", templates.PG(17), pg17Img); err != nil || !strings.Contains(out, "image: \""+want+"\"") {
		t.Fatalf("no pin (%v):\n%s", err, out)
	}
}

// No catalogue image of the data's major in the recorded flavour: the pin
// keeps the recorded image (never another major or flavour) and the doctor
// says its security updates stopped; with one, no such finding.
func TestDBPinWithoutPatches(t *testing.T) {
	f := vikFixture(t, 18, "[17, 18]", "[17]")
	bookworm := "postgres:17.6-bookworm@sha256:" + strings.Repeat("e", 64)
	markInstalled(f.h, "vik")
	setDataVersion(f.h, "vik", 17, bookworm, "/var/lib/postgresql/data")
	out, err := renderVik(t, f)
	if err != nil || !strings.Contains(out, "image: \""+bookworm+"\"") {
		t.Fatalf("pin (%v):\n%s", err, out)
	}
	stopped := func() []doctor.DatabaseIn {
		f.h.mu.RLock()
		defer f.h.mu.RUnlock()
		var out []doctor.DatabaseIn
		for _, d := range f.h.doctorDatabasesLocked() {
			if d.PatchesStopped {
				out = append(out, d)
			}
		}
		return out
	}
	if s := stopped(); len(s) != 1 || s[0].Instance != "vik" || s[0].Service != "vik-db" {
		t.Fatalf("patches stopped: %+v", s)
	}
	setDataVersion(f.h, "vik", 17, pg17Img, "/var/lib/postgresql/data")
	if s := stopped(); len(s) != 0 {
		t.Fatalf("patched, yet: %+v", s)
	}
}

// No path from 17 (not in upgrade_from): the whole source keeps its
// previous commit, with the database's reason.
func TestDBSyncNoPathRevertsSource(t *testing.T) {
	d := newDBSync(t)
	h := d.start(t, false)
	before := git(t, d.clone, "rev-parse", "HEAD")
	d.bump("", "")
	st := h.SyncSourcesAs(SyncAPI)
	r := st.Sources[0]
	if git(t, d.clone, "rev-parse", "HEAD") != before || !r.RolledBack || !strings.Contains(r.Error, "can't upgrade the database of vik") || !strings.Contains(r.Error, "from PostgreSQL 17") {
		t.Fatalf("status %+v", r)
	}
	if vikMajor(h) != 17 {
		t.Fatal("not reverted")
	}
	if _, err := os.Stat(filepath.Join(d.data, "kept", "vik")); err == nil {
		t.Fatal("a kept snapshot for a reverted source")
	}
}

// The archive extraction refuses what a template may not have.
func TestKeptArchiveRefusesOutside(t *testing.T) {
	d := newDBSync(t)
	writeFile(t, filepath.Join(d.upstream, "other", "x"), "x")
	git(t, d.upstream, "add", ".")
	git(t, d.upstream, "commit", "-qm", "x")
	arch := filepath.Join(t.TempDir(), "a.tar")
	git(t, d.upstream, "archive", "--format=tar", "-o", arch, "HEAD")
	if err := extractTemplateArchive(arch, filepath.Join(t.TempDir(), "d"), "vik"); err == nil || !strings.Contains(err.Error(), "outside vik/") {
		t.Fatalf("err = %v", err)
	}
	if err := os.Symlink("/etc/passwd", filepath.Join(d.upstream, "vik", "link")); err != nil {
		t.Fatal(err)
	}
	git(t, d.upstream, "add", ".")
	git(t, d.upstream, "commit", "-qm", "link")
	git(t, d.upstream, "archive", "--format=tar", "-o", arch, "HEAD", "--", "vik")
	if err := extractTemplateArchive(arch, filepath.Join(t.TempDir(), "d"), "vik"); err == nil || !strings.Contains(err.Error(), "not a file or directory") {
		t.Fatalf("symlink: %v", err)
	}
}

// A version that adds the databases: block and moves the major at once
// (the first install of plan 1's templates): the previous compose's image
// gives the data's major and image, so the instance is pending, pinned —
// never held for want of a record.
func TestDBSyncBlockAndBumpTogether(t *testing.T) {
	d := newDBSync(t)
	// The previous version declares nothing.
	m17 := vikManifest(17, "", "")
	writeTpl(t, filepath.Join(d.upstream, "vik"), map[string]string{"manifest.yaml": m17[:strings.Index(m17, "databases:")], "compose.yml": vikCompose(17)})
	git(t, d.upstream, "commit", "-qam", "no block")
	git(t, d.clone, "pull", "-q", "--ff-only")
	h := d.start(t, false)
	d.bump("[17, 18]", "[17]")
	h.SyncSourcesAs(SyncAPI)
	h.mu.RLock()
	rec := h.st.DataVersions["vik"]["vik-db"]
	why := h.dbHeldReasonLocked(h.findLocked("vik"))
	h.mu.RUnlock()
	if rec.Major != templates.PG(17) || rec.Image != pg17Img || rec.DataPath != "/var/lib/postgresql/data" || rec.Source != state.DataTemplate || why != "" {
		t.Fatalf("record %+v, held %q", rec, why)
	}
}

// The Updates list names a pending database major (vik-db 17 → 18), so
// the Updates page shows it although the app has no template update; a
// current database is not listed.
func TestUpdatesListsPendingDatabase(t *testing.T) {
	f := vikFixture(t, 18, "[17, 18]", "[17]")
	markInstalled(f.h, "vik")
	setDataVersion(f.h, "vik", 17, pg17Img, "/var/lib/postgresql/data")
	got := f.h.Updates().Databases
	if len(got) != 1 {
		t.Fatalf("databases = %+v", got)
	}
	want := DatabaseUpgradeView{Instance: "vik", Service: "vik-db", Engine: got[0].Engine, From: "17", To: "18", State: "pending", Reason: got[0].Reason}
	if got[0] != want || got[0].Engine == "" {
		t.Fatalf("database = %+v, want %+v", got[0], want)
	}
	setDataVersion(f.h, "vik", 18, pg18Img, "/var/lib/postgresql")
	if got := f.h.Updates().Databases; got == nil || len(got) != 0 {
		t.Fatalf("current database listed: %#v", got)
	}
}
