package hub

import (
	"archive/tar"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Kept template versions (contract §13.19 "Kept versions", ruling 9,
// P1-R5): a source sync whose new template version no longer runs an
// instance's app on its data's major — and can upgrade it — keeps that
// instance on the previous version of its template: a snapshot of the
// template's directory at the previous commit (`git archive`), under
// <data>/kept/<instance>/<template>/, recorded in state.yaml
// kept_templates. The instance's view is built from the snapshot until
// its database upgrade finalizes (the upgrade's target is the catalog's
// current version); every other instance and the catalog move on.
//
// A new version with no upgrade path from an enabled instance's data (its
// major not in upgrade_from, or no helper) keeps the previous commit for
// the whole source, like a version without a valid template.

func (h *Hub) keptRoot() string { return filepath.Join(h.cfg.DataDir, "kept") }

func (h *Hub) keptDir(id string) string { return filepath.Join(h.keptRoot(), id) }

// loadKept loads every kept snapshot (Discover, no mu held): instance →
// its template as the snapshot has it. A snapshot that no longer loads is
// logged and left out (the instance then shows as broken: fail closed).
func (h *Hub) loadKept(kept map[string]state.KeptTemplate, domain string, kinds templates.Kinds) map[string]templates.Template {
	out := map[string]templates.Template{}
	for id, k := range kept {
		t, err := templates.Load(h.keptDir(id), k.Template, k.Source, domain, kinds)
		if err != nil {
			log.Printf("instance %s: its kept template version (%s at %s) doesn't load: %v", id, k.Template, short(k.Commit), err)
			continue
		}
		out[id] = t
	}
	return out
}

// keptViewLocked is instance id's kept template (nil: none). Caller holds
// mu.
func (h *Hub) keptViewLocked(id string) *templates.Template {
	if t, ok := h.keptViews[id]; ok {
		return &t
	}
	return nil
}

// dbPrev is an instance's database declarations before a sync.
type dbPrev struct {
	source, template string
	decls            map[string]templates.Database
	images           map[string]string
	server           bool // placed, or on Kubernetes: never pinned
}

// dbSyncSnapshotLocked are every instance view's database services
// before a sync: its declarations, and for a template that declares none
// yet, every official PostgreSQL server with a data volume (a version that
// adds the block and moves the major at once still knows the data's major
// and image). Kept instances are skipped: they move only with their
// upgrade, and so are instances that aren't installed (installedLocked).
// Caller holds mu, not opsMu.
func (h *Hub) dbSyncSnapshotLocked() map[string]dbPrev {
	out := map[string]dbPrev{}
	for i := range h.instances {
		v := &h.instances[i]
		if !h.installedLocked(v) {
			continue
		}
		if _, kept := h.st.KeptTemplates[v.ID]; kept {
			continue
		}
		compose := v.ReadCompose()
		p := dbPrev{source: v.Source, template: v.TemplateID, decls: map[string]templates.Database{}, images: templates.ServiceImages(compose), server: !h.dbPinLocal(v.ID)}
		for _, d := range h.dbDeclsLocked(v) {
			p.decls[d.Service] = d
		}
		for svc, d := range templates.UndeclaredDatabases(&v.Manifest, compose) {
			if _, ok := p.decls[svc]; !ok {
				p.decls[svc] = d
			}
		}
		if len(p.decls) > 0 {
			out[v.ID] = p
		}
	}
	return out
}

// dbSyncOutcome is what a sync's new versions mean for the databases.
type dbSyncOutcome struct {
	// noPath: source → enabled instances whose data the new version can't
	// upgrade (the source keeps its previous commit), with the reasons.
	noPath map[string][]string
	why    map[string][]string
	// keep: instance → its template, kept on its previous version.
	keep map[string]dbKeep
}

type dbKeep struct {
	source, template, reason string
}

// dbAfterSync judges every instance whose template's database major moved
// (no mu held: it reads volumes). An instance with data and no record gets
// the previous template's major and image (source template): its data was
// made by it.
func (h *Hub) dbAfterSync(ctx context.Context, prev map[string]dbPrev) dbSyncOutcome {
	out := dbSyncOutcome{noPath: map[string][]string{}, why: map[string][]string{}, keep: map[string]dbKeep{}}
	ids := make([]string, 0, len(prev))
	for id := range prev {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		p := prev[id]
		h.mu.RLock()
		v := h.findLocked(id)
		var view templates.Template
		if v != nil {
			view = *v
		}
		h.mu.RUnlock()
		if v == nil {
			continue
		}
		h.mu.RLock()
		decls := h.dbDeclsLocked(&view)
		enabled := h.st.IsEnabled(id)
		h.mu.RUnlock()
		for _, d := range decls {
			old, ok := p.decls[d.Service]
			if !ok || old.Major == d.Major {
				continue
			}
			h.mu.RLock()
			rec := h.dataVersionLocked(id, d.Service)
			vol := h.volumeNamesFor(&view, id)[d.Volume]
			h.mu.RUnlock()
			if rec == nil {
				if !h.noEngine() && vol != "" {
					if _, err := h.rtOf(id).InspectVolume(ctx, vol); err != nil {
						if !docker.IsNotFound(err) {
							log.Printf("sync: instance %s: can't read volume %s: %v (its data version stays unknown)", id, vol, err)
						}
						continue
					}
				} else if h.noEngine() {
					continue
				}
				h.mu.Lock()
				h.recordDataVersionLocked(id, d.Service, state.DataVersion{Engine: old.Engine, Major: old.Major, Image: p.images[d.Service], DataPath: old.DataPath, Source: state.DataTemplate})
				rec = h.dataVersionLocked(id, d.Service)
				h.mu.Unlock()
			}
			verdict := dbupgrade.Judge(&d, rec)
			switch verdict.Status {
			case dbupgrade.StatusNoPath:
				if enabled {
					out.noPath[p.source] = append(out.noPath[p.source], id)
					out.why[p.source] = append(out.why[p.source], verdict.Reason)
				}
			case dbupgrade.StatusKeep:
				out.keep[id] = dbKeep{source: p.source, template: p.template, reason: verdict.Reason}
			case dbupgrade.StatusPending:
				if p.server || rec.Image == "" {
					out.keep[id] = dbKeep{source: p.source, template: p.template, reason: verdict.Reason}
				}
			}
		}
	}
	return out
}

// keepPrevious snapshots template tid of source src at commit into
// <data>/kept/<id>/ and records it (an existing snapshot is replaced only
// by a new one that loaded).
func (h *Hub) keepPrevious(id, src, srcPath, tid, commit, reason, kind string) error {
	if !templates.ValidID(tid) {
		return fmt.Errorf("template id %q", tid)
	}
	stage, err := fsutil.MkdirTemp(h.cfg.DataDir, ".kept-")
	if err != nil {
		return err
	}
	defer fsutil.RemoveAll(stage)
	arch := filepath.Join(stage, "t.tar")
	if out, err := runGit(gitTimeout, "-C", srcPath, "archive", "--format=tar", "-o", arch, commit, "--", tid); err != nil {
		log.Printf("kept %s: git archive %s %s: %v: %s", id, short(commit), tid, err, strings.TrimSpace(string(out)))
		return errors.New("git archive of the previous version failed")
	}
	dir := filepath.Join(stage, "dir")
	if err := extractTemplateArchive(arch, dir, tid); err != nil {
		return err
	}
	h.mu.RLock()
	domain, kinds := h.cfg.Domain, h.kinds
	h.mu.RUnlock()
	if _, err := templates.Load(dir, tid, src, domain, kinds); err != nil {
		return fmt.Errorf("the previous version doesn't load: %w", err)
	}
	if err := fsutil.MkdirAll(h.keptRoot(), 0700); err != nil {
		return err
	}
	final := h.keptDir(id)
	old := final + ".old"
	fsutil.RemoveAll(old)
	if _, err := os.Lstat(final); err == nil {
		if err := fsutil.Rename(final, old); err != nil {
			return err
		}
	}
	if err := fsutil.Rename(dir, final); err != nil {
		return err
	}
	fsutil.RemoveAll(old)
	h.mu.Lock()
	h.st.KeptTemplates[id] = state.KeptTemplate{Template: tid, Source: src, Commit: commit, Since: time.Now().UTC(), Reason: reason, Kind: kind}
	h.saveLocked()
	h.mu.Unlock()
	if kind == state.KeptUpdate {
		log.Printf("instance %s: held on %s at %s until it is updated: %s", id, tid, short(commit), reason)
	} else {
		log.Printf("instance %s: kept on %s at %s until its database upgrade: %s", id, tid, short(commit), reason)
	}
	return nil
}

// dropKeptLocked forgets id's kept version (its upgrade finalized, or it
// was deleted); the directory goes with removeKeptDir. Caller holds mu
// (write).
func (h *Hub) dropKeptLocked(id string) bool {
	_, ok := h.st.KeptTemplates[id]
	delete(h.st.KeptTemplates, id)
	delete(h.keptViews, id)
	return ok
}

func (h *Hub) removeKeptDir(id string) {
	if id == "" || strings.ContainsAny(id, `/\`) || strings.Contains(id, "..") {
		return
	}
	if err := fsutil.RemoveAll(h.keptDir(id)); err != nil {
		log.Printf("instance %s: removing its kept template version: %v", id, err)
	}
}

// extractTemplateArchive unpacks a `git archive` of one template directory
// into dir: only regular files and directories under <tid>/, no symlink,
// nothing outside (contract §3 "No symlinks").
func extractTemplateArchive(arch, dir, tid string) error {
	f, err := os.Open(arch)
	if err != nil {
		return err
	}
	defer f.Close()
	if err := fsutil.MkdirAll(dir, 0700); err != nil {
		return err
	}
	tr := tar.NewReader(f)
	n := 0
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("the previous version's archive: %w", err)
		}
		if hdr.Typeflag == tar.TypeXGlobalHeader {
			continue
		}
		name := path.Clean(hdr.Name)
		if name != tid && !strings.HasPrefix(name, tid+"/") || strings.Contains(name, "..") {
			return fmt.Errorf("the previous version's archive has %q outside %s/", hdr.Name, tid)
		}
		dst := filepath.Join(dir, filepath.FromSlash(name))
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := fsutil.MkdirAll(dst, 0755); err != nil {
				return err
			}
		case tar.TypeReg:
			if n++; n > 10000 || hdr.Size > 64<<20 {
				return errors.New("the previous version's archive is too large")
			}
			if err := fsutil.MkdirAll(filepath.Dir(dst), 0755); err != nil {
				return err
			}
			// As a git checkout has them (syncTemplateFiles copies the
			// files containers read).
			mode := os.FileMode(0644)
			if hdr.Mode&0o111 != 0 {
				mode = 0755
			}
			w, err := fsutil.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
			if err != nil {
				return err
			}
			_, err = io.Copy(w, io.LimitReader(tr, hdr.Size))
			if cerr := w.Close(); err == nil {
				err = cerr
			}
			if err != nil {
				return err
			}
		default:
			return fmt.Errorf("the previous version's archive has %q, not a file or directory", hdr.Name)
		}
	}
	return nil
}
