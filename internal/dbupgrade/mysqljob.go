package dbupgrade

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/templates"
)

// MariaDB and MySQL (contract §13.19 "MariaDB and MySQL", plan 2): the
// engine step is the target server's own upgrade, run by mysql.sh (this
// package embeds it) in the engine's own image as a no-network job; the
// rollback is the backup (neither engine downgrades upgraded system
// tables, P2-R2).

//go:embed mysql.sh
var mysqlScript string

// MySQLScript is the job's script (the same for core's databases).
func MySQLScript() string { return mysqlScript }

// The MySQL-family job's mount and journal.
const (
	MySQLJobMount   = templates.MySQLDataPath
	MySQLJournal    = ".portcullis-upgrade.state"
	mysqlSockets    = 16 << 20
	mysqlScriptName = "portcullis-dbupgrade"
)

// MySQLFamily reports whether engine is MariaDB or MySQL.
func MySQLFamily(engine string) bool {
	return engine == templates.EngineMariaDB || engine == templates.EngineMySQL
}

// MySQLJob is the job running mysql.sh's cmd in image (a server of the
// engine, pinned by digest) on volume as uid:gid (contract §6 "Upgrade
// jobs"): no network, no capability, read-only root, tmpfs /tmp and
// /run/mysqld, only the volume. check=false skips the table check (the
// data check, P1-R7).
func MySQLJob(image, engine, volume string, uid, gid int, cmd string, from, to Major, check bool, instance string) runtime.JobSpec {
	c := "1"
	if !check {
		c = "0"
	}
	return runtime.JobSpec{
		Image:      image,
		Entrypoint: []string{"/bin/sh", "-c", mysqlScript, mysqlScriptName},
		Cmd:        []string{cmd},
		User:       fmt.Sprintf("%d:%d", uid, gid),
		Env:        []string{"PCU_ENGINE=" + engine, "PCU_FROM=" + from.String(), "PCU_TO=" + to.String(), "PCU_CHECK=" + c},
		Volume:     runtime.VolumeMount{Name: volume, Target: MySQLJobMount},
		Tmpfs:      map[string]int64{"/tmp": jobTmp, "/run/mysqld": mysqlSockets},
		Label:      JobLabelPrefix + instance,
		Pids:       jobPids,
		Memory:     jobMemory,
		Timeout:    jobTimeout,
	}
}

// MySQLPhaseLabel is a mysql.sh phase's text for the progress detail.
func MySQLPhaseLabel(engine, phase string) string {
	switch phase {
	case "preflight":
		return "checking the data"
	case "upgrade":
		if engine == templates.EngineMariaDB {
			return "mariadb-upgrade (the new server upgrades the data)"
		}
		return "the new server upgrades the data as it starts"
	case "check":
		return "checking every table (CHECK TABLE)"
	case "done":
		return "done"
	case "trial-start":
		return "starting the old server on the copy"
	case "trial-done":
		return "the copy answered"
	}
	return phase
}

// ProbePathsFor are the files engine's probe reads.
func ProbePathsFor(engine string) []string {
	switch engine {
	case templates.EngineMariaDB:
		return []string{"mariadb_upgrade_info", "mysql_upgrade_info", "aria_log_control", MySQLJournal}
	case templates.EngineMySQL:
		return []string{"mysql_upgrade_history", "auto.cnf", MySQLJournal}
	}
	return ProbePaths()
}

var seriesTextRe = regexp.MustCompile(`^([0-9]{1,3})\.([0-9]{1,3})(\.[0-9]+)*`)

// ParseSeries is the release series a server version text starts with
// (zero: none): "11.8.10-MariaDB" → 11.8.
func ParseSeries(s string) Major {
	m := seriesTextRe.FindStringSubmatch(s)
	if m == nil {
		return Major{}
	}
	x, _ := strconv.Atoi(m[1])
	y, _ := strconv.Atoi(m[2])
	return templates.SeriesOf(x, y)
}

// ReadProbeFor judges engine's probe files (VolumeRead of ProbePathsFor):
// MariaDB's mariadb_upgrade_info (or the older mysql_upgrade_info), the
// version that last upgraded the data; MySQL's mysql_upgrade_history,
// its last server version. Data without its version record (the engine's
// marker file present) is an error: the version can't be known.
func ReadProbeFor(engine string, files map[string]runtime.VolumeFile) (Probe, error) {
	switch engine {
	case templates.EngineMariaDB, templates.EngineMySQL:
	default:
		return ReadProbe(files)
	}
	var p Probe
	if j, ok := files[MySQLJournal]; ok {
		p.Journal = string(j.Data)
	}
	if engine == templates.EngineMariaDB {
		for _, name := range []string{"mariadb_upgrade_info", "mysql_upgrade_info"} {
			f, ok := files[name]
			if !ok {
				continue
			}
			m := ParseSeries(string(f.Data))
			if m.IsZero() {
				return p, fmt.Errorf("%s is unreadable", name)
			}
			p.Major, p.UID, p.GID = m, f.UID, f.GID
			return p, nil
		}
		if _, ok := files["aria_log_control"]; ok {
			return p, fmt.Errorf("the data has no mariadb_upgrade_info: its version can't be known")
		}
		return p, nil
	}
	f, ok := files["mysql_upgrade_history"]
	if !ok {
		if _, ok := files["auto.cnf"]; ok {
			return p, fmt.Errorf("the data has no mysql_upgrade_history: its version can't be known")
		}
		return p, nil
	}
	var h struct {
		History []struct {
			Version string `json:"version"`
		} `json:"upgrade_history"`
	}
	if err := json.Unmarshal(f.Data, &h); err != nil || len(h.History) == 0 {
		return p, fmt.Errorf("mysql_upgrade_history is unreadable")
	}
	m := ParseSeries(h.History[len(h.History)-1].Version)
	if m.IsZero() {
		return p, fmt.Errorf("mysql_upgrade_history's last version is unreadable")
	}
	p.Major, p.UID, p.GID = m, f.UID, f.GID
	return p, nil
}

// Reversible reports whether engine's job can undo a stopped upgrade
// whose journal this is (PostgreSQL before its commit point); else the
// backup is restored.
func Reversible(engine, journal string) bool {
	return engine == templates.EnginePostgres && journal != "" && !JournalCommitted(journal)
}
