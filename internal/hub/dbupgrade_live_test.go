package hub

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/templates"
)

// The final check's waits, short for the fake engine (the real-Docker
// tests put the real ones back: dkLiveWindows).
func init() {
	dbSettleWindow = 60 * time.Millisecond
	dbSettlePoll = 10 * time.Millisecond
	dbRunWait = time.Second
	dbAnswerWait = time.Second
	dbRetry = 20 * time.Millisecond
}

// ── the final check (dbupgrade_live.go) ──────────────────

// dieAfterAnswer: the db container answers its first query, then stops
// (exit 1) until the project is taken down (the rollback).
func (d *myOpFixture) dieAfterAnswer() {
	d.live = func(id string, in docker.ExecInput) (*docker.ExecResult, error) {
		d.engine.setState(id, docker.State{Running: false, Status: "exited", ExitCode: 1})
		return &docker.ExecResult{Output: []byte("1 9.7.4\n")}, nil
	}
	down := d.runner.onDown
	d.runner.onDown = func(project string) {
		d.engine.mu.Lock()
		d.engine.states = nil
		d.engine.mu.Unlock()
		down(project)
	}
}

func liveLogs(d *fixture) {
	d.engine.mu.Lock()
	defer d.engine.mu.Unlock()
	if d.engine.logs == nil {
		d.engine.logs = map[string]string{}
	}
	d.engine.logs["gq-db1"] = "[Entrypoint] GENERATED ROOT PASSWORD: Zq9-generated\n[Server] /usr/sbin/mysqld: ready for connections.\n[ERROR] [MY-012345] [InnoDB] the last words\n"
}

// The server answers, then its container stops within the window: the
// op fails, rolled back from the backup, naming the engine, the service,
// the container and its last log lines (no password line).
func TestDBUpgradeFinalCheckAnswersThenDies(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.dieAfterAnswer()
	liveLogs(d.fixture)
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || stepStates(rec)[UndoRestoreDB] != StepDone {
		t.Fatalf("record %+v", rec)
	}
	for _, want := range []string{"the final check of MySQL gq-db (container portcullis-gq-gq-db-1) failed", "it stopped running (exited, exit code 1)", "its last log lines:", "the last words"} {
		if !strings.Contains(rec.Error, want) {
			t.Fatalf("error lacks %q: %s", want, rec.Error)
		}
	}
	if strings.Contains(rec.Error, "Zq9-generated") || strings.Contains(strings.ToLower(rec.Error), "password") {
		t.Fatalf("a password line reached the error: %s", rec.Error)
	}
	if body, _ := d.engine.volumeFile(gqVol, "ibdata1"); body != "rows" {
		t.Fatalf("data not restored: %q", body)
	}
	if v := d.record(); v.Major != templates.MustMajor("8.4") {
		t.Fatalf("record %+v", v)
	}
}

// The server answers on another series than the target: failed, rolled
// back.
func TestDBUpgradeFinalCheckWrongVersion(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.live = func(string, docker.ExecInput) (*docker.ExecResult, error) {
		return &docker.ExecResult{Output: []byte("1 8.4.13\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "it runs MySQL 8.4, not 9.7") {
		t.Fatalf("record %+v", rec)
	}
}

// The container restarts during the window (the engine's restart
// policy brought it back: running again, the count up by one): failed.
func TestDBUpgradeFinalCheckRestartCounted(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.live = func(id string, in docker.ExecInput) (*docker.ExecResult, error) {
		d.engine.setInspect(id, docker.ContainerInfo{ID: id, RestartCount: 1})
		return &docker.ExecResult{Output: []byte("1 9.7.4\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "it restarted (restart count 1, was 0)") {
		t.Fatalf("record %+v", rec)
	}
}

// A new start time with the same count (a restart the count missed) fails
// too.
func TestDBUpgradeFinalCheckRestartedAt(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	t0 := time.Date(2026, 12, 30, 10, 0, 0, 0, time.UTC)
	d.engine.setInspect("gq-db1", docker.ContainerInfo{ID: "gq-db1", StartedAt: t0})
	d.live = func(id string, in docker.ExecInput) (*docker.ExecResult, error) {
		d.engine.setInspect(id, docker.ContainerInfo{ID: id, StartedAt: t0.Add(5 * time.Second)})
		return &docker.ExecResult{Output: []byte("1 9.7.4\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "it restarted (started at 2026-12-30T10:00:05Z") {
		t.Fatalf("record %+v", rec)
	}
}

// A server that never answers fails once the wait is over, with the
// client's error (redacted); one that comes up late passes.
func TestDBUpgradeFinalCheckAnswersLate(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.live = func(id string, in docker.ExecInput) (*docker.ExecResult, error) {
		d.mu.Lock()
		n := d.liveCalls
		d.mu.Unlock()
		if n < 4 {
			return &docker.ExecResult{ExitCode: 1, Output: []byte("ERROR 2003 (HY000): Can't connect to MySQL server on '127.0.0.1:3306' (111)\n")}, nil
		}
		return &docker.ExecResult{Output: []byte("mysql: [Warning] a warning first\n1\t9.7.4\n")}, nil
	}
	rec, _ := d.start()
	if !rec.OK {
		t.Fatalf("record %+v", rec)
	}

	d2 := newMyOpFixture(t, nil, "", "")
	d2.live = func(string, docker.ExecInput) (*docker.ExecResult, error) {
		return &docker.ExecResult{ExitCode: 1, Output: []byte("ERROR 1045 (28000): Access denied for user 'app'@'127.0.0.1'\n")}, nil
	}
	rec, _ = d2.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "it doesn't answer (exit 1): ERROR 1045") {
		t.Fatalf("record %+v", rec)
	}
}

// No app user to log in as: failed at once (never retried).
func TestDBUpgradeFinalCheckNoAppUser(t *testing.T) {
	d := newMyOpFixture(t, nil, "", "")
	d.live = func(string, docker.ExecInput) (*docker.ExecResult, error) {
		return &docker.ExecResult{ExitCode: exitNoUser, Output: []byte("no app user in the container's environment (MARIADB_USER or MYSQL_USER with its password, or the root password)\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "no app user in the container's environment") {
		t.Fatalf("record %+v", rec)
	}
	d.mu.Lock()
	n := d.liveCalls
	d.mu.Unlock()
	if n != 1 {
		t.Fatalf("%d queries, want 1", n)
	}
}

// MongoDB: the same check (a server that answers then dies fails).
func TestDBUpgradeFinalCheckMongo(t *testing.T) {
	d := newMyOpFixture(t, gqFiles("mongo", "7.0", "mongo:7.0.48@sha256:"+strings.Repeat("7", 64), `["6.0", "7.0"]`, `["6.0"]`), "6.0", "mongo:6.0.28@sha256:"+strings.Repeat("6", 64))
	d.dieAfterAnswer()
	d.live = func(id string, in docker.ExecInput) (*docker.ExecResult, error) {
		if !strings.Contains(in.Cmd[2], "mongosh") {
			t.Errorf("not mongosh: %q", in.Cmd)
		}
		d.engine.setState(id, docker.State{Running: false, Status: "exited", ExitCode: 14})
		return &docker.ExecResult{Output: []byte("1 7.0.48\n")}, nil
	}
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "the final check of MongoDB gq-db") || !strings.Contains(rec.Error, "exit code 14") {
		t.Fatalf("record %+v", rec)
	}
}

// Elasticsearch has no query: it must still run through the window.
func TestDBUpgradeFinalCheckElasticsearchRestart(t *testing.T) {
	d := newMyOpFixture(t, gqFiles("elasticsearch", "9", "elasticsearch:9.5.7@sha256:"+strings.Repeat("95", 32), "[8, 9]", "[8]"), "8", "elasticsearch:8.19.3")
	// Every state read finds it restarted once more (a crash loop).
	var mu sync.Mutex
	n := 0
	d.engine.mu.Lock()
	d.engine.stateHook = func(id string, st docker.State) docker.State {
		if id == "gq-db1" {
			mu.Lock()
			n++
			d.engine.setInspect(id, docker.ContainerInfo{ID: id, RestartCount: n, OOMKilled: true})
			mu.Unlock()
		}
		return st
	}
	d.engine.mu.Unlock()
	rec, _ := d.start()
	if rec.OK || !strings.Contains(rec.Error, "the final check of Elasticsearch gq-db") || !strings.Contains(rec.Error, "OOM") {
		t.Fatalf("record %+v", rec)
	}
}

// PostgreSQL: the query is psql's as the cluster's superuser ("1 <major>");
// a restart during the window fails and rolls back.
func TestDBUpgradeFinalCheckPostgres(t *testing.T) {
	d := newDBOpFixture(t, nil)
	var calls []docker.ExecInput
	d.engine.setExec(func(id string, in docker.ExecInput) (*docker.ExecResult, error) {
		if slices.Contains(in.Cmd, "psql") {
			d.mu.Lock()
			calls = append(calls, in)
			d.mu.Unlock()
			d.engine.setInspect(id, docker.ContainerInfo{ID: id, RestartCount: 2})
			return &docker.ExecResult{Output: []byte("1 18\n")}, nil
		}
		return &docker.ExecResult{Output: []byte("ok\n")}, nil
	})
	rec, err := d.start(DBUpgradeRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "the final check of PostgreSQL vik-db") || !strings.Contains(rec.Error, "it restarted (restart count 2, was 0)") {
		t.Fatalf("record %+v", rec)
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(calls) == 0 || !slices.Contains(calls[0].Cmd, "-U") || !slices.Contains(calls[0].Cmd, "vik") || calls[0].User != "70" {
		t.Fatalf("psql calls %+v", calls)
	}
}

func TestParseLiveAnswer(t *testing.T) {
	for _, c := range []struct {
		engine, out, want, err string
	}{
		{"mysql", "1\t9.7.4\n", "9.7", ""},
		{"mariadb", "1\t11.8.10-MariaDB-ubu2404\n", "11.8", ""},
		{"mysql", "mysql: [Warning] Using a password on the command line\n1 9.7.4", "9.7", ""},
		{"mongo", "1 8.0.38\n", "8.0", ""},
		{"postgres", "1 18\n", "18", ""},
		{"postgres", "1 18.1\n", "", "unreadable"},
		{"mysql", "0 9.7.4\n", "", "no answer"},
		{"mysql", "", "", "no answer"},
		{"mysql", "1 garbage\n", "", "unreadable"},
	} {
		got, err := parseLiveAnswer(c.engine, []byte(c.out))
		if c.err != "" {
			if err == nil || !strings.Contains(err.Error(), c.err) {
				t.Errorf("%q: %v %v, want error %q", c.out, got, err, c.err)
			}
			continue
		}
		if err != nil || got.String() != c.want {
			t.Errorf("%q: %v %v, want %s", c.out, got, err, c.want)
		}
	}
}

// The check scripts against fake clients: which user they log in as,
// the password through the environment only (never argv), _FILE twins,
// and exit 64 with no app user.
func TestDBLiveScripts(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	bin := t.TempDir()
	fake := "#!/bin/sh\nprintf 'ARGV %s\\n' \"$*\"\nprintf 'PWD %s\\n' \"${MYSQL_PWD:-}\"\nprintf 'MU %s MP %s\\n' \"${PCU_DB_USER:-}\" \"${PCU_DB_PASS:-}\"\n"
	for _, n := range []string{"mysql", "mariadb", "mongosh"} {
		if err := os.WriteFile(filepath.Join(bin, n), []byte(fake), 0755); err != nil {
			t.Fatal(err)
		}
	}
	pwFile := filepath.Join(t.TempDir(), "pw")
	os.WriteFile(pwFile, []byte("from-file"), 0600)
	run := func(engine string, env ...string) (string, int) {
		t.Helper()
		in, _ := dbLiveExec(dbupgrade.ServicePlan{Engine: engine}, &dbMarker{})
		c := exec.Command(sh, in.Cmd[1:]...)
		c.Env = append([]string{"PATH=" + bin + ":/usr/bin:/bin"}, env...)
		out, err := c.CombinedOutput()
		code := 0
		if ee, ok := err.(*exec.ExitError); ok {
			code = ee.ExitCode()
		} else if err != nil {
			t.Fatal(err)
		}
		return string(out), code
	}
	for _, c := range []struct {
		name, engine string
		env          []string
		want         []string
		code         int
	}{
		{"mysql app user", "mysql", []string{"MYSQL_USER=app", "MYSQL_PASSWORD=s3cret", "MYSQL_ROOT_PASSWORD=rootpw"}, []string{"ARGV --no-defaults --protocol=tcp -h 127.0.0.1 -uapp -N -B -e SELECT 1, VERSION()", "PWD s3cret"}, 0},
		{"mysql root", "mysql", []string{"MYSQL_ROOT_PASSWORD=rootpw"}, []string{"-uroot ", "PWD rootpw"}, 0},
		{"mysql file", "mysql", []string{"MYSQL_USER=app", "MYSQL_PASSWORD_FILE=" + pwFile}, []string{"-uapp ", "PWD from-file"}, 0},
		{"mariadb user", "mariadb", []string{"MARIADB_USER=nc", "MARIADB_PASSWORD=ncpw", "MARIADB_RANDOM_ROOT_PASSWORD=1"}, []string{"-unc ", "PWD ncpw"}, 0},
		{"mysql empty root", "mysql", []string{"MYSQL_ALLOW_EMPTY_PASSWORD=yes"}, []string{"-uroot ", "PWD \n"}, 0},
		{"mysql no user", "mysql", []string{"MYSQL_RANDOM_ROOT_PASSWORD=1"}, []string{"no app user in the container's environment"}, exitNoUser},
		{"mongo root user", "mongo", []string{"MONGO_INITDB_ROOT_USERNAME=lc", "MONGO_INITDB_ROOT_PASSWORD=mpw"}, []string{"ARGV --quiet --norc --host 127.0.0.1 --port 27017 --eval", "MU lc MP mpw"}, 0},
		{"mongo no auth", "mongo", nil, []string{"MU  MP \n"}, 0},
	} {
		out, code := run(c.engine, c.env...)
		if code != c.code {
			t.Errorf("%s: exit %d, want %d: %s", c.name, code, c.code, out)
		}
		for _, w := range c.want {
			if !strings.Contains(out, w) {
				t.Errorf("%s: %q lacks %q", c.name, out, w)
			}
		}
		for _, l := range strings.Split(out, "\n") {
			if strings.HasPrefix(l, "ARGV ") && (strings.Contains(l, "s3cret") || strings.Contains(l, "rootpw") || strings.Contains(l, "from-file") || strings.Contains(l, "mpw") || strings.Contains(l, "ncpw")) {
				t.Errorf("%s: a password on argv: %s", c.name, l)
			}
		}
	}
}

// dkLiveWindows puts the final check's real waits back for a real-Docker
// test (the package's init shortens them for the fake engine).
func dkLiveWindows(t *testing.T) {
	t.Helper()
	w, p, r, a, y := dbSettleWindow, dbSettlePoll, dbRunWait, dbAnswerWait, dbRetry
	dbSettleWindow, dbSettlePoll, dbRunWait, dbAnswerWait, dbRetry = 12*time.Second, time.Second, 30*time.Second, 90*time.Second, 2*time.Second
	t.Cleanup(func() { dbSettleWindow, dbSettlePoll, dbRunWait, dbAnswerWait, dbRetry = w, p, r, a, y })
}

// Every path that quotes the client's output in the error redacts it
// first: a refused login, no app user (exit 64), an answer that isn't
// one, an unreadable version, and an exec error. The DB password is in
// the instance's env (the redaction set) and in each output.
func TestDBUpgradeFinalCheckRedacts(t *testing.T) {
	const pw = "Sekr3t-db-pw-4242"
	for _, c := range []struct {
		name string
		res  *docker.ExecResult
		err  error
		want string
	}{
		{"refused", &docker.ExecResult{ExitCode: 1, Output: []byte("ERROR 1045: Access denied (password " + pw + ")\n")}, nil, "it doesn't answer (exit 1)"},
		{"no user", &docker.ExecResult{ExitCode: exitNoUser, Output: []byte("no app user in the container's environment; saw " + pw + "\n")}, nil, "no app user"},
		{"no answer", &docker.ExecResult{Output: []byte("hello " + pw + " there\n")}, nil, "it gave no answer to the query"},
		{"bad version", &docker.ExecResult{Output: []byte("1 " + pw + "\n")}, nil, "is unreadable"},
		{"exec error", nil, errors.New("exec failed near " + pw), "the query couldn't run"},
	} {
		t.Run(c.name, func(t *testing.T) {
			d := newMyOpFixture(t, nil, "", "")
			if err := os.WriteFile(d.h.envPath("gq"), []byte("GQ_DB_PASSWORD="+pw+"\n"), 0600); err != nil {
				t.Fatal(err)
			}
			d.live = func(string, docker.ExecInput) (*docker.ExecResult, error) { return c.res, c.err }
			rec, _ := d.start()
			if rec.OK || !strings.Contains(rec.Error, c.want) {
				t.Fatalf("record %+v", rec)
			}
			if strings.Contains(rec.Error, pw) {
				t.Fatalf("the password reached the error: %s", rec.Error)
			}
			if !strings.Contains(rec.Error, "[redacted]") {
				t.Fatalf("nothing redacted: %s", rec.Error)
			}
		})
	}
}

// Elasticsearch's rollback: the new server ran on the emptied index
// during the check and wrote its own format into it, which the old
// server refuses to start on (the real-Docker rollback test found
// that). The rollback empties the index again, in the old image as its
// owner, before the old server starts.
func TestDBUpgradeElasticsearchRollbackEmptiesAgain(t *testing.T) {
	const es9 = "elasticsearch:9.5.7@sha256:9595959595959595959595959595959595959595959595959595959595959595"
	d := newMyOpFixture(t, gqFiles("elasticsearch", "9", es9, "[8, 9]", "[8]"), "8", "elasticsearch:8.19.3")
	var once sync.Once
	var mu sync.Mutex
	n := 0
	d.engine.mu.Lock()
	d.engine.stateHook = func(id string, st docker.State) docker.State {
		if id == "gq-db1" && len(d.jobCmds()) == 1 {
			// ES 9 runs: it writes its index and crash-loops.
			once.Do(func() { d.engine.setVolumeFile(gqVol, "node.lock", "", 1000) })
			mu.Lock()
			n++
			d.engine.setInspect(id, docker.ContainerInfo{ID: id, RestartCount: n})
			mu.Unlock()
		}
		return st
	}
	d.engine.mu.Unlock()
	rec, _ := d.start()
	if rec.OK || !rec.RolledBack || !strings.Contains(rec.Error, "it restarted") {
		t.Fatalf("record %+v", rec)
	}
	cmds := d.jobCmds()
	if len(cmds) != 2 || cmds[0] != "rebuild "+es9+" "+gqVol+" -" || cmds[1] != "rebuild elasticsearch:8.19.3 "+gqVol+" -" {
		t.Fatalf("jobs %v", cmds)
	}
	if s := d.engine.jobCalls()[1].Spec; s.User != "1000:1000" {
		t.Fatalf("job %+v", s)
	}
	if v := d.record(); v.Major != templates.PG(8) {
		t.Fatalf("record %+v", v)
	}
}
