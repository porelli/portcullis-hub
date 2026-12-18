//go:build docker

package dbupgrade

// mysql.sh against real MariaDB and MySQL servers (build tag docker, the
// CI step with PORTCULLIS_DOCKER_TEST=require; contract §13.19, plan 2):
// each engine's data made by its official image's entrypoint, then the
// job as the Hub runs it (no network, caps none, no-new-privileges,
// read-only root, tmpfs, the data owner's uid) — the trial, the upgrade
// with the same inventory, and its refusals and failures: a wrong image
// or series refused with nothing changed, root refused, a failure after
// the server touched the data (exit 5, journal kept), a killed job (137,
// journal kept), a stopped upgrade blocking the next.

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/templates"
)

func dockerOrSkip(t *testing.T) {
	t.Helper()
	if err := exec.Command("docker", "version").Run(); err != nil {
		if os.Getenv("PORTCULLIS_DOCKER_TEST") == "require" {
			t.Fatalf("docker: %v", err)
		}
		t.Skip("no docker")
	}
}

func dk(t *testing.T, args ...string) (string, int) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	out, err := exec.CommandContext(ctx, "docker", args...).CombinedOutput()
	code := 0
	if ee, ok := err.(*exec.ExitError); ok {
		code = ee.ExitCode()
	} else if err != nil {
		t.Fatalf("docker %v: %v", args[:2], err)
	}
	return string(out), code
}

type myCase struct {
	engine, old, new string
	from, to         string
	client           string
}

func myCases(t *testing.T) []myCase {
	img := func(e, s string) string {
		ref, ok := EngineImage(e, templates.MustMajor(s))
		if !ok {
			t.Fatalf("no catalogue image %s %s", e, s)
		}
		return ref
	}
	return []myCase{
		{engine: "mysql", old: img("mysql", "8.4"), new: img("mysql", "9.7"), from: "8.4", to: "9.7", client: "mysql"},
		{engine: "mariadb", old: img("mariadb", "11.8"), new: img("mariadb", "12.3"), from: "11.8", to: "12.3", client: "mariadb"},
	}
}

// seed makes the data with the official entrypoint (a user database, a
// table with rows) and stops it cleanly; the volume's name is returned.
// The SQL starts by dropping its tables: the client can fail after the
// server ran it (the entrypoint swaps its startup server for the real
// one), so a retry must not hit "Table 'items' already exists".
func seed(t *testing.T, c myCase) string {
	t.Helper()
	var b [5]byte
	_, _ = rand.Read(b[:])
	vol := "pcu-mytest-" + hex.EncodeToString(b[:])
	name := vol + "-srv"
	t.Cleanup(func() {
		exec.Command("docker", "rm", "-f", name).Run()
		exec.Command("docker", "volume", "rm", "-f", vol).Run()
	})
	p := strings.ToUpper(c.engine)
	if out, code := dk(t, "run", "-d", "--name", name, "-e", p+"_RANDOM_ROOT_PASSWORD=1", "-e", p+"_DATABASE=app", "-e", p+"_USER=app", "-e", p+"_PASSWORD=test-only", "-v", vol+":/var/lib/mysql", c.old); code != 0 {
		t.Fatal(out)
	}
	var last string
	for i := 0; i < 90; i++ {
		out, code := dk(t, "exec", "-e", "MYSQL_PWD=test-only", name, c.client, "-uapp", "app", "-e", "drop table if exists items, notes; create table items (id int primary key, name varchar(64) not null, key (name)); insert into items values (1,'a'),(2,'héllo'),(3,'c'); create table notes (id int primary key, body text) engine=InnoDB")
		if code == 0 {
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

// jobVolOpts: the volume mount's options (":ro" for a test).
var jobVolOpts = ""

func job(t *testing.T, c myCase, image, vol, user, cmd, from, to string, env ...string) (string, int) {
	t.Helper()
	args := []string{"run", "--rm", "--network", "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--read-only",
		"--tmpfs", "/tmp:rw,nosuid,nodev,noexec,mode=1777,size=512m", "--tmpfs", "/run/mysqld:rw,nosuid,nodev,noexec,mode=1777,size=16m",
		"--pids-limit", "512", "--memory", "3g", "-u", user, "-v", vol + ":/var/lib/mysql" + jobVolOpts,
		"-e", "PCU_ENGINE=" + c.engine, "-e", "PCU_FROM=" + from, "-e", "PCU_TO=" + to}
	for _, e := range env {
		args = append(args, "-e", e)
	}
	args = append(args, "--entrypoint", "/bin/sh", image, "-c", mysqlScript, "portcullis-dbupgrade", cmd)
	return dk(t, args...)
}

func field(out, key string) string {
	for _, l := range strings.Split(out, "\n") {
		rest, ok := strings.CutPrefix(l, "PCU ")
		if !ok {
			continue
		}
		for _, kv := range strings.Fields(rest) {
			if v, ok := strings.CutPrefix(kv, key+"="); ok {
				return v
			}
		}
	}
	return ""
}

func journal(t *testing.T, c myCase, vol string) string {
	out, _ := job(t, c, c.old, vol, "999:999", "status", c.from, c.from)
	return out
}

func TestDockerMySQLScript(t *testing.T) {
	dockerOrSkip(t)
	for _, c := range myCases(t) {
		t.Run(c.engine, func(t *testing.T) {
			vol := seed(t, c)
			out, code := job(t, c, c.old, vol, "999:999", "trial", c.from, c.from)
			inv := field(out, "inventory")
			if code != 0 || len(inv) != 64 || field(out, "databases") != "1" {
				t.Fatalf("trial %d:\n%s", code, out)
			}
			// Refused, nothing changed: root; the wrong image for the
			// target; data that isn't the source series.
			if out, code := job(t, c, c.new, vol, "0:0", "upgrade", c.from, c.to); code != 2 || !strings.Contains(out, "never runs as root") {
				t.Fatalf("root %d:\n%s", code, out)
			}
			if out, code := job(t, c, c.old, vol, "999:999", "upgrade", c.from, c.to); code != 2 || !strings.Contains(out, "this image runs") {
				t.Fatalf("wrong image %d:\n%s", code, out)
			}
			if out, code := job(t, c, c.new, vol, "999:999", "upgrade", c.to, c.to); code != 2 || !strings.Contains(out, "the data is") {
				t.Fatalf("wrong series %d:\n%s", code, out)
			}
			if j := journal(t, c, vol); !strings.Contains(j, "step=none") {
				t.Fatalf("a refusal left a journal: %s", j)
			}
			// The upgrade: the same inventory, the data on the new series.
			out, code = job(t, c, c.new, vol, "999:999", "upgrade", c.from, c.to)
			if code != 0 || field(out, "result") != "ok" || field(out, "inventory") != inv || field(out, "check") != "ok" {
				t.Fatalf("upgrade %d:\n%s", code, out)
			}
			if j := journal(t, c, vol); !strings.Contains(j, "step=done") || !strings.Contains(j, "to="+c.to) {
				t.Fatalf("journal %s", j)
			}
			// A done journal for another hop blocks an upgrade from the
			// old series again; finalize removes it.
			if out, code := job(t, c, c.new, vol, "999:999", "upgrade", c.from, c.to); code != 2 {
				t.Fatalf("again %d:\n%s", code, out)
			}
			if out, code := job(t, c, c.new, vol, "999:999", "finalize", c.from, c.to); code != 0 {
				t.Fatalf("finalize %d:\n%s", code, out)
			}
			if j := journal(t, c, vol); !strings.Contains(j, "step=none") {
				t.Fatalf("finalize left %s", j)
			}
			// The new series' own trial (the next upgrade's) answers on
			// the upgraded data with the same tables.
			if out, code := job(t, c, c.new, vol, "999:999", "trial", c.to, c.to); code != 0 || field(out, "inventory") != inv {
				t.Fatalf("trial on the new series %d:\n%s", code, out)
			}
		})
	}
}

// A failure after the server touched the data, and a killed job: the
// journal says so (the Hub restores the backup), and the next upgrade is
// refused until then.
func TestDockerMySQLScriptFailures(t *testing.T) {
	dockerOrSkip(t)
	for _, c := range myCases(t) {
		t.Run(c.engine, func(t *testing.T) {
			vol := seed(t, c)
			out, code := job(t, c, c.new, vol, "999:999", "upgrade", c.from, c.to, "PCU_TEST_FAIL_AT=upgrade")
			if code != 5 || field(out, "result") != "committed" {
				t.Fatalf("fail at upgrade %d:\n%s", code, out)
			}
			if j := journal(t, c, vol); !strings.Contains(j, "step=started") {
				t.Fatalf("journal %s", j)
			}
			if out, code := job(t, c, c.new, vol, "999:999", "upgrade", c.from, c.to); code != 2 || !strings.Contains(out, "stopped part-way") {
				t.Fatalf("after a failure %d:\n%s", code, out)
			}
			vol2 := seed(t, c)
			out, code = job(t, c, c.new, vol2, "999:999", "upgrade", c.from, c.to, "PCU_TEST_CRASH_AT=started")
			if code != 137 || !strings.Contains(out, "test-crash=started") {
				t.Fatalf("crash %d:\n%s", code, out)
			}
			if j := journal(t, c, vol2); !strings.Contains(j, "step=started") {
				t.Fatalf("journal after the crash %s", j)
			}
			vol3 := seed(t, c)
			out, code = job(t, c, c.new, vol3, "999:999", "upgrade", c.from, c.to, "PCU_TEST_FAIL_AT=check")
			if code != 5 {
				t.Fatalf("fail at check %d:\n%s", code, out)
			}
			// A command failing under set -e (the journal can't be written:
			// a read-only volume) still ends with a reason, and never with
			// a stray exit 2 ("refused, nothing changed").
			vol4 := seed(t, c)
			jobVolOpts = ":ro"
			out, code = job(t, c, c.new, vol4, "999:999", "upgrade", c.from, c.to)
			jobVolOpts = ""
			if code != 5 || !strings.Contains(out, "PCU error=stopped in phase preflight") || field(out, "result") != "committed" {
				t.Fatalf("an unsaid failure %d:\n%s", code, out)
			}
		})
	}
}
