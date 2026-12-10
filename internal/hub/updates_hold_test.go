package hub

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/state"
)

// Held app updates (updates_hold.go, contract §11.12): the record at the
// start and before a pull, the hold of a changed template, the record
// following an unchanged one, the release on a revert, a removed
// template, the mail provider's exception, the gate of a failed hold.

const updOldImage = "docker.io/library/alpine:3.23.4@sha256:1111111111111111111111111111111111111111111111111111111111111111"
const updNewImage = "docker.io/library/alpine:3.24.3@sha256:2222222222222222222222222222222222222222222222222222222222222222"

func updCompose(img string) string {
	return strings.Replace(grafanaCompose, "image: grafana", "image: "+img, 1)
}

// newUpdFixture: grafana on updOldImage in a git source, enabled.
func newUpdFixture(t *testing.T) (*syncFixture, *Hub) {
	t.Helper()
	f := newSyncFixture(t, grafanaManifest)
	writeFile(t, filepath.Join(f.upstream, "grafana", "compose.yml"), updCompose(updOldImage))
	git(t, f.upstream, "commit", "-qam", "pin")
	git(t, f.clone, "pull", "-q", "--ff-only")
	h := f.start(t, false)
	return f, h
}

func (f *syncFixture) commitFile(t *testing.T, rel, content string) string {
	t.Helper()
	writeFile(t, filepath.Join(f.upstream, rel), content)
	git(t, f.upstream, "add", "-A")
	git(t, f.upstream, "commit", "-qm", "change "+rel)
	return git(t, f.upstream, "rev-parse", "HEAD")
}

func viewImage(t *testing.T, h *Hub, id string) string {
	t.Helper()
	v := h.Template(id)
	if v == nil {
		t.Fatalf("%s has no view", id)
	}
	return string(v.ReadCompose())
}

func TestUpdatesRecordAtStart(t *testing.T) {
	f, h := newUpdFixture(t)
	head := git(t, f.clone, "rev-parse", "HEAD")
	h.mu.RLock()
	rec, ok := h.st.Revisions["grafana"]
	h.mu.RUnlock()
	if !ok {
		t.Fatal("no record at the start")
	}
	if rec.Commit != head || rec.Source != "local" || rec.Template != "grafana" || rec.Images["web"] != updOldImage {
		t.Fatalf("record %+v (head %s)", rec, head)
	}
	if want := git(t, f.clone, "rev-parse", head+":grafana"); rec.Tree != want {
		t.Fatalf("tree %s, want %s", rec.Tree, want)
	}
	// Persisted.
	st, err := state.Load(filepath.Join(f.data, "state.yaml"))
	if err != nil || st.Revisions["grafana"].Commit != head {
		t.Fatalf("state.yaml: %v %+v", err, st.Revisions)
	}
}

func TestUpdatesSyncHoldsAChangedTemplate(t *testing.T) {
	f, h := newUpdFixture(t)
	old := git(t, f.clone, "rev-parse", "HEAD")
	f.commitFile(t, "grafana/compose.yml", updCompose(updNewImage))
	st := h.SyncSourcesAs(SyncAPI)
	if len(st.Sources) != 1 || !st.Sources[0].Updated || strings.Join(st.Sources[0].HeldFor, ",") != "grafana" {
		t.Fatalf("sync %+v", st.Sources)
	}
	h.mu.RLock()
	k, kept := h.st.KeptTemplates["grafana"]
	rec := h.st.Revisions["grafana"]
	h.mu.RUnlock()
	if !kept || k.Kind != state.KeptUpdate || k.Commit != old || rec.Commit != old {
		t.Fatalf("kept %v %+v, record %+v", kept, k, rec)
	}
	// What a restart would run: the recorded pin.
	if c := viewImage(t, h, "grafana"); !strings.Contains(c, updOldImage) {
		t.Fatalf("the view moved: %s", c)
	}
	u, err := h.UpdateViewOf("grafana")
	if err != nil {
		t.Fatal(err)
	}
	if u.Status != UpdateAvailable || u.Kind != "minor" || !u.Automatic || len(u.Changes) != 1 || u.Changes[0].From != updOldImage || u.Changes[0].To != updNewImage {
		t.Fatalf("view %+v", u)
	}
	if u.Target == nil || u.Target.Commit != git(t, f.clone, "rev-parse", "HEAD") {
		t.Fatalf("target %+v", u.Target)
	}
	// A second sync with nothing new keeps it as it is.
	h.SyncSourcesAs(SyncAPI)
	if c := viewImage(t, h, "grafana"); !strings.Contains(c, updOldImage) {
		t.Fatal("a second sync moved it")
	}
}

func TestUpdatesSyncUnchangedTreeMovesTheRecord(t *testing.T) {
	f, h := newUpdFixture(t)
	head := f.commitFile(t, "README.md", "elsewhere\n")
	h.SyncSourcesAs(SyncAPI)
	h.mu.RLock()
	_, kept := h.st.KeptTemplates["grafana"]
	rec := h.st.Revisions["grafana"]
	h.mu.RUnlock()
	if kept || rec.Commit != head {
		t.Fatalf("kept %v, record %+v (head %s)", kept, rec, head)
	}
}

func TestUpdatesRevertReleasesTheHold(t *testing.T) {
	f, h := newUpdFixture(t)
	f.commitFile(t, "grafana/compose.yml", updCompose(updNewImage))
	h.SyncSourcesAs(SyncAPI)
	head := f.commitFile(t, "grafana/compose.yml", updCompose(updOldImage))
	h.SyncSourcesAs(SyncAPI)
	h.mu.RLock()
	_, kept := h.st.KeptTemplates["grafana"]
	rec := h.st.Revisions["grafana"]
	h.mu.RUnlock()
	if kept || rec.Commit != head {
		t.Fatalf("still held %v, record %+v", kept, rec)
	}
	if _, err := os.Stat(h.keptDir("grafana")); !os.IsNotExist(err) {
		t.Fatalf("snapshot left: %v", err)
	}
	if u, _ := h.UpdateViewOf("grafana"); u.Status != UpdateCurrent {
		t.Fatalf("status %s", u.Status)
	}
}

func TestUpdatesRemovedTemplateKeepsADisabledInstance(t *testing.T) {
	f, h := newUpdFixture(t)
	h.mu.Lock()
	h.st.SetEnabled("grafana", false)
	h.saveLocked()
	h.mu.Unlock()
	git(t, f.upstream, "rm", "-rq", "grafana")
	writeFile(t, filepath.Join(f.upstream, "README.md"), "x\n")
	git(t, f.upstream, "add", "-A")
	git(t, f.upstream, "commit", "-qm", "drop grafana")
	h.SyncSourcesAs(SyncAPI)
	h.mu.RLock()
	k, kept := h.st.KeptTemplates["grafana"]
	h.mu.RUnlock()
	if !kept || k.Kind != state.KeptUpdate || !strings.Contains(k.Reason, "no longer has this template") {
		t.Fatalf("kept %v %+v", kept, k)
	}
	if h.Template("grafana") == nil {
		t.Fatal("the instance lost its view")
	}
}

func TestUpdatesMailProviderIsNotHeld(t *testing.T) {
	f, h := newUpdFixture(t)
	h.mu.Lock()
	h.st.Mail.Provider = &state.MailProvider{Instance: "grafana", Source: "local"}
	h.mu.Unlock()
	head := f.commitFile(t, "grafana/compose.yml", updCompose(updNewImage))
	h.SyncSourcesAs(SyncAPI)
	h.mu.RLock()
	_, kept := h.st.KeptTemplates["grafana"]
	rec := h.st.Revisions["grafana"]
	h.mu.RUnlock()
	if kept || rec.Commit != head || rec.Tree != git(t, f.clone, "rev-parse", head+":grafana") {
		t.Fatalf("kept %v, record %+v", kept, rec)
	}
	if u, _ := h.UpdateViewOf("grafana"); u.Status != UpdateMail {
		t.Fatalf("status %s", u.Status)
	}
}

func TestUpdatesDatabaseKeptIsLeftToTheDatabaseFlow(t *testing.T) {
	f, h := newUpdFixture(t)
	h.mu.Lock()
	h.st.KeptTemplates["grafana"] = state.KeptTemplate{Template: "grafana", Source: "local", Commit: h.st.Revisions["grafana"].Commit, Kind: state.KeptDatabase, Reason: "db", Since: time.Now()}
	h.mu.Unlock()
	f.commitFile(t, "grafana/compose.yml", updCompose(updNewImage))
	h.holdAfterSync(nil)
	h.mu.RLock()
	k := h.st.KeptTemplates["grafana"]
	h.mu.RUnlock()
	if k.Kind != state.KeptDatabase {
		t.Fatalf("kept %+v", k)
	}
}

func TestUpdatesFailedHoldRefusesUps(t *testing.T) {
	_, h := newUpdFixture(t)
	h.holdFailed.Store("grafana", "disk full")
	err := h.RestartApp("grafana")
	if err == nil || errStatus(err) != 409 || !strings.Contains(err.Error(), "couldn't be kept") {
		t.Fatalf("restart: %v", err)
	}
	h.holdFailed.Delete("grafana")
}

func TestUpdatesPathSourcesAreNotRecorded(t *testing.T) {
	f := newFixture(t)
	f.h.recordRevisions()
	f.h.mu.RLock()
	n := len(f.h.st.Revisions)
	f.h.mu.RUnlock()
	if n != 0 {
		t.Fatalf("%d records for a path source", n)
	}
}

func TestUpdatesRecordBeforeThePull(t *testing.T) {
	f := newSyncFixture(t, grafanaManifest)
	writeFile(t, filepath.Join(f.upstream, "grafana", "compose.yml"), updCompose(updOldImage))
	git(t, f.upstream, "commit", "-qam", "pin")
	git(t, f.clone, "pull", "-q", "--ff-only")
	before := git(t, f.clone, "rev-parse", "HEAD")
	f.commitFile(t, "grafana/compose.yml", updCompose(updNewImage))
	// The first start after app updates shipped: the start-up sync
	// records what it ran, then holds it.
	h := f.start(t, true)
	h.mu.RLock()
	rec := h.st.Revisions["grafana"]
	k, kept := h.st.KeptTemplates["grafana"]
	h.mu.RUnlock()
	if rec.Commit != before || !kept || k.Commit != before {
		t.Fatalf("record %+v, kept %v %+v (before %s)", rec, kept, k, before)
	}
	if c := viewImage(t, h, "grafana"); !strings.Contains(c, updOldImage) {
		t.Fatal("moved to the new pins at the first start")
	}
}
