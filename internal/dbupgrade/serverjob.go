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

// The engines upgraded by their own servers (contract §13.19 "MariaDB and
// MySQL", "MongoDB"; plans 2 and 3): each hop is run by a fixed script
// (mysql.sh, mongo.sh: this package embeds them) in the engine's own
// official image as a no-network job; the rollback is the backup (none of
// them downgrades upgraded data, P2-R2).

//go:embed mysql.sh
var mysqlScript string

//go:embed mongo.sh
var mongoScript string

// MySQLScript is the MariaDB and MySQL job's script (the same for core's
// databases); MongoScript MongoDB's.
func MySQLScript() string { return mysqlScript }

// MongoScript is MongoDB's job script.
func MongoScript() string { return mongoScript }

// The server jobs' mounts and journal.
const (
	MySQLJobMount    = templates.MySQLDataPath
	MongoJobMount    = templates.MongoDataPath
	MySQLJournal     = ".portcullis-upgrade.state"
	ServerJournal    = MySQLJournal
	mysqlSockets     = 16 << 20
	serverScriptName = "portcullis-dbupgrade"
)

// CmdPrepare is mongo.sh's: an older FCV raised to the data's own major.
const CmdPrepare = "prepare"

// MySQLFamily reports whether engine is MariaDB or MySQL.
func MySQLFamily(engine string) bool {
	return engine == templates.EngineMariaDB || engine == templates.EngineMySQL
}

// ServerEngine reports whether engine is upgraded by its own server in a
// job of its image (MariaDB, MySQL, MongoDB).
func ServerEngine(engine string) bool { return MySQLFamily(engine) || engine == templates.EngineMongo }

// VersionRecorded reports whether engine writes its data's version into
// the data directory (the probe reads it): MongoDB doesn't (its FCV is
// read by the trial and the job).
func VersionRecorded(engine string) bool {
	return engine != templates.EngineMongo && engine != templates.EngineElasticsearch
}

// Rebuilt reports whether engine's data is a derived index the app
// rebuilds (method rebuild): its upgrade empties the volume, the backup
// doesn't hold it, there is no trial and no journal.
func Rebuilt(engine string) bool { return engine == templates.EngineElasticsearch }

// CmdRebuild empties a rebuilt engine's volume.
const CmdRebuild = "rebuild"

// rebuildScript empties the volume (every entry, dot files included) as
// the data's owner, never as root.
const rebuildScript = `set -eu
[ "$(id -u)" != 0 ] || { echo "PCU refused=the job never runs as root"; exit 2; }
[ "${1:-}" = rebuild ] || { echo "PCU refused=usage: rebuild"; exit 2; }
V="$PCU_VOLUME"
[ -d "$V" ] || { echo "PCU refused=no volume at $V"; exit 2; }
echo "PCU phase=rebuild pct=10"
rm -rf -- "$V"/* "$V"/.[!.]* "$V"/..?* 2>/dev/null || true
if [ -n "$(ls -A "$V")" ]; then echo "PCU error=the volume isn't empty"; echo "PCU result=committed"; exit 5; fi
echo "PCU phase=done pct=100"
echo "PCU result=ok method=rebuild"
`

// RebuildJob empties a rebuilt engine's data volume (the derived index)
// in its new image, as the data's owner, with the upgrade job's isolation.
func RebuildJob(image, engine, volume string, uid, gid int, instance string) runtime.JobSpec {
	mount := templates.EngineDataPath(engine, Major{})
	return runtime.JobSpec{
		Image:      image,
		Entrypoint: []string{"/bin/sh", "-c", rebuildScript, serverScriptName},
		Cmd:        []string{CmdRebuild},
		User:       fmt.Sprintf("%d:%d", uid, gid),
		Env:        []string{"PCU_ENGINE=" + engine, "PCU_VOLUME=" + mount},
		Volume:     runtime.VolumeMount{Name: volume, Target: mount},
		Tmpfs:      map[string]int64{"/tmp": jobTmp},
		Label:      JobLabelPrefix + instance,
		Pids:       jobPids,
		Memory:     jobMemory,
		Timeout:    jobTimeout,
	}
}

// ServerJob is the job running the engine's script cmd in image (a
// server of the engine, pinned by digest) on volume as uid:gid (contract
// §6 "Upgrade jobs"): no network, no capability, read-only root, tmpfs
// /tmp (and /run/mysqld), only the volume. check=false skips the data
// check (P1-R7).
func ServerJob(image, engine, volume string, uid, gid int, cmd string, from, to Major, check bool, instance string) runtime.JobSpec {
	c := "1"
	if !check {
		c = "0"
	}
	script, mount, tmpfs := mysqlScript, MySQLJobMount, map[string]int64{"/tmp": jobTmp, "/run/mysqld": mysqlSockets}
	if engine == templates.EngineMongo {
		script, mount, tmpfs = mongoScript, MongoJobMount, map[string]int64{"/tmp": jobTmp}
	}
	return runtime.JobSpec{
		Image:      image,
		Entrypoint: []string{"/bin/sh", "-c", script, serverScriptName},
		Cmd:        []string{cmd},
		User:       fmt.Sprintf("%d:%d", uid, gid),
		Env:        []string{"PCU_ENGINE=" + engine, "PCU_FROM=" + from.String(), "PCU_TO=" + to.String(), "PCU_CHECK=" + c},
		Volume:     runtime.VolumeMount{Name: volume, Target: mount},
		Tmpfs:      tmpfs,
		Label:      JobLabelPrefix + instance,
		Pids:       jobPids,
		Memory:     jobMemory,
		Timeout:    jobTimeout,
	}
}

// ServerPhaseLabel is a server job's phase text for the progress detail.
func ServerPhaseLabel(engine, phase string) string {
	switch phase {
	case "preflight":
		return "checking the data"
	case "upgrade":
		switch engine {
		case templates.EngineMariaDB:
			return "mariadb-upgrade (the new server upgrades the data)"
		case templates.EngineMongo:
			return "starting the new server on the data"
		}
		return "the new server upgrades the data as it starts"
	case "fcv":
		return "raising the featureCompatibilityVersion"
	case "check":
		if engine == templates.EngineMongo {
			return "validating every collection"
		}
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
	case templates.EngineMongo:
		return []string{"WiredTiger", ServerJournal}
	case templates.EngineElasticsearch:
		return []string{"node.lock"}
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

// ReadProbeFor judges engine's probe files (VolumeRead of ProbePathsFor) —
// MongoDB: the data's owner and the journal only (no version record):
// MariaDB's mariadb_upgrade_info (or the older mysql_upgrade_info), the
// version that last upgraded the data; MySQL's mysql_upgrade_history,
// its last server version. Data without its version record (the engine's
// marker file present) is an error: the version can't be known.
func ReadProbeFor(engine string, files map[string]runtime.VolumeFile) (Probe, error) {
	switch engine {
	case templates.EngineMariaDB, templates.EngineMySQL, templates.EngineMongo:
	case templates.EngineElasticsearch:
		// A derived index: its owner only (none: an empty volume).
		var p Probe
		if f, ok := files["node.lock"]; ok {
			p.UID, p.GID, p.Layout = f.UID, f.GID, "present"
		}
		return p, nil
	default:
		return ReadProbe(files)
	}
	var p Probe
	if j, ok := files[ServerJournal]; ok {
		p.Journal = string(j.Data)
	}
	if engine == templates.EngineMongo {
		// No version record: the owner (WiredTiger's) and the journal only.
		if f, ok := files["WiredTiger"]; ok {
			p.UID, p.GID = f.UID, f.GID
		}
		return p, nil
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

// kernelExclusions are host kernels an engine's major refuses (design
// §2.4 "host requirements"): every MongoDB 8.x and 9.x release refuses to
// start (or crashes) on Linux 6.19 to 7.0.13 inclusive, 7.0.14 being the
// first fixed kernel (tcmalloc and the kernel's rseq change,
// SERVER-121912; the table of SERVER-125742; the templates' Dependabot
// notes). to is exclusive.
var kernelExclusions = []struct {
	engine   string
	major    int // the majors' first number
	from, to [3]int
	why      string
}{
	{templates.EngineMongo, 8, [3]int{6, 19, 0}, [3]int{7, 0, 14}, "MongoDB 8 refuses Linux kernels 6.19 to 7.0.13 (SERVER-121912)"},
	{templates.EngineMongo, 9, [3]int{6, 19, 0}, [3]int{7, 0, 14}, "MongoDB 9 refuses Linux kernels 6.19 to 7.0.13 (SERVER-121912)"},
}

var kernelRe = regexp.MustCompile(`^([0-9]+)\.([0-9]+)(?:\.([0-9]+))?`)

func lessKernel(a, b [3]int) bool {
	for i := range a {
		if a[i] != b[i] {
			return a[i] < b[i]
		}
	}
	return false
}

// HostRefusal is why a hop to engine's major to can't run on a host whose
// kernel release is kernel ("" = it can). An unreadable kernel refuses a
// hop that has exclusions (fail closed).
func HostRefusal(engine string, to Major, kernel string) string {
	for _, x := range kernelExclusions {
		if x.engine != engine || to.N != x.major {
			continue
		}
		m := kernelRe.FindStringSubmatch(kernel)
		if m == nil {
			return fmt.Sprintf("the host's kernel version %q can't be read: %s", kernel, x.why)
		}
		var k [3]int
		for i := 0; i < 3; i++ {
			k[i], _ = strconv.Atoi(m[i+1])
		}
		if !lessKernel(k, x.from) && lessKernel(k, x.to) {
			return fmt.Sprintf("this host runs Linux %s: %s", kernel, x.why)
		}
	}
	return ""
}
