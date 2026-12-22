package hub

import (
	"context"
	"fmt"
	"log"
	"maps"
	"reflect"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/runtime"

	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/policy"
	"github.com/portcullis/hub/internal/templates"
)

// DriftKind classifies a mismatch between state.yaml and Docker.
type DriftKind string

const (
	// DriftNotRunning: enabled, but no container of the project is running.
	DriftNotRunning DriftKind = "enabled_not_running"
	// DriftNotEnabled: containers of the project are running, but the app
	// is not enabled.
	DriftNotEnabled DriftKind = "running_not_enabled"
	// DriftLeftovers: stopped containers of a disabled/unknown app remain.
	DriftLeftovers DriftKind = "stopped_not_enabled"
	// DriftTemplateMissing: enabled, but no (valid) template provides it.
	DriftTemplateMissing DriftKind = "template_missing"
	// DriftPublicAccess: the running containers' public-exception router
	// (paths, or its presence) differs from what the Hub's settings want.
	DriftPublicAccess DriftKind = "public_access_mismatch"
	// DriftJobFailed: a one-off job exited non-zero.
	DriftJobFailed DriftKind = "job_failed"
	// DriftJobMissing: a one-off job never ran (no container).
	DriftJobMissing DriftKind = "job_missing"
	// DriftInactiveRunning: an enabled instance runs a container of a
	// service its setup choices leave off (a compose profile not
	// selected, contract §13.18); a restart takes it down.
	DriftInactiveRunning DriftKind = "inactive_service_running"
)

// Drift actions accepted by ResolveDrift.
const (
	ActionStart   = "start"   // compose up an enabled app
	ActionDisable = "disable" // mark disabled and compose down
	ActionStop    = "stop"    // compose down a project that is not enabled
	ActionAdopt   = "adopt"   // enable an app whose containers already run
	ActionApply   = "apply"   // regenerate the override and compose up
	ActionRestart = "restart" // compose down (every profile) and up again
)

// Drift is one mismatch.
type Drift struct {
	ID             string    `json:"id"`
	Kind           DriftKind `json:"kind"`
	Message        string    `json:"message"`
	Running        int       `json:"running"`
	Total          int       `json:"total"`
	TemplateExists bool      `json:"template_exists"`
	Actions        []string  `json:"actions"`
}

// DriftReport is the latest reconcile result.
type DriftReport struct {
	CheckedAt time.Time `json:"checked_at"`
	Error     string    `json:"error,omitempty"`
	Items     []Drift   `json:"items"`
}

type projectCount struct {
	running, total  int
	failedJobs      []string       // jobs that exited non-zero, dead, or ContainerState error
	failedJobCount  int            // len(failedJobs)
	failedJobCodes  map[string]int // job service → exit code (0 if unknown)
	missingJobs     []string       // jobs with no container
	missingJobCount int            // len(missingJobs), for drift message
	// inactiveRunning: running services outside the selected profiles.
	inactiveRunning []string
	// servicesRunning: running containers of services that aren't jobs.
	// A done job counts in running, never here (final fix I1).
	servicesRunning int
	// wantsServices: the instance has an active service that isn't a
	// job (not of an unselected profile, not a companion scaled to 0).
	wantsServices bool
}

// computeDrift compares enabled apps with project container counts.
// exposureDiff describes, per app, how the running containers' exposure
// labels (tier, public router) differ from what the Hub generates now;
// havePublic marks projects whose running containers carry a public
// router; blockedPublic explains stored public choices that can't be
// applied. busy apps (mid-operation) are skipped.
func computeDrift(enabled, known, snapshot map[string]bool, counts map[string]projectCount, exposureDiff map[string]string, havePublic map[string]bool, blockedPublic map[string]string, busy func(string) bool) []Drift {
	var out []Drift
	ids := map[string]bool{}
	for id := range enabled {
		ids[id] = true
	}
	for id := range counts {
		ids[id] = true
	}
	sorted := make([]string, 0, len(ids))
	for id := range ids {
		sorted = append(sorted, id)
	}
	sort.Strings(sorted)
	for _, id := range sorted {
		if busy(id) {
			continue
		}
		c := counts[id]
		d := Drift{ID: id, Running: c.running, Total: c.total, TemplateExists: known[id]}
		switch {
		case enabled[id] && !known[id]:
			d.Kind = DriftTemplateMissing
			if snapshot[id] {
				d.Message = "template missing — still enforced from last known config"
			} else {
				d.Message = "template missing and no known config — access to its hostnames is denied"
			}
			d.Actions = []string{ActionDisable}
		case enabled[id] && (c.running == 0 || c.wantsServices && c.servicesRunning == 0):
			// A finished job never hides that no service runs.
			d.Kind = DriftNotRunning
			d.Message = "enabled but not running"
			if c.total > 0 {
				d.Message += " (containers stopped)"
			} else {
				d.Message += " (no containers)"
			}
			d.Actions = []string{ActionStart, ActionDisable}
		case !enabled[id] && c.running > 0:
			d.Kind = DriftNotEnabled
			d.Message = "running but not enabled"
			if havePublic[id] {
				d.Message += " — its public-exception router bypasses forward-auth"
			}
			d.Actions = []string{ActionStop}
			if known[id] {
				d.Actions = append(d.Actions, ActionAdopt)
			}
		case !enabled[id] && c.total > 0:
			d.Kind = DriftLeftovers
			d.Message = "stopped containers left behind by an app that is not enabled"
			d.Actions = []string{ActionStop}
		case enabled[id] && exposureDiff[id] != "":
			d.Kind = DriftPublicAccess
			d.Message = "public exposure differs from the Hub's settings (" + exposureDiff[id] + ") — re-apply or disable"
			if b := blockedPublic[id]; b != "" {
				d.Message = b + "; " + d.Message
			}
			d.Actions = []string{ActionApply, ActionDisable}
		case enabled[id] && blockedPublic[id] != "":
			d.Kind = DriftPublicAccess
			d.Message = blockedPublic[id] + " (in the app's settings)"
			d.Actions = []string{}
		case enabled[id] && len(c.inactiveRunning) > 0:
			// Fail closed (§13.18): nothing of an unselected profile runs.
			d.Kind = DriftInactiveRunning
			var msgs []string
			for _, svc := range c.inactiveRunning {
				msgs = append(msgs, fmt.Sprintf("service %s runs although the instance's setup choices leave it off", svc))
			}
			d.Message = strings.Join(msgs, "; ")
			d.Actions = []string{ActionRestart, ActionDisable}
		case enabled[id] && c.failedJobCount > 0:
			d.Kind = DriftJobFailed
			var msgs []string
			for _, svc := range c.failedJobs {
				code := c.failedJobCodes[svc]
				if code == 0 {
					// Unknown exit code (ContainerState error or dead).
					msgs = append(msgs, fmt.Sprintf("job %s failed", svc))
				} else {
					msgs = append(msgs, fmt.Sprintf("job %s failed (exit %d)", svc, code))
				}
			}
			d.Message = strings.Join(msgs, "; ")
			d.Actions = []string{ActionStart, ActionDisable}
		case enabled[id] && c.missingJobCount > 0:
			d.Kind = DriftJobMissing
			if c.missingJobCount == 1 {
				d.Message = fmt.Sprintf("job %s never ran", c.missingJobs[0])
			} else {
				d.Message = fmt.Sprintf("%d jobs never ran: %s", c.missingJobCount, strings.Join(c.missingJobs, ", "))
			}
			d.Actions = []string{ActionStart, ActionDisable}
		default:
			continue
		}
		out = append(out, d)
	}
	return out
}

// Reconcile checks state against Docker once, stores and returns the report.
// It never changes anything; drift is logged when it appears or clears.
func (h *Hub) Reconcile(ctx context.Context) DriftReport {
	// Revoking AI credentials are retried at every reconcile (§15.5).
	h.TriggerAIReconcile()
	rep := DriftReport{CheckedAt: time.Now().UTC(), Items: []Drift{}}
	if h.noEngine() {
		rep.Error = "docker engine not configured"
		return h.storeDrift(rep)
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	// The primary's every container, each live one's network names read
	// from its inspect (Names): the alias check must see a container
	// outside any compose project, or of a disabled instance, answering a
	// portcullis-mcp- alias on portcullis-proxy too. Kubernetes keeps its
	// project units (no network aliases there).
	cs, err := h.rt.List(ctx, runtime.Filter{All: h.kubeOn(), Names: !h.kubeOn()})
	if err != nil {
		rep.Error = err.Error()
		return h.storeDrift(rep)
	}
	// Every ready worker's units too (an unreachable one is skipped: its
	// instances' state is the server's, not drift). A worker is
	// untrusted: a unit is kept only when its project label names an
	// instance placed on THAT server and its Instance agrees; follow-up
	// calls go to the runtime it came from (unitRT), never by its claim.
	// unitRT[i] is cs[i]'s runtime (nil: the primary's): by position,
	// never by container id (review A-L1: a worker can't name a primary
	// container and have its state read from the worker).
	unitRT := make([]runtime.Instances, len(cs))
	for server, rt := range h.runtimes() {
		if server == "primary" {
			continue
		}
		wcs, werr := rt.List(ctx, runtime.Filter{All: true})
		if werr != nil {
			log.Printf("reconcile: server %s: %v", server, werr)
			continue
		}
		for _, c := range wcs {
			id, ok := strings.CutPrefix(c.Project, runtime.ProjectPrefix)
			if !ok || id == "" || c.Instance != id || h.serverOf(id) != server {
				log.Printf("reconcile: server %s reported a unit of %q that isn't placed there: ignored", server, clipRunes(c.Project, 80))
				continue
			}
			unitRT = append(unitRT, rt)
			cs = append(cs, c)
		}
	}
	unitRuntime := func(i int) runtime.Instances {
		if rt := unitRT[i]; rt != nil {
			return rt
		}
		return h.rt
	}
	// Build maps of jobs and services per instance ID (contract §3 "One-off jobs"):
	// a done job (exited 0) counts as running; failed/missing jobs are drift.
	h.mu.RLock()
	jobs := map[string]map[string]bool{}        // instance id → service name → is job
	allServices := map[string]map[string]bool{} // instance id → service name → in compose
	// instance id → service name → in a compose profile the instance's
	// setup choices leave off (§13.18): not counted, never missing.
	inactive := map[string]map[string]bool{}
	wantsServices := map[string]bool{}
	for i := range h.instances {
		t := &h.instances[i]
		jobs[t.ID] = t.Jobs
		svcs := make(map[string]bool, len(t.Services))
		for _, s := range t.Services {
			svcs[s] = true
		}
		allServices[t.ID] = svcs
		if h.st.IsEnabled(t.ID) {
			// Only an enabled instance's: a disabled one's containers
			// all count (none should run).
			inactive[t.ID] = h.inactiveServicesLocked(t)
			companions := h.companionServicesLocked(t)
			for _, s := range t.Services {
				if cs, ok := companions[s]; t.Jobs[s] || inactive[t.ID][s] || ok && cs.scale != nil && *cs.scale == 0 {
					continue
				}
				wantsServices[t.ID] = true
				break
			}
		}
	}
	h.mu.RUnlock()
	counts := map[string]projectCount{}
	servicesSeen := map[string]map[string]bool{} // instance id → service name → seen
	routed := map[string]map[string]bool{}
	mailWK := map[string]mailWKRoutes{}
	havePublic := map[string]bool{}
	type running struct {
		id, service string
		labels      map[string]string
		// mcpAliases: its portcullis-mcp- names on portcullis-proxy;
		// namesUnread: its names couldn't be read (never clean).
		mcpAliases  []string
		namesUnread bool
	}
	var live []running
	mcpNames := func(c runtime.Unit) []string {
		var aliases []string
		for _, n := range c.Networks[aiProxyNetwork] {
			if strings.HasPrefix(strings.ToLower(n), templates.MCPNamePrefix) {
				aliases = append(aliases, strings.ToLower(n))
			}
		}
		return aliases
	}
	for ci, c := range cs {
		p := c.Project
		if !strings.HasPrefix(p, ProjectPrefix) || c.Labels[docker.LabelOneoff] == "True" {
			continue
		}
		id := strings.TrimPrefix(p, ProjectPrefix)
		if !templates.ValidID(id) {
			continue
		}
		if routed[id] == nil {
			routed[id] = map[string]bool{}
		}
		for k, v := range c.Labels {
			// Folded like Traefik's decoder (case-insensitive, ſ → s): a
			// container's rule is a rule whatever the key's case.
			fk := templates.FoldKey(k)
			if !strings.HasPrefix(fk, "traefik.http.routers.") || !strings.HasSuffix(fk, ".rule") {
				continue
			}
			hosts, unparsed := templates.RuntimeHosts(v)
			for _, host := range hosts {
				routed[id][host] = true
			}
			// The Hub's mail well-known router apart (review N8).
			r := mailWK[id]
			if r.byService == nil {
				r = mailWKRoutes{byService: map[string][]string{}, other: map[string]bool{}}
			}
			if fk == "traefik.http.routers."+MailWellknownRouter+".rule" {
				svc := c.Labels[docker.LabelService]
				r.byService[svc] = append(r.byService[svc], hosts...)
			} else {
				for _, host := range hosts {
					r.other[strings.ToLower(host)] = true
				}
			}
			mailWK[id] = r
			if len(unparsed) > 0 {
				log.Printf("reconcile: %s: %s: cannot derive hostnames from %v — denying only the hosts found (%v)", id, k, unparsed, hosts)
			}
		}
		// A placed instance's units on the primary are its relays (Task
		// 10): they count for its routes (above), never for its state —
		// that is the worker's.
		if unitRT[ci] == nil && h.serverOf(id) != "" {
			// They are what Traefik routes: their labels are what exposure
			// drift compares with the Hub's desired ones (review B2-H2).
			if c.State == "running" {
				if _, ok := c.Labels["traefik.http.routers."+PublicRouterName(id)+".rule"]; ok {
					havePublic[id] = true
				}
				live = append(live, running{id, c.Labels[docker.LabelService], c.Labels, mcpNames(c), c.NamesUnread})
			}
			continue
		}
		service := c.Labels[docker.LabelService]
		// A leftover of a profile the setup choices leave off is not one
		// of the instance's services (§13.18): never counted (running,
		// stopped, failed job). Its routes (above) and labels (live,
		// exposure drift) are still checked: fail closed.
		uncounted := inactive[id][service]
		pc := counts[id]
		pc.total++
		if servicesSeen[id] == nil {
			servicesSeen[id] = make(map[string]bool)
		}
		servicesSeen[id][service] = true
		isJob := jobs[id][service]
		// unitHealth (the one definition of "running", shared with Status
		// and the usage page): a restarting service counts as running; a
		// done job (exited 0) counts as running; a failed job (jobState:
		// exited non-zero, dead, paused, removing, ContainerState error)
		// is drift (fail closed).
		st := docker.State{Running: c.State == "running" || c.State == "restarting", Status: c.State}
		if isJob && !st.Running && c.State != "created" {
			// The list has no exit code: inspected.
			st = docker.State{Status: "dead"} // can't tell: failed
			if s, ierr := unitRuntime(ci).State(ctx, c.ID); ierr == nil {
				st = s
			}
		}
		health := unitHealth(isJob, st)
		isRunning := healthUp(health) || health == healthRestarting
		isDoneJob := health == jobDone
		if health == jobFailed {
			if pc.failedJobCodes == nil {
				pc.failedJobCodes = make(map[string]int)
			}
			pc.failedJobs = append(pc.failedJobs, service)
			pc.failedJobCodes[service] = 0 // unknown exit code
			if st.Status == "exited" {
				pc.failedJobCodes[service] = st.ExitCode
			}
			pc.failedJobCount++
		}
		if isRunning && !isJob {
			pc.servicesRunning++
		}
		if isRunning {
			pc.running++
			// M1: Don't set havePublic for a done job. A worker's units
			// route nothing (their relays do): no exposure from them.
			if !isDoneJob && unitRT[ci] == nil {
				if _, ok := c.Labels["traefik.http.routers."+PublicRouterName(id)+".rule"]; ok {
					havePublic[id] = true
				}
			}
			// A done job is not "live" for exposure drift (it serves
			// nothing), nor a worker's unit (its relays are, above).
			if !isDoneJob && unitRT[ci] == nil {
				live = append(live, running{id, service, c.Labels, mcpNames(c), c.NamesUnread})
			}
		}
		if !uncounted {
			counts[id] = pc
		} else if c.State == "running" || c.State == "restarting" {
			// Exited leftovers stay hidden; a running one is drift.
			ic := counts[id]
			if !slices.Contains(ic.inactiveRunning, service) {
				ic.inactiveRunning = append(ic.inactiveRunning, service)
				slices.Sort(ic.inactiveRunning)
			}
			counts[id] = ic
		}
	}
	// C2: Detect missing jobs (jobs that never ran, no container). A job
	// in a profile the setup choices leave off is never missing; an
	// active profiled one is (§11.9, §13.18).
	for id, jobSet := range jobs {
		if len(jobSet) == 0 {
			continue
		}
		pc := counts[id]
		seen := servicesSeen[id]
		for jobSvc := range jobSet {
			if inactive[id][jobSvc] {
				continue
			}
			if allServices[id][jobSvc] && !seen[jobSvc] {
				// Job service exists in compose but has no container.
				pc.missingJobs = append(pc.missingJobs, jobSvc)
				pc.missingJobCount++
			}
		}
		if pc.missingJobCount > 0 {
			sort.Strings(pc.missingJobs)
		}
		counts[id] = pc
	}
	for id := range wantsServices {
		pc := counts[id]
		pc.wantsServices = true
		counts[id] = pc
	}
	h.mu.RLock()
	enabled := map[string]bool{}
	for _, id := range h.st.Enabled {
		enabled[id] = true
	}
	known := map[string]bool{}
	blockedPublic := map[string]string{}
	desired := map[string]map[string]map[string]string{}
	expectedKeys := map[string]map[string]map[string]bool{}
	mcpAliases := map[string]map[string]map[string]bool{}
	signInSet := map[string]bool{} // the Hub sets the routers' middlewares
	nativeOnly := map[string]bool{}
	for i := range h.instances {
		t := &h.instances[i]
		known[t.ID] = true
		if enabled[t.ID] {
			pub := h.publicLocked(t, t.Public)
			if pub.Enabled && pub.Blocked != "" {
				blockedPublic[t.ID] = pub.Blocked
			}
			if acc := h.accessLocked(t); acc.SignIn != "" {
				signInSet[t.ID] = true
				nativeOnly[t.ID] = acc.SignIn == SignInNative
			}
			if k, err := h.expectedTraefikKeysLocked(t); err == nil {
				expectedKeys[t.ID] = k
			}
			mcpAliases[t.ID] = h.desiredMCPAliasesLocked(t)
			if d, err := h.desiredRouteLabelsLocked(t); err == nil {
				desired[t.ID] = d
			} else {
				log.Printf("reconcile: %s: cannot render its labels: %v", t.ID, err)
			}
		}
	}
	snapshot := map[string]bool{}
	coreHosts := policy.CoreHosts(h.cfg.Domain)
	for id, snap := range h.st.Published {
		// Without a (non-core) host the snapshot is unknown config: the
		// policy writer denies instead (WritePolicy).
		snapshot[id] = len(hostSet(snap.Hosts, coreHosts)) > 0
		if snap.NativeLoginOnly && !known[id] {
			nativeOnly[id] = true
		}
	}
	h.mu.RUnlock()
	// Exposure drift: every exposure label (tier, public router, strip
	// middleware) of each running container must equal what the Hub would
	// generate now — a widened rule, a dropped exclusion, a missing
	// middleware or a stale router all count.
	exposureDiff := map[string]string{}
	for _, c := range live {
		want, ok := desired[c.id]
		if !ok {
			continue
		}
		if d := diffExposure(c.id, want[c.service], c.labels, signInSet[c.id]); d != "" && exposureDiff[c.id] == "" {
			exposureDiff[c.id] = c.service + ": " + d
		}
		// A portcullis-mcp- alias the Hub doesn't render makes a container
		// reachable as a companion (§5), and a rendered one missing on a
		// running companion breaks the gate's path: both exposure drift.
		if _, ok := mcpAliases[c.id]; ok && exposureDiff[c.id] == "" && !h.kubeOn() && c.namesUnread {
			// Unverified is never clean.
			exposureDiff[c.id] = c.service + ": can't read network names"
		}
		if want, ok := mcpAliases[c.id]; ok && exposureDiff[c.id] == "" && !h.kubeOn() {
			var extra, missing []string
			have := map[string]bool{}
			for _, a := range c.mcpAliases {
				have[a] = true
				if !want[c.service][a] {
					extra = append(extra, a)
				}
			}
			for a := range want[c.service] {
				if !have[a] {
					missing = append(missing, a)
				}
			}
			sort.Strings(extra)
			sort.Strings(missing)
			switch {
			case len(extra) > 0:
				exposureDiff[c.id] = c.service + ": unexpected network alias " + strings.Join(extra, ", ")
			case len(missing) > 0:
				// A switched-on companion the gate can't reach by its alias.
				exposureDiff[c.id] = c.service + ": missing network alias " + strings.Join(missing, ", ")
			}
		}
		if keys, ok := expectedKeys[c.id]; ok && exposureDiff[c.id] == "" {
			if extra := extraTraefikKeys(keys[c.service], c.labels); len(extra) > 0 {
				exposureDiff[c.id] = c.service + ": Traefik labels from the image, not from compose: " + strings.Join(extra, ", ")
			}
		}
	}
	// Every live container on the primary's portcullis-proxy — the
	// instance's own, another instance's, a disabled instance's, a
	// one-off, one outside any compose project — is scanned: each
	// portcullis-mcp-<id>-- alias belongs to the enabled instance it names
	// and is accepted only when that instance renders it for exactly this
	// container's project and service; anything else is drift of that
	// instance (impersonating its companions). One whose names can't be
	// read could carry any: drift of every enabled instance with
	// companions on (fail closed).
	if !h.kubeOn() {
		ids := make([]string, 0, len(mcpAliases))
		for id := range mcpAliases {
			ids = append(ids, id)
		}
		// The longest id first: portcullis-mcp-a-b--x is a-b's, not a's.
		sort.Slice(ids, func(i, j int) bool { return len(ids[i]) > len(ids[j]) || len(ids[i]) == len(ids[j]) && ids[i] < ids[j] })
		for ci := 0; ci < len(unitRT) && ci < len(cs); ci++ {
			c := cs[ci]
			if unitRT[ci] != nil || (c.State != "running" && c.State != "restarting") {
				continue
			}
			if _, on := c.Networks[aiProxyNetwork]; !on {
				continue
			}
			name := clipRunes(c.Name, 80)
			if c.NamesUnread {
				for id, want := range mcpAliases {
					if len(want) > 0 && exposureDiff[id] == "" {
						exposureDiff[id] = "can't read the network names of container " + name + " on " + aiProxyNetwork
					}
				}
				continue
			}
			for _, a := range mcpNames(c) {
				for _, id := range ids {
					if !strings.HasPrefix(a, templates.MCPNamePrefix+strings.ToLower(id)+"--") {
						continue
					}
					own := c.Project == projectName(id) && c.Labels[docker.LabelOneoff] != "True"
					if own && mcpAliases[id][c.Service][a] {
						break // rendered for exactly this service
					}
					if exposureDiff[id] == "" {
						if own {
							exposureDiff[id] = c.Service + ": unexpected network alias " + a
						} else {
							exposureDiff[id] = "container " + name + " (not one of the instance's) answers network alias " + a
						}
					}
					break
				}
			}
		}
	}
	// Kubernetes: the live IngressRoutes and Middlewares against the ones
	// the Hub renders now (§5 "Exposure drift").
	if ed, ok := h.rt.(exposureDrifter); ok && h.kubeOn() {
		for _, id := range slices.Sorted(maps.Keys(desired)) {
			if exposureDiff[id] != "" || !enabled[id] {
				continue
			}
			d, err := h.kubeExposureDrift(ctx, ed, id)
			switch {
			case err != nil:
				exposureDiff[id] = "routes: can't be compared: " + clip(err.Error(), 200)
			case d != "":
				exposureDiff[id] = "routes: " + d
			}
		}
	}
	rep.Items = computeDrift(enabled, known, snapshot, counts, exposureDiff, havePublic, blockedPublic, h.appBusy)
	for i := range rep.Items {
		if d := &rep.Items[i]; nativeOnly[d.ID] && (d.Kind == DriftTemplateMissing || d.Kind == DriftPublicAccess) {
			d.Message += " (configured for the app's own login only: no Portcullis sign-in in front of it)"
		}
	}

	runtime := map[string][]string{}
	for id, set := range routed {
		var hosts []string
		for s := range set {
			hosts = append(hosts, s)
		}
		sort.Strings(hosts)
		if len(hosts) > 0 {
			runtime[id] = hosts
		}
	}
	h.driftMu.Lock()
	routesChanged := !reflect.DeepEqual(runtime, h.runtimeHosts) && !(len(runtime) == 0 && len(h.runtimeHosts) == 0)
	routesChanged = routesChanged || !reflect.DeepEqual(mailWK, h.runtimeMailWK) && !(len(mailWK) == 0 && len(h.runtimeMailWK) == 0)
	h.runtimeHosts = runtime
	h.runtimeMailWK = mailWK
	h.driftMu.Unlock()
	if routesChanged {
		h.writePolicyLogged()
	}
	return h.storeDrift(rep)
}

func (h *Hub) storeDrift(rep DriftReport) DriftReport {
	h.driftMu.Lock()
	defer h.driftMu.Unlock()
	if rep.Error != "" {
		if h.drift.Error != rep.Error {
			log.Printf("reconcile: cannot query docker: %s", rep.Error)
		}
		// Keep the last known items: an unreachable daemon is not drift.
		rep.Items = h.drift.Items
		if rep.Items == nil {
			rep.Items = []Drift{}
		}
	} else {
		// No drift is [] on the wire (POST /api/drift answers rep).
		if rep.Items == nil {
			rep.Items = []Drift{}
		}
		now := map[string]string{}
		for _, d := range rep.Items {
			now[d.ID] = string(d.Kind)
			if h.driftKey[d.ID] != string(d.Kind) {
				log.Printf("drift: %s: %s (running %d/%d; actions: %s)", d.ID, d.Message, d.Running, d.Total, strings.Join(d.Actions, ", "))
			}
		}
		for id := range h.driftKey {
			if _, still := now[id]; !still {
				log.Printf("drift: %s: resolved", id)
			}
		}
		h.driftKey = now
	}
	h.drift = rep
	return rep
}

// Drift returns the latest report.
func (h *Hub) Drift() DriftReport {
	h.driftMu.Lock()
	defer h.driftMu.Unlock()
	r := h.drift
	r.Items = append([]Drift{}, r.Items...)
	return r
}

// TriggerReconcile requests a reconcile soon (coalesced).
func (h *Hub) TriggerReconcile() {
	select {
	case h.kick <- struct{}{}:
	default:
	}
}

// RunReconciler reconciles periodically, on Docker container events of app
// projects and on TriggerReconcile, until ctx is done.
func (h *Hub) RunReconciler(ctx context.Context) {
	if !h.noEngine() {
		go h.watchEvents(ctx)
	}
	go h.runAIReconcile(ctx)
	go h.runConfirmSweeper(ctx)
	h.Reconcile(ctx)
	tick := time.NewTicker(h.cfg.ReconcileInterval)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		case <-h.kick:
			// Debounce bursts (compose up emits many events).
			select {
			case <-ctx.Done():
				return
			case <-time.After(2 * time.Second):
			}
			select {
			case <-h.kick:
			default:
			}
		}
		h.Reconcile(ctx)
	}
}

func (h *Hub) watchEvents(ctx context.Context) {
	backoff := time.Second
	f := runtime.Filter{All: true}
	for ctx.Err() == nil {
		start := time.Now()
		err := h.rt.Events(ctx, f, func(ev runtime.Event) {
			if strings.HasPrefix(ev.Actor.Attributes[docker.LabelProject], ProjectPrefix) {
				switch ev.Action {
				case "start", "die", "stop", "kill", "destroy", "create", "pause", "unpause", "restart", "oom":
					h.TriggerReconcile()
				}
			}
		})
		if ctx.Err() != nil {
			return
		}
		if time.Since(start) > time.Minute {
			backoff = time.Second
		}
		log.Printf("reconcile: docker event stream ended (%v); retrying in %s", err, backoff)
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		if backoff < time.Minute {
			backoff *= 2
		}
		h.TriggerReconcile() // events may have been missed
	}
}

// ResolveDrift performs an explicit, user-chosen action for a drifted app.
func (h *Hub) ResolveDrift(id, action string) error {
	if !templates.ValidID(id) {
		return statusErr(400, "invalid app id")
	}
	defer h.TriggerReconcile()
	switch action {
	case ActionDisable:
		return h.Disable(id)
	case ActionAdopt:
		if h.Template(id) == nil {
			return statusErr(400, "no template for %s — it can only be stopped", id)
		}
		return h.Enable(id)
	case ActionApply, ActionStart:
		// apply and start are the same compose up (it always regenerates
		// the override); they differ in what the drift said.
		unlock, err := h.lockApp(id)
		if err != nil {
			return err
		}
		defer unlock()
		t := h.Template(id)
		if t == nil || !t.Enabled {
			return statusErr(400, "%s is not an enabled app with a template", id)
		}
		if err := h.pending(id); err != nil {
			return err
		}
		op := OpStart
		if action == ActionApply {
			op = OpApply
		}
		err = h.composeUp(context.Background(), t)
		if composeFailed(err) {
			err = statusErr500Wrap("compose up failed", err)
		}
		return h.finishOp(id, op, err, false)
	case ActionRestart:
		if !h.IsEnabled(id) {
			return statusErr(400, "%s is not enabled", id)
		}
		return h.RestartApp(id)
	case ActionStop:
		unlock, err := h.lockApp(id)
		if err != nil {
			return err
		}
		defer unlock()
		if h.IsEnabled(id) {
			return statusErr(400, "%s is enabled — use disable instead", id)
		}
		err = h.downByName(context.Background(), id)
		if err != nil {
			err = statusErr500Wrap("compose down failed", err)
		}
		return h.finishOp(id, OpStop, err, false)
	default:
		return statusErr(400, "unknown action %q", action)
	}
}

// statusErr500Wrap wraps a compose error as a 500, keeping it unwrappable
// (its output goes into the op record).
func statusErr500Wrap(msg string, err error) error {
	return &StatusError{Status: 500, Err: fmt.Errorf("%s: %w", msg, err)}
}

// diffExposure compares a running container's exposure labels with the
// wanted ones and names the first few that differ ("" = equal).
func diffExposure(id string, want, have map[string]string, mw bool) string {
	keys := map[string]bool{}
	for k := range want {
		keys[k] = true
	}
	for k := range have {
		if exposureLabel(id, k, mw) {
			keys[k] = true
		}
	}
	var diff []string
	for k := range keys {
		w, wok := want[k]
		g, gok := have[k]
		switch {
		case wok && !gok:
			diff = append(diff, "missing "+strings.TrimPrefix(k, "traefik.http."))
		case !wok && gok:
			diff = append(diff, "unexpected "+strings.TrimPrefix(k, "traefik.http."))
		case w != g:
			diff = append(diff, "changed "+strings.TrimPrefix(k, "traefik.http."))
		}
	}
	if len(diff) == 0 {
		return ""
	}
	sort.Strings(diff)
	if len(diff) > 3 {
		diff = append(diff[:3], fmt.Sprintf("+%d more", len(diff)-3))
	}
	return strings.Join(diff, ", ")
}
