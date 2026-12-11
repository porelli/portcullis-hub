package templates

import (
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// The database engines the Hub upgrades (contract §13.19 "Engines",
// design 2026-12-08 §2, §2.6): their official images, data paths, units,
// methods and hop rules. templates' tests/validate.py has the same table
// (the shared vectors' "series" and "hops": TestDatabasesVectorHops).

// Database engines.
const (
	EnginePostgres = "postgres"
	EngineMariaDB  = "mariadb"
	EngineMySQL    = "mysql"
	EngineMongo    = "mongo"
	// EngineElasticsearch: a search index the app rebuilds (method
	// rebuild, its volume in derived_volumes): a major upgrade empties it.
	EngineElasticsearch = "elasticsearch"
)

// Database methods.
const (
	MethodPGUpgrade     = "pg_upgrade"
	MethodServerUpgrade = "server_upgrade"
	MethodFCVStepwise   = "fcv_stepwise"
	MethodRebuild       = "rebuild"
)

// Engines are the supported engines, in the order messages list them.
var Engines = []string{EnginePostgres, EngineMariaDB, EngineMySQL, EngineMongo, EngineElasticsearch}

// MySQLDataPath is MariaDB's and MySQL's data directory (the official
// images'); MongoDataPath MongoDB's.
const (
	MySQLDataPath = "/var/lib/mysql"
	MongoDataPath = "/data/db"
	ESDataPath    = "/usr/share/elasticsearch/data"
)

// DatabasePairs are the PostgreSQL hops the helper images carry (from
// major → to majors): internal/dbupgrade's catalogue pins exactly these
// (TestPGUpgradePins), and the shared vectors list them.
var DatabasePairs = map[string]map[int][]int{
	EnginePostgres: {16: {18, 19}, 17: {18, 19}, 18: {19}},
}

// SeriesInfo is one release series of a series engine.
type SeriesInfo struct {
	Major Major
	LTS   bool
}

func lts(v string) SeriesInfo   { return SeriesInfo{Major: MustMajor(v), LTS: true} }
func short(v string) SeriesInfo { return SeriesInfo{Major: MustMajor(v)} }

// EngineSeries are the release series the rules know, oldest first
// (checked 2026-12-08 against mariadb.org's maintenance policy — LTS
// 10.6, 10.11, 11.4, 11.8, 12.3 (GA 2026-05-28), 13.0–13.2 rolling — and
// the MySQL 9.7 manual's "Upgrade Paths": LTS 8.0, 8.4, 9.7, innovation
// 9.0–9.6; MongoDB's majors (checked 2026-12-08 against its "Upgrade a
// Standalone" pages: one major at a time, 6.0 → 7.0 → 8.0 → 9.0, the FCV
// raised each time; the rapid releases are not listed). A series not
// listed has no path.
var EngineSeries = map[string][]SeriesInfo{
	EngineMariaDB: {
		lts("10.6"), short("10.7"), short("10.8"), short("10.9"), short("10.10"), lts("10.11"),
		short("11.0"), short("11.1"), short("11.2"), short("11.3"), lts("11.4"),
		short("11.5"), short("11.6"), short("11.7"), lts("11.8"),
		short("12.0"), short("12.1"), short("12.2"), lts("12.3"),
		short("13.0"), short("13.1"), short("13.2"),
	},
	EngineMySQL: {
		lts("8.0"), lts("8.4"),
		short("9.0"), short("9.1"), short("9.2"), short("9.3"), short("9.4"), short("9.5"), short("9.6"), lts("9.7"),
	},
	EngineMongo: {lts("5.0"), lts("6.0"), lts("7.0"), lts("8.0"), lts("9.0")},
}

// engineSpec is what the rules know about an engine.
type engineSpec struct {
	display string
	repos   map[string]bool
	series  bool // majors are "X.Y" release series
	method  string
	tagRe   *regexp.Regexp
}

func officialRepos(name string) map[string]bool {
	return map[string]bool{name: true, "library/" + name: true, "docker.io/library/" + name: true}
}

var (
	pgTagRe     = regexp.MustCompile(`^([0-9]{1,2})(\.[0-9]+)?(-.*)?$`)
	seriesTagRe = regexp.MustCompile(`^([0-9]{1,3})\.([0-9]{1,3})(\.[0-9]+)*(-.*)?$`)
	esTagRe     = regexp.MustCompile(`^([0-9]{1,2})\.[0-9]+\.[0-9]+(-.*)?$`)
)

var engineSpecs = map[string]engineSpec{
	// The official image only: extension images such as immich's are not
	// (they need method dump, a later plan).
	EnginePostgres: {display: "PostgreSQL", repos: officialRepos("postgres"), method: MethodPGUpgrade, tagRe: pgTagRe},
	EngineMariaDB:  {display: "MariaDB", repos: officialRepos("mariadb"), series: true, method: MethodServerUpgrade, tagRe: seriesTagRe},
	EngineMySQL:    {display: "MySQL", repos: officialRepos("mysql"), series: true, method: MethodServerUpgrade, tagRe: seriesTagRe},
	EngineMongo:    {display: "MongoDB", repos: officialRepos("mongo"), series: true, method: MethodFCVStepwise, tagRe: seriesTagRe},
	// The official image on Docker Hub, or Elastic's own registry.
	EngineElasticsearch: {display: "Elasticsearch", repos: map[string]bool{"elasticsearch": true, "library/elasticsearch": true, "docker.io/library/elasticsearch": true, "docker.elastic.co/elasticsearch/elasticsearch": true}, method: MethodRebuild, tagRe: esTagRe},
}

// KnownEngine reports whether e is a supported engine.
func KnownEngine(e string) bool { _, ok := engineSpecs[e]; return ok }

// EngineDisplayName is the engine's name for people.
func EngineDisplayName(e string) string {
	if s, ok := engineSpecs[e]; ok {
		return s.display
	}
	return e
}

// EngineMethod is the engine's (only) method ("" = unknown engine).
func EngineMethod(e string) string { return engineSpecs[e].method }

// EngineSeriesUnit reports whether e's majors are release series.
func EngineSeriesUnit(e string) bool { return engineSpecs[e].series }

// EngineImage reports whether ref is an official server image of e.
func EngineImage(e, ref string) bool { return engineSpecs[e].repos[ImageRepo(ref)] }

// ImageEngine is the engine whose official image ref is ("" = none).
func ImageEngine(ref string) string {
	for _, e := range Engines {
		if EngineImage(e, ref) {
			return e
		}
	}
	return ""
}

// ImageMajor is the major of e's image ref from its tag (zero: none).
func ImageMajor(e, ref string) Major {
	s, ok := engineSpecs[e]
	if !ok {
		return Major{}
	}
	m := s.tagRe.FindStringSubmatch(ImageTag(ref))
	if m == nil {
		return Major{}
	}
	n, _ := strconv.Atoi(m[1])
	if !s.series {
		return PG(n)
	}
	y, _ := strconv.Atoi(m[2])
	return SeriesOf(n, y)
}

// EngineDataPaths are e's data paths (the official images' mount
// targets): PostgreSQL's two layouts, the others' one.
func EngineDataPaths(e string) []string {
	switch e {
	case EnginePostgres:
		return []string{PGDataFlat, PGDataVersioned}
	case EngineMariaDB, EngineMySQL:
		return []string{MySQLDataPath}
	case EngineMongo:
		return []string{MongoDataPath}
	case EngineElasticsearch:
		return []string{ESDataPath}
	}
	return nil
}

// EngineDataPath is the data path major m of e must use.
func EngineDataPath(e string, m Major) string {
	if e == EnginePostgres {
		return PGLayoutPath(m.N)
	}
	if ps := EngineDataPaths(e); len(ps) > 0 {
		return ps[0]
	}
	return ""
}

func seriesIndex(e string, m Major) int {
	return slices.IndexFunc(EngineSeries[e], func(s SeriesInfo) bool { return s.Major == m })
}

func nextLTS(e string, i int) int {
	ss := EngineSeries[e]
	for j := i + 1; j < len(ss); j++ {
		if ss[j].LTS {
			return j
		}
	}
	return -1
}

// HopAllowed reports whether the engine's rules allow one upgrade hop
// from a to b (design §2.6, P2-R3):
//   - postgres: a hop the helper images carry;
//   - mariadb: the next series, or an LTS to the next LTS;
//   - mysql: an LTS to the next LTS; an innovation release to the next
//     innovation release or the next LTS (never skipping an LTS);
//   - mongo: the next major only;
//   - elasticsearch (method rebuild): any older major (the index is
//     emptied and rebuilt by the app, never migrated).
func HopAllowed(e string, a, b Major) bool {
	if e == EnginePostgres {
		return !a.Series && !b.Series && slices.Contains(DatabasePairs[e][a.N], b.N)
	}
	if e == EngineElasticsearch {
		return !a.Series && !b.Series && a.N >= 5 && a.N < b.N
	}
	ia, ib := seriesIndex(e, a), seriesIndex(e, b)
	if ia < 0 || ib <= ia {
		return false
	}
	ss := EngineSeries[e]
	switch e {
	case EngineMariaDB:
		return ib == ia+1 || (ss[ia].LTS && ss[ib].LTS && ib == nextLTS(e, ia))
	case EngineMySQL:
		if ss[ia].LTS {
			return ss[ib].LTS && ib == nextLTS(e, ia)
		}
		return ib == ia+1 || ib == nextLTS(e, ia)
	case EngineMongo:
		return ib == ia+1
	}
	return false
}

// MaxHops bounds a path.
const MaxHops = 6

// EnginePath is the shortest chain of allowed hops from a to b (the
// hops' targets, b last; nil: none), every intermediate series one that
// via accepts (nil: any).
func EnginePath(e string, a, b Major, via func(Major) bool) []Major {
	if HopAllowed(e, a, b) {
		return []Major{b}
	}
	if e == EnginePostgres || e == EngineElasticsearch {
		return nil
	}
	type node struct {
		m    Major
		path []Major
	}
	queue := []node{{m: a}}
	seen := map[Major]bool{a: true}
	for len(queue) > 0 {
		n := queue[0]
		queue = queue[1:]
		if len(n.path) >= MaxHops {
			continue
		}
		for _, s := range EngineSeries[e] {
			c := s.Major
			if seen[c] || b.Less(c) || !HopAllowed(e, n.m, c) {
				continue
			}
			p := append(append([]Major{}, n.path...), c)
			if c == b {
				return p
			}
			if via != nil && !via(c) {
				continue
			}
			seen[c] = true
			queue = append(queue, node{m: c, path: p})
		}
	}
	return nil
}

// hopRulesText is the engine's rules, for refusals.
func hopRulesText(e string) string {
	switch e {
	case EnginePostgres:
		return "supported: " + pairsText(e)
	case EngineMariaDB:
		return "MariaDB upgrades to the next release series, or from an LTS to the next LTS"
	case EngineMySQL:
		return "MySQL upgrades from an LTS to the next LTS, or from an innovation release to the next one or the next LTS"
	case EngineMongo:
		return "MongoDB upgrades one major at a time"
	case EngineElasticsearch:
		return "Elasticsearch's index is rebuilt from any older major"
	}
	return "unknown engine"
}

// pairsText lists PostgreSQL's hops ("16 → 18, 16 → 19, …").
func pairsText(engine string) string {
	var hops []string
	froms := make([]int, 0, len(DatabasePairs[engine]))
	for f := range DatabasePairs[engine] {
		froms = append(froms, f)
	}
	slices.Sort(froms)
	for _, f := range froms {
		for _, t := range DatabasePairs[engine][f] {
			hops = append(hops, fmt.Sprintf("%d → %d", f, t))
		}
	}
	return strings.Join(hops, ", ")
}
