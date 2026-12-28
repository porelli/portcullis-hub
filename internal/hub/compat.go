package hub

import (
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/runtime"

	str2duration "github.com/xhit/go-str2duration/v2"
	"gopkg.in/yaml.v3"

	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// Runtime compatibility (contract §11.10): under
// HUB_CONTAINER_RUNTIME=podman and kubernetes every template and instance
// is judged by templates.RuntimeCompat for that runtime; a refused one is
// never created, enabled or restarted. Under Docker nothing here applies.

// rootlessOn: the runtime is podman (the Podman-only rules: restart
// policy, SELinux relabelling, P5).
func (h *Hub) rootlessOn() bool { return h.cfg.Runtime == runtime.KindPodman }

// compatOn: the runtime judges compatibility (podman, kubernetes).
func (h *Hub) compatOn() bool {
	return h.cfg.Runtime == runtime.KindPodman || h.cfg.Runtime == runtime.KindKubernetes
}

// compatEnv adds the Hub's bind roots (the Kubernetes shared-folder
// roots) to env.
func (h *Hub) compatEnv(env map[string]string) map[string]string {
	if env == nil {
		env = map[string]string{}
	}
	env[templates.EnvBindRoots] = strings.Join(h.bindRoots, ":")
	return env
}

// templateCompat is t's verdict at its defaults.
func (h *Hub) templateCompat(t *templates.Template) templates.Compat {
	return templates.RuntimeCompat(h.cfg.Runtime, t.ReadCompose(), t.Manifest, h.compatEnv(nil), h.unprivilegedPortStart())
}

// instanceCompat is instance t's verdict with its own values: its .env
// as compose reads it (every line, the last one winning: env overrides
// included) and its ports (s.Ports over the manifest defaults).
func (h *Hub) instanceCompat(t *templates.Template, s state.InstanceSettings) templates.Compat {
	env := map[string]string{}
	if b, err := os.ReadFile(h.envPath(t.ID)); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			line = strings.TrimSpace(line)
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			if k, v, ok := strings.Cut(line, "="); ok {
				env[k] = envUnquote(v)
			}
		}
	}
	for k, v := range s.Ports {
		env[k] = v
	}
	// The Avahi services directory (a path setting, Kubernetes: degraded
	// when set).
	if v, ok := s.Values[templates.AvahiServicesDirKey].(string); ok {
		env[templates.AvahiServicesDirKey] = v
	}
	// The engine it runs on (a worker's facts for a placed instance).
	f := h.factsFor(t.ID)
	env = h.compatEnv(env)
	if h.serverOf(t.ID) != "" {
		env[templates.EnvBindRoots] = strings.Join(f.BindRoots, ":")
	}
	return templates.RuntimeCompat(f.Kind, t.ReadCompose(), t.Manifest, env, f.UnprivilegedPortStart)
}

// compatOnFor: instance id's engine judges compatibility (podman,
// kubernetes).
func (h *Hub) compatOnFor(id string) bool {
	k := h.factsFor(id).Kind
	return k == runtime.KindPodman || k == runtime.KindKubernetes
}

// compatRefusal is the 409 for a refused verdict (nil otherwise).
func compatRefusal(id string, c templates.Compat) error {
	if c.Status != templates.CompatRefused {
		return nil
	}
	where := "under rootless Podman"
	if c.Runtime == runtime.KindKubernetes {
		where = "on Kubernetes"
	}
	return statusErr(409, "%s can't run %s: %s", id, where, strings.Join(c.Reasons, "; "))
}

// withCompat sets each view's Compat under podman and kubernetes
// (catalog views at the defaults).
func (h *Hub) withCompat(ts []templates.Template) []templates.Template {
	if !h.compatOn() {
		return ts
	}
	for i := range ts {
		c := h.templateCompat(&ts[i])
		ts[i].Compat = &c
	}
	return ts
}

// podmanRestartAlways are the services whose restart policy the override
// sets to `always` under podman (contract §11.10): rootless Podman has
// no daemon, and its podman-restart.service starts only containers with
// policy `always` at boot, so an `unless-stopped` app would never come
// back after a reboot. Only a literal `unless-stopped` is changed, never
// a one-off job (t.Jobs: manifest jobs and depends_on
// service_completed_successfully targets, all `restart: "no"`) nor
// `no`, `on-failure` (a job that fails would loop as `always`) or no
// policy. A stopped instance has no containers (Disable is compose
// down), so `always` never brings back what an admin stopped. nil under
// Docker.
func (h *Hub) podmanRestartAlways(t *templates.Template) map[string]bool {
	if h.factsFor(t.ID).Kind != runtime.KindPodman {
		return nil
	}
	services, err := orderedServiceNodes(t.ReadCompose())
	if err != nil {
		return nil
	}
	out := map[string]bool{}
	for name, s := range services {
		if t.Jobs[name] {
			continue
		}
		if r := mapField(s, "restart"); r != nil && r.Kind == yaml.ScalarNode && strings.TrimSpace(r.Value) == "unless-stopped" {
			out[name] = true
		}
	}
	return out
}

// podmanCheckInterval is the healthcheck interval a start_interval
// service gets under podman: the old fast cadence.
const podmanCheckInterval = 5 * time.Second

// podmanHealthchecks are the override's healthcheck lines per service
// under podman (contract §11.10), for every service whose template
// healthcheck sets start_interval. Docker Compose refuses start_interval
// below engine API 1.44 (Podman's compat API reports 1.41), and Podman
// ignores it anyway and runs the first check one interval after start, so
// the key is dropped (`!reset null`) and, when the template's interval is
// above 5s, the check runs every 5s with retries
// max(retries, ceil(interval × retries / 5s)): readiness never slower
// than the old 5–15 s cadence, the time to unhealthy kept. Compose's
// defaults: interval 30s, retries 3. An interval or retries that isn't a
// literal (a variable) or a disabled check: the reset only. nil under
// Docker and Kubernetes.
func (h *Hub) podmanHealthchecks(t *templates.Template) map[string][]string {
	if h.factsFor(t.ID).Kind != runtime.KindPodman {
		return nil
	}
	services, err := orderedServiceNodes(t.ReadCompose())
	if err != nil {
		return nil
	}
	out := map[string][]string{}
	for name, s := range services {
		if lines := podmanHealthcheckLines(mapField(s, "healthcheck")); len(lines) > 0 {
			out[name] = lines
		}
	}
	return out
}

// podmanHealthcheckLines is podmanHealthchecks for one healthcheck node.
func podmanHealthcheckLines(hc *yaml.Node) []string {
	si := mapField(hc, "start_interval")
	if si == nil || si.Tag == "!!null" {
		return nil
	}
	lines := []string{"start_interval: !reset null"}
	if d := mapField(hc, "disable"); d != nil && d.Kind == yaml.ScalarNode && d.Value == "true" {
		return lines
	}
	interval, retries := 30*time.Second, int64(3)
	if n := mapField(hc, "interval"); n != nil {
		d, err := str2duration.ParseDuration(strings.TrimSpace(n.Value))
		if n.Kind != yaml.ScalarNode || err != nil || d <= 0 {
			return lines
		}
		interval = d
	}
	if n := mapField(hc, "retries"); n != nil {
		r, err := strconv.ParseInt(strings.TrimSpace(n.Value), 10, 64)
		if n.Kind != yaml.ScalarNode || err != nil || r < 0 {
			return lines
		}
		if r > 0 { // 0: the engine's default, 3
			retries = r
		}
	}
	if interval <= podmanCheckInterval {
		return lines
	}
	n := (int64(interval)*retries + int64(podmanCheckInterval) - 1) / int64(podmanCheckInterval)
	return append(lines, "interval: 5s", "retries: "+strconv.FormatInt(max(retries, n), 10))
}
