package hub

import (
	"log"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Held app updates (contract §11.8 "Held updates", §11.12; design
// 2026-12-09): every instance of a git source has a record of what it
// runs (state.yaml revisions: the source's commit, the git tree id of its
// template's directory there, its images). A sync never moves it: when
// the template's directory changed, the instance is kept on its recorded
// commit (a kept version of kind update, dbkept.go) until an update moves
// it; when it didn't change, only the record's commit follows. A restart
// builds the view from the kept snapshot: the recorded pins.

// gitTree is the tree id of tid's directory at commit in the checkout dir
// ("" when it has none, or git fails).
func gitTree(dir, commit, tid string) string {
	if dir == "" || commit == "" || !templates.ValidID(tid) {
		return ""
	}
	out, err := runGit(10*time.Second, "-C", dir, "rev-parse", "--verify", "--quiet", commit+":"+tid)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// gitSourceLocked is source name when the Hub pulls it (a clone with a
// URL). Caller holds mu.
func (h *Hub) gitSourceLocked(name string) (state.Source, bool) {
	for _, s := range h.st.Sources {
		if s.Name == name {
			return s, s.Path != "" && s.URL != ""
		}
	}
	return state.Source{}, false
}

// revisionTodo is an instance to record.
type revisionTodo struct {
	id, tid, source, path, commit string
	images                        map[string]string
}

// recordRevisions records every installed instance view of a git source
// that has no record yet (the first start after app updates shipped, a
// new instance): the commit its files come from now (its kept version's,
// else the source's HEAD), the tree id there, its images. Installed is
// the Apps page's rule (installedLocked): a template's default instance
// nobody installed (or whose install was deleted) gets no record, so
// nothing holds it, the fleet never lists it and no update runs on it.
// Called at the start, before every sync's pull, and when an operation
// that can install an instance ended (recordInstalled).
func (h *Hub) recordRevisions() {
	h.mu.RLock()
	var todo []revisionTodo
	heads := map[string]string{}
	for i := range h.instances {
		v := &h.instances[i]
		if _, ok := h.st.Revisions[v.ID]; ok {
			continue
		}
		if !h.installedLocked(v) {
			continue
		}
		src, ok := h.gitSourceLocked(v.Source)
		if !ok {
			continue
		}
		r := revisionTodo{id: v.ID, tid: v.TemplateID, source: v.Source, path: src.Path, images: templates.ServiceImages(v.ReadCompose())}
		if k, kept := h.st.KeptTemplates[v.ID]; kept {
			r.commit = k.Commit
		}
		heads[src.Path] = ""
		todo = append(todo, r)
	}
	h.mu.RUnlock()
	if len(todo) == 0 {
		return
	}
	for p := range heads {
		heads[p] = gitHead(p)
	}
	now := time.Now().UTC()
	recs := map[string]state.Revision{}
	for _, r := range todo {
		commit := r.commit
		if commit == "" {
			commit = heads[r.path]
		}
		tree := gitTree(r.path, commit, r.tid)
		if commit == "" || tree == "" {
			log.Printf("instance %s: its template revision can't be read (%s at %s): not recorded yet", r.id, r.tid, short(commit))
			continue
		}
		recs[r.id] = state.Revision{Template: r.tid, Source: r.source, Commit: commit, Tree: tree, Images: r.images, RecordedAt: now}
	}
	if len(recs) == 0 {
		return
	}
	h.mu.Lock()
	n := 0
	for id, rec := range recs {
		if _, ok := h.st.Revisions[id]; !ok && h.installedViewLocked(id) != nil {
			h.st.Revisions[id] = rec
			n++
		}
	}
	if n > 0 {
		h.saveLocked()
	}
	h.mu.Unlock()
	if n > 0 {
		log.Printf("app updates: recorded the template revision and images of %d instance(s)", n)
	}
}

// recordInstalled records the instances an operation just installed
// (create, enable, restore: recordRevisions) unless a sync runs: that
// sync recorded every instance before its pull, and one installed
// meanwhile is recorded before the next pull, from the view the pull
// rebuilt (never a HEAD the pull moved under a view it didn't rebuild
// yet).
func (h *Hub) recordInstalled() {
	if !h.sourceSyncMu.TryLock() {
		return
	}
	defer h.sourceSyncMu.Unlock()
	h.recordRevisions()
}

// installsInstance: op can make an instance installed (installedLocked).
func installsInstance(op string) bool {
	return op == OpCreate || op == OpEnable || op == OpRestore
}

// holdAfterSync applies the hold rule after a sync to every recorded
// instance of a git source whose record isn't at the source's HEAD: the
// record follows a commit that didn't change its template's directory; a
// changed one keeps it on its recorded commit (kind update); a held one
// whose catalog template is back to its own tree is released. The wired
// mail provider isn't held (its own template hold, §19.9): its record
// follows the catalog. An instance whose hold failed refuses every up
// (holdFailed) until a later sync holds it. Returns whether anything was
// held or released (the caller discovers again).
func (h *Hub) holdAfterSync(st *SourceSyncStatus) bool {
	type item struct {
		id   string
		rec  state.Revision
		kept *state.KeptTemplate
		mail bool
		path string
	}
	h.mu.RLock()
	var items []item
	for id, rec := range h.st.Revisions {
		src, ok := h.gitSourceLocked(rec.Source)
		if !ok {
			continue
		}
		it := item{id: id, rec: rec, path: src.Path}
		if k, ok := h.st.KeptTemplates[id]; ok {
			kc := k
			it.kept = &kc
		}
		if p := h.st.Mail.Provider; p != nil && p.Instance == id {
			it.mail = true
		}
		items = append(items, it)
	}
	h.mu.RUnlock()
	sort.Slice(items, func(i, j int) bool { return items[i].id < items[j].id })
	heads := map[string]string{}
	result := map[string]int{}
	if st != nil {
		for i, r := range st.Sources {
			result[r.Name] = i
		}
	}
	changed := false
	for _, it := range items {
		head, ok := heads[it.path]
		if !ok {
			head = gitHead(it.path)
			heads[it.path] = head
		}
		if head == "" || head == it.rec.Commit {
			h.holdFailed.Delete(it.id)
			continue
		}
		if it.kept != nil && it.kept.Kind != state.KeptUpdate {
			continue // the database flow owns it (§13.19)
		}
		tree := gitTree(it.path, head, it.rec.Template)
		switch {
		case it.kept != nil:
			if tree == "" || tree != it.rec.Tree {
				continue
			}
			h.mu.Lock()
			if k, ok := h.st.KeptTemplates[it.id]; ok && k.Kind == state.KeptUpdate {
				h.dropKeptLocked(it.id)
				rec := h.st.Revisions[it.id]
				rec.Commit = head
				h.st.Revisions[it.id] = rec
				h.saveLocked()
				changed = true
			}
			h.mu.Unlock()
			h.removeKeptDir(it.id)
			log.Printf("instance %s: its held update is gone (the template is back to what it runs): released", it.id)
		case tree == it.rec.Tree || it.mail:
			h.mu.Lock()
			if rec, ok := h.st.Revisions[it.id]; ok {
				rec.Commit = head
				if it.mail {
					rec.Tree, rec.RecordedAt = tree, time.Now().UTC()
				}
				h.st.Revisions[it.id] = rec
				h.saveLocked()
			}
			h.mu.Unlock()
			h.holdFailed.Delete(it.id)
		default:
			reason := "a new template version is available: an update applies it"
			if tree == "" {
				reason = "the source's new version no longer has this template: it keeps running its recorded version"
			}
			if err := h.keepPrevious(it.id, it.rec.Source, it.path, it.rec.Template, it.rec.Commit, reason, state.KeptUpdate); err != nil {
				// Never started on the new version meanwhile.
				h.holdFailed.Store(it.id, err.Error())
				log.Printf("instance %s: holding it on %s failed: %v (its ups are refused until a sync holds it)", it.id, short(it.rec.Commit), err)
				continue
			}
			h.holdFailed.Delete(it.id)
			if i, ok := result[it.rec.Source]; ok {
				st.Sources[i].HeldFor = append(st.Sources[i].HeldFor, it.id)
			}
			changed = true
		}
	}
	return changed
}

// holdGate refuses an up of an instance whose hold failed (§11.12: never
// started on a template version nobody chose).
func (h *Hub) holdGate(id string) error {
	if why, bad := h.holdFailed.Load(id); bad {
		return statusErr(409, "%s's template changed and its recorded version couldn't be kept (%v): it isn't started until the next template sync keeps it", id, why)
	}
	return nil
}

// rerecord sets id's record from its view as it is now (a kept version's
// commit, else its source's HEAD): after the database flow moved or put
// back its template version.
func (h *Hub) rerecord(id string) {
	h.mu.RLock()
	v := h.findLocked(id)
	var r revisionTodo
	ok := false
	if v != nil {
		var src state.Source
		if src, ok = h.gitSourceLocked(v.Source); ok {
			r = revisionTodo{id: id, tid: v.TemplateID, source: v.Source, path: src.Path, images: templates.ServiceImages(v.ReadCompose())}
			if k, kept := h.st.KeptTemplates[id]; kept {
				r.commit = k.Commit
			}
		}
	}
	h.mu.RUnlock()
	if !ok {
		return
	}
	if r.commit == "" {
		r.commit = gitHead(r.path)
	}
	tree := gitTree(r.path, r.commit, r.tid)
	if tree == "" {
		log.Printf("instance %s: its template revision can't be read (%s at %s): its record is kept", id, r.tid, short(r.commit))
		return
	}
	h.mu.Lock()
	if h.findLocked(id) != nil {
		h.st.Revisions[id] = state.Revision{Template: r.tid, Source: r.source, Commit: r.commit, Tree: tree, Images: r.images, RecordedAt: time.Now().UTC()}
		h.saveLocked()
	}
	h.mu.Unlock()
}
