//go:build docker

package dbupgrade

// mongo.sh against real MongoDB servers (build tag docker; contract
// §13.19 "MongoDB", plan 3): data made by the official image's entrypoint
// (with its root user: the job reads no password), then the job as the
// Hub runs it — the trial (its FCV and inventory), one major at a time
// 5.0 → 6.0 → 7.0 with the FCV raised each hop and the same inventory, an
// older FCV raised by prepare, and the refusals and failures. 7.0 → 8.0
// runs only on a kernel MongoDB 8 accepts (HostRefusal), else it is
// skipped with the reason.

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/templates"
)

const (
	mongo50 = "mongo:5.0.33@sha256:41108d183e972dcbf98d09ed83f6cfc89a471a3f15d06f9d64a95e45d9db8dd2"
)

func mongoImage(t *testing.T, s string) string {
	t.Helper()
	if s == "5.0" {
		return mongo50
	}
	ref, ok := EngineImage("mongo", templates.MustMajor(s))
	if !ok {
		t.Fatalf("no catalogue image mongo %s", s)
	}
	return ref
}

func seedMongo(t *testing.T, image string) string {
	t.Helper()
	var b [5]byte
	_, _ = rand.Read(b[:])
	vol := "pcu-mongotest-" + hex.EncodeToString(b[:])
	name := vol + "-srv"
	t.Cleanup(func() {
		exec.Command("docker", "rm", "-f", name).Run()
		exec.Command("docker", "volume", "rm", "-f", vol).Run()
	})
	if out, code := dk(t, "run", "-d", "--name", name, "-e", "MONGO_INITDB_ROOT_USERNAME=root", "-e", "MONGO_INITDB_ROOT_PASSWORD=test-only", "-v", vol+":/data/db", image); code != 0 {
		t.Fatal(out)
	}
	js := `const s = db.getSiblingDB("app"); s.items.insertMany(Array.from({length: 2000}, (_, i) => ({_id: i, name: "item " + i + " é"}))); s.items.createIndex({name: 1}); s.notes.insertOne({body: "x"}); print("seeded")`
	var last string
	for i := 0; i < 60; i++ {
		out, _ := dk(t, "exec", name, "mongosh", "--quiet", "--norc", "-u", "root", "-p", "test-only", "--authenticationDatabase", "admin", "--eval", js)
		if strings.Contains(out, "seeded") {
			last = ""
			break
		}
		last = out
		time.Sleep(2 * time.Second)
	}
	if last != "" {
		t.Fatalf("seeding: %s", last)
	}
	if out, code := dk(t, "stop", "-t", "60", name); code != 0 {
		t.Fatal(out)
	}
	return vol
}

func mongoJob(t *testing.T, image, vol, user, cmd, from, to string, env ...string) (string, int) {
	t.Helper()
	args := []string{"run", "--rm", "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--read-only",
		"--tmpfs", "/tmp:rw,nosuid,nodev,noexec,mode=1777,size=512m", "--pids-limit", "512", "--memory", "3g", "-u", user, "-v", vol + ":/data/db" + jobVolOpts,
		"-e", "PCU_ENGINE=mongo", "-e", "PCU_FROM=" + from, "-e", "PCU_TO=" + to}
	for _, e := range env {
		args = append(args, "-e", e)
	}
	args = append(args, "--entrypoint", "/bin/sh", image, "-c", mongoScript, "portcullis-dbupgrade", cmd)
	return dk(t, args...)
}

func TestDockerMongoScript(t *testing.T) {
	dockerOrSkip(t)
	vol := seedMongo(t, mongo50)
	out, code := mongoJob(t, mongo50, vol, "999:999", "trial", "5.0", "5.0")
	inv := field(out, "inventory")
	if code != 0 || field(out, "fcv") != "5.0" || len(inv) != 64 || field(out, "databases") != "1" {
		t.Fatalf("trial %d:\n%s", code, out)
	}
	// Refused, nothing changed: root, the wrong image, a skipped major.
	if out, code := mongoJob(t, mongoImage(t, "6.0"), vol, "0:0", "upgrade", "5.0", "6.0"); code != 2 || !strings.Contains(out, "never runs as root") {
		t.Fatalf("root %d:\n%s", code, out)
	}
	if out, code := mongoJob(t, mongo50, vol, "999:999", "upgrade", "5.0", "6.0"); code != 2 || !strings.Contains(out, "this image runs") {
		t.Fatalf("wrong image %d:\n%s", code, out)
	}
	// 5.0 → 6.0 → 7.0, the FCV raised each hop, the same collections.
	for _, hop := range [][2]string{{"5.0", "6.0"}, {"6.0", "7.0"}} {
		out, code := mongoJob(t, mongoImage(t, hop[1]), vol, "999:999", "upgrade", hop[0], hop[1])
		if code != 0 || field(out, "result") != "ok" || field(out, "fcv") != hop[1] || field(out, "inventory") != inv || field(out, "check") != "ok" {
			t.Fatalf("%s → %s %d:\n%s", hop[0], hop[1], code, out)
		}
	}
	if out, code := mongoJob(t, mongoImage(t, "7.0"), vol, "999:999", "finalize", "6.0", "7.0"); code != 0 {
		t.Fatalf("finalize %d:\n%s", code, out)
	}
	if out, code := mongoJob(t, mongoImage(t, "7.0"), vol, "999:999", "trial", "7.0", "7.0"); code != 0 || field(out, "fcv") != "7.0" || field(out, "inventory") != inv {
		t.Fatalf("trial on 7.0 %d:\n%s", code, out)
	}
	// 7.0 → 8.0 where the host's kernel lets MongoDB 8 run.
	k, _ := os.ReadFile("/proc/sys/kernel/osrelease")
	if r := HostRefusal("mongo", templates.MustMajor("8.0"), strings.TrimSpace(string(k))); r != "" {
		t.Logf("7.0 → 8.0 skipped: %s", r)
		return
	}
	out, code = mongoJob(t, mongoImage(t, "8.0"), vol, "999:999", "upgrade", "7.0", "8.0")
	if code != 0 || field(out, "fcv") != "8.0" || field(out, "inventory") != inv {
		t.Fatalf("7.0 → 8.0 %d:\n%s", code, out)
	}
}

// An FCV older than the binaries (6.0 data left at FCV 5.0): the upgrade
// to 7.0 fails after touching nothing it can't restore (exit 5), prepare
// raises it in the 6.0 image, then the hop runs. A failure and a crash
// keep the journal.
func TestDockerMongoScriptFCVAndFailures(t *testing.T) {
	dockerOrSkip(t)
	vol := seedMongo(t, mongo50)
	if out, code := mongoJob(t, mongoImage(t, "6.0"), vol, "999:999", "upgrade", "5.0", "6.0", "PCU_TEST_FAIL_AT=fcv"); code != 5 || field(out, "result") != "committed" {
		t.Fatalf("fail at fcv %d:\n%s", code, out)
	}
	vol = seedMongo(t, mongo50)
	// 6.0 binaries started once on the 5.0 data (FCV stays 5.0), as an
	// image bump without the upgrade would leave it.
	if out, code := mongoJob(t, mongoImage(t, "6.0"), vol, "999:999", "trial", "6.0", "6.0"); code != 0 || field(out, "fcv") != "5.0" {
		t.Fatalf("6.0 on FCV 5.0 %d:\n%s", code, out)
	}
	if out, code := mongoJob(t, mongoImage(t, "6.0"), vol, "999:999", "prepare", "6.0", "6.0"); code != 0 || field(out, "fcv") != "6.0" {
		t.Fatalf("prepare %d:\n%s", code, out)
	}
	if out, code := mongoJob(t, mongoImage(t, "7.0"), vol, "999:999", "upgrade", "6.0", "7.0"); code != 0 || field(out, "fcv") != "7.0" {
		t.Fatalf("after prepare %d:\n%s", code, out)
	}
	vol = seedMongo(t, mongo50)
	if out, code := mongoJob(t, mongoImage(t, "6.0"), vol, "999:999", "upgrade", "5.0", "6.0", "PCU_TEST_CRASH_AT=started"); code != 137 {
		t.Fatalf("crash %d:\n%s", code, out)
	}
	if out, code := mongoJob(t, mongoImage(t, "6.0"), vol, "999:999", "upgrade", "5.0", "6.0"); code != 2 || !strings.Contains(out, "stopped part-way") {
		t.Fatalf("after the crash %d:\n%s", code, out)
	}
	// A command failing under set -e (a read-only volume: the journal
	// can't be written) still ends with a reason, never a stray exit 2.
	vol = seedMongo(t, mongo50)
	jobVolOpts = ":ro"
	out, code := mongoJob(t, mongoImage(t, "6.0"), vol, "999:999", "upgrade", "5.0", "6.0")
	jobVolOpts = ""
	if code != 5 || !strings.Contains(out, "PCU error=stopped in phase preflight") || field(out, "result") != "committed" {
		t.Fatalf("an unsaid failure %d:\n%s", code, out)
	}
}
