// Package dbupgrade is the pure part of database major upgrades (contract
// §13.19, design 2026-12-08): the engine catalogue (the helper images,
// pinned by digest), the verdict on an instance's data version against
// its template, the plan and its hash, the typed confirmation line, the
// upgrade job's spec and the reading of its output and of the data's
// version files. No Hub, engine or network import.
package dbupgrade

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/templates"
)

// Major is templates.Major.
type Major = templates.Major

//go:embed engines.compose.yml
var enginesYAML []byte

// engineImages is engines.compose.yml: engine → series → the official
// image, pinned by digest.
var engineImages = func() map[string]map[Major]string {
	var doc struct {
		Services map[string]struct {
			Image string `yaml:"image"`
		} `yaml:"services"`
	}
	if err := yaml.Unmarshal(enginesYAML, &doc); err != nil {
		panic("dbupgrade: engines.compose.yml: " + err.Error())
	}
	out := map[string]map[Major]string{}
	for name, svc := range doc.Services {
		e, v, ok := strings.Cut(name, "-")
		if !ok {
			panic("dbupgrade: engines.compose.yml: service " + name)
		}
		m, err := templates.ParseMajor(v)
		if err != nil || templates.ImageMajor(e, svc.Image) != m {
			panic("dbupgrade: engines.compose.yml: service " + name + " runs " + svc.Image)
		}
		if out[e] == nil {
			out[e] = map[Major]string{}
		}
		out[e][m] = svc.Image
	}
	return out
}()

// EngineImage is the catalogue's image of engine's series m ("", false:
// none).
func EngineImage(engine string, m Major) (string, bool) {
	ref, ok := engineImages[engine][m]
	return ref, ok
}

// PatchPin is the image a pending service is pinned to (contract §13.19
// "The pin"): the catalogue's current image of the data's own major m
// when it is an official image of engine with the recorded image's tag
// flavour (the tag after its version numbers: "-alpine", "" …) — only the
// patch release and the digest move, so the server keeps receiving
// security updates while its upgrade waits. Never another major, never
// another flavour (the data's distribution, its collations). Without such
// an entry: the recorded image, and patched false (its updates stopped).
func PatchPin(engine string, m Major, recorded string) (ref string, patched bool) {
	cat, ok := EngineImage(engine, m)
	if !ok || cat == "" || !templates.EngineImage(engine, recorded) || templates.ImageMajor(engine, recorded) != m ||
		templates.ImageMajor(engine, cat) != m || tagFlavour(templates.ImageTag(cat)) != tagFlavour(templates.ImageTag(recorded)) {
		return recorded, false
	}
	return cat, true
}

// tagFlavour is a tag without its leading version numbers ("17.12-alpine"
// → "-alpine", "8.4.13" → ""); an empty tag has no flavour to match.
func tagFlavour(tag string) string {
	if tag == "" {
		return "\x00none"
	}
	i := 0
	for i < len(tag) && (tag[i] == '.' || (tag[i] >= '0' && tag[i] <= '9')) {
		i++
	}
	return tag[i:]
}

// EngineImages is a copy of the catalogue's images.
func EngineImages() map[string]map[Major]string {
	out := map[string]map[Major]string{}
	for e, m := range engineImages {
		out[e] = map[Major]string{}
		for k, v := range m {
			out[e][k] = v
		}
	}
	return out
}

//go:embed catalog.json
var catalogJSON []byte

// Catalog is catalog.json: engine → "<from>-to-<to>" → the helper image,
// pinned by digest (images/pg-upgrade, built and signed by pg-upgrade.yml).
type Catalog map[string]map[string]string

var catalog = func() Catalog {
	var c Catalog
	dec := json.NewDecoder(bytes.NewReader(catalogJSON))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&c); err != nil {
		panic("dbupgrade: catalog.json: " + err.Error())
	}
	return c
}()

// Pins returns a copy of the catalogue.
func Pins() Catalog {
	out := Catalog{}
	for e, m := range catalog {
		out[e] = map[string]string{}
		for k, v := range m {
			out[e][k] = v
		}
	}
	return out
}

// PairKey is the catalogue key of a hop.
func PairKey(from, to int) string { return fmt.Sprintf("%d-to-%d", from, to) }

// Helper is the helper image of engine's hop from → to ("", false: none).
func Helper(engine string, from, to Major) (string, bool) {
	if from.Series || to.Series {
		return "", false
	}
	ref, ok := catalog[engine][PairKey(from.N, to.N)]
	return ref, ok
}

// Version is a database service's data version as the Hub knows it.
type Version struct {
	Engine   string
	Major    Major
	Image    string // the server image that last ran it ("" = unknown)
	DataPath string // its mount target then
}

// Statuses of a database service (contract §13.19 "Data versions").
const (
	StatusFresh   = "fresh"   // no data yet
	StatusCurrent = "current" // the data is the template's major
	StatusPending = "pending" // older, the app runs with it: pinned to the old server
	StatusKeep    = "keep"    // older, the app doesn't run with it: keep the previous template version
	StatusNoPath  = "no_path" // older, no declared or supported hop
	StatusNewer   = "newer"   // the data is newer than the template: held
)

// Verdict is Judge's answer.
type Verdict struct {
	Status string
	// Reason is fixed text for the UI, the doctor and refusals.
	Reason string
}

// EngineName is the engine's display name.
func EngineName(engine string) string { return templates.EngineDisplayName(engine) }

// Hops is the path of d's service from data major m: every hop's target
// and the image it runs (PostgreSQL: one hop, its helper; the others: the
// template's image for its major, the catalogue's for an intermediate
// series). Nil: no path (none declared, or an image missing).
func Hops(d *templates.Database, m Major, targetImage string) []Hop {
	if !d.CanUpgradeFrom(m) {
		return nil
	}
	path := d.Path(m)
	if d.Engine == templates.EnginePostgres {
		ref, ok := Helper(d.Engine, m, d.Major)
		if !ok || len(path) != 1 {
			return nil
		}
		return []Hop{{From: m, To: d.Major, Image: ref}}
	}
	var out []Hop
	from := m
	for _, to := range path {
		ref := targetImage
		if to != d.Major {
			var ok bool
			if ref, ok = EngineImage(d.Engine, to); !ok {
				return nil
			}
		}
		out = append(out, Hop{From: from, To: to, Image: ref})
		from = to
	}
	return out
}

// Hop is one step of a service's upgrade.
type Hop struct {
	From  Major  `json:"from"`
	To    Major  `json:"to"`
	Image string `json:"image"` // the job's image: the helper, or the server of To
}

// Judge compares a service's data version (nil: no data yet) with the
// template's declaration.
func Judge(d *templates.Database, data *Version) Verdict {
	if data == nil {
		return Verdict{Status: StatusFresh}
	}
	name := EngineName(d.Engine)
	switch {
	case data.Major == d.Major:
		return Verdict{Status: StatusCurrent}
	case d.Major.Less(data.Major):
		return Verdict{Status: StatusNewer, Reason: fmt.Sprintf("the data of %s is %s %s but the template runs %s: restore a backup or update the template (a major is never lowered)", d.Service, name, data.Major, d.Major)}
	}
	if Hops(d, data.Major, "") == nil {
		from := "nothing"
		if len(d.UpgradeFrom) > 0 {
			parts := make([]string, len(d.UpgradeFrom))
			for i, f := range d.UpgradeFrom {
				parts[i] = f.String()
			}
			from = strings.Join(parts, ", ")
		}
		return Verdict{Status: StatusNoPath, Reason: fmt.Sprintf("this template version can't upgrade the data of %s from %s %s (it upgrades from %s)", d.Service, name, data.Major, from)}
	}
	if d.RunsWithMajor(data.Major) {
		return Verdict{Status: StatusPending, Reason: fmt.Sprintf("database upgrade available: %s %s %s → %s", d.Service, name, data.Major, d.Major)}
	}
	return Verdict{Status: StatusKeep, Reason: fmt.Sprintf("the app of this template version no longer runs on %s %s: %s needs its database upgrade to %s first", name, data.Major, d.Service, d.Major)}
}

// ServicePlan is one service's part of an upgrade.
type ServicePlan struct {
	Service   string `json:"service"`
	Engine    string `json:"engine"`
	From      Major  `json:"from"`
	To        Major  `json:"to"`
	Volume    string `json:"volume"`     // the volume's (engine) name
	VolumeKey string `json:"volume_key"` // its compose key
	FromImage string `json:"from_image"`
	ToImage   string `json:"to_image"`
	Helper    string `json:"helper"`
	FromPath  string `json:"from_path"`
	ToPath    string `json:"to_path"`
	// Hops: the engines other than PostgreSQL, each hop's job (PostgreSQL:
	// one hop, Helper).
	Hops []Hop `json:"hops,omitempty"`
	// DatabaseOnlyBackup: the template allows a database-only backup.
	DatabaseOnlyBackup bool `json:"database_only_backup"`
}

// Plan is an instance's upgrade: what the preview shows and the start
// re-checks (by its hash).
type Plan struct {
	Instance string        `json:"instance"`
	Template string        `json:"template"`
	Commit   string        `json:"commit"` // the target template's commit
	Services []ServicePlan `json:"services"`
}

// Sort orders the services (the fixed job order).
func (p *Plan) Sort() {
	sort.Slice(p.Services, func(i, j int) bool { return p.Services[i].Service < p.Services[j].Service })
}

// Hash is the plan's sha256 (hex) over its canonical JSON: a start whose
// hash differs from the preview's is refused (409).
func (p Plan) Hash() string {
	p.Sort()
	b, _ := json.Marshal(p)
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// Typed is the line the human types to confirm (ruling 3, P1-R9):
// "upgrade <id> <service> postgres <from> to <to>[, <service> …]".
func (p Plan) Typed() string {
	p.Sort()
	parts := make([]string, len(p.Services))
	for i, s := range p.Services {
		parts[i] = fmt.Sprintf("%s %s %s to %s", s.Service, s.Engine, s.From, s.To)
	}
	return "upgrade " + p.Instance + " " + strings.Join(parts, ", ")
}

// TypedRe is the grammar of Typed's lines (ASCII names and numbers only):
// the MCP confirmation accepts a typed check of this shape (§15.6).
var TypedRe = regexp.MustCompile(`^upgrade [a-z0-9][a-z0-9_-]{0,63} [a-zA-Z0-9][a-zA-Z0-9_.-]{0,63} [a-z]{1,16} ` + typedMajor + ` to ` + typedMajor + `(, [a-zA-Z0-9][a-zA-Z0-9_.-]{0,63} [a-z]{1,16} ` + typedMajor + ` to ` + typedMajor + `){0,7}$`)

const typedMajor = `[0-9]{1,3}(\.[0-9]{1,3})?`

// DatabaseOnlyAllowed: every service allows a database-only backup.
func (p Plan) DatabaseOnlyAllowed() bool {
	if len(p.Services) == 0 {
		return false
	}
	for _, s := range p.Services {
		if !s.DatabaseOnlyBackup {
			return false
		}
	}
	return true
}

// Helper commands (portcullis-pg-upgrade's).
const (
	CmdUpgrade  = "upgrade"
	CmdReverse  = "reverse"
	CmdFinalize = "finalize"
	CmdTrial    = "trial"
	CmdStatus   = "status"
)

// The helper's exit codes.
const (
	ExitOK             = 0
	ExitRefused        = 2 // nothing changed (or changed and reversed)
	ExitReversed       = 3 // failed, reversed: the old cluster is as it was
	ExitReverseFailed  = 4 // failed, and the reverse failed: restore the backup
	ExitCommitted      = 5 // the new cluster started on linked files: restore the backup
	ExitKilled         = 137
	jobTimeout         = 12 * time.Hour
	jobMemory          = 3 << 30
	jobTmp             = 512 << 20
	jobSockets         = 16 << 20
	jobPids            = 512
	PGJobMount         = "/var/lib/postgresql"
	JournalPath        = ".portcullis-upgrade/state"
	JobLabelPrefix     = "dbupgrade:"
	MaxVersionFileSize = 4096
)

// PGJob is the job running the helper's cmd on volume as uid:gid
// (contract §6 "Upgrade jobs"): no network, no capability, read-only root,
// tmpfs /tmp and /var/run/postgresql, only the volume.
func PGJob(helper, volume string, uid, gid int, cmd string, from, to Major, amcheck bool, instance string) runtime.JobSpec {
	env := []string{"PCU_FROM=" + from.String(), "PCU_TO=" + to.String(), "PCU_VOLUME=" + PGJobMount}
	if amcheck {
		env = append(env, "PCU_AMCHECK=1")
	} else {
		env = append(env, "PCU_AMCHECK=0")
	}
	return runtime.JobSpec{
		Image:   helper,
		Cmd:     []string{cmd},
		User:    fmt.Sprintf("%d:%d", uid, gid),
		Env:     env,
		Volume:  runtime.VolumeMount{Name: volume, Target: PGJobMount},
		Tmpfs:   map[string]int64{"/tmp": jobTmp, "/var/run/postgresql": jobSockets},
		Label:   JobLabelPrefix + instance,
		Pids:    jobPids,
		Memory:  jobMemory,
		Timeout: jobTimeout,
	}
}

// Output is what the Hub reads from the helper's "PCU " lines.
type Output struct {
	Phase     string
	Pct       int
	Result    string // ok, reversed, reverse-failed, committed, …
	Refused   string
	Error     string
	Method    string
	Superuser string
	// Inventory: the MySQL family's sha256 of the user tables, Databases
	// their databases' count (mysql.sh's "inventory=" line).
	Inventory string
	Databases string
	Check     string
	// FCV: mongo.sh's featureCompatibilityVersion line.
	FCV string
	// Reindexed: the indexes the PostgreSQL helper rebuilt on the old
	// cluster before the upgrade (a stale "deduplication is safe"
	// metapage, contract §13.19): "<db>.<schema>.<index>,…", clipped.
	Reindexed string
	// Last: the last line that isn't a "PCU " one (the reason of last
	// resort when a job said none).
	Last   string
	Fields map[string]string // the last line's fields
}

// ParseLine reads one output line into o; false: not a "PCU " line.
func (o *Output) ParseLine(line string) bool {
	rest, ok := strings.CutPrefix(line, "PCU ")
	if !ok {
		if t := strings.TrimSpace(line); t != "" {
			o.Last = t
		}
		return false
	}
	k, v, _ := strings.Cut(rest, "=")
	switch k {
	case "phase", "result":
		f := map[string]string{}
		for _, kv := range strings.Fields(rest) {
			a, b, _ := strings.Cut(kv, "=")
			f[a] = b
		}
		o.Fields = f
		if k == "phase" {
			o.Phase = f["phase"]
			o.Pct, _ = strconv.Atoi(f["pct"])
		} else {
			o.Result = f["result"]
			if m := f["method"]; m != "" {
				o.Method = m
			}
		}
	case "inventory", "check":
		f := map[string]string{}
		for _, kv := range strings.Fields(rest) {
			a, b, _ := strings.Cut(kv, "=")
			f[a] = b
		}
		o.Fields = f
		if k == "inventory" {
			o.Inventory, o.Databases = f["inventory"], f["databases"]
		} else {
			o.Check = f["check"]
		}
	case "refused":
		o.Refused = v
	case "error":
		// Every reason is kept (a failure's, then its reverse's).
		switch {
		case o.Error == "":
			o.Error = v
		case v != "" && !strings.Contains(o.Error, v):
			o.Error += "; " + v
		}
	case "reindexed":
		o.Reindexed = v
	case "superuser":
		o.Superuser = v
	case "fcv":
		o.FCV = v
	default:
		o.Fields = map[string]string{k: v}
	}
	return true
}

// ParseOutput reads every line of out.
func ParseOutput(out []byte) Output {
	var o Output
	for _, l := range strings.Split(string(out), "\n") {
		o.ParseLine(l)
	}
	return o
}

// PhaseLabel is a phase's text for the progress detail.
func PhaseLabel(phase string) string {
	switch phase {
	case "preflight":
		return "checking the data"
	case "layout":
		return "moving the data into the versioned layout"
	case "old-start":
		return "reading the old cluster's settings"
	case "amcheck-before":
		return "checking the data (pg_amcheck) before the upgrade"
	case "initdb":
		return "creating the new cluster"
	case "check":
		return "pg_upgrade --check"
	case "upgrade":
		return "pg_upgrade (linking the data files)"
	case "start":
		return "starting the new server"
	case "analyze":
		return "rebuilding optimizer statistics"
	case "extensions":
		return "updating extensions"
	case "collations":
		return "checking collation versions"
	case "amcheck-after":
		return "checking the data (pg_amcheck) after the upgrade"
	case "done":
		return "done"
	case "trial-start":
		return "starting the old server on the copy"
	case "trial-done":
		return "the copy answered"
	}
	return phase
}

// ProbePaths are the files the probe reads: PG_VERSION of the flat layout,
// of every versioned major from 9 to 30, and the helper's journal.
func ProbePaths() []string {
	ps := []string{"PG_VERSION", JournalPath}
	for m := 9; m <= 30; m++ {
		ps = append(ps, fmt.Sprintf("%d/docker/PG_VERSION", m))
	}
	return ps
}

// Probe is what the version files say.
type Probe struct {
	Major    Major  // zero: no data
	Layout   string // flat | versioned (PostgreSQL); present (a rebuilt index with data)
	UID, GID int    // PG_VERSION's owner: the job's user
	Journal  string // the helper's journal ("" = none): an upgrade stopped mid-way
}

var pgVersionRe = regexp.MustCompile(`^([0-9]{1,2})(\.[0-9]+)?\n?$`)

// ParsePGVersion is a PG_VERSION file's major (0: not one).
func ParsePGVersion(b []byte) int {
	m := pgVersionRe.FindSubmatch(b)
	if m == nil {
		return 0
	}
	n, _ := strconv.Atoi(string(m[1]))
	return n
}

// ReadProbe judges the probe's files (VolumeRead of ProbePaths): the flat
// PG_VERSION wins (a versioned one beside it is a stopped upgrade's, the
// journal says); else the highest versioned major whose PG_VERSION says
// it.
func ReadProbe(files map[string]runtime.VolumeFile) (Probe, error) {
	var p Probe
	if j, ok := files[JournalPath]; ok {
		p.Journal = string(j.Data)
	}
	if f, ok := files["PG_VERSION"]; ok {
		m := ParsePGVersion(f.Data)
		if m == 0 {
			return p, fmt.Errorf("PG_VERSION is unreadable")
		}
		p.Major, p.Layout, p.UID, p.GID = templates.PG(m), "flat", f.UID, f.GID
		return p, nil
	}
	for m := 30; m >= 9; m-- {
		f, ok := files[fmt.Sprintf("%d/docker/PG_VERSION", m)]
		if !ok {
			continue
		}
		if ParsePGVersion(f.Data) != m {
			return p, fmt.Errorf("%d/docker/PG_VERSION says %q", m, strings.TrimSpace(string(f.Data)))
		}
		p.Major, p.Layout, p.UID, p.GID = templates.PG(m), "versioned", f.UID, f.GID
		return p, nil
	}
	return p, nil
}

// JournalStep is the journal's step ("" = none).
func JournalStep(journal string) string {
	for _, l := range strings.Split(journal, "\n") {
		if v, ok := strings.CutPrefix(l, "step="); ok {
			return v
		}
	}
	return ""
}

// JournalCommitted: the journal says the new cluster started on linked
// files (the old one is unusable: rollback is the backup).
func JournalCommitted(journal string) bool {
	step := JournalStep(journal)
	method := ""
	for _, l := range strings.Split(journal, "\n") {
		if v, ok := strings.CutPrefix(l, "method="); ok {
			method = v
		}
	}
	return (step == "started" || step == "done") && method != "clone"
}

// MinSkipDataCheck is the database volumes' size from which the data
// check may be skipped (P1-R7).
const MinSkipDataCheck = 20 << 30

// SetEngineImageForTest replaces one catalogue image (tests of other
// packages: a Dependabot patch bump) and returns the restore.
func SetEngineImageForTest(engine string, m Major, ref string) func() {
	old, had := engineImages[engine][m]
	if engineImages[engine] == nil {
		engineImages[engine] = map[Major]string{}
	}
	engineImages[engine][m] = ref
	return func() {
		if had {
			engineImages[engine][m] = old
		} else {
			delete(engineImages[engine], m)
		}
	}
}

// SetHelperForTest replaces one helper pin (tests of other packages) and
// returns the restore.
func SetHelperForTest(engine string, from, to int, ref string) func() {
	old, had := catalog[engine][PairKey(from, to)]
	if catalog[engine] == nil {
		catalog[engine] = map[string]string{}
	}
	catalog[engine][PairKey(from, to)] = ref
	return func() {
		if had {
			catalog[engine][PairKey(from, to)] = old
		} else {
			delete(catalog[engine], PairKey(from, to))
		}
	}
}
