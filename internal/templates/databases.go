package templates

import (
	"fmt"
	"path"
	"slices"
	"sort"
	"strings"

	"gopkg.in/yaml.v3"
)

// The `databases:` block (contract §13.19 "Databases and major upgrades",
// design 2026-12-08): every database server a template bundles, with the
// major its version runs, the majors its app works with and the majors it
// can be upgraded from. Its rules are templates' tests/validate.py
// check_databases rule for rule (the shared vectors in
// testdata/dbupgrade_vectors.json: TestDatabasesVectors).

// HookDBUpgraded runs after a database major upgrade, before it is
// committed (§13.8, §13.19): a failure rolls the upgrade back. Not
// exclusive (it may be combined with start).
const HookDBUpgraded = "db_upgraded"

// MaxDatabases bounds the block.
const MaxDatabases = 8

// Postgres data paths (the official images' layouts).
const (
	PGDataFlat      = "/var/lib/postgresql/data"
	PGDataVersioned = "/var/lib/postgresql"
)

// Database is one databases[] entry.
type Database struct {
	Service     string  `yaml:"service" json:"service"`
	Engine      string  `yaml:"engine" json:"engine"`
	Major       Major   `yaml:"major" json:"major"`
	Volume      string  `yaml:"volume" json:"volume"`
	DataPath    string  `yaml:"data_path" json:"data_path"`
	RunsWith    []Major `yaml:"runs_with" json:"runs_with,omitempty"`
	UpgradeFrom []Major `yaml:"upgrade_from" json:"upgrade_from,omitempty"`
	Method      string  `yaml:"method" json:"method,omitempty"`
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
		return EngineMethod(d.Engine)
	}
	return d.Method
}

// EffectiveRunsWith is runs_with, or [major].
func (d *Database) EffectiveRunsWith() []Major {
	if len(d.RunsWith) == 0 {
		return []Major{d.Major}
	}
	return d.RunsWith
}

// RunsWithMajor reports whether the template's app works with major m.
func (d *Database) RunsWithMajor(m Major) bool { return slices.Contains(d.EffectiveRunsWith(), m) }

// CanUpgradeFrom reports whether the template declares major m as one it
// upgrades from and the engine's rules have a path from it (the
// catalogue's images for an intermediate series are internal/dbupgrade's
// check).
func (d *Database) CanUpgradeFrom(m Major) bool {
	return slices.Contains(d.UpgradeFrom, m) && d.Path(m) != nil
}

// Path is the hops from m to the template's major (their targets, the
// major last; nil: none): every hop allowed by the engine's rules, every
// intermediate series one the template declares in upgrade_from (a
// stepwise path is declared hop by hop, P2-R3).
func (d *Database) Path(m Major) []Major {
	return EnginePath(d.Engine, m, d.Major, func(c Major) bool { return slices.Contains(d.UpgradeFrom, c) })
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

// PostgresImage reports whether ref is an image the Hub knows as a
// PostgreSQL server.
func PostgresImage(ref string) bool { return EngineImage(EnginePostgres, ref) }

// PostgresMajor is the major of a PostgreSQL image's tag (0 = none).
func PostgresMajor(ref string) int { return ImageMajor(EnginePostgres, ref).N }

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
		if !KnownEngine(d.Engine) {
			return nil, fmt.Errorf("%s: engine %q is not supported (%s)", at, d.Engine, strings.Join(Engines, ", "))
		}
		name := EngineDisplayName(d.Engine)
		if d.EffectiveMethod() != EngineMethod(d.Engine) {
			return nil, fmt.Errorf("%s: method %q is not supported (%s)", at, d.Method, EngineMethod(d.Engine))
		}
		if !EngineImage(d.Engine, svc.Image) {
			return nil, fmt.Errorf("%s: its image %q is not a %s image (docker.io/library/%s)", at, svc.Image, d.Engine, d.Engine)
		}
		series := EngineSeriesUnit(d.Engine)
		for _, mj := range append(append([]Major{d.Major}, d.RunsWith...), d.UpgradeFrom...) {
			if mj.Series != series {
				if series {
					return nil, fmt.Errorf("%s: %s majors are release series, written quoted (\"8.4\"), not %s", at, name, mj)
				}
				return nil, fmt.Errorf("%s: %s majors are numbers, not %s", at, name, mj)
			}
		}
		if got := ImageMajor(d.Engine, svc.Image); got.IsZero() || got != d.Major {
			return nil, fmt.Errorf("%s: major %s doesn't match its image %q", at, d.Major, svc.Image)
		}
		if series && seriesIndex(d.Engine, d.Major) < 0 {
			return nil, fmt.Errorf("%s: %s %s is not a release series the Hub knows", at, name, d.Major)
		}
		if _, ok := doc.Volumes[d.Volume]; d.Volume == "" || !ok {
			return nil, fmt.Errorf("%s: volume %q is not one of the template's named volumes", at, d.Volume)
		}
		if d.EffectiveMethod() == MethodRebuild && !slices.Contains(m.DerivedVolumes, d.Volume) {
			return nil, fmt.Errorf("%s: method rebuild needs volume %q in derived_volumes (its data is emptied and rebuilt by the app, never migrated)", at, d.Volume)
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
		if want := EngineDataPath(d.Engine, d.Major); d.DataPath != want {
			return nil, fmt.Errorf("%s: %s %s's data_path must be %s (the official image's layout)", at, name, d.Major, want)
		}
		if d.Engine == EnginePostgres {
			if v, ok := envValue(&svc.Environment, "PGDATA"); ok && v != PGDataFor(d.Major.N) {
				return nil, fmt.Errorf("%s: PGDATA must be %s (or unset)", at, PGDataFor(d.Major.N))
			}
		}
		if !d.RunsWithMajor(d.Major) {
			return nil, fmt.Errorf("%s: runs_with must contain major %s", at, d.Major)
		}
		for _, r := range d.EffectiveRunsWith() {
			if d.Major.Less(r) {
				return nil, fmt.Errorf("%s: runs_with %s is newer than major %s", at, r, d.Major)
			}
			if r != d.Major && !slices.Contains(d.UpgradeFrom, r) {
				return nil, fmt.Errorf("%s: runs_with %s is neither major nor in upgrade_from", at, r)
			}
		}
		seen := map[Major]bool{}
		for _, f := range d.UpgradeFrom {
			if seen[f] {
				return nil, fmt.Errorf("%s: upgrade_from lists %s twice", at, f)
			}
			seen[f] = true
			if !f.Less(d.Major) {
				return nil, fmt.Errorf("%s: upgrade_from %s must be older than major %s", at, f, d.Major)
			}
			if d.Path(f) == nil {
				return nil, fmt.Errorf("%s: there is no upgrade path from %s %s to %s (%s)", at, name, f, d.Major, hopRulesText(d.Engine))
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

// complete: every engine's server with a data volume is declared; every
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
		e := ImageEngine(s.Image)
		if listed[n] || e == "" {
			continue
		}
		for _, mt := range parseMounts(s.Volumes) {
			t := path.Clean(mt.target)
			if isNamedVolume(mt.source) && slices.Contains(EngineDataPaths(e), t) {
				return fmt.Errorf("service %q runs %s with a data volume: declare it in databases", n, EngineDisplayName(e))
			}
		}
		if db, ok := serverImages[s.Image]; ok && !clientOf[n] {
			return fmt.Errorf("service %q uses the image of database %s: list it in that database's clients", n, db)
		}
	}
	return nil
}

// UndeclaredDatabases are compose's official database servers with a
// data volume that m doesn't declare, as the declaration their image and
// mount imply (the Hub's sync reads the data's major from them when a
// version adds the block and moves the major at once).
func UndeclaredDatabases(m *Manifest, compose []byte) map[string]Database {
	var doc dbComposeDoc
	if yaml.Unmarshal(compose, &doc) != nil {
		return nil
	}
	out := map[string]Database{}
	for n, s := range doc.Services {
		e := ImageEngine(s.Image)
		if m.Database(n) != nil || e == "" {
			continue
		}
		major := ImageMajor(e, s.Image)
		if major.IsZero() {
			continue
		}
		for _, mt := range parseMounts(s.Volumes) {
			t := path.Clean(mt.target)
			if isNamedVolume(mt.source) && slices.Contains(EngineDataPaths(e), t) {
				out[n] = Database{Service: n, Engine: e, Major: major, Volume: mt.source, DataPath: t}
				break
			}
		}
	}
	return out
}
