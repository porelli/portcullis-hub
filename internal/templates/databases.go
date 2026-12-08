package templates

import (
	"fmt"
	"path"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"
)

// The `databases:` block (contract §13.19 "Databases and major upgrades",
// design 2026-12-08): every database server a template bundles, with the
// major its version runs, the majors its app works with and the majors it
// can be upgraded from. Its rules are templates' tests/validate.py
// check_databases rule for rule (the shared vectors in
// testdata/dbupgrade_vectors.json: TestDatabasesVectors).

// Database engines (plan 1: postgres; the others come with their plans).
const EnginePostgres = "postgres"

// Database methods.
const MethodPGUpgrade = "pg_upgrade"

// HookDBUpgraded runs after a database major upgrade, before it is
// committed (§13.8, §13.19): a failure rolls the upgrade back. Not
// exclusive (it may be combined with start).
const HookDBUpgraded = "db_upgraded"

// MaxDatabases bounds the block.
const MaxDatabases = 8

// DatabasePairs are the upgrade hops each engine's helper images carry
// (engine → from major → to majors): internal/dbupgrade's catalogue pins
// exactly these (TestPGUpgradePins), and the shared vectors list them.
var DatabasePairs = map[string]map[int][]int{
	EnginePostgres: {16: {18}, 17: {18}},
}

// postgresRepos are the image repositories the Hub knows as PostgreSQL
// servers (the official image; extension images such as immich's are
// not: they need method dump, a later plan).
var postgresRepos = map[string]bool{"postgres": true, "library/postgres": true, "docker.io/library/postgres": true}

// Postgres data paths (the official images' layouts).
const (
	PGDataFlat      = "/var/lib/postgresql/data"
	PGDataVersioned = "/var/lib/postgresql"
)

// Database is one databases[] entry.
type Database struct {
	Service     string `yaml:"service" json:"service"`
	Engine      string `yaml:"engine" json:"engine"`
	Major       int    `yaml:"major" json:"major"`
	Volume      string `yaml:"volume" json:"volume"`
	DataPath    string `yaml:"data_path" json:"data_path"`
	RunsWith    []int  `yaml:"runs_with" json:"runs_with,omitempty"`
	UpgradeFrom []int  `yaml:"upgrade_from" json:"upgrade_from,omitempty"`
	Method      string `yaml:"method" json:"method,omitempty"`
	// Clients are services on the server's image (one-shot tools) that
	// move in lockstep with it: the pin pins them too.
	Clients []string `yaml:"clients" json:"clients,omitempty"`
	// DatabaseOnlyBackup: the upgrade may back up only the database
	// volumes (big apps, ruling 4).
	DatabaseOnlyBackup bool             `yaml:"database_only_backup" json:"database_only_backup,omitempty"`
	Verify             []DatabaseVerify `yaml:"verify" json:"verify,omitempty"`
}

// DatabaseVerify names a hook (when: [db_upgraded]) that checks the app
// after an upgrade.
type DatabaseVerify struct {
	Hook string `yaml:"hook" json:"hook"`
}

// UnmarshalYAML decodes strictly (unknown keys are refused).
func (d *Database) UnmarshalYAML(n *yaml.Node) error {
	type plain Database
	return strictDecode(n, (*plain)(d))
}

// UnmarshalYAML decodes strictly.
func (v *DatabaseVerify) UnmarshalYAML(n *yaml.Node) error {
	type plain DatabaseVerify
	return strictDecode(n, (*plain)(v))
}

// EffectiveMethod is the method, or the engine's default.
func (d *Database) EffectiveMethod() string {
	if d.Method == "" {
		return MethodPGUpgrade
	}
	return d.Method
}

// EffectiveRunsWith is runs_with, or [major].
func (d *Database) EffectiveRunsWith() []int {
	if len(d.RunsWith) == 0 {
		return []int{d.Major}
	}
	return d.RunsWith
}

// RunsWithMajor reports whether the template's app works with major m.
func (d *Database) RunsWithMajor(m int) bool { return slices.Contains(d.EffectiveRunsWith(), m) }

// CanUpgradeFrom reports whether the template declares major m as one it
// upgrades from and a helper carries the hop.
func (d *Database) CanUpgradeFrom(m int) bool {
	return slices.Contains(d.UpgradeFrom, m) && slices.Contains(DatabasePairs[d.Engine][m], d.Major)
}

// PGLayoutPath is the data path of PostgreSQL major m's official image.
func PGLayoutPath(m int) string {
	if m >= 18 {
		return PGDataVersioned
	}
	return PGDataFlat
}

// PGDataFor is PGDATA of major m with its official layout.
func PGDataFor(m int) string {
	if m >= 18 {
		return fmt.Sprintf("%s/%d/docker", PGDataVersioned, m)
	}
	return PGDataFlat
}

// Database returns the entry for service svc (nil: none).
func (m *Manifest) Database(svc string) *Database {
	for i := range m.Databases {
		if m.Databases[i].Service == svc {
			return &m.Databases[i]
		}
	}
	return nil
}

// dbService is the part of a compose service the rules read.
type dbService struct {
	Image       string    `yaml:"image"`
	Volumes     []any     `yaml:"volumes"`
	Environment yaml.Node `yaml:"environment"`
}

// ImageRepo is ref's repository (no tag, no digest).
func ImageRepo(ref string) string {
	ref, _, _ = strings.Cut(ref, "@")
	if i := strings.LastIndex(ref, ":"); i > strings.LastIndex(ref, "/") {
		ref = ref[:i]
	}
	return ref
}

// ImageTag is ref's tag ("" = none).
func ImageTag(ref string) string {
	ref, _, _ = strings.Cut(ref, "@")
	if i := strings.LastIndex(ref, ":"); i > strings.LastIndex(ref, "/") {
		return ref[i+1:]
	}
	return ""
}

var pgTagRe = regexp.MustCompile(`^([0-9]{1,2})(\.[0-9]+)?(-.*)?$`)

// PostgresImage reports whether ref is an image the Hub knows as a
// PostgreSQL server.
func PostgresImage(ref string) bool { return postgresRepos[ImageRepo(ref)] }

// PostgresMajor is the major of a PostgreSQL image's tag (0 = none).
func PostgresMajor(ref string) int {
	m := pgTagRe.FindStringSubmatch(ImageTag(ref))
	if m == nil {
		return 0
	}
	n, _ := strconv.Atoi(m[1])
	return n
}

// volumeMount is one service mount: a named volume key (or "" for a
// bind / anonymous mount) and its target.
type volumeMount struct{ source, target string }

func parseMounts(vs []any) []volumeMount {
	var out []volumeMount
	for _, v := range vs {
		switch x := v.(type) {
		case string:
			parts := strings.Split(x, ":")
			if len(parts) >= 2 {
				out = append(out, volumeMount{source: parts[0], target: parts[1]})
			} else {
				out = append(out, volumeMount{target: parts[0]})
			}
		case map[string]any:
			src, _ := x["source"].(string)
			tgt, _ := x["target"].(string)
			if ty, _ := x["type"].(string); ty != "" && ty != "volume" {
				src = "/" + strings.TrimPrefix(src, "/") // a bind: never a named volume
			}
			out = append(out, volumeMount{source: src, target: tgt})
		}
	}
	return out
}

// isNamedVolume reports whether a mount source is a compose volume key.
func isNamedVolume(src string) bool {
	return src != "" && !strings.HasPrefix(src, "/") && !strings.HasPrefix(src, ".") && !strings.HasPrefix(src, "~") && !strings.HasPrefix(src, "$")
}

// envValue is the service's environment value of k ("", false: unset).
func envValue(n *yaml.Node, k string) (string, bool) {
	switch n.Kind {
	case yaml.MappingNode:
		for i := 0; i+1 < len(n.Content); i += 2 {
			if n.Content[i].Value == k {
				return n.Content[i+1].Value, true
			}
		}
	case yaml.SequenceNode:
		for _, c := range n.Content {
			if key, val, ok := strings.Cut(c.Value, "="); ok && key == k {
				return val, true
			}
		}
	}
	return "", false
}

func intsText(xs []int) string {
	s := make([]string, len(xs))
	for i, x := range xs {
		s[i] = strconv.Itoa(x)
	}
	return strings.Join(s, ", ")
}

// pairsText lists an engine's hops ("16 → 18, 17 → 18").
func pairsText(engine string) string {
	var hops []string
	froms := make([]int, 0, len(DatabasePairs[engine]))
	for f := range DatabasePairs[engine] {
		froms = append(froms, f)
	}
	sort.Ints(froms)
	for _, f := range froms {
		for _, t := range DatabasePairs[engine][f] {
			hops = append(hops, fmt.Sprintf("%d → %d", f, t))
		}
	}
	return strings.Join(hops, ", ")
}

type dbComposeDoc struct {
	Services map[string]dbService `yaml:"services"`
	Volumes  map[string]any       `yaml:"volumes"`
}

// ValidateDatabases checks the databases block against compose.yml and
// the manifest's hooks (contract §13.19): what the Hub enforces at load.
// The first problem is returned.
func ValidateDatabases(m *Manifest, compose []byte) error {
	_, err := checkDatabases(m, compose)
	return err
}

// LintDatabases is ValidateDatabases plus the completeness rules the
// templates' lint enforces (validate.py): every PostgreSQL server with a
// data volume is declared, every other service on a declared server's
// image is one of its clients. The Hub doesn't refuse a template for
// them at load: an undeclared server just isn't upgraded (as before the
// block existed).
func LintDatabases(m *Manifest, compose []byte) error {
	st, err := checkDatabases(m, compose)
	if err != nil {
		return err
	}
	return st.complete()
}

type dbCheck struct {
	doc          dbComposeDoc
	listed       map[string]bool
	clientOf     map[string]bool
	serverImages map[string]string // image → database service
}

func checkDatabases(m *Manifest, compose []byte) (*dbCheck, error) {
	var doc dbComposeDoc
	if err := yaml.Unmarshal(compose, &doc); err != nil {
		return nil, fmt.Errorf("compose.yml: %v", err)
	}
	if len(m.Databases) > MaxDatabases {
		return nil, fmt.Errorf("databases: at most %d entries", MaxDatabases)
	}
	hooks := map[string]*Hook{}
	for i := range m.Hooks {
		hooks[m.Hooks[i].Name] = &m.Hooks[i]
	}
	listed := map[string]bool{}
	clientOf := map[string]bool{}
	serverImages := map[string]string{} // image → database service
	for i := range m.Databases {
		d := &m.Databases[i]
		at := fmt.Sprintf("databases[%d]", i)
		svc, ok := doc.Services[d.Service]
		if d.Service == "" || !ok {
			return nil, fmt.Errorf("%s: service %q is not a compose service", at, d.Service)
		}
		if listed[d.Service] {
			return nil, fmt.Errorf("%s: service %q is listed twice", at, d.Service)
		}
		listed[d.Service] = true
		at = fmt.Sprintf("%s (%s)", at, d.Service)
		if d.Engine != EnginePostgres {
			return nil, fmt.Errorf("%s: engine %q is not supported (postgres)", at, d.Engine)
		}
		if d.EffectiveMethod() != MethodPGUpgrade {
			return nil, fmt.Errorf("%s: method %q is not supported (pg_upgrade)", at, d.Method)
		}
		if !PostgresImage(svc.Image) {
			return nil, fmt.Errorf("%s: its image %q is not a postgres image (docker.io/library/postgres)", at, svc.Image)
		}
		if got := PostgresMajor(svc.Image); got == 0 || got != d.Major {
			return nil, fmt.Errorf("%s: major %d doesn't match its image %q", at, d.Major, svc.Image)
		}
		if _, ok := doc.Volumes[d.Volume]; d.Volume == "" || !ok {
			return nil, fmt.Errorf("%s: volume %q is not one of the template's named volumes", at, d.Volume)
		}
		mounted := false
		for _, mt := range parseMounts(svc.Volumes) {
			if mt.source == d.Volume && path.Clean(mt.target) == d.DataPath {
				mounted = true
			}
		}
		if !mounted {
			return nil, fmt.Errorf("%s: the service doesn't mount volume %q at data_path %q", at, d.Volume, d.DataPath)
		}
		if want := PGLayoutPath(d.Major); d.DataPath != want {
			return nil, fmt.Errorf("%s: PostgreSQL %d's data_path must be %s (the official image's layout)", at, d.Major, want)
		}
		if v, ok := envValue(&svc.Environment, "PGDATA"); ok && v != PGDataFor(d.Major) {
			return nil, fmt.Errorf("%s: PGDATA must be %s (or unset)", at, PGDataFor(d.Major))
		}
		if !d.RunsWithMajor(d.Major) {
			return nil, fmt.Errorf("%s: runs_with must contain major %d", at, d.Major)
		}
		for _, r := range d.EffectiveRunsWith() {
			if r > d.Major {
				return nil, fmt.Errorf("%s: runs_with %d is newer than major %d", at, r, d.Major)
			}
			if r != d.Major && !slices.Contains(d.UpgradeFrom, r) {
				return nil, fmt.Errorf("%s: runs_with %d is neither major nor in upgrade_from", at, r)
			}
		}
		seen := map[int]bool{}
		for _, f := range d.UpgradeFrom {
			if seen[f] {
				return nil, fmt.Errorf("%s: upgrade_from lists %d twice", at, f)
			}
			seen[f] = true
			if f >= d.Major {
				return nil, fmt.Errorf("%s: upgrade_from %d must be older than major %d", at, f, d.Major)
			}
			if !slices.Contains(DatabasePairs[d.Engine][f], d.Major) {
				return nil, fmt.Errorf("%s: there is no upgrade path from PostgreSQL %d to %d (supported: %s)", at, f, d.Major, pairsText(d.Engine))
			}
		}
		for _, c := range d.Clients {
			cs, ok := doc.Services[c]
			if !ok {
				return nil, fmt.Errorf("%s: client %q is not a compose service", at, c)
			}
			if c == d.Service || m.Database(c) != nil {
				return nil, fmt.Errorf("%s: client %q is itself a database", at, c)
			}
			if cs.Image != svc.Image {
				return nil, fmt.Errorf("%s: client %q must use the server's image %q", at, c, svc.Image)
			}
			for _, mt := range parseMounts(cs.Volumes) {
				if mt.source == d.Volume {
					return nil, fmt.Errorf("%s: client %q mounts the data volume %q", at, c, d.Volume)
				}
			}
			clientOf[c] = true
		}
		for _, v := range d.Verify {
			h := hooks[v.Hook]
			if h == nil || !slices.Contains(h.When, HookDBUpgraded) {
				return nil, fmt.Errorf("%s: verify hook %q is not a hook with when: [%s]", at, v.Hook, HookDBUpgraded)
			}
		}
		serverImages[svc.Image] = d.Service
	}
	return &dbCheck{doc: doc, listed: listed, clientOf: clientOf, serverImages: serverImages}, nil
}

// complete: every Postgres server with a data volume is declared; every
// other service on a declared server's image is one of its clients.
func (c *dbCheck) complete() error {
	doc, listed, clientOf, serverImages := c.doc, c.listed, c.clientOf, c.serverImages
	names := make([]string, 0, len(doc.Services))
	for n := range doc.Services {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		s := doc.Services[n]
		if listed[n] || !PostgresImage(s.Image) {
			continue
		}
		for _, mt := range parseMounts(s.Volumes) {
			t := path.Clean(mt.target)
			if isNamedVolume(mt.source) && (t == PGDataFlat || t == PGDataVersioned) {
				return fmt.Errorf("service %q runs PostgreSQL with a data volume: declare it in databases", n)
			}
		}
		if db, ok := serverImages[s.Image]; ok && !clientOf[n] {
			return fmt.Errorf("service %q uses the image of database %s: list it in that database's clients", n, db)
		}
	}
	return nil
}

// UndeclaredPostgres are compose's official PostgreSQL servers with a data
// volume that m doesn't declare, as the declaration their image and mount
// imply (the Hub's sync reads the data's major from them when a version
// adds the block and moves the major at once).
func UndeclaredPostgres(m *Manifest, compose []byte) map[string]Database {
	var doc dbComposeDoc
	if yaml.Unmarshal(compose, &doc) != nil {
		return nil
	}
	out := map[string]Database{}
	for n, s := range doc.Services {
		if m.Database(n) != nil || !PostgresImage(s.Image) {
			continue
		}
		major := PostgresMajor(s.Image)
		if major == 0 {
			continue
		}
		for _, mt := range parseMounts(s.Volumes) {
			t := path.Clean(mt.target)
			if isNamedVolume(mt.source) && (t == PGDataFlat || t == PGDataVersioned) {
				out[n] = Database{Service: n, Engine: EnginePostgres, Major: major, Volume: mt.source, DataPath: t}
				break
			}
		}
	}
	return out
}
