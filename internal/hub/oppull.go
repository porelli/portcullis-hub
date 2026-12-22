package hub

import (
	"context"
	"errors"

	"github.com/portcullis/hub/internal/runtime"
)

// progressPreflighter is an agent backend's preflight pull with the
// bytes reported (agentrt.Backend).
type progressPreflighter interface {
	PreflightPullProgress(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error
}

// pullOpImages is an operation's pull step (the update's and the
// database upgrade's new images): every ref pulled in parallel on id's
// runtime with the bytes in step's percent and detail (pullWithProgress,
// as a start's images step). No timeout of its own: ctx — the
// operation's — bounds the pulls and a Stop cancels them; there is no
// compose fallback here, a failed pull is the step's error. It returns
// ctx's error when cancelled, else the first failed ref (in refs' order)
// and its error, redacted ("", nil: every image is there).
//
// The runtime's pull: the primary's Docker / Podman Pull (Engine API
// streaming); on Kubernetes the ref is resolved on its registry
// (EnsureImage: the kubelet pulls at the rollout, Pull is a no-op); a
// worker instance's agent pulls only images a bundle names (contract
// §17.4) and the target's bundle exists only after the switch, so its
// new images go through the agent's preflight pull (pinned by digest; an
// image no bundle comes to name is swept by the agent after 24 h).
func (h *Hub) pullOpImages(ctx context.Context, p *Progress, step, id string, refs []string) (string, error) {
	rt := h.rtOf(id)
	pull := pullFunc(rt.Pull)
	switch {
	case isPlaced(rt):
		pre, ok := unwrapRT(rt).(progressPreflighter)
		if !ok {
			pull = func(context.Context, string, func(int64, int64, bool)) error {
				return errors.New("the worker's runtime can't pre-pull images")
			}
			break
		}
		pull = pre.PreflightPullProgress
	case rt.Kind() == runtime.KindKubernetes:
		pull = func(ctx context.Context, ref string, _ func(int64, int64, bool)) error {
			return rt.EnsureImage(ctx, ref)
		}
	}
	errs := pullWithProgress(ctx, refs, pull, "failed", func(pct int, detail string) {
		p.Percent(step, pct, detail)
	})
	if err := ctx.Err(); err != nil {
		return "", err
	}
	redact := h.secretRedactor(id)
	for i, err := range errs {
		if err != nil {
			// The message redacted, the error kept (statusErr reads it).
			return refs[i], &wrappedErr{msg: clip(redact(err.Error()), 600), err: err}
		}
	}
	return "", nil
}

// isPlaced: rt is a worker instance's runtime.
func isPlaced(rt runtime.Instances) bool {
	_, ok := rt.(placedRT)
	return ok
}
