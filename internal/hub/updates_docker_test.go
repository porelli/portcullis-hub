//go:build docker

package hub

// App updates against the runner's Docker (build tag docker, CI step with
// PORTCULLIS_DOCKER_TEST=require; design 2026-12-09 "Testing"): a
// git-backed template source and an instance on an old pin (alpine
// 3.23.4); a template bump to 3.24.3 (minor) is held — a restart keeps
// 3.23.4 —; the maintenance window applies it with a backup; a manual
// major (the template's updates.major 2) the window skips and the admin
// applies; a forced failure (a revision whose updated check fails and
// whose start writes a migration marker into the data) rolled back from
// the backup — the data and the previous pins back, automatic updates
// paused —; and a restart that keeps the recorded pins after all of it.

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/compose"
	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
)

const dkAlpine323 = "docker.io/library/alpine:3.23.4@sha256:5b10f432ef3da1b8d4c7eb6c487f2f5a8f096bc91145e68878dd4a5019afde11"

func upManifest(major int, failingCheck bool) string {
	m := "name: Upd\ncategory: productivity\nai: {unsupported: \"test fixture\"}\nauth:\n  method: forward-auth\n  group_access: true\n  access_group: users_upd\n"
	if major > 1 {
		m += "updates:\n  major: " + map[int]string{2: "2"}[major] + "\n"
	}
	if failingCheck {
		m += "hooks:\n  - name: smoke\n    service: web\n    command: [\"sh\", \"-c\", \"test ! -e /data/migrated\"]\n    when: [updated]\n"
	}
	return m
}

func upCompose(img string, migrate bool) string {
	start := "sleep 3600"
	if migrate {
		start = "touch /data/migrated; sleep 3600"
	}
	return "services:\n  web:\n    image: " + img + "\n    command: [\"sh\", \"-c\", \"" + start + "\"]\n" +
		"    healthcheck:\n      test: [\"CMD\", \"true\"]\n      interval: 2s\n      start_period: 1s\n" +
		"    volumes:\n      - upd-data:/data\n" +
		"    labels:\n      traefik.http.routers.upd.rule: Host(`upd.${PORTCULLIS_DOMAIN}`)\n      traefik.http.routers.upd.entrypoints: websecure\n      traefik.http.routers.upd.middlewares: portcullis-auth@docker,portcullis-groups@docker\n" +
		"volumes:\n  upd-data: {}\n"
}

type upEnv struct {
	t                        *testing.T
	h                        *Hub
	upstream, clone, project string
	now                      time.Time
}

func (u *upEnv) commit(manifest, composeFile string) {
	u.t.Helper()
	writeFile(u.t, filepath.Join(u.upstream, "upd", "manifest.yaml"), manifest)
	writeFile(u.t, filepath.Join(u.upstream, "upd", "compose.yml"), composeFile)
	git(u.t, u.upstream, "add", "-A")
	git(u.t, u.upstream, "commit", "-qm", "upd")
}

func newUpEnv(t *testing.T) *upEnv {
	t.Helper()
	cl, guard := dockerGuardOrSkip(t)
	root := t.TempDir()
	u := &upEnv{t: t, upstream: filepath.Join(root, "upstream"), project: filepath.Join(root, "project")}
	data := filepath.Join(root, "data")
	u.clone = filepath.Join(data, "repos", "local")
	writeFile(t, filepath.Join(u.project, ".env"), "PORTCULLIS_DOMAIN=example.org\n")
	os.MkdirAll(u.upstream, 0755)
	git(t, u.upstream, "init", "-q", "-b", "main")
	u.commit(upManifest(1, false), upCompose(dkAlpine323, false))
	os.MkdirAll(filepath.Dir(u.clone), 0755)
	git(t, root, "clone", "-q", "--", u.upstream, u.clone)
	st := state.New()
	st.Sources = []state.Source{{Name: "local", URL: u.upstream, Path: u.clone}}
	if err := st.Save(filepath.Join(data, "state.yaml")); err != nil {
		t.Fatal(err)
	}
	cfg := Config{ProjectDir: u.project, ProjectHostDir: u.project, DataDir: data, Domain: "example.org", Runtime: runtime.KindDocker, Guard: guard, ClientCertTTL: time.Hour}
	h, err := newTestHub(cfg, compose.NewCLI(os.Getenv("DOCKER_HOST"), guard), cl, &fakeIdP{})
	if err != nil {
		t.Fatal(err)
	}
	h.Init()
	u.h = h
	u.now = time.Date(2026, 12, 10, 12, 0, 0, 0, time.Local)
	h.srvT.now = func() time.Time { return u.now }
	t.Cleanup(func() {
		h.Wait()
		dockerCLIQuiet("compose", "-p", projectName("upd"), "down", "-v", "--remove-orphans")
		dockerCLIQuiet("volume", "rm", "-f", projectName("upd")+"_upd-data")
	})
	return u
}

// sh runs a command in the running web container (waits for it).
func (u *upEnv) sh(cmd string) string {
	u.t.Helper()
	var last string
	for i := 0; i < 60; i++ {
		c := dockerCLI(u.t, "ps", "-q", "--filter", "label=com.docker.compose.project="+projectName("upd"), "--filter", "label=com.docker.compose.service=web")
		if c != "" {
			out, err := exec.Command("docker", "exec", c, "sh", "-c", cmd).CombinedOutput()
			if err == nil {
				return strings.TrimSpace(string(out))
			}
			last = string(out)
		}
		time.Sleep(time.Second)
	}
	u.t.Fatalf("exec %q: %s", cmd, last)
	return ""
}

func (u *upEnv) release() string { return u.sh("cat /etc/alpine-release") }

func (u *upEnv) sync() {
	u.t.Helper()
	st := u.h.SyncSourcesAs(SyncAPI)
	if len(st.Sources) != 1 || !st.Sources[0].Updated || strings.Join(st.Sources[0].HeldFor, ",") != "upd" {
		u.t.Fatalf("sync %+v", st.Sources)
	}
}

func (u *upEnv) waitBatch(a *AsyncOp) OpRecord {
	u.t.Helper()
	deadline := time.Now().Add(10 * time.Minute)
	for time.Now().Before(deadline) {
		if r := u.h.LastOp(opKeyUpdates); r != nil && r.OpID == a.OpID && !r.Running {
			return *r
		}
		time.Sleep(time.Second)
	}
	u.t.Fatalf("the batch didn't end: %+v", u.h.LastOp(opKeyUpdates))
	return OpRecord{}
}

func (u *upEnv) update() OpRecord {
	u.t.Helper()
	pv, err := u.h.UpdatePreviewOf("upd")
	if err != nil {
		u.t.Fatal(err)
	}
	if len(pv.Refusals) != 0 {
		u.t.Fatalf("preview refusals %v", pv.Refusals)
	}
	a, err := u.h.StartUpdate("upd", UpdateRequest{PlanHash: pv.PlanHash}, directory.Human("root"))
	if err != nil {
		u.t.Fatal(err)
	}
	deadline := time.Now().Add(10 * time.Minute)
	for time.Now().Before(deadline) {
		if r := u.h.LastOp("upd"); r != nil && r.OpID == a.OpID && !r.Running {
			return *r
		}
		time.Sleep(time.Second)
	}
	u.t.Fatalf("the update didn't end: %+v", u.h.LastOp("upd"))
	return OpRecord{}
}

func TestDockerAppUpdates(t *testing.T) {
	u := newUpEnv(t)
	if err := u.h.Enable("upd"); err != nil {
		t.Fatal(err)
	}
	if r := u.release(); !strings.HasPrefix(r, "3.23.") {
		t.Fatalf("not on the old pin: %s", r)
	}
	u.h.mu.RLock()
	rec := u.h.st.Revisions["upd"]
	u.h.mu.RUnlock()
	if rec.Images["web"] != dkAlpine323 || rec.Commit == "" {
		t.Fatalf("record %+v", rec)
	}
	u.sh("echo seeded > /data/seed")

	// A template bump (minor): held; a restart keeps the recorded pin.
	u.commit(upManifest(1, false), upCompose(HelperImage, false))
	u.sync()
	if err := u.h.RestartApp("upd"); err != nil {
		t.Fatal(err)
	}
	if r := u.release(); !strings.HasPrefix(r, "3.23.") {
		t.Fatalf("the restart moved the pin: %s", r)
	}
	v, _ := u.h.UpdateViewOf("upd")
	if v.Kind != "minor" || !v.Automatic {
		t.Fatalf("view %+v", v)
	}

	// Outside the window nothing runs; inside, the window applies it.
	if a := u.h.autoUpdatesTick(u.now); a != nil {
		t.Fatal("ran outside the window")
	}
	u.now = time.Date(2026, 12, 11, 3, 15, 0, 0, time.Local)
	a := u.h.autoUpdatesTick(u.now)
	if a == nil {
		t.Fatal("the window didn't run it")
	}
	if b := u.waitBatch(a); !b.OK || b.Result["updated"] != "upd" {
		t.Fatalf("batch %+v (instance %+v)", b, u.h.LastOp("upd"))
	}
	if r := u.release(); !strings.HasPrefix(r, "3.24.") {
		t.Fatalf("not updated: %s", r)
	}
	if got := u.sh("cat /data/seed"); got != "seeded" {
		t.Fatalf("data %q", got)
	}
	backups, _ := u.h.ListBackups("upd")
	if len(backups) != 1 || backups[0].Reason != BackupUpdate {
		t.Fatalf("backups %+v", backups)
	}

	// A manual major: the window (next day) skips it; the admin applies it.
	u.commit(upManifest(2, false), upCompose(HelperImage, false))
	u.sync()
	u.now = u.now.Add(24 * time.Hour)
	if a := u.h.autoUpdatesTick(u.now); a != nil {
		t.Fatal("the window ran a major under auto_minor")
	}
	if rec := u.update(); !rec.OK {
		t.Fatalf("major %+v", rec)
	}
	if v, _ := u.h.UpdateViewOf("upd"); v.Status != UpdateCurrent {
		t.Fatalf("after the major: %+v", v)
	}

	// A forced failure: the new revision migrates the data at start and its
	// check fails; the backup comes back with the previous pins.
	u.commit(upManifest(2, true), upCompose(HelperImage, true))
	u.sync()
	frec := u.update()
	if frec.OK || !frec.RolledBack || !strings.Contains(frec.Error, "hook smoke") {
		t.Fatalf("record %+v", frec)
	}
	if got := u.sh("test -e /data/migrated && echo migrated || echo clean"); got != "clean" {
		t.Fatalf("the data wasn't restored: %s", got)
	}
	if got := u.sh("cat /data/seed"); got != "seeded" {
		t.Fatalf("data %q", got)
	}
	u.h.mu.RLock()
	_, paused := u.h.st.UpdateFailed["upd"]
	k, held := u.h.st.KeptTemplates["upd"]
	u.h.mu.RUnlock()
	if !paused || !held || k.Kind != state.KeptUpdate {
		t.Fatalf("paused %v held %v %+v", paused, held, k)
	}
	u.now = u.now.Add(24 * time.Hour)
	if a := u.h.autoUpdatesTick(u.now); a != nil {
		t.Fatal("the window ran a paused instance")
	}

	// A restart keeps the recorded pins (the major's revision, not the
	// failed one).
	if err := u.h.RestartApp("upd"); err != nil {
		t.Fatal(err)
	}
	if r := u.release(); !strings.HasPrefix(r, "3.24.") {
		t.Fatalf("pins after the restart: %s", r)
	}
	if got := u.sh("test -e /data/migrated && echo migrated || echo clean"); got != "clean" {
		t.Fatal("the restart ran the failed revision")
	}
}
