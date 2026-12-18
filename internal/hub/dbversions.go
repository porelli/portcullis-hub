package hub

import (
	"context"
	"os"

	"encoding/json"
	"errors"
	"fmt"
	"github.com/portcullis/hub/internal/directory"
	"log"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Data versions (contract §13.19 "Data versions", design 2026-12-08 §1):
// for every database service a template declares, the Hub knows which
// major its data is in — from the data's own version file (the probe,
// before every up), from a successful start, from the previous template
// at a source sync, or from the upgrade op — and compares it with the
// template's major:
//
//   - current or fresh: nothing to do;
//   - pending (older, and the app runs with it): the Hub override pins the
//     service and its clients to the recorded old image (and its old mount
//     target, PGDATA), so ups keep working on the old server;
//   - keep (older, the app no longer runs with it): the instance keeps its
//     previous template version (dbkept.go) until it is upgraded;
//   - newer, no path, or nothing recorded to keep running it: held — every
//     up is refused (409) with the reason; running containers are left
//     alone.
//
// A database service the instance's setup choices leave off (an inactive
// compose profile) is skipped.

// dbDeclsLocked are t's database declarations for its active services.
// Caller holds mu.
func (h *Hub) dbDeclsLocked(t *templates.Template) []templates.Database {
	if len(t.Manifest.Databases) == 0 {
		return nil
	}
	off := h.inactiveServicesLocked(t)
	var out []templates.Database
	for _, d := range t.Manifest.Databases {
		if !off[d.Service] {
			out = append(out, d)
		}
	}
	return out
}

// dataVersionLocked is service svc of instance id's recorded version (nil:
// none). Caller holds mu.
func (h *Hub) dataVersionLocked(id, svc string) *dbupgrade.Version {
	r, ok := h.st.DataVersions[id][svc]
	if !ok {
		return nil
	}
	return &dbupgrade.Version{Engine: r.Engine, Major: r.Major, Image: r.Image, DataPath: r.DataPath}
}

// recordDataVersionLocked stores (and saves) a service's data version.
// Caller holds mu (write).
func (h *Hub) recordDataVersionLocked(id, svc string, v state.DataVersion) {
	if h.st.DataVersions[id] == nil {
		h.st.DataVersions[id] = map[string]state.DataVersion{}
	}
	if old, ok := h.st.DataVersions[id][svc]; ok && old.Engine == v.Engine && old.Major == v.Major && old.Image == v.Image && old.DataPath == v.DataPath {
		return
	}
	if v.RecordedAt.IsZero() {
		v.RecordedAt = time.Now().UTC()
	}
	h.st.DataVersions[id][svc] = v
	h.saveLocked()
}

// dbService is one declared service's state for an instance.
type dbService struct {
	Decl    templates.Database
	Data    *dbupgrade.Version
	Verdict dbupgrade.Verdict
	Volume  string // the volume's engine name
}

// dbServicesLocked judges every active database service of t. Caller
// holds mu.
func (h *Hub) dbServicesLocked(t *templates.Template) []dbService {
	decls := h.dbDeclsLocked(t)
	if len(decls) == 0 {
		return nil
	}
	vols := h.volumeNamesFor(t, t.ID)
	out := make([]dbService, 0, len(decls))
	for _, d := range decls {
		data := h.dataVersionLocked(t.ID, d.Service)
		out = append(out, dbService{Decl: d, Data: data, Verdict: dbupgrade.Judge(&d, data), Volume: vols[d.Volume]})
	}
	return out
}

// dbPinLocal reports whether instance id may run pinned (P1-R5): only on
// the primary's Docker or Podman. On Kubernetes and workers a pending
// upgrade keeps the previous template version instead (the image
// allowlist and the translation see only template files).
func (h *Hub) dbPinLocal(id string) bool { return !h.kubeOn() && h.serverOf(id) == "" }

// dbHeldReasonLocked is why t may not start ("" = it may). Caller holds
// mu.
func (h *Hub) dbHeldReasonLocked(t *templates.Template) string {
	if r := h.st.DBUpgradeFailed[t.ID]; r != "" {
		return r
	}
	for _, s := range h.dbServicesLocked(t) {
		switch s.Verdict.Status {
		case dbupgrade.StatusFresh, dbupgrade.StatusCurrent:
		case dbupgrade.StatusPending:
			if s.Data.Image == "" || !h.dbPinLocal(t.ID) {
				return fmt.Sprintf("upgrade the database first: %s (the old server's image isn't known, so it can't keep running pinned)", s.Verdict.Reason)
			}
		case dbupgrade.StatusKeep:
			return "upgrade the database first: " + s.Verdict.Reason
		default:
			return s.Verdict.Reason
		}
	}
	return ""
}

// dbGateLocked refuses an up of a held instance (409). An up the upgrade
// op itself issues passes (its records already say the new major, or the
// old ones again on a rollback). Caller holds mu.
func (h *Hub) dbGateLocked(t *templates.Template) error {
	if r := h.dbHeldReasonLocked(t); r != "" {
		return statusErr(http.StatusConflict, "%s", r)
	}
	return nil
}

// dbPin is a pending service's pin in the Hub override.
type dbPin struct {
	image string
	// key / from / to: the data volume's compose key and its mount
	// targets (the old one replaces the template's); "" = unchanged.
	key, from, to string
	pgdata        string // PGDATA of the old major ("" = none)
}

// dbPinsLocked are t's pins: pending services and their clients. Caller
// holds mu.
func (h *Hub) dbPinsLocked(t *templates.Template) map[string]dbPin {
	if !h.dbPinLocal(t.ID) {
		return nil
	}
	var out map[string]dbPin
	for _, s := range h.dbServicesLocked(t) {
		if s.Verdict.Status != dbupgrade.StatusPending || s.Data.Image == "" {
			continue
		}
		if out == nil {
			out = map[string]dbPin{}
		}
		// The data's own major's newest patch release (the catalogue's,
		// same repository and flavour): security updates continue while
		// the upgrade waits; never another major (dbupgrade.PatchPin).
		img, _ := dbupgrade.PatchPin(s.Decl.Engine, s.Data.Major, s.Data.Image)
		p := dbPin{image: img}
		if s.Data.DataPath != "" && s.Data.DataPath != s.Decl.DataPath {
			p.key, p.from, p.to = s.Decl.Volume, s.Data.DataPath, s.Decl.DataPath
		}
		if s.Decl.Engine == templates.EnginePostgres {
			p.pgdata = templates.PGDataFor(s.Data.Major.N)
		}
		out[s.Decl.Service] = p
		for _, c := range s.Decl.Clients {
			out[c] = dbPin{image: img}
		}
	}
	return out
}

// dbPatchesStoppedLocked reports whether service svc of t runs pinned on
// its recorded image because the catalogue has no current image of its
// major in that flavour (its security updates stopped: doctor
// db_patches_stopped). Caller holds mu.
func (h *Hub) dbPatchesStoppedLocked(t *templates.Template, svc string) bool {
	if !h.dbPinLocal(t.ID) {
		return false
	}
	for _, s := range h.dbServicesLocked(t) {
		if s.Decl.Service == svc && s.Verdict.Status == dbupgrade.StatusPending && s.Data.Image != "" {
			_, patched := dbupgrade.PatchPin(s.Decl.Engine, s.Data.Major, s.Data.Image)
			return !patched
		}
	}
	return false
}

// pinnedVolumes is service svc's volumes list from compose with the data
// volume key's mount target `to` replaced by `from` (each item a YAML
// flow value), for `volumes: !override`.
func pinnedVolumes(compose []byte, svc, key, from, to string) ([]string, error) {
	var doc struct {
		Services map[string]struct {
			Volumes []yaml.Node `yaml:"volumes"`
		} `yaml:"services"`
	}
	if err := yaml.Unmarshal(compose, &doc); err != nil {
		return nil, err
	}
	s, ok := doc.Services[svc]
	if !ok {
		return nil, fmt.Errorf("no service %s", svc)
	}
	var out []string
	replaced := false
	for _, n := range s.Volumes {
		switch n.Kind {
		case yaml.ScalarNode:
			parts := strings.Split(n.Value, ":")
			if len(parts) >= 2 && parts[0] == key && parts[1] == to {
				parts[1] = from
				replaced = true
			}
			b, _ := json.Marshal(strings.Join(parts, ":"))
			out = append(out, string(b))
		case yaml.MappingNode:
			var m map[string]any
			if err := n.Decode(&m); err != nil {
				return nil, err
			}
			if m["source"] == key && m["target"] == to {
				m["target"] = from
				replaced = true
			}
			b, err := json.Marshal(m)
			if err != nil {
				return nil, err
			}
			out = append(out, string(b))
		default:
			return nil, fmt.Errorf("service %s: a volumes entry that is neither a string nor a mapping", svc)
		}
	}
	if !replaced {
		return nil, fmt.Errorf("service %s doesn't mount %s at %s", svc, key, to)
	}
	return out, nil
}

// probeDatabases reads every active database service's version file
// (contract §13.19 "Probes") and records what the data says: a probe that
// answers wins over the record (a mismatch is logged and corrected). A
// volume that doesn't exist yet is fresh (never created here); a runtime
// that can't read volumes (Kubernetes, workers) leaves the record as it
// is. No mu held; engine calls on ctx.
func (h *Hub) probeDatabases(ctx context.Context, t *templates.Template) error {
	h.mu.RLock()
	svcs := h.dbServicesLocked(t)
	h.mu.RUnlock()
	for _, s := range svcs {
		if !templates.KnownEngine(s.Decl.Engine) || s.Volume == "" {
			continue
		}
		rt := h.rtOf(t.ID)
		if _, err := rt.InspectVolume(ctx, s.Volume); err != nil {
			if docker.IsNotFound(err) {
				continue // fresh: recorded at the first successful start
			}
			return statusErr(503, "can't read volume %s of %s: %v", s.Volume, t.ID, err)
		}
		files, err := rt.VolumeRead(ctx, t.ID, s.Volume, dbupgrade.ProbePathsFor(s.Decl.Engine), dbupgrade.MaxVersionFileSize)
		if errors.Is(err, runtime.ErrUnsupported) {
			continue
		}
		if err != nil {
			return statusErr(503, "can't read the database version of %s (%s): %v", s.Decl.Service, t.ID, err)
		}
		p, err := dbupgrade.ReadProbeFor(s.Decl.Engine, files)
		if err != nil {
			return statusErr(409, "the data of %s (%s) is not readable as %s data: %v", s.Decl.Service, t.ID, dbupgrade.EngineName(s.Decl.Engine), err)
		}
		if p.Journal != "" && !h.dbUpgradeOwns(t.ID) {
			return statusErr(409, "an upgrade of %s stopped part-way (step %s): open the instance's Database card to finish or undo it", s.Decl.Service, dbupgrade.JournalStep(p.Journal))
		}
		if p.Major.IsZero() {
			continue
		}
		h.mu.Lock()
		old := h.st.DataVersions[t.ID][s.Decl.Service]
		v := state.DataVersion{Engine: s.Decl.Engine, Major: p.Major, Source: state.DataProbe, DataPath: templates.EngineDataPath(s.Decl.Engine, p.Major)}
		if old.Major == p.Major {
			// The same major: the recorded image and path stay.
			v.Image, v.Source, v.RecordedAt = old.Image, old.Source, old.RecordedAt
			if old.DataPath != "" {
				v.DataPath = old.DataPath
			}
		} else if !old.Major.IsZero() {
			log.Printf("instance %s: %s's data is %s %s, recorded %s — corrected from the data", t.ID, s.Decl.Service, dbupgrade.EngineName(s.Decl.Engine), p.Major, old.Major)
		}
		if p.Layout == "flat" {
			v.DataPath = templates.PGDataFlat
		}
		h.recordDataVersionLocked(t.ID, s.Decl.Service, v)
		h.mu.Unlock()
	}
	return nil
}

// recordDataAfterUp records, after a successful up, the version of every
// active database service that has none (a fresh volume: the template's
// major) and the image that ran a current one (a template's patch bump).
// Pinned services keep their record.
func (h *Hub) recordDataAfterUp(t *templates.Template) {
	h.mu.Lock()
	defer h.mu.Unlock()
	live := t
	if l := h.findLocked(t.ID); l != nil {
		live = l
	}
	images := templates.ServiceImages(live.ReadCompose())
	for _, s := range h.dbServicesLocked(live) {
		switch s.Verdict.Status {
		case dbupgrade.StatusFresh:
			h.recordDataVersionLocked(live.ID, s.Decl.Service, state.DataVersion{Engine: s.Decl.Engine, Major: s.Decl.Major, Image: images[s.Decl.Service], DataPath: s.Decl.DataPath, Source: state.DataStart})
		case dbupgrade.StatusCurrent:
			v := h.st.DataVersions[live.ID][s.Decl.Service]
			if v.Image != images[s.Decl.Service] || v.DataPath != s.Decl.DataPath {
				v.Image, v.DataPath, v.Source, v.RecordedAt = images[s.Decl.Service], s.Decl.DataPath, state.DataStart, time.Time{}
				h.recordDataVersionLocked(live.ID, s.Decl.Service, v)
			}
		}
	}
}

// DatabaseView is one database service as the instance view shows it
// (contract §11.7 "Instance view", §13.19).
type DatabaseView struct {
	Service     string           `json:"service"`
	Engine      string           `json:"engine"`
	DataMajor   *templates.Major `json:"data_major,omitempty"`
	TargetMajor templates.Major  `json:"target_major"`
	Image       string           `json:"image,omitempty"`
	Status      string           `json:"status"`
	Reason      string           `json:"reason,omitempty"`
	// Upgradable: the op can run (a path and a helper exist).
	Upgradable bool `json:"upgradable"`
}

// InstanceDatabases is GET /api/instances/{id}'s databases: for a kept
// instance the target is the current catalog template's.
func (h *Hub) InstanceDatabases(id string) []DatabaseView {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.instanceDatabasesLocked(id)
}

func (h *Hub) instanceDatabasesLocked(id string) []DatabaseView {
	v := h.findLocked(id)
	if v == nil {
		return nil
	}
	target := h.dbTargetLocked(id)
	if target == nil {
		target = v
	}
	var out []DatabaseView
	for _, s := range h.dbServicesLocked(target) {
		dv := DatabaseView{Service: s.Decl.Service, Engine: s.Decl.Engine, TargetMajor: s.Decl.Major, Status: s.Verdict.Status, Reason: s.Verdict.Reason}
		if s.Data != nil {
			m := s.Data.Major
			dv.DataMajor, dv.Image = &m, s.Data.Image
		}
		if dv.Status == dbupgrade.StatusKeep {
			if _, kept := h.st.KeptTemplates[id]; kept {
				dv.Reason = s.Verdict.Reason + " (it runs its previous template version until then)"
			}
		}
		dv.Upgradable = dv.Status == dbupgrade.StatusPending || dv.Status == dbupgrade.StatusKeep
		out = append(out, dv)
	}
	if r := h.st.DBUpgradeFailed[id]; r != "" {
		for i := range out {
			out[i].Status, out[i].Reason, out[i].Upgradable = "failed", r, false
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Service < out[j].Service })
	return out
}

// dbTargetLocked is the template version an upgrade of id moves to: the
// catalog's (a kept instance's view is its previous version). Nil: id has
// no kept version (its view is the target). Caller holds mu.
func (h *Hub) dbTargetLocked(id string) *templates.Template {
	if _, kept := h.st.KeptTemplates[id]; !kept {
		return nil
	}
	e, ok := h.st.Instances[id]
	tid := id
	if ok && e.Template != "" {
		tid = e.Template
	}
	cat := h.catalogLocked(tid)
	if cat == nil {
		return nil
	}
	var hosts map[string]string
	if ok && len(e.Hosts) > 0 {
		hosts = e.Hosts
	}
	v, err := h.newViewLocked(cat, id, hosts, extraFunc(h.enrolledLocked()))
	if err != nil {
		return nil
	}
	return &v
}

// dbUpgradeOwns reports whether the upgrade op (or its recovery) of id is
// running: its own ups and probes pass the journal and held checks.
func (h *Hub) dbUpgradeOwns(id string) bool {
	_, ok := h.dbOwners.Load(id)
	return ok
}

// sortedServices is a map's keys, sorted.
func sortedServices[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

// doctorDatabasesLocked are the database kinds' inputs (§14.5): every
// installed instance's services that are pending, kept, held or failed
// (installedLocked: a template's default instance nobody installed has
// no database to upgrade). Caller holds mu, not opsMu.
func (h *Hub) doctorDatabasesLocked() []doctor.DatabaseIn {
	var out []doctor.DatabaseIn
	for i := range h.instances {
		if !h.installedLocked(&h.instances[i]) {
			continue
		}
		id := h.instances[i].ID
		for _, d := range h.instanceDatabasesLocked(id) {
			in := doctor.DatabaseIn{Instance: id, Service: d.Service, Engine: dbupgrade.EngineName(d.Engine), To: d.TargetMajor, Reason: d.Reason}
			if d.DataMajor != nil {
				in.From = *d.DataMajor
			}
			_, kept := h.st.KeptTemplates[id]
			switch {
			case d.Status == "failed":
				in.Kind = doctor.KindDBUpgradeFailed
			case d.Status == dbupgrade.StatusKeep && kept:
				in.Kind = doctor.KindDBUpgradeKept
			case d.Status == dbupgrade.StatusPending && h.dbHeldReasonLocked(&h.instances[i]) == "":
				in.Kind = doctor.KindDBUpgradePending
				in.PatchesStopped = h.dbPatchesStoppedLocked(&h.instances[i], d.Service)
			case d.Status == dbupgrade.StatusPending, d.Status == dbupgrade.StatusKeep, d.Status == dbupgrade.StatusNewer, d.Status == dbupgrade.StatusNoPath:
				in.Kind = doctor.KindDBUpgradeHeld
				if r := h.dbHeldReasonLocked(&h.instances[i]); r != "" {
					in.Reason = r
				}
			default:
				continue
			}
			out = append(out, in)
		}
	}
	return out
}

// archivedDataVersionsLocked are an archive's data versions (§11.6, §13.19)
// the instance's template allows: a declared service of the same engine, a
// major 9–99, an image pinned by digest from the engine's repositories
// (or none), a known layout's mount target (or none), a known source.
// The rest is dropped, each with why. No template: every entry dropped.
// Caller holds mu.
func (h *Hub) archivedDataVersionsLocked(id string, c instanceConfig) (map[string]state.DataVersion, []string) {
	if len(c.DataVersions) == 0 {
		return nil, nil
	}
	t := h.findLocked(id)
	if t == nil && c.Template != "" {
		t = h.catalogLocked(c.Template)
	}
	kept := map[string]state.DataVersion{}
	var dropped []string
	for _, svc := range sortedServices(c.DataVersions) {
		v := c.DataVersions[svc]
		if why := dataVersionProblem(t, svc, v); why != "" {
			dropped = append(dropped, fmt.Sprintf("%s: %s", clip(svc, 64), why))
			continue
		}
		kept[svc] = v
	}
	return kept, dropped
}

// dataVersionProblem is why an archived data version isn't allowed ("" =
// it is).
func dataVersionProblem(t *templates.Template, svc string, v state.DataVersion) string {
	if t == nil {
		return "the instance's template can't be resolved"
	}
	d := t.Manifest.Database(svc)
	switch {
	case d == nil:
		return "not a database service the template declares"
	case v.Engine != d.Engine:
		return "another engine than the template's"
	case v.Major.Series != templates.EngineSeriesUnit(d.Engine) || v.Major.N < 5 || v.Major.N > 99 || v.Major.M > 99:
		return "not a major version"
	case v.Image != "" && !docker.DigestRef(v.Image):
		return "an image that isn't pinned by digest"
	case v.Image != "" && !engineImage(d.Engine, v.Image):
		return "an image that isn't the engine's"
	case v.DataPath != "" && !slices.Contains(templates.EngineDataPaths(d.Engine), v.DataPath):
		return "an unknown data path"
	}
	switch v.Source {
	case state.DataProbe, state.DataStart, state.DataTemplate, state.DataOp:
	default:
		return "an unknown source"
	}
	return ""
}

// engineImage reports whether ref is an image of engine's servers.
func engineImage(engine, ref string) bool { return templates.EngineImage(engine, ref) }

// DBArchiveHoldText starts the hold a refused archived data version sets.
const DBArchiveHoldText = "the restored archive's database records were refused"

// noteDBArchiveDropsLocked holds id after refused archived data versions
// and keeps them for the restore's audit. Caller holds mu (write).
func (h *Hub) noteDBArchiveDropsLocked(id string, dropped []string) {
	if len(dropped) == 0 {
		return
	}
	h.st.DBUpgradeFailed[id] = DBArchiveHoldText + " (" + strings.Join(dropped, "; ") + "): they were dropped and the data's own version is read again; check the instance, then release the hold on its Database card"
	if h.dbArchiveDrops == nil {
		h.dbArchiveDrops = map[string][]string{}
	}
	h.dbArchiveDrops[id] = dropped
	log.Printf("instance %s: refused archived database records: %s (held)", id, strings.Join(dropped, "; "))
}

// auditDBArchiveDrops audits (and forgets) the archived data versions a
// restore of id refused, as actor.
func (h *Hub) auditDBArchiveDrops(actor directory.Actor, id string) {
	h.mu.Lock()
	dropped := h.dbArchiveDrops[id]
	delete(h.dbArchiveDrops, id)
	h.mu.Unlock()
	if len(dropped) > 0 {
		h.auditOp(actor, "instance.db_records_refused", id, "dropped="+strings.Join(dropped, "; ")+" held=true", nil)
	}
}

// ReleaseDBHold ends a database hold (a failed upgrade's rollback, refused
// archived records) as an administrator (§13.19): typed confirm = the id;
// refused while an upgrade marker is pending (its recovery decides).
// Audited instance.db_hold_release.
func (h *Hub) ReleaseDBHold(id, confirm string, actor directory.Actor) (err error) {
	defer func() { h.auditOp(actor, "instance.db_hold_release", id, "", err) }()
	if confirm != id {
		return statusErr(400, "type the instance id %q to confirm", id)
	}
	unlock, lerr := h.lockApp(id)
	if lerr != nil {
		return h.busyErr(id, lerr)
	}
	defer unlock()
	if _, serr := os.Stat(h.dbMarkerPath(id)); serr == nil {
		return statusErr(409, "an interrupted upgrade of %s is still to be recovered: restart the Hub or Stop its record", id)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.st.DBUpgradeFailed[id] == "" {
		return statusErr(409, "%s isn't held", id)
	}
	delete(h.st.DBUpgradeFailed, id)
	h.saveLocked()
	return nil
}
