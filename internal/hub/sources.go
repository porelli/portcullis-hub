package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// DefaultSourceName is the auto-cloned marketplace; it cannot be removed.
const DefaultSourceName = "portcullis"

var sourceURLRe = regexp.MustCompile(`^(https?://[^\s]+|ssh://[^\s]+|[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+)$`)

// ValidSourceURL reports whether u is an accepted git URL. It never starts
// with "-" (no option injection into git).
func ValidSourceURL(u string) bool { return sourceURLRe.MatchString(u) }

// SourceView is GET /api/sources's entry: never a credential or a path.
type SourceView struct {
	Name string `json:"name"`
	URL  string `json:"url"` // CleanSourceURL(stored)
	// Credentials: the source has a credential (its stored URL carries
	// one, urlCarriesCredentials, or it has a stored credential file). A
	// flag only: the credential itself never leaves the Hub.
	Credentials bool     `json:"credentials"`
	Default     bool     `json:"default"` // Name == DefaultSourceName (it can't be removed)
	Apps        []string `json:"apps"`    // enabled instances whose template comes from it, sorted; [] when none
}

// SourceViews is every source as GET /api/sources shows it.
func (h *Hub) SourceViews() []SourceView {
	h.mu.RLock()
	srcs := append([]state.Source(nil), h.st.Sources...)
	enabled := h.enabledSourcesLocked()
	h.mu.RUnlock()
	apps := map[string][]string{}
	for id, src := range enabled {
		apps[src] = append(apps[src], id)
	}
	out := make([]SourceView, 0, len(srcs))
	for _, s := range srcs {
		a := append([]string{}, apps[s.Name]...)
		sort.Strings(a)
		u := ""
		if s.URL != "" {
			u = CleanSourceURL(s.URL)
		}
		out = append(out, SourceView{
			Name:        s.Name,
			URL:         u,
			Credentials: urlCarriesCredentials(s.URL) || h.hasSourceCred(s.Name),
			Default:     s.Name == DefaultSourceName,
			Apps:        a,
		})
	}
	return out
}

// CleanSourceURL is a source URL fit for the UI: a scheme URL as
// scheme://host[:port]/path (user info, query and fragment dropped, an
// ssh:// user included); an scp-style user@host:path as stored (it has no
// password syntax); anything else "(invalid URL)". Built from net/url's
// parts, never by cutting the raw text.
func CleanSourceURL(raw string) string {
	if !strings.Contains(raw, "://") {
		// An scp-style path may still hold a ?query or #fragment (either
		// may carry a token): fail closed, never echo it.
		if scpRe.MatchString(raw) && !scpHasQuery(raw) {
			return raw
		}
		return "(invalid URL)"
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "(invalid URL)"
	}
	clean := url.URL{Scheme: u.Scheme, Host: u.Host, Path: u.Path}
	return clean.String()
}

// scpHasQuery: an scp-style source whose path carries a ? or #.
func scpHasQuery(raw string) bool { return strings.ContainsAny(raw, "?#") }

// urlCarriesCredentials: a stored source URL with a secret in it — user
// info with a password, any user info over http(s) (a user name alone
// can be a token: https://<token>@host/…), or a query. An ssh:// login
// user and an scp-style user@host:path are not secrets, unless that path
// carries a ? or # (treated as a query: CleanSourceURL hides it).
func urlCarriesCredentials(raw string) bool {
	if !strings.Contains(raw, "://") {
		return scpRe.MatchString(raw) && scpHasQuery(raw)
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" {
		return false
	}
	_, pw := u.User.Password()
	web := u.Scheme == "http" || u.Scheme == "https"
	return pw || (web && u.User != nil) || u.RawQuery != "" || u.ForceQuery
}

// gitReadOnly are the git commands that change nothing on disk; every
// other one (clone, pull, reset) writes a checkout and asks the write
// gate first (contract §20.5).
var gitReadOnly = map[string]bool{"rev-parse": true, "ls-remote": true}

// gitSubcommand is args' git command (after any -C <dir>).
func gitSubcommand(args []string) string {
	for len(args) >= 2 && args[0] == "-C" {
		args = args[2:]
	}
	if len(args) == 0 {
		return ""
	}
	return args[0]
}

func runGit(timeout time.Duration, args ...string) ([]byte, error) {
	return runGitEnv(timeout, nil, args...)
}

// runGitEnv is runGit with extra environment (a source's credential
// helper, Hub.sourceGitEnv: only the path of the helper's file goes in
// the environment; secrets never go on argv or in the environment).
func runGitEnv(timeout time.Duration, env []string, args ...string) ([]byte, error) {
	parent := context.Background()
	if !gitReadOnly[gitSubcommand(args)] {
		if err := fsutil.CheckWrite(); err != nil {
			return nil, err
		}
		// A writing git runs on the fence: the moment the Hub stands by
		// its whole process group is killed (contract §20.5).
		wctx, wcancel := fsutil.WriteContext(parent)
		defer wcancel()
		parent = wctx
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", args...)
	killProcessGroup(cmd)
	cmd.WaitDelay = 5 * time.Second
	cmd.Env = append(gitBaseEnv(os.Environ()), env...)
	if gitCmdHook != nil {
		gitCmdHook(cmd)
	}
	out, err := cmd.CombinedOutput()
	if err != nil && parent.Err() != nil {
		if gerr := fsutil.CheckWrite(); gerr != nil {
			return out, gerr
		}
	}
	return out, err
}

// gitBaseEnv is every git command's environment from the Hub's: git's
// tracing switched off (GIT_TRACE* dropped, GIT_TRACE_REDACT=1: a trace
// could print the credential exchange to the output the Hub logs), and
// no prompt for a credential — on the terminal or through an askpass
// program, whose argv would carry the prompt with a token user name.
func gitBaseEnv(environ []string) []string {
	out := make([]string, 0, len(environ)+4)
	for _, kv := range environ {
		k, _, _ := strings.Cut(kv, "=")
		switch {
		case strings.HasPrefix(k, "GIT_TRACE"), k == "GIT_ASKPASS", k == "SSH_ASKPASS", k == "GIT_TERMINAL_PROMPT", k == "GIT_CURL_VERBOSE",
			// Read after GIT_CONFIG_COUNT's entries: a credential.helper
			// in it would outlive sourceGitEnv's reset.
			k == "GIT_CONFIG_PARAMETERS":
			continue
		}
		out = append(out, kv)
	}
	// An empty GIT_ASKPASS wins over core.askPass and SSH_ASKPASS.
	return append(out, "GIT_TERMINAL_PROMPT=0", "GIT_ASKPASS=", "GIT_TRACE_REDACT=1")
}

// gitCmdHook sees every git command before it runs (tests only).
var gitCmdHook func(*exec.Cmd)

func (h *Hub) autoLoadDefaultTemplates() {
	if h.cfg.DefaultTemplatesURL == "" || len(h.Sources()) > 0 {
		return
	}
	log.Printf("First run: cloning default templates from %s", RedactSourceURL(h.cfg.DefaultTemplatesURL))
	if err := h.AddSource(DefaultSourceName, h.cfg.DefaultTemplatesURL); err != nil {
		log.Printf("Warning: could not clone default templates: %v", err)
	} else {
		log.Println("Default templates loaded successfully")
	}
}

// AddSource clones a template repository and adds it to the catalog.
// An https:// credential in repoURL is split off (sourcecreds.go): the
// clone, state.yaml and the API see the URL without it. An existing
// source with the same URL (without its credential), given a credential,
// gets it instead of its stored one (rotateSourceCred): the default
// source included, its apps untouched.
func (h *Hub) AddSource(name, repoURL string) error {
	if !templates.ValidID(name) {
		return statusErr(400, "invalid source name (use lowercase letters, digits, - and _)")
	}
	if !ValidSourceURL(repoURL) {
		return statusErr(400, "%v", errSourceURLInvalid)
	}
	repoURL, cred, err := splitSourceURL(repoURL)
	if err != nil {
		return statusErr(400, "%v", err)
	}
	exists := func() bool {
		for _, s := range h.st.Sources {
			if s.Name == name {
				return true
			}
		}
		return false
	}
	if _, busy := h.sourceOps.LoadOrStore(name, struct{}{}); busy {
		return statusErr(409, "source %s is already being added", name)
	}
	defer h.sourceOps.Delete(name)
	h.mu.RLock()
	dup := exists()
	h.mu.RUnlock()
	if dup {
		return h.rotateSourceCred(name, repoURL, cred)
	}

	repoDir := filepath.Join(h.cfg.DataDir, "repos", name)
	if _, err := os.Stat(repoDir); err == nil {
		return statusErr(400, "directory for source %s already exists", name)
	}
	// Clone without holding mu. "--" stops a URL from being parsed as an option.
	env, done, err := h.sourceGitEnv(repoURL, cred)
	if err != nil {
		return statusErr(500, "%v", err)
	}
	out, err := runGitEnv(gitTimeout, env, "clone", "--depth=1", "--", repoURL, repoDir)
	done()
	if err != nil {
		fsutil.RemoveAll(repoDir)
		log.Printf("git clone %s: %v: %s", name, err, scrubSourceCred(strings.TrimSpace(string(out)), cred))
		return statusErr(400, "git clone failed: %v", err)
	}

	h.mu.Lock()
	if exists() { // lost a race with a concurrent add
		h.mu.Unlock()
		return statusErr(400, "source already exists: %s", name)
	}
	// The credential (or none: a stale file from an earlier source of
	// that name goes) before the source exists.
	var cerr error
	if cred != nil {
		cerr = h.saveSourceCred(name, cred)
	} else {
		cerr = h.removeSourceCred(name)
	}
	if cerr != nil {
		h.mu.Unlock()
		fsutil.RemoveAll(repoDir)
		fixed := errSourceCredNotStored
		if cred == nil {
			fixed = errSourceCredNotCleared
		}
		log.Printf("source %s: %v: %v", name, fixed, cerr)
		return statusErr(500, "%v", fixed)
	}
	h.st.Sources = append(h.st.Sources, state.Source{Name: name, URL: repoURL, Path: repoDir})
	h.saveLocked()
	h.mu.Unlock()

	h.Discover()
	h.checkMailHold() // a wired provider's template from the new tree (M7)
	h.writePolicyLogged()
	return nil
}

// rotateSourceCred replaces existing source name's credential with cred
// when cleanURL is its URL; else (or without cred: a credential is only
// dropped with its source) the source already exists. The new
// credential must reach the remote (git ls-remote) before it is stored.
// Caller holds sourceOps.
func (h *Hub) rotateSourceCred(name, cleanURL string, cred *sourceCredential) error {
	h.mu.RLock()
	var src *state.Source
	for i := range h.st.Sources {
		if h.st.Sources[i].Name == name {
			c := h.st.Sources[i]
			src = &c
		}
	}
	h.mu.RUnlock()
	if cred == nil || src == nil || src.URL != cleanURL || src.Path == "" {
		return statusErr(400, "source already exists: %s", name)
	}
	env, done, err := h.sourceGitEnv(cleanURL, cred)
	if err != nil {
		return statusErr(500, "%v", err)
	}
	out, err := runGitEnv(gitTimeout, env, "ls-remote", "--", cleanURL, "HEAD")
	done()
	if err != nil {
		log.Printf("source %s: the new credential: git ls-remote: %v: %s", name, err, scrubSourceCred(strings.TrimSpace(string(out)), cred))
		return statusErr(400, "the repository refused the new credential (see the Hub log): the stored one is kept")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := h.saveSourceCred(name, cred); err != nil {
		log.Printf("source %s: %v: %v", name, errSourceCredNotStored, err)
		return statusErr(500, "%v", errSourceCredNotStored)
	}
	log.Printf("source %s: credential replaced", name)
	return nil
}

// RemoveSource stops the source's enabled apps, then removes it.
func (h *Hub) RemoveSource(name string) error {
	if name == DefaultSourceName {
		return statusErr(400, "cannot remove the default template source")
	}
	if _, busy := h.sourceOps.LoadOrStore(name, struct{}{}); busy {
		return statusErr(409, "source %s is being added or changed", name)
	}
	defer h.sourceOps.Delete(name)
	h.mu.RLock()
	var src *state.Source
	for i := range h.st.Sources {
		if h.st.Sources[i].Name == name {
			c := h.st.Sources[i]
			src = &c
		}
	}
	var running []string
	for _, id := range h.st.Enabled {
		if t := h.findLocked(id); t != nil && t.Source == name {
			running = append(running, id)
		}
	}
	// The wired mail provider's source stays until it is unwired (M7).
	wiredHere := ""
	if p := h.st.Mail.Provider; p != nil {
		if t := h.findLocked(p.Instance); (t != nil && t.Source == name) || p.Source == name {
			wiredHere = p.Instance
		}
	}
	h.mu.RUnlock()
	if src == nil {
		return statusErr(400, "source not found: %s", name)
	}
	if wiredHere != "" {
		return InUse(409, instanceRefs([]string{wiredHere}), "%s is this server's mail provider: unwire it first (Settings → Mail)", wiredHere)
	}
	// Stop apps while their compose files still exist — deleting the repo
	// first would orphan the containers.
	for _, id := range running {
		if err := h.Disable(id); err != nil {
			return statusErr(400, "could not stop %s before removing source: %v", id, err)
		}
	}
	h.mu.Lock()
	kept := make([]state.Source, 0, len(h.st.Sources))
	for _, s := range h.st.Sources {
		if s.Name != name {
			kept = append(kept, s)
		}
	}
	h.st.Sources = kept
	h.saveLocked()
	if err := h.removeSourceCred(name); err != nil {
		log.Printf("source %s: removing its stored credential: %v", name, err)
	}
	h.mu.Unlock()

	if src.Path != "" && fsutil.Within(filepath.Join(h.cfg.DataDir, "repos"), src.Path) {
		fsutil.RemoveAll(src.Path)
	}
	h.Discover()
	return h.WritePolicy()
}

// Source sync (fail-safe): every git source the Hub cloned is
// fast-forwarded (`git pull --ff-only`: a failed fetch or a refused merge
// leaves the checkout as it was — the last good copy keeps serving), the
// catalog is rediscovered, and a source whose new version leaves an
// enabled instance without a (valid) template is reset to the commit it
// had before (`git reset --keep`, local edits kept): an update never takes
// a running app's template away. Nothing here opens access: an enabled
// instance whose template is missing stays denied (fail closed, the
// policy writer's published snapshot) whatever the sync's outcome.
//
// The outcome is the SourceSyncStatus, kept in memory and in
// <data>/source-sync.json (core's `./portcullis upgrade` reads it there:
// the Hub syncs at start and on SIGHUP, upgrading.md).

// Sync triggers.
const (
	SyncStartup = "startup"
	SyncSignal  = "signal"
	SyncAPI     = "api"
)

// StartupSyncTimeout bounds each git pull of the start-up sync (the Hub
// isn't listening yet; a slow remote must not keep it down for long).
const StartupSyncTimeout = time.Minute

// SourceSyncResult is one source's part of a sync.
type SourceSyncResult struct {
	Name   string `json:"name"`
	OK     bool   `json:"ok"`
	Before string `json:"before,omitempty"` // commit before the sync
	After  string `json:"after,omitempty"`  // commit after it (= Before: unchanged or kept)
	// Updated: the checkout moved to a new commit (and kept it).
	Updated bool `json:"updated"`
	// RolledBack: the new commit was reverted (it broke an enabled
	// instance's template, RolledBackFor).
	RolledBack    bool     `json:"rolled_back,omitempty"`
	RolledBackFor []string `json:"rolled_back_for,omitempty"`
	// KeptFor: instances kept on the previous version of their template
	// until their database upgrade (contract §13.19).
	KeptFor []string `json:"kept_for,omitempty"`
	// HeldFor: instances held on their recorded version until they are
	// updated (contract §11.12).
	HeldFor []string `json:"held_for,omitempty"`
	// Error is fixed text (no git output: it may carry a credential URL;
	// the Hub log has the details).
	Error string `json:"error,omitempty"`
}

// SourceSyncStatus is the outcome of the last source sync.
type SourceSyncStatus struct {
	Trigger    string    `json:"trigger"`
	Running    bool      `json:"running"`
	StartedAt  time.Time `json:"started_at"`
	FinishedAt time.Time `json:"finished_at,omitempty"`
	// StartedUnix / FinishedUnix: the same times in seconds (shell readers).
	StartedUnix  int64              `json:"started_unix"`
	FinishedUnix int64              `json:"finished_unix,omitempty"`
	OK           bool               `json:"ok"`
	Sources      []SourceSyncResult `json:"sources"`
	// MissingTemplates: enabled instances that have no (valid) template
	// after the sync (they stay denied: fail closed).
	MissingTemplates []string `json:"missing_templates,omitempty"`
}

func (h *Hub) sourceSyncPath() string { return filepath.Join(h.cfg.DataDir, "source-sync.json") }

// SourceSync returns the last sync's status (nil: none since start).
func (h *Hub) SourceSync() *SourceSyncStatus {
	h.sourceSyncStMu.Lock()
	defer h.sourceSyncStMu.Unlock()
	if h.sourceSyncSt == nil {
		return nil
	}
	c := *h.sourceSyncSt
	// Never nil: the API sends "sources": [] for zero sources, never null
	// (api/openapi.yaml SourceSyncStatus).
	c.Sources = append([]SourceSyncResult{}, c.Sources...)
	c.MissingTemplates = append([]string(nil), c.MissingTemplates...)
	return &c
}

func (h *Hub) publishSourceSync(st SourceSyncStatus) {
	h.sourceSyncStMu.Lock()
	h.sourceSyncSt = &st
	h.sourceSyncStMu.Unlock()
	data, err := json.MarshalIndent(st, "", "  ")
	if err == nil {
		err = fsutil.WriteFileAtomic(h.sourceSyncPath(), append(data, '\n'), 0600)
	}
	if err != nil {
		log.Printf("sources: writing %s failed: %v", h.sourceSyncPath(), err)
	}
}

// enabledSourcesLocked maps every enabled instance that has a view to its
// template's source. Caller holds mu.
func (h *Hub) enabledSourcesLocked() map[string]string {
	out := map[string]string{}
	for _, id := range h.st.Enabled {
		if t := h.findLocked(id); t != nil {
			out[id] = t.Source
		}
	}
	return out
}

func gitHead(dir string) string {
	out, err := runGit(10*time.Second, "-C", dir, "rev-parse", "HEAD")
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// syncSources runs one sync (serialised; callers write the policy file).
// timeout bounds each git command.
func (h *Hub) syncSources(trigger string, timeout time.Duration) SourceSyncStatus {
	h.sourceSyncMu.Lock()
	defer h.sourceSyncMu.Unlock()
	now := time.Now().UTC()
	st := SourceSyncStatus{Trigger: trigger, Running: true, StartedAt: now, StartedUnix: now.Unix(), Sources: []SourceSyncResult{}}
	h.publishSourceSync(st)

	// Every instance's record before anything moves (§11.12).
	h.recordRevisions()
	h.mu.RLock()
	before := h.enabledSourcesLocked()
	gens := h.deliveryGensLocked()
	// Every instance's database declarations before the pull (contract
	// §13.19): a new version that moves a major keeps the instance on its
	// previous version, or the source on its previous commit.
	dbPrev := h.dbSyncSnapshotLocked()
	h.mu.RUnlock()

	byName := map[string]int{}
	for _, s := range h.Sources() {
		// Only git checkouts the Hub cloned itself are pulled.
		if s.Path == "" || s.URL == "" {
			continue
		}
		r := SourceSyncResult{Name: s.Name, Before: gitHead(s.Path)}
		cred, cerr := h.loadSourceCred(s.Name)
		var env []string
		done := func() {}
		if cerr == nil {
			env, done, cerr = h.sourceGitEnv(s.URL, cred)
		}
		if cerr != nil {
			log.Printf("sync %s: %v", s.Name, cerr)
			r.Error = cerr.Error() + " — the previous version is kept"
		} else if out, err := runGitEnv(timeout, env, "-C", s.Path, "pull", "--ff-only"); err != nil {
			log.Printf("sync %s: %v: %s", s.Name, err, scrubSourceCred(strings.TrimSpace(string(out)), cred))
			r.Error = "git pull --ff-only failed (unreachable remote, or local edits from Expert mode block the fast-forward; see the Hub log) — the previous version is kept"
		} else {
			r.OK = true
		}
		done()
		r.After = gitHead(s.Path)
		r.Updated = r.OK && r.After != "" && r.After != r.Before
		byName[s.Name] = len(st.Sources)
		st.Sources = append(st.Sources, r)
	}
	h.Discover()

	// A new version that takes an enabled instance's template away is
	// reverted: the last good copy keeps serving it.
	h.mu.RLock()
	after := h.enabledSourcesLocked()
	h.mu.RUnlock()
	broke := map[string][]string{}
	for id, src := range before {
		if _, ok := after[id]; !ok {
			broke[src] = append(broke[src], id)
		}
	}
	// A version that can't upgrade an enabled instance's database is
	// reverted the same way (§13.19 "Source sync").
	dbOut := h.dbAfterSync(context.Background(), dbPrev)
	dbWhy := map[string]string{}
	for src, ids := range dbOut.noPath {
		if _, already := broke[src]; !already {
			dbWhy[src] = strings.Join(dbOut.why[src], "; ")
		}
		broke[src] = append(broke[src], ids...)
	}
	reverted := false
	for src, ids := range broke {
		i, ok := byName[src]
		if !ok || !st.Sources[i].Updated || st.Sources[i].Before == "" {
			continue
		}
		r := &st.Sources[i]
		sort.Strings(ids)
		var path string
		for _, s := range h.Sources() {
			if s.Name == src {
				path = s.Path
			}
		}
		if out, err := runGit(timeout, "-C", path, "reset", "--keep", r.Before); err != nil {
			log.Printf("sync %s: reverting to %s failed: %v: %s", src, r.Before, err, strings.TrimSpace(string(out)))
			r.OK = false
			r.Error = fmt.Sprintf("the new version has no valid template for enabled %s, and going back to %s failed (see the Hub log) — those apps stay denied until fixed", strings.Join(ids, ", "), short(r.Before))
			continue
		}
		r.OK, r.Updated, r.RolledBack, r.RolledBackFor = false, false, true, ids
		if why := dbWhy[src]; why != "" {
			log.Printf("sync %s: the new version %s can't upgrade the database of enabled %s — kept %s: %s", src, short(r.After), strings.Join(ids, ", "), short(r.Before), why)
			r.Error = fmt.Sprintf("version %s can't upgrade the database of %s (%s) — the previous version %s is kept", short(r.After), strings.Join(ids, ", "), why, short(r.Before))
		} else {
			log.Printf("sync %s: the new version %s has no valid template for enabled %s — kept %s", src, short(r.After), strings.Join(ids, ", "), short(r.Before))
			r.Error = fmt.Sprintf("version %s has no valid template for enabled %s (a newer Hub may be needed, or disable them first) — the previous version %s is kept", short(r.After), strings.Join(ids, ", "), short(r.Before))
		}
		r.After = gitHead(path)
		reverted = true
	}
	// Instances whose app no longer runs on their data's major keep their
	// previous template version (its source moved on, unless reverted).
	keptAny := false
	for _, id := range sortedServices(dbOut.keep) {
		k := dbOut.keep[id]
		i, ok := byName[k.source]
		if !ok || !st.Sources[i].Updated || st.Sources[i].Before == "" {
			continue
		}
		var path string
		for _, s := range h.Sources() {
			if s.Name == k.source {
				path = s.Path
			}
		}
		if err := h.keepPrevious(id, k.source, path, k.template, st.Sources[i].Before, k.reason, state.KeptDatabase); err != nil {
			log.Printf("sync %s: keeping %s on %s failed: %v (it is held until its database is upgraded)", k.source, id, short(st.Sources[i].Before), err)
			continue
		}
		st.Sources[i].KeptFor = append(st.Sources[i].KeptFor, id)
		keptAny = true
	}
	if reverted || keptAny {
		h.Discover()
	}
	// Every other instance keeps running its recorded version: held until
	// it is updated (§11.12).
	if h.holdAfterSync(&st) {
		h.Discover()
	}
	h.noteUpdates()
	// The wired mail provider's template changed (or no longer
	// validates): held, no up (contract §19.9, P4).
	h.checkMailHold()
	// Only after the final Discover (a rolled-back update drops nothing).
	h.pruneSettings()
	// AI companions the templates dropped or changed (G33).
	h.pruneAI(true)
	// The data files, claims, headers and hooks follow a template that
	// changed what they render.
	h.redeliverChanged(gens)

	h.mu.RLock()
	for _, id := range h.st.Enabled {
		if h.findLocked(id) == nil {
			st.MissingTemplates = append(st.MissingTemplates, id)
		}
	}
	h.mu.RUnlock()
	sort.Strings(st.MissingTemplates)
	st.OK = true
	for _, r := range st.Sources {
		if !r.OK {
			st.OK = false
		}
	}
	end := time.Now().UTC()
	st.Running, st.FinishedAt, st.FinishedUnix = false, end, end.Unix()
	h.publishSourceSync(st)
	return st
}

func short(commit string) string {
	if len(commit) > 12 {
		return commit[:12]
	}
	return commit
}

// SyncSourcesAs runs a sync (trigger SyncSignal / SyncAPI) and rewrites
// the policy file.
func (h *Hub) SyncSourcesAs(trigger string) SourceSyncStatus {
	st := h.syncSources(trigger, gitTimeout)
	h.writePolicyLogged()
	return st
}

// SyncSources fast-forwards every cloned source and rediscovers templates
// (the API's sync).
func (h *Hub) SyncSources() error {
	st := h.SyncSourcesAs(SyncAPI)
	var failed []string
	for _, r := range st.Sources {
		if !r.OK {
			failed = append(failed, r.Name)
		}
	}
	if len(failed) > 0 {
		return fmt.Errorf("sync failed for: %s (unreachable remote, local edits from Expert mode blocking the fast-forward, or a version without a template for an enabled app — the previous version is kept; see the Hub log)", strings.Join(failed, ", "))
	}
	return nil
}
