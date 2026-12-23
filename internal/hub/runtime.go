package hub

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/runtime"

	"github.com/portcullis/hub/internal/directory"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/templates"
)

// ContainerStatus is one container of an app.
type ContainerStatus struct {
	Name     string `json:"name"`
	Service  string `json:"service"`
	State    string `json:"state"`
	Status   string `json:"status"`
	Job      bool   `json:"job,omitempty"`       // true for one-off jobs (§3)
	JobState string `json:"job_state,omitempty"` // done | failed | running | pending
}

// Job states (contract §11.9 "One-off jobs").
const (
	jobDone    = "done"
	jobFailed  = "failed"
	jobRunning = "running"
	jobPending = "pending"
)

// jobState is a job container's state (contract §11.9), the one
// implementation (status rows, drift, readiness): running (running or
// restarting), pending (created, never started), done (exited 0), and
// failed for everything else — exited non-zero, dead, and any other
// state (paused, removing, unknown): fail closed, never done.
func jobState(st docker.State) string {
	switch st.Status {
	case "running", "restarting":
		return jobRunning
	case "created":
		return jobPending
	case "exited":
		if st.ExitCode == 0 {
			return jobDone
		}
	}
	return jobFailed
}

// Unit health words beyond the job states: a service container that is
// restarting, or anything else (exited, created, paused, dead, …).
const (
	healthRestarting = "restarting"
	healthStopped    = "stopped"
)

// unitHealth is a service container's health, the one definition of
// "running" (Status rows, reconcile's counts, the usage page): a one-shot
// job's jobState — done (exited 0) is as it should be, never "stopped" —
// and for any other service running, restarting or stopped.
func unitHealth(job bool, st docker.State) string {
	if job {
		return jobState(st)
	}
	switch st.Status {
	case "running":
		return jobRunning
	case "restarting":
		return healthRestarting
	}
	return healthStopped
}

// healthUp: the container is as it should be — running, or a done job.
func healthUp(health string) bool { return health == jobRunning || health == jobDone }

// listedJobState is a job container's state from the list alone (no exit
// code there): an exited one reads its "Exited (n)" status text.
func listedJobState(state, status string) string {
	if state == "exited" {
		if strings.HasPrefix(status, "Exited (0)") {
			return jobDone
		}
		return jobFailed
	}
	return unitHealth(true, docker.State{Running: state == "running", Status: state})
}

// appContainers lists the app's project containers that belong to services
// of its compose file (one-off `compose run` containers excluded).
func (h *Hub) appContainers(ctx context.Context, t *templates.Template) ([]runtime.Unit, []string, error) {
	if h.noEngine() {
		return nil, nil, fmt.Errorf("docker engine not configured")
	}
	services := templates.Services(t.ReadCompose())
	cs, err := h.rtOf(t.ID).List(ctx, runtime.Filter{Instance: t.ID})
	if err != nil {
		return nil, services, err
	}
	return appUnits(t, services, cs), services, nil
}

// appUnits keeps, of the listed units cs (reordered in place), t's
// project containers of its compose services (one-off `compose run`
// containers excluded), sorted by name.
func appUnits(t *templates.Template, services []string, cs []runtime.Unit) []runtime.Unit {
	known := map[string]bool{}
	for _, s := range services {
		known[s] = true
	}
	out := cs[:0]
	for _, c := range cs {
		if c.Project != projectName(t.ID) || c.Labels[docker.LabelOneoff] == "True" {
			continue
		}
		if len(known) > 0 && !known[c.Service] {
			continue
		}
		out = append(out, c)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// Status returns the app's containers: those of the services the
// instance's setup choices select (a leftover container of a compose
// profile they leave off is not listed, §13.18), then one row per such
// service with no container at all (§11.9 "One-off jobs": state
// "missing", status "no container"; a job's job_state "missing"). A
// companion service scaled to 0 (its AI support off) expects none.
func (h *Hub) Status(ctx context.Context, id string) ([]ContainerStatus, error) {
	t := h.Template(id)
	if t == nil {
		return nil, ErrNotFound
	}
	inactive, scaledOff := h.statusSkips(t)
	cs, services, err := h.appContainers(ctx, t)
	if err != nil {
		return nil, statusErr(502, "docker: %v", err)
	}
	// A job's state from its inspect (I1: never omitted), else from the
	// list's state and status text.
	jobOf := func(c runtime.Unit) string {
		if st, err := h.rtOf(id).State(ctx, c.ID); err == nil {
			return unitHealth(true, st)
		}
		return listedJobState(c.State, c.Status)
	}
	return statusRows(t, services, cs, inactive, scaledOff, jobOf), nil
}

// statusRows are Status's rows of t's containers cs (appUnits) and
// compose services, a job's job_state from jobOf.
func statusRows(t *templates.Template, services []string, cs []runtime.Unit, inactive, scaledOff map[string]bool, jobOf func(runtime.Unit) string) []ContainerStatus {
	seen := map[string]bool{}
	for _, c := range cs {
		seen[c.Service] = true
	}
	missing := []ContainerStatus{}
	for _, svc := range services {
		if seen[svc] || inactive[svc] || scaledOff[svc] {
			continue
		}
		row := ContainerStatus{Service: svc, State: StateMissing, Status: "no container"}
		if t.Jobs[svc] {
			row.Job, row.JobState = true, StateMissing
		}
		missing = append(missing, row)
	}
	out := make([]ContainerStatus, 0, len(cs))
	for _, c := range cs {
		if inactive[c.Service] {
			continue
		}
		status := ContainerStatus{Name: c.Name, Service: c.Service, State: c.State, Status: c.Status}
		if t.Jobs[c.Service] {
			status.Job, status.JobState = true, jobOf(c)
		}
		out = append(out, status)
	}
	return append(out, missing...)
}

// InstanceStatus is an enabled instance's container summary (contract
// §11.7, §11.9 "Fine").
type InstanceStatus struct {
	Running int    `json:"running"` // services whose containers are all fine
	Total   int    `json:"total"`   // services
	Job     string `json:"job"`     // "" | done | failed | missing | running | pending
}

// statusSummary is the old UI's statusSummary over Status rows: by
// service (a row without one by its name), Total the services, Running
// those all of whose rows are fine (a job when done, any other row when
// running), and the jobs' word.
func statusSummary(rows []ContainerStatus) InstanceStatus {
	fine := func(r ContainerStatus) bool {
		if r.Job {
			return r.JobState == jobDone
		}
		return r.State == jobRunning
	}
	var order []string
	allFine := map[string]bool{}
	for _, r := range rows {
		k := r.Service
		if k == "" {
			k = r.Name
		}
		if _, ok := allFine[k]; !ok {
			order = append(order, k)
			allFine[k] = true
		}
		allFine[k] = allFine[k] && fine(r)
	}
	s := InstanceStatus{Total: len(order)}
	for _, k := range order {
		if allFine[k] {
			s.Running++
		}
	}
	var jobs []ContainerStatus
	for _, r := range rows {
		if r.Job {
			jobs = append(jobs, r)
		}
	}
	someJob := func(state string) bool {
		return slices.ContainsFunc(jobs, func(r ContainerStatus) bool { return r.JobState == state })
	}
	switch {
	case someJob(jobFailed):
		s.Job = jobFailed
	case someJob(StateMissing):
		s.Job = StateMissing
	case len(jobs) > 0 && !slices.ContainsFunc(jobs, func(r ContainerStatus) bool { return r.JobState != jobDone }):
		s.Job = jobDone
	case someJob(jobRunning):
		s.Job = jobRunning
	case len(jobs) > 0:
		s.Job = jobPending
	}
	return s
}

// statusListWait bounds each server's container list in StatusSummaries
// (ruling R16): a stalled server costs GET /api/instances at most this
// long, its instances answered with status_error.
const statusListWait = 3 * time.Second

// StatusSummaries are the container summaries of instances ids (the
// enabled ones GET /api/instances lists): one container list per server
// (concurrently, none under mu), each instance's rows as Status gives
// them but a job's state from the list alone (listedJobState). An
// instance whose server can't be read (no engine, not ready, a failed
// list) gets its error instead: control characters replaced and clipped
// (a worker's words may be in it), never a secret; an unknown id
// ErrNotFound.
func (h *Hub) StatusSummaries(ctx context.Context, ids []string) (map[string]InstanceStatus, map[string]error) {
	type want struct {
		t                   *templates.Template
		services            []string
		inactive, scaledOff map[string]bool
	}
	wants := map[string]want{}
	byServer := map[string][]string{}
	errs := map[string]error{}
	h.mu.RLock()
	for _, id := range ids {
		lt := h.findLocked(id)
		if lt == nil {
			errs[id] = ErrNotFound
			continue
		}
		t := *lt
		inactive, scaledOff := h.statusSkipsLocked(&t)
		wants[id] = want{t: &t, inactive: inactive, scaledOff: scaledOff}
		server := h.serverOf(id)
		byServer[server] = append(byServer[server], id)
	}
	h.mu.RUnlock()
	// The compose files are read outside mu (a file read per instance,
	// no engine call).
	for id, w := range wants {
		w.services = templates.Services(w.t.ReadCompose())
		wants[id] = w
	}

	type listed struct {
		server string
		units  []runtime.Unit
		err    error
	}
	results := make(chan listed, len(byServer))
	for server := range byServer {
		go func() {
			units, err := h.listServerUnits(ctx, server)
			results <- listed{server, units, err}
		}()
	}
	sums := map[string]InstanceStatus{}
	for range byServer {
		r := <-results
		if r.err != nil {
			err := errors.New(untrusted(r.err.Error(), 300))
			for _, id := range byServer[r.server] {
				errs[id] = err
			}
			continue
		}
		// A unit counts only for an instance of this server's group, by
		// its project (a worker is untrusted: what it says it runs for
		// an instance placed elsewhere is never counted).
		of := map[string][]runtime.Unit{}
		for _, u := range r.units {
			if id, ok := strings.CutPrefix(u.Project, runtime.ProjectPrefix); ok && u.Instance == id {
				of[id] = append(of[id], u)
			}
		}
		for _, id := range byServer[r.server] {
			w := wants[id]
			cs := appUnits(w.t, w.services, of[id])
			rows := statusRows(w.t, w.services, cs, w.inactive, w.scaledOff, func(c runtime.Unit) string {
				return listedJobState(c.State, c.Status)
			})
			sums[id] = statusSummary(rows)
		}
	}
	return sums, errs
}

// listServerUnits is one container list of every instance project on
// server ("" = the primary), bounded by statusListWait.
func (h *Hub) listServerUnits(ctx context.Context, server string) ([]runtime.Unit, error) {
	var rt runtime.Instances
	if server == "" {
		if h.noEngine() {
			return nil, errors.New("docker engine not configured")
		}
		rt = h.rt
	} else {
		var err error
		if rt, err = h.serverRT(server); err != nil {
			return nil, err
		}
	}
	ctx, cancel := context.WithTimeout(ctx, statusListWait)
	defer cancel()
	return rt.List(ctx, runtime.Filter{All: true})
}

// StateMissing is a status row's state (and a job's job_state) for an
// active service with no container (§11.9).
const StateMissing = "missing"

// statusSkips: the services Status expects no container of — those of
// a compose profile the setup choices leave off, and companion
// services scaled to 0.
func (h *Hub) statusSkips(t *templates.Template) (inactive, scaledOff map[string]bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.statusSkipsLocked(t)
}

// statusSkipsLocked is statusSkips with h.mu held (read).
func (h *Hub) statusSkipsLocked(t *templates.Template) (inactive, scaledOff map[string]bool) {
	scaledOff = map[string]bool{}
	for svc, cs := range h.companionServicesLocked(t) {
		if cs.scale != nil && *cs.scale == 0 {
			scaledOff[svc] = true
		}
	}
	return h.inactiveServicesLocked(t), scaledOff
}

// Logs returns the last lines of the app's containers (optionally one
// service), interleaved by timestamp. The MCP's get_logs reads it.
func (h *Hub) Logs(ctx context.Context, id, service string, lines int) ([]byte, error) {
	srcs, _, err := h.readLogs(ctx, id, service, lines, nil)
	if err != nil {
		return nil, err
	}
	sources := map[string][]byte{}
	for _, s := range srcs {
		sources[s.name] = []byte(s.text + "\n")
	}
	return docker.MergeLogs(sources, lines), nil
}

// logSource is one container's log output as readLogs read it: the
// engine's timestamped lines, redacted.
type logSource struct {
	name, service, text string
}

// readLogs reads the last lines of each of instance id's containers
// (optionally one service's) with the engine's timestamps — Docker,
// Podman, Kubernetes or a worker's agent alike (rtOf) — prep'd (nil:
// as read), then redacted (F44); services: the instance's services.
func (h *Hub) readLogs(ctx context.Context, id, service string, lines int, prep func(string) string) ([]logSource, []string, error) {
	t := h.Template(id)
	if t == nil {
		return nil, nil, ErrNotFound
	}
	if lines < 1 || lines > 10000 {
		return nil, nil, statusErr(400, "lines must be 1-10000")
	}
	cs, services, err := h.appContainers(ctx, t)
	if service != "" && !contains(services, service) {
		return nil, nil, statusErr(400, "invalid service")
	}
	if err != nil {
		return nil, nil, statusErr(502, "docker: %v", err)
	}
	// An instance's current NT hashes never reach the logs API (F44):
	// unreadable ones = 503 before anything is read.
	if _, err := h.redactCredentialHashes(t, "", false); err != nil {
		return nil, nil, err
	}
	var out []logSource
	for _, c := range cs {
		if service != "" && c.Service != service {
			continue
		}
		raw, err := h.rtOf(id).Logs(ctx, c.ID, lines, true)
		if err != nil {
			raw = []byte(fmt.Sprintf("[hub: cannot read logs: %v]\n", err))
		}
		s := string(raw)
		if prep != nil {
			s = prep(s)
		}
		// The engine caps the bytes it reads: a source may end in a cut
		// hash.
		red, rerr := h.redactCredentialHashes(t, strings.TrimRight(s, "\n"), true)
		if rerr != nil {
			return nil, nil, rerr
		}
		out = append(out, logSource{name: c.Name, service: c.Service, text: red})
	}
	return out, services, nil
}

// LogLine is one line of GET /api/templates/logs/{id} (contract §11.9).
type LogLine struct {
	Service string `json:"service"`
	// TS is the engine's RFC 3339 timestamp, at its precision; "" when
	// the engine gave none.
	TS string `json:"ts"`
	// Level is error | warn | info | debug, or "" (levelOf).
	Level string `json:"level"`
	// Line is the text: ANSI escapes stripped, secrets redacted as in Logs.
	Line string `json:"line"`
}

// LogsView is GET /api/templates/logs/{id}.
type LogsView struct {
	// Lines: oldest first, at most the asked lines per service.
	Lines []LogLine `json:"lines"`
	// Services: the instance's services, for the picker.
	Services []string `json:"services"`
}

// LogLines is Logs as structured lines (the logs route): each
// container's timestamped lines, ANSI escapes stripped before the
// redaction, merged by time (stable), the newest lines kept per service.
func (h *Hub) LogLines(ctx context.Context, id, service string, lines int) (LogsView, error) {
	srcs, services, err := h.readLogs(ctx, id, service, lines, stripANSI)
	if err != nil {
		return LogsView{}, err
	}
	type stamped struct {
		at time.Time
		l  LogLine
	}
	var all []stamped
	for _, s := range srcs {
		if s.text == "" {
			continue
		}
		for _, raw := range strings.Split(s.text, "\n") {
			raw = strings.TrimSuffix(raw, "\r")
			st := stamped{l: LogLine{Service: s.service, Line: raw}}
			if sp := strings.IndexByte(raw, ' '); sp > 0 {
				if at, err := time.Parse(time.RFC3339Nano, raw[:sp]); err == nil {
					st.at, st.l.TS, st.l.Line = at, raw[:sp], raw[sp+1:]
				}
			}
			st.l.Level = levelOf(st.l.Line)
			all = append(all, st)
		}
	}
	sort.SliceStable(all, func(i, j int) bool { return all[i].at.Before(all[j].at) })
	// The newest lines of each service (a service's replicas together).
	keep := make([]bool, len(all))
	per := map[string]int{}
	for i := len(all) - 1; i >= 0; i-- {
		if per[all[i].l.Service] < lines {
			per[all[i].l.Service]++
			keep[i] = true
		}
	}
	v := LogsView{Lines: []LogLine{}, Services: services}
	if v.Services == nil {
		v.Services = []string{}
	}
	for i, st := range all {
		if keep[i] {
			v.Lines = append(v.Lines, st.l)
		}
	}
	return v, nil
}

// ansiRe: the terminal escapes a container writes — CSI (colours, cursor),
// OSC (titles, links; BEL or ST ended), nF (character sets: tput sgr0's
// ESC ( B), and the two-byte Fp (ESC 7 / 8 / = / >) and Fe escapes.
var ansiRe = regexp.MustCompile(`\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]+[0-~]|[0-?]|[@-Z\\-_])`)

// stripANSI removes the terminal escapes from s (logs are text, never
// markup: contract §11.9).
func stripANSI(s string) string {
	if !strings.Contains(s, "\x1b") {
		return s
	}
	return ansiRe.ReplaceAllString(s, "")
}

var (
	// levelFieldRe: a JSON "level": "…" or a logfmt level=… value.
	levelFieldRe = regexp.MustCompile(`(?i)"level"\s*:\s*"([^"]*)"|(?:^|[\s,{])level=(?:"([^"]*)"|([^\s,"}]+))`)
	// levelTagRe: a bracketed level tag ([error], Apache's [mod:notice]).
	levelTagRe = regexp.MustCompile(`(?i)\[(?:[\w.-]+:)?(emerg|alert|crit|critical|fatal|error|err|warn|warning|notice|info|debug|trace)\]`)
	// levelWordRe: a bare upper-case level word.
	levelWordRe = regexp.MustCompile(`\b(ERROR|WARNING|WARN|INFO|DEBUG)\b`)
)

// levelOf is a log line's level (error | warn | info | debug, or ""):
// the first of a JSON / logfmt level value, a bracketed tag, a bare
// upper-case word that names one. A numeric level is never guessed.
func levelOf(line string) string {
	if m := levelFieldRe.FindStringSubmatch(line); m != nil {
		if l := levelWord(m[1] + m[2] + m[3]); l != "" {
			return l
		}
	}
	if m := levelTagRe.FindStringSubmatch(line); m != nil {
		return levelWord(m[1])
	}
	if m := levelWordRe.FindStringSubmatch(line); m != nil {
		return levelWord(m[1])
	}
	return ""
}

// levelWord maps a level name to error | warn | info | debug ("" when
// it names none).
func levelWord(v string) string {
	v = strings.ToLower(v)
	switch {
	case v == "fatal" || v == "panic" || v == "emerg" || v == "alert" || strings.HasPrefix(v, "crit") || strings.HasPrefix(v, "err"):
		return "error"
	case strings.HasPrefix(v, "warn"):
		return "warn"
	case v == "info" || v == "notice":
		return "info"
	case v == "debug" || v == "trace":
		return "debug"
	}
	return ""
}

// ExecResult is the outcome of Exec.
type ExecResult struct {
	Output   string `json:"output"`
	ExitCode int    `json:"exitCode"`
}

// errMailExecRefused: Ruling R-L23's refusal.
var errMailExecRefused = errors.New("not allowed: an AI or MCP client never runs commands in a mail provider's containers")

// ExecAs is Exec for actor: an AI or MCP actor never execs into any mail
// provider instance — wired, switched away or a restored copy (Ruling
// R-L23, final review M4: an API secret, every mailbox): 403.
func (h *Hub) ExecAs(ctx context.Context, a directory.Actor, id, service, command string) (*ExecResult, error) {
	if a.Via != "" && h.IsMailInstance(id) {
		return nil, &StatusError{Status: http.StatusForbidden, Err: errMailExecRefused}
	}
	return h.Exec(ctx, id, service, command)
}

// Exec runs `/bin/sh -c command` in a running container of service.
func (h *Hub) Exec(ctx context.Context, id, service, command string) (*ExecResult, error) {
	t := h.Template(id)
	if t == nil {
		return nil, ErrNotFound
	}
	if service == "" || command == "" {
		return nil, statusErr(400, "service and command required")
	}
	cs, services, err := h.appContainers(ctx, t)
	if !contains(services, service) {
		return nil, statusErr(400, "invalid service: %s", service)
	}
	if err != nil {
		return nil, statusErr(502, "docker: %v", err)
	}
	target := runningContainer(cs, service)
	if target == nil {
		return nil, statusErr(409, "service %s has no running container", service)
	}
	if _, err := h.redactCredentialHashes(t, "", false); err != nil {
		return nil, err // F44: unreadable hashes, nothing run
	}
	res, err := h.rtOf(id).Exec(ctx, target.ID, runtime.ExecInput{Cmd: []string{"/bin/sh", "-c", command}, Timeout: execTimeout, NoStdin: true})
	if err != nil && res == nil {
		return nil, statusErr(502, "docker: %v", err)
	}
	// F44: the instance's hashes blanked (a cut one too) before the
	// Hub's notes are added.
	out, rerr := h.redactCredentialHashes(t, string(res.Output), res.Truncated)
	if rerr != nil {
		return nil, rerr
	}
	if res.Truncated {
		out += "\n[hub: output truncated]\n"
	}
	if res.TimedOut {
		out += fmt.Sprintf("\n[hub: command timed out after %s]\n", execTimeout)
	}
	if err != nil {
		out += fmt.Sprintf("\n[hub: %v]\n", err)
	}
	return &ExecResult{Output: out, ExitCode: res.ExitCode}, nil
}

// runningContainer is the running container of service among cs (an
// instance's appContainers: its own project only, no one-off
// containers), replica 1 preferred like `docker compose exec`; nil: none.
// Shared by Exec and the settings hooks.
func runningContainer(cs []runtime.Unit, service string) *runtime.Unit {
	var target *runtime.Unit
	for i := range cs {
		c := &cs[i]
		if c.Service != service || c.State != "running" {
			continue
		}
		if target == nil || c.Labels[docker.LabelNumber] == "1" {
			target = c
		}
	}
	return target
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
