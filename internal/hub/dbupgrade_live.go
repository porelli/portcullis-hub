package hub

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/templates"
)

// The db_upgrade op's final check of every engine (contract §13.19
// "verify"): before the upgrade is reported done, the new server must be
// up and stay up for the whole check. A running state and the data's
// own record are not enough: in CI the op reported success twice while
// the new MySQL / MariaDB container stopped seconds later, and so the
// rollback never ran. The check:
//
//   - its container runs (it may still be coming up: dbRunWait);
//   - it answers a real query as the app's own user (PostgreSQL: the
//     cluster's superuser, the image's POSTGRES_USER; MariaDB / MySQL:
//     MARIADB_USER / MYSQL_USER with its password, else root with the
//     root password; MongoDB: MONGO_INITDB_ROOT_USERNAME, when set),
//     and the version it reports is the target major (dbAnswerWait);
//   - it stays running for dbSettleWindow, polled every dbSettlePoll:
//     the same container, its restart count and start time unchanged;
//   - it answers again at the end of the window.
//
// Elasticsearch (method rebuild: an empty index the app fills) has no
// query; it must still run and stay up. Any failure is the op's failure
// (the rollback, or the hold when that fails), naming the engine, the
// service, the container and its last log lines.

var (
	// dbSettleWindow is how long the new server must keep running.
	dbSettleWindow = 12 * time.Second
	// dbSettlePoll is the state poll within it.
	dbSettlePoll = time.Second
	// dbRunWait / dbAnswerWait bound the waits for the container to run
	// and for the server to answer (it may still start); dbRetry is the
	// pause between tries.
	dbRunWait    = 30 * time.Second
	dbAnswerWait = 90 * time.Second
	dbRetry      = 2 * time.Second
)

// dbLogLines is how many of the container's last log lines a failure
// carries.
const dbLogLines = 12

// exitNoUser is the check script's exit code for "no app user to log in
// as" (never retried).
const exitNoUser = 64

// dbCredFn reads a variable or the file its _FILE twin names, as the
// official images' entrypoints do. Values never reach argv or output.
const dbCredFn = `v() { eval "x=\${$1:-}"; if [ -z "$x" ]; then eval "f=\${$1_FILE:-}"; if [ -n "$f" ] && [ -r "$f" ]; then x=$(cat "$f"); fi; fi; printf '%s' "$x"; }
`

// mysqlCheckScript logs in over TCP (as the app does) as the app's user
// and prints "1 <version>". $@ = the client names to try.
const mysqlCheckScript = `set -u
` + dbCredFn + `c=""
for n in "$@"; do if command -v "$n" >/dev/null 2>&1; then c="$n"; break; fi; done
[ -n "$c" ] || { echo "the image has no $* client"; exit 64; }
u=$(v MARIADB_USER); [ -n "$u" ] || u=$(v MYSQL_USER)
if [ -n "$u" ]; then
  p=$(v MARIADB_PASSWORD); [ -n "$p" ] || p=$(v MYSQL_PASSWORD)
else
  u=root
  p=$(v MARIADB_ROOT_PASSWORD); [ -n "$p" ] || p=$(v MYSQL_ROOT_PASSWORD)
  if [ -z "$p" ] && [ -z "$(v MARIADB_ALLOW_EMPTY_ROOT_PASSWORD)$(v MYSQL_ALLOW_EMPTY_PASSWORD)" ]; then
    echo "no app user in the container's environment (MARIADB_USER or MYSQL_USER with its password, or the root password)"
    exit 64
  fi
fi
export MYSQL_PWD="$p"
exec "$c" --no-defaults --protocol=tcp -h 127.0.0.1 -u"$u" -N -B -e 'SELECT 1, VERSION()' 2>&1
`

// mongoCheckScript: as MONGO_INITDB_ROOT_USERNAME when it is set (the
// password through the environment, never argv), a listDatabases (needs
// the login when auth is on) and the server's version: "1 <version>".
const mongoCheckScript = `set -u
` + dbCredFn + `command -v mongosh >/dev/null 2>&1 || { echo "the image has no mongosh"; exit 64; }
PCU_DB_USER=$(v MONGO_INITDB_ROOT_USERNAME)
PCU_DB_PASS=$(v MONGO_INITDB_ROOT_PASSWORD)
export PCU_DB_USER PCU_DB_PASS
exec mongosh --quiet --norc --host 127.0.0.1 --port 27017 --eval 'const a = db.getSiblingDB("admin"); if (process.env.PCU_DB_USER) { a.auth(process.env.PCU_DB_USER, process.env.PCU_DB_PASS); } const r = a.runCommand({listDatabases: 1, nameOnly: true}); print(r.ok + " " + a.version())' 2>&1
`

// dbLiveExec is the query that proves s answers ("1 <version>"), nil for
// an engine with none (Elasticsearch).
func dbLiveExec(s dbupgrade.ServicePlan, m *dbMarker) (*runtime.ExecInput, error) {
	switch s.Engine {
	case templates.EnginePostgres:
		su := m.Superusers[s.Service]
		if su == "" || strings.ContainsAny(su, "\x00\n") {
			return nil, errors.New("the upgrade didn't name its superuser")
		}
		return &runtime.ExecInput{Cmd: []string{"psql", "-X", "-A", "-t", "-F", " ", "-h", "/var/run/postgresql", "-U", su, "-d", "postgres", "-c", "select 1, current_setting('server_version_num')::int / 10000"}, User: strconv.Itoa(m.Owners[s.Service][0]), Timeout: 30 * time.Second}, nil
	case templates.EngineMySQL:
		return &runtime.ExecInput{Cmd: []string{"sh", "-c", mysqlCheckScript, "portcullis-dbcheck", "mysql"}, Timeout: 30 * time.Second}, nil
	case templates.EngineMariaDB:
		return &runtime.ExecInput{Cmd: []string{"sh", "-c", mysqlCheckScript, "portcullis-dbcheck", "mariadb", "mysql"}, Timeout: 30 * time.Second}, nil
	case templates.EngineMongo:
		return &runtime.ExecInput{Cmd: []string{"sh", "-c", mongoCheckScript, "portcullis-dbcheck"}, Timeout: 30 * time.Second}, nil
	}
	return nil, nil
}

// parseLiveAnswer reads "1 <version>" (the last such line: a client may
// print a warning first) as the engine's major. out must be redacted
// already: its errors quote it.
func parseLiveAnswer(engine string, out []byte) (templates.Major, error) {
	lines := strings.Split(strings.TrimSpace(string(out)), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		f := strings.Fields(lines[i])
		if len(f) != 2 || f[0] != "1" {
			continue
		}
		if engine == templates.EnginePostgres {
			if m, err := templates.ParseMajor(f[1]); err == nil && !m.Series {
				return m, nil
			}
		} else if m := dbupgrade.ParseSeries(f[1]); !m.IsZero() {
			return m, nil
		}
		return templates.Major{}, fmt.Errorf("its version %q is unreadable", clip(f[1], 60))
	}
	return templates.Major{}, fmt.Errorf("it gave no answer to the query (%q)", clip(oneLineText(string(out)), 200))
}

// dbLiveError is a failed final check: what failed, on which container,
// and the container's last log lines (redacted).
type dbLiveError struct {
	engine, service, container string
	why                        string
	logs                       string
}

func (e *dbLiveError) Error() string {
	c := ""
	if e.container != "" {
		c = " (container " + e.container + ")"
	}
	s := fmt.Sprintf("the final check of %s %s%s failed: %s", dbupgrade.EngineName(e.engine), e.service, c, e.why)
	if e.logs != "" {
		s += "; its last log lines: " + e.logs
	}
	return s
}

// verifyServiceLive is the final check of s (see the top of the file).
func (h *Hub) verifyServiceLive(ctx context.Context, id string, s dbupgrade.ServicePlan, m *dbMarker) error {
	rt := h.rtOf(id)
	fail := func(cid, name, why string) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		e := &dbLiveError{engine: s.Engine, service: s.Service, container: firstNonEmpty(name, shortID(cid)), why: why}
		if cid != "" {
			e.logs = h.dbLastLogs(id, cid)
		}
		return e
	}
	q, err := dbLiveExec(s, m)
	if err != nil {
		return fail("", "", err.Error())
	}
	// Its container running (it may still be coming up).
	var cid, name string
	for start := time.Now(); ; {
		units, err := rt.List(ctx, runtime.Filter{Instance: id, Service: s.Service})
		if err != nil {
			return fail("", "", "listing its containers: "+err.Error())
		}
		cid, name = "", ""
		for _, u := range units {
			if u.State == "running" {
				cid, name = u.ID, u.Name
			} else if cid == "" && name == "" {
				name = u.Name // the one to name when none runs
			}
		}
		if cid != "" {
			break
		}
		if time.Since(start) >= dbRunWait {
			why := "it isn't running"
			if len(units) == 0 {
				why = "it has no container"
			}
			var last string
			for _, u := range units {
				last = u.ID
			}
			return fail(last, name, why)
		}
		if !sleepCtx(ctx, dbRetry) {
			return ctx.Err()
		}
	}
	base, err := rt.Inspect(ctx, cid)
	if err != nil {
		return fail(cid, name, "inspecting it: "+err.Error())
	}
	// stillUp: the same container, running, never restarted since base.
	stillUp := func() string {
		st, err := rt.State(ctx, cid)
		if err != nil {
			return "it is gone: " + err.Error()
		}
		if !st.Running {
			why := fmt.Sprintf("it stopped running (%s, exit code %d)", firstNonEmpty(st.Status, "not running"), st.ExitCode)
			if ui, err := rt.Inspect(ctx, cid); err == nil && ui.OOMKilled {
				why += ", killed for lack of memory (OOM)"
			}
			return why
		}
		ui, err := rt.Inspect(ctx, cid)
		if err != nil {
			return "inspecting it: " + err.Error()
		}
		if ui.RestartCount != base.RestartCount {
			why := fmt.Sprintf("it restarted (restart count %d, was %d)", ui.RestartCount, base.RestartCount)
			if ui.OOMKilled {
				why += ", killed for lack of memory (OOM)"
			}
			return why
		}
		if !base.StartedAt.IsZero() && !ui.StartedAt.Equal(base.StartedAt) {
			return fmt.Sprintf("it restarted (started at %s, was %s)", ui.StartedAt.UTC().Format(time.RFC3339), base.StartedAt.UTC().Format(time.RFC3339))
		}
		return ""
	}
	// answer: the query until it answers (within wait), the version
	// checked; a container that stops meanwhile fails at once.
	answer := func(wait time.Duration) string {
		var last string
		for start := time.Now(); ; {
			res, err := rt.Exec(ctx, cid, *q)
			// The client's output is redacted before any use: every
			// message below may quote it.
			var out string
			if err == nil {
				out = h.dbRedact(id, string(res.Output))
			}
			switch {
			case err != nil:
				last = "the query couldn't run: " + h.dbRedact(id, err.Error())
			case res.ExitCode == exitNoUser:
				return clip(oneLineText(out), 300)
			case res.ExitCode != 0:
				last = fmt.Sprintf("it doesn't answer (exit %d): %s", res.ExitCode, clip(oneLineText(out), 300))
			default:
				got, perr := parseLiveAnswer(s.Engine, []byte(out))
				if perr != nil {
					last = perr.Error()
					break
				}
				if got != s.To {
					return fmt.Sprintf("it runs %s %s, not %s", dbupgrade.EngineName(s.Engine), got, s.To)
				}
				return ""
			}
			if why := stillUp(); why != "" {
				return why + " (before it answered: " + last + ")"
			}
			if time.Since(start) >= wait {
				return last
			}
			if !sleepCtx(ctx, dbRetry) {
				return ctx.Err().Error()
			}
		}
	}
	if q != nil {
		if why := answer(dbAnswerWait); why != "" {
			return fail(cid, name, why)
		}
	}
	// It stays up for the window…
	for end := time.Now().Add(dbSettleWindow); ; {
		if why := stillUp(); why != "" {
			return fail(cid, name, fmt.Sprintf("%s within %s of the check", why, dbSettleWindow))
		}
		left := time.Until(end)
		if left <= 0 {
			break
		}
		if !sleepCtx(ctx, min(dbSettlePoll, left)) {
			return ctx.Err()
		}
	}
	// …and still answers at its end.
	if q != nil {
		if why := answer(3 * dbRetry); why != "" {
			return fail(cid, name, why+" (at the end of the check)")
		}
		if why := stillUp(); why != "" {
			return fail(cid, name, why+" (at the end of the check)")
		}
	}
	return nil
}

// dbLastLogs is the container's last log lines for an error: one line,
// secrets redacted (lines naming a password dropped too: an entrypoint
// prints a generated root password), clipped.
func (h *Hub) dbLastLogs(id, cid string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	raw, err := h.rtOf(id).Logs(ctx, cid, dbLogLines*2, false)
	if err != nil {
		return "(its log can't be read: " + clip(err.Error(), 200) + ")"
	}
	var keep []string
	for _, l := range strings.Split(string(raw), "\n") {
		l = strings.TrimSpace(l)
		if l == "" || strings.Contains(strings.ToLower(l), "password") {
			continue
		}
		keep = append(keep, clipRunes(l, 240))
	}
	if len(keep) > dbLogLines {
		keep = keep[len(keep)-dbLogLines:]
	}
	if len(keep) == 0 {
		return "(its log is empty)"
	}
	return clipRunes(h.dbRedact(id, strings.Join(keep, " | ")), 2400)
}

// dbRedact redacts the instance's secrets from s (hidden whole when they
// can't be read).
func (h *Hub) dbRedact(id, s string) string {
	vals, why := h.redactionSetErr(id)
	return redactOrHide(s, vals, why)
}

func shortID(id string) string {
	if len(id) > 12 {
		return id[:12]
	}
	return id
}
