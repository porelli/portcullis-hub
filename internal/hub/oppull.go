package hub

import (
	"context"
	"errors"
	"fmt"
	"log"
	"time"

	"github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/runtime"
	agentrt "github.com/portcullis/hub/internal/runtime/agent"
)

// progressPreflighter is an agent backend's preflight pull with the
// bytes reported (agentrt.Backend).
type progressPreflighter interface {
	PreflightPullProgress(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error
}

// workerBusyWait is the wait before pulling again after a worker's 429
// that sent no Retry-After.
var workerBusyWait = 3 * time.Second

// workerBusyBudget bounds one operation's waits on a worker's 429s,
// summed over its images: a worker that keeps answering 429 never holds
// the instance's lock (or the update window's batch) forever — the pull
// then fails as rate limited.
const workerBusyBudget = 30 * time.Minute

// pullOpImages is an operation's pull step (the update's and the
// database upgrade's new images): every ref pulled on id's runtime with
// the bytes in step's percent, detail and images (pullWithProgress, as a
// start's images step). No timeout of its own: ctx — the operation's —
// bounds the pulls and a Stop cancels them; there is no compose fallback
// here: the first failed pull cancels the others and is the step's error.
//
// It returns ctx's error when ctx ended (a Stop: the caller settles it);
// "" and a ready error for a refusal before any pull (the caller returns
// it as it is); else the first failed ref and its error, redacted
// ("", nil: every image is there).
//
// The runtime's pull: the primary's Docker / Podman Pull (Engine API
// streaming), in parallel; on Kubernetes the ref is resolved on its
// registry (EnsureImage: the kubelet pulls at the rollout, Pull is a
// no-op). On a worker — updates only: a database upgrade is refused
// there — the agent pulls only images a bundle names (contract §17.4)
// and the target's bundle exists only after the switch, so the update's
// images go through the agent's preflight pull, as placement's do: every
// ref pinned by digest (checked before any pull), one at a time (the
// agent's preflight slots and rate), a 429 waited out (its Retry-After,
// else workerBusyWait; the image "waiting for the worker") until ctx
// ends or the op's waits reach workerBusyBudget (then the pull fails,
// rate limited); the agent's own words in the log only. An image no bundle comes
// to name is swept by the agent after 24 h.
func (h *Hub) pullOpImages(ctx context.Context, p *Progress, step, id string, refs []string) (string, error) {
	rt := h.rtOf(id)
	pull := pullFunc(rt.Pull)
	o := pullOpts{failed: ImageFailed, cancelOnFail: true, sleep: h.sleep}
	server := ""
	switch {
	case isPlaced(rt):
		server = h.serverOf(id)
		for _, ref := range refs {
			if !docker.DigestRef(ref) {
				return "", statusErr(409, "image %s isn't pinned by digest: templates must pin images to run on a worker", ref)
			}
		}
		pre, ok := unwrapRT(rt).(progressPreflighter)
		if !ok {
			return "", statusErr(409, "%s can't pre-pull images", h.serverName(server))
		}
		pull = pre.PreflightPullProgress
		o.sequential, o.retry, o.retryBudget = true, workerRetry, workerBusyBudget
	case rt.Kind() == runtime.KindKubernetes:
		pull = func(ctx context.Context, ref string, _ func(int64, int64, bool)) error {
			return rt.EnsureImage(ctx, ref)
		}
	}
	errs, first := pullWithProgress(ctx, refs, pull, o, func(pct int, detail string, images []ImagePull) {
		p.Images(step, pct, detail, images)
	})
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if first < 0 {
		return "", nil
	}
	ref, err := refs[first], errs[first]
	if server != "" {
		// The worker's words (and the ref: no secret, imageRefEnv) in the
		// log only; the error says what kind of failure it was.
		log.Printf("instance %s: pulling %s on %s failed: %s", id, ref, server, untrusted(err.Error(), 300))
		msg := fmt.Sprintf("pulling it on %s failed (%s)", h.serverName(server), pullFailureCategory(err))
		if noPlatform(err) {
			arch := ""
			if inf := h.serverInfo(server); inf != nil {
				arch = untrusted(inf.Arch, 20)
			}
			msg = fmt.Sprintf("it has no %s image", arch)
		}
		return ref, &wrappedErr{msg: msg, err: err}
	}
	// The message redacted, the error kept (statusErr reads it).
	return ref, &wrappedErr{msg: clip(h.secretRedactor(id)(err.Error()), 600), err: err}
}

// workerRetry: a worker's 429 (its preflight slots or rate) is waited
// out — its Retry-After, else workerBusyWait; any other failure isn't.
func workerRetry(err error) (time.Duration, bool) {
	var ae *agentrt.Error
	if !errors.As(err, &ae) || ae.AgentStatus != 429 {
		return 0, false
	}
	if ae.RetryAfter > 0 {
		return ae.RetryAfter, true
	}
	return workerBusyWait, true
}

// isPlaced: rt is a worker instance's runtime.
func isPlaced(rt runtime.Instances) bool {
	_, ok := rt.(placedRT)
	return ok
}
