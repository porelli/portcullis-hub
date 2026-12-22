package hub

import (
	"context"
	"fmt"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/compose-spec/compose-go/v2/types"
	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/templates"
)

// The steps startUp reports into its operation's progress (contract
// §11.7 "Steps per operation"): the images downloaded before compose
// create, the create, the start (compose up) and the wait until the
// services are healthy. Only with a reporter in the context
// (progressFrom): without one startUp pulls nothing itself and waits for
// nothing, exactly as before. Only the steps the operation planned are
// reported (startSteps): a key it didn't list is left out, never appended.
// An unplanned step hides only reporting: the pre-pull, the start watcher
// and the healthy wait exist only to report and are skipped with their
// step, while every wait that ran before (the AI hooks' post-up
// readiness wait, runAIHookAfterUp) runs whatever the plan.
const (
	StepImages  = "images"
	StepCreate  = "create"
	StepStart   = "start"
	StepHealthy = "healthy"
	// StepSettings: the start hooks (and the owed AI hooks) after the up;
	// the data files are written before the create (prepareUp).
	StepSettings = "settings"
	// StepGroups / StepKeycloak: an enable's derived groups and sign-in
	// clients (stop.go, lifecycle.go).
	StepGroups   = "groups"
	StepKeycloak = "keycloak"
)

// pullRefs are the images compose would pull for t's project, as the
// Hub renders it for the instance's setup choices (loadRuntime: the
// template, the Hub's override, the custom override and the instance's
// .env, only the selected compose profiles' services plus the ones
// without profiles — never `docker compose config`, contract §13.18),
// sorted, once each. Left out — compose's create pulls them as before —
// is anything not known statically: one that builds, one with
// pull_policy never / build, a platform, or a reference still holding a
// "$". A project that doesn't load gives none.
func (h *Hub) pullRefs(ctx context.Context, t *templates.Template) []string {
	proj, err := h.loadRuntime(ctx, t)
	if err != nil {
		return nil
	}
	// A placed instance's refs (fix round 4, R3-L5): only the template's
	// raw references resolved through the image-ref allowlist, never an
	// env-resolved one (compose's create on the worker pulls the rest).
	var raw map[string]string
	var refEnv map[string]string
	if server := h.serverOf(t.ID); server != "" {
		raw = templates.ServiceImages(t.ReadCompose())
		inf := h.serverInfo(server)
		if inf == nil {
			return nil
		}
		refEnv = imageRefEnv(h, inf)
	}
	var refs []string
	for name, s := range proj.Services {
		if !pullable(s) {
			continue
		}
		ref := s.Image
		if raw != nil {
			r, ok := expandRef(raw[name], refEnv)
			if !ok || raw[name] == "" || r != s.Image {
				continue // unresolvable here, or not the template's own image
			}
			ref = r
		}
		if !slices.Contains(refs, ref) {
			refs = append(refs, ref)
		}
	}
	slices.Sort(refs)
	return refs
}

func pullable(s types.ServiceConfig) bool {
	switch {
	case s.Image == "", s.Build != nil, s.Platform != "", strings.Contains(s.Image, "$"):
		return false
	case s.PullPolicy == types.PullPolicyNever, s.PullPolicy == types.PullPolicyBuild:
		return false
	}
	return true
}

// startSteps reports startUp's steps into p, only those p lists (Has, at
// the start: a step added later — an undo step — is never one of these).
type startSteps struct {
	p    *Progress
	keys map[string]bool
}

func newStartSteps(p *Progress) *startSteps {
	s := &startSteps{p: p, keys: map[string]bool{}}
	for _, k := range []string{StepImages, StepCreate, StepStart, StepHealthy, StepSettings} {
		s.keys[k] = p.Has(k)
	}
	return s
}

func (s *startSteps) Start(key string) {
	if s.keys[key] {
		s.p.Start(key)
	}
}

func (s *startSteps) Percent(key string, pct int, detail string) {
	if s.keys[key] {
		s.p.Percent(key, pct, detail)
	}
}

func (s *startSteps) Images(key string, pct int, detail string, images []ImagePull) {
	if s.keys[key] {
		s.p.Images(key, pct, detail, images)
	}
}

func (s *startSteps) Warn(text string) { s.p.Warn(text) }

func (s *startSteps) Done(key string) {
	if s.keys[key] {
		s.p.Done(key)
	}
}

// percentCap: the images step's percent while some layer's size isn't
// known yet (the total can still grow).
const percentCap = 95

// imagePull is one image of a pull step while it runs.
type imagePull struct {
	ref, label  string
	done, total int64
	sized       bool
	state       string // "" waiting, else an Image* state
}

func (ip *imagePull) line() string {
	switch ip.state {
	case ImageDone:
		return ip.label + " — done"
	case ImageLeft:
		return ip.label + " — left to compose"
	case ImageFailed:
		return ip.label + " — failed"
	case ImageCancelled:
		return ip.label + " — cancelled"
	case ImageBackoff:
		return ip.label + " — waiting for the worker"
	case ImagePulling:
		if ip.total > 0 {
			return ip.label + " — " + megabytes(ip.done, ip.total)
		}
		return ip.label + " — starting"
	}
	return ip.label + " — waiting"
}

// entry is the image as the step's images list it (Step.Images): named
// as its detail line names it.
func (ip *imagePull) entry() ImagePull {
	st := ip.state
	if st == "" {
		st = ImageWaiting
	}
	return ImagePull{Ref: ip.label, State: st, Done: ip.done, Total: ip.total, Sized: ip.sized}
}

// megabytes is "312 of 690 MB" (one decimal under 10 MB).
func megabytes(done, total int64) string {
	if total < 10_000_000 {
		return fmt.Sprintf("%.1f of %.1f MB", float64(done)/1e6, float64(total)/1e6)
	}
	return fmt.Sprintf("%d of %d MB", (done+500_000)/1_000_000, (total+500_000)/1_000_000)
}

// imageLabel is ref without its digest (the detail stays readable).
func imageLabel(ref string) string {
	name, _, _ := strings.Cut(ref, "@")
	return name
}

// pullImages is the images step: every pullRefs image pulled in
// parallel through the Engine API (pullWithProgress), the step's detail
// one entry per image. A pull that fails — or whose stream ends
// unfinished — is left to compose's create, which pulls it as before
// (logged): never an error. Cancelling ctx (a Stop) stops the pulls —
// downloaded layers are kept — and returns ctx's error (isStopErr); the
// step is then the Stop's (stopped).
func (h *Hub) pullImages(ctx context.Context, p *startSteps, t *templates.Template) error {
	p.Start(StepImages)
	var refs []string
	if !h.noEngine() {
		refs = h.pullRefs(ctx, t)
	}
	// A worker instance's bundle first (contract §17.4: bundle → pulls):
	// the agent pulls only images a bundle names, so a first up's pulls
	// would all be refused (and hidden by the fallback below).
	if pr, ok := h.rtOf(t.ID).(placedRT); ok && len(refs) > 0 {
		if err := h.pushBundle(ctx, t.ID, pr.Instances); err != nil {
			return err
		}
	}
	errs, _ := pullWithProgress(ctx, refs, h.rtOf(t.ID).Pull, pullOpts{failed: ImageLeft}, func(pct int, detail string, images []ImagePull) {
		p.Images(StepImages, pct, detail, images)
	})
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("downloading images: %w", err)
	}
	redact := h.secretRedactor(t.ID)
	for i, err := range errs {
		if err != nil {
			log.Printf("instance %s: downloading %s failed, compose will pull it: %s", t.ID, refs[i], clip(redact(err.Error()), 600))
		}
	}
	p.Done(StepImages)
	return nil
}

// pullFunc is a runtime's Pull (runtime.Instances.Pull's shape).
type pullFunc func(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error

// pullOpts is how pullWithProgress runs its pulls.
type pullOpts struct {
	// failed is a failed image's state: ImageLeft (to compose) or
	// ImageFailed.
	failed string
	// sequential: one image at a time (a worker's preflight pulls).
	sequential bool
	// cancelOnFail: the first failure cancels the other pulls (shown
	// "cancelled"); the caller's ctx is never cancelled by it.
	cancelOnFail bool
	// retry, if set, says whether a failed pull is tried again and after
	// how long (at least a second; the image "waiting for the worker"
	// meanwhile, slept with sleep); ctx's end stops the retries, and so
	// does retryBudget: the waits summed over every image never pass it
	// (the wait that would is not slept: the pull fails with the error
	// that asked for it). retryBudget and sleep must be set with retry:
	// pullWithProgress panics otherwise.
	retry       func(err error) (time.Duration, bool)
	retryBudget time.Duration
	sleep       func(ctx context.Context, d time.Duration) error
}

// pullWithProgress pulls every ref with pull — in parallel unless
// o.sequential; an image already present is done at once —, reporting
// through set: the percent the bytes done of the bytes known summed over
// every image's layers (never going back; at most percentCap while a
// layer seen has no size yet, below 100 until every image is through and
// whenever one failed), the detail one entry per image ("<name> — 312 of
// 690 MB") and the same entries as images (Step.Images). No timeout of its own: ctx bounds the pulls, and cancelling
// it (a Stop) stops them — downloaded layers are kept — with no further
// report. A failed pull's image takes o.failed; the others go on, or
// with o.cancelOnFail are cancelled. Once every pull is through (ctx not
// cancelled) and none failed in "failed" mode, the percent is 100.
// errs[i] is refs[i]'s error (nil: done); first is the index of the
// first failure (-1: none; never a pull the failure itself cancelled).
func pullWithProgress(ctx context.Context, refs []string, pull pullFunc, o pullOpts, set func(pct int, detail string, images []ImagePull)) (errs []error, first int) {
	// A retry needs a budget (and a sleep): without one it would never
	// retry at all — a programming error, not a choice.
	if o.retry != nil && (o.retryBudget <= 0 || o.sleep == nil) {
		panic("pullWithProgress: retry set without a retryBudget and a sleep")
	}
	errs, first = make([]error, len(refs)), -1
	pctx, cancel := context.WithCancel(ctx)
	defer cancel()
	imgs := make([]*imagePull, len(refs))
	for i, r := range refs {
		imgs[i] = &imagePull{ref: r, label: imageLabel(r)}
	}
	var mu sync.Mutex
	last := 0
	var waited time.Duration // the retries' waits so far (under mu)
	// report: under mu, so the writes keep their order.
	report := func() {
		var done, total int64
		lines := make([]string, len(imgs))
		entries := make([]ImagePull, len(imgs))
		limit := 100
		for i, ip := range imgs {
			done, total = done+ip.done, total+ip.total
			lines[i], entries[i] = ip.line(), ip.entry()
			switch {
			case ip.state == ImagePulling && !ip.sized:
				limit = min(limit, percentCap)
			case ip.state != ImageDone && ip.state != ImageLeft:
				limit = min(limit, 99)
			}
		}
		pct := 0
		if total > 0 {
			pct = int(done * 100 / total)
		}
		last = max(last, min(pct, limit))
		set(last, strings.Join(lines, "; "), entries)
	}
	mu.Lock()
	report()
	mu.Unlock()
	pullOne := func(i int) {
		ip := imgs[i]
		var err error
		for {
			err = pull(pctx, ip.ref, func(done, total int64, sized bool) {
				mu.Lock()
				defer mu.Unlock()
				ip.state, ip.done, ip.total, ip.sized = ImagePulling, done, total, sized
				report()
			})
			if err == nil || pctx.Err() != nil || o.retry == nil {
				break
			}
			d, again := o.retry(err)
			if !again {
				break
			}
			// At least a second: a retry asking for no wait never spins
			// without using up the budget.
			d = max(d, time.Second)
			mu.Lock()
			if waited+d > o.retryBudget {
				mu.Unlock()
				break // the budget is spent: err stands
			}
			waited += d
			ip.state = ImageBackoff
			report()
			mu.Unlock()
			if serr := o.sleep(pctx, d); serr != nil {
				err = serr
				break
			}
		}
		mu.Lock()
		defer mu.Unlock()
		errs[i] = err
		switch {
		case err == nil:
			ip.state, ip.done, ip.sized = ImageDone, ip.total, true
		case ctx.Err() != nil:
			return
		case pctx.Err() != nil:
			ip.state = ImageCancelled // a sibling's failure
		default:
			ip.state = o.failed
			if first < 0 {
				first = i
				if o.cancelOnFail {
					cancel()
				}
			}
		}
		report()
	}
	if o.sequential {
		for i := range imgs {
			if pctx.Err() != nil {
				break
			}
			pullOne(i)
		}
	} else {
		var wg sync.WaitGroup
		for i := range imgs {
			wg.Go(func() { pullOne(i) })
		}
		wg.Wait()
	}
	if ctx.Err() != nil {
		return errs, first
	}
	mu.Lock()
	defer mu.Unlock()
	for _, ip := range imgs {
		if ip.state == "" && pctx.Err() != nil {
			ip.state = ImageCancelled // never started: a failure came first
		}
	}
	if !slices.ContainsFunc(imgs, func(ip *imagePull) bool { return ip.state == ImageFailed || ip.state == ImageCancelled }) {
		last = 100
	}
	report()
	return errs, first
}

// containerStarted: compose started it (it runs, or it ran and ended);
// jobs and non-jobs alike: started means not "created".
func containerStarted(st docker.State) bool {
	return st.Running || (st.Status != "" && st.Status != "created")
}

// anyStarted is containerStarted as a countContainers predicate.
func anyStarted(st docker.State, _ bool) bool { return containerStarted(st) }

// containerReady: a job is ready only when exited 0; a non-job is ready when
// running and healthy (or no healthcheck), or when it exited 0 (ruling: real
// templates have one-shots not declared as jobs).
func containerReady(st docker.State, isJob bool) bool {
	if isJob {
		return jobState(st) == jobDone
	}
	// Non-job: running+healthy OR exited 0 (the pre-task behavior).
	if st.Running {
		return st.Status != "restarting" && (st.Health == "" || st.Health == "healthy")
	}
	return st.Status == "exited" && st.ExitCode == 0
}

// renderedServices are the services of t's project as the Hub renders it
// for the instance's setup choices (loadRuntime: an unselected profile's
// services are not among them, §13.18); nil when it doesn't load.
func (h *Hub) renderedServices(ctx context.Context, t *templates.Template) map[string]bool {
	proj, err := h.loadRuntime(ctx, t)
	if err != nil {
		return nil
	}
	out := make(map[string]bool, len(proj.Services))
	for name := range proj.Services {
		out[name] = true
	}
	return out
}

// countContainers is, over t's project containers (appContainers) whose
// compose service is one of services (the rendered project's,
// renderedServices: an orphan of a service the project no longer has is
// never counted; nil = every one appContainers lists), how many are
// counted (containerReady for the healthy wait, anyStarted for the start
// step), of how many, the services of the others, and the failed
// job services (jobState).
func (h *Hub) countContainers(ctx context.Context, t *templates.Template, services map[string]bool, counted func(st docker.State, isJob bool) bool) (n, m int, others, failedJobs []string, err error) {
	cs, _, err := h.appContainers(ctx, t)
	if err != nil {
		return 0, 0, nil, nil, err
	}
	for _, c := range cs {
		if services != nil && !services[c.Service] {
			continue
		}
		st, err := h.rtOf(t.ID).State(ctx, c.ID)
		if err != nil {
			return 0, 0, nil, nil, err
		}
		m++
		isJob := t.Jobs[c.Service]
		if counted(st, isJob) {
			n++
			continue
		}
		if isJob && jobState(st) == jobFailed && !slices.Contains(failedJobs, c.Service) {
			failedJobs = append(failedJobs, c.Service)
		}
		if !slices.Contains(others, c.Service) {
			others = append(others, c.Service)
		}
	}
	return n, m, others, failedJobs, nil
}

func percentOf(n, m int) int {
	if m == 0 {
		return 100
	}
	return n * 100 / m
}

// watchStart reports the start step while compose up runs: "Starting
// services (n of m)" every aiReadyPoll (h.sleep) until ctx ends (the
// caller cancels it once compose up returned).
func (h *Hub) watchStart(ctx context.Context, p *startSteps, t *templates.Template) {
	services := h.renderedServices(ctx, t)
	for {
		if n, m, _, _, err := h.countContainers(ctx, t, services, anyStarted); err == nil && ctx.Err() == nil {
			p.Percent(StepStart, percentOf(n, m), fmt.Sprintf("Starting services (%d of %d)", n, m))
		}
		// ctx checked too: a sleep that returns at once (a test clock)
		// must not keep the watcher spinning after compose up returned.
		if h.sleep(ctx, aiReadyPoll) != nil || ctx.Err() != nil {
			return
		}
	}
}

// startStepDone ends the start step once compose up returned.
func (h *Hub) startStepDone(ctx context.Context, p *startSteps, t *templates.Template) {
	if n, m, _, _, err := h.countContainers(ctx, t, h.renderedServices(ctx, t), anyStarted); err == nil {
		p.Percent(StepStart, percentOf(n, m), fmt.Sprintf("Starting services (%d of %d)", n, m))
	}
	p.Done(StepStart)
}

// waitHealthy is the healthy step: "Waiting until healthy (n of m)",
// polled with ContainerState every aiReadyPoll for at most aiReadyWait —
// the readiness bounds the AI hooks after an up use (ai_ready.go). Every
// container ready (containerReady) = done; a failed job ends the wait early
// with warning (I2); the wait spent = done too, its detail "not ready after
// <wait>: web starting, …" and the same text an operation warning (Progress.Warn),
// and the start goes on (a start never failed on health). Cancelling ctx returns
// its error.
func (h *Hub) waitHealthy(ctx context.Context, p *startSteps, t *templates.Template) error {
	p.Start(StepHealthy)
	var slept time.Duration
	begin := time.Now()
	services := h.renderedServices(ctx, t)
	for {
		n, m, others, failedJobs, err := h.countContainers(ctx, t, services, containerReady)
		if err == nil {
			p.Percent(StepHealthy, percentOf(n, m), fmt.Sprintf("Waiting until healthy (%d of %d)", n, m))
			// I2: A failed job ends the wait early with warning.
			if len(failedJobs) > 0 {
				var why string
				if len(failedJobs) == 1 {
					why = fmt.Sprintf("job %s failed", failedJobs[0])
				} else {
					why = fmt.Sprintf("jobs failed: %s", strings.Join(failedJobs, ", "))
				}
				log.Printf("instance %s: %s", t.ID, why)
				p.Percent(StepHealthy, percentOf(n, m), why)
				p.Done(StepHealthy)
				p.p.Warn(why)
				return nil
			}
			if n == m {
				p.Done(StepHealthy)
				return nil
			}
		}
		if cerr := ctx.Err(); cerr != nil {
			return fmt.Errorf("waiting until healthy: %w", cerr)
		}
		if slept >= aiReadyWait || time.Since(begin) >= aiReadyWait {
			var why string
			switch {
			case err != nil:
				why = fmt.Sprintf("health not read after %g s: %v", aiReadyWait.Seconds(), err)
			default:
				why = fmt.Sprintf("not ready after %g s: %s", aiReadyWait.Seconds(), strings.Join(others, ", "))
			}
			log.Printf("instance %s: %s", t.ID, why)
			p.Percent(StepHealthy, percentOf(n, m), why)
			p.Done(StepHealthy)
			p.p.Warn(why)
			return nil
		}
		if err := h.sleep(ctx, aiReadyPoll); err != nil {
			return fmt.Errorf("waiting until healthy: %w", err)
		}
		slept += aiReadyPoll
	}
}
