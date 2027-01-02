// Package docker is the Hub's Docker Engine API client, a thin layer over
// the official SDK (github.com/moby/moby/client) for DOCKER_HOST =
// tcp://host:port or unix:///path. It covers only what the Hub needs:
// container listing, logs, exec and events (`docker compose` does
// up/down), plus instance backups (volumes.go): volume list / inspect /
// create / remove and volume I/O through never-started helper containers
// (the archive endpoints), and the one started helper, the shared-folder
// fixer (run.go: RunHelper, InspectContainer, SecurityOptions).
//
// The SDK negotiates the API version on first use (GET/HEAD /_ping, which
// the Hub's socket proxy allows), so the Hub keeps working across Engine
// releases that raise the minimum API version.
package docker

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/runtime"

	cerrdefs "github.com/containerd/errdefs"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/client"
)

// DefaultHost is used when DOCKER_HOST is unset.
const DefaultHost = "unix:///var/run/docker.sock"

// Labels set by docker compose.
const (
	LabelProject = "com.docker.compose.project"
	LabelService = "com.docker.compose.service"
	LabelNumber  = "com.docker.compose.container-number"
	LabelOneoff  = "com.docker.compose.oneoff"
)

// requestTimeout bounds the non-streaming calls (list, inspect, ping, exec
// create/inspect); logs, exec output and events are bounded by the
// caller's context instead; a helper's or job's start has startTimeout
// (run.go). A var for tests.
var requestTimeout = 30 * time.Second

// Client talks to one Docker daemon.
type Client struct {
	api   *client.Client
	guard *Guard
	// names caches the network names inspected per container (see
	// ListContainers); the zero value is ready.
	names nameCache
}

// New parses a DOCKER_HOST value ("" means DefaultHost). Every request but
// the version checks (HEAD/GET /_ping, GET /version) waits for g: while
// g.Err() is set it fails with that refusal (contract §6). A nil g is
// refused: there is no unguarded client.
func New(host string, g *Guard) (*Client, error) {
	if g == nil {
		return nil, errors.New("docker.New: no runtime guard")
	}
	if host == "" {
		host = DefaultHost
	}
	u, err := url.Parse(host)
	if err != nil {
		return nil, fmt.Errorf("invalid DOCKER_HOST %q: %w", host, err)
	}
	// Our own transport: bounded dials, no HTTP(S)_PROXY from the
	// environment (the SDK's default would honour it for tcp).
	tr := &http.Transport{MaxIdleConns: 8, IdleConnTimeout: 90 * time.Second}
	d := &net.Dialer{Timeout: 10 * time.Second}
	var sdkHost string
	switch u.Scheme {
	case "unix":
		sock := u.Path
		if sock == "" {
			return nil, fmt.Errorf("invalid DOCKER_HOST %q: missing socket path", host)
		}
		tr.DialContext = func(ctx context.Context, _, _ string) (net.Conn, error) {
			return d.DialContext(ctx, "unix", sock)
		}
		sdkHost = "unix://" + sock
	case "tcp", "http":
		if u.Host == "" {
			return nil, fmt.Errorf("invalid DOCKER_HOST %q: missing host:port", host)
		}
		addr := u.Host
		tr.DialContext = func(ctx context.Context, _, _ string) (net.Conn, error) {
			return d.DialContext(ctx, "tcp", addr)
		}
		sdkHost = "tcp://" + addr
	case "https":
		// TLS to the daemon would need client certs; the Hub talks to a
		// socket proxy on an internal network instead.
		return nil, fmt.Errorf("DOCKER_HOST %q: https is not supported, use tcp:// to a socket proxy", host)
	default:
		return nil, fmt.Errorf("DOCKER_HOST %q: unsupported scheme %q", host, u.Scheme)
	}
	api, err := client.New(
		client.WithHost(sdkHost),
		client.WithHTTPClient(&http.Client{Transport: fsutil.GateTransport(tr), CheckRedirect: client.CheckRedirect}),
		client.WithHTTPRequestHook(guardHook(g)),
	)
	if err != nil {
		return nil, fmt.Errorf("DOCKER_HOST %q: %w", host, err)
	}
	return &Client{api: api, guard: g}, nil
}

// IsNotFound reports whether err is a 404 from the daemon.
func IsNotFound(err error) bool { return cerrdefs.IsNotFound(err) }

// Ping checks the daemon is reachable.
func (c *Client) Ping(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	_, err := c.api.Ping(ctx, client.PingOptions{})
	return err
}

// Filters encodes Engine API filters ({"label": ["a=b"], …}).
type Filters map[string][]string

func (f Filters) sdk() client.Filters {
	out := client.Filters{}
	for term, values := range f {
		out.Add(term, values...)
	}
	return out
}

// Container is the subset of /containers/json the Hub uses.
type Container struct {
	ID     string            `json:"Id"`
	Names  []string          `json:"Names"`
	Image  string            `json:"Image"`
	State  string            `json:"State"`  // running, exited, restarting, …
	Status string            `json:"Status"` // "Up 3 minutes (healthy)"
	Labels map[string]string `json:"Labels"`
	// Created is the creation time (Unix seconds).
	Created int64 `json:"Created"`
	// Networks: each network the container is attached to → the names
	// it answers to there (its aliases and DNS names, deduplicated; only
	// from ListContainersNames on Docker). NamesUnread: they couldn't be
	// read (ListContainersNames), only the summary's are there.
	Networks    map[string][]string `json:"-"`
	NamesUnread bool                `json:"-"`
}

// Name returns the primary container name without the leading "/".
func (c Container) Name() string {
	if len(c.Names) == 0 {
		if len(c.ID) > 12 {
			return c.ID[:12]
		}
		return c.ID
	}
	return strings.TrimPrefix(c.Names[0], "/")
}

// Project returns the compose project label.
func (c Container) Project() string { return c.Labels[LabelProject] }

// Service returns the compose service label.
func (c Container) Service() string { return c.Labels[LabelService] }

// ListContainers lists containers (including stopped ones) matching f,
// from the list summary only: a network's names there are what the
// daemon's summary carries (on Docker no aliases or DNS names: see
// ListContainersNames). It never inspects, so no unrelated container can
// fail it.
func (c *Client) ListContainers(ctx context.Context, f Filters) ([]Container, error) {
	items, err := c.list(ctx, f)
	if err != nil {
		return nil, err
	}
	out := make([]Container, 0, len(items))
	for _, s := range items {
		out = append(out, summaryContainer(s))
	}
	return out, nil
}

// ListContainersNames is ListContainers with each live container's
// network names (aliases and DNS names) read from its inspect, since the
// list summary never carries them: the alias checks' list (exposure
// drift, checkAliasFree). Inspects are cached per container and endpoint
// set (nameCache). A container whose names can't be read (an inspect
// error other than not-found) keeps the summary's and is marked
// NamesUnread — the caller treats it as unverified, never as clean.
func (c *Client) ListContainersNames(ctx context.Context, f Filters) ([]Container, error) {
	items, err := c.list(ctx, f)
	if err != nil {
		return nil, err
	}
	c.names.sweep(time.Now())
	out := make([]Container, 0, len(items))
	for _, s := range items {
		ct := summaryContainer(s)
		ct.Networks, ct.NamesUnread = c.containerNetworks(ctx, s.ID, string(s.State), s.NetworkSettings)
		out = append(out, ct)
	}
	return out, nil
}

func (c *Client) list(ctx context.Context, f Filters) ([]container.Summary, error) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	res, err := c.api.ContainerList(ctx, client.ContainerListOptions{All: true, Filters: f.sdk()})
	if err != nil {
		return nil, err
	}
	return res.Items, nil
}

func summaryContainer(s container.Summary) Container {
	return Container{ID: s.ID, Names: s.Names, Image: s.Image, State: string(s.State), Status: s.Status, Labels: s.Labels, Created: s.Created, Networks: networkNames(s.NetworkSettings)}
}

// nameTTL bounds how long an inspected container's network names are
// reused for an unchanged set of endpoints. On Docker an endpoint's
// aliases can't change without a new endpoint (a new EndpointID), so the
// key alone catches a reconnect. An engine that leaves EndpointID empty
// and keeps the address across a disconnect + connect (possibly Podman's
// compat API) is caught only when the entry expires: a rogue alias added
// that way can go unseen for up to nameTTL. A var for tests.
var nameTTL = 2 * time.Minute

// nameCache: container ID → the network names inspected for one set of
// endpoints (endpointKey). Entries older than nameTTL are dropped once
// per ListContainersNames, so the cache holds only recently listed
// containers.
type nameCache struct {
	mu sync.Mutex
	m  map[string]nameEntry
}

type nameEntry struct {
	key   string
	names map[string][]string
	at    time.Time
}

// sweep drops the entries older than nameTTL.
func (n *nameCache) sweep(now time.Time) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for k, e := range n.m {
		if now.Sub(e.at) > nameTTL {
			delete(n.m, k)
		}
	}
}

// endpointKey identifies a container's endpoints: network, endpoint ID
// and address. A network connect or disconnect changes it.
func endpointKey(ns *container.NetworkSettingsSummary) string {
	var parts []string
	for name, ep := range ns.Networks {
		p := name
		if ep != nil {
			p += "\x00" + ep.EndpointID + "\x00" + ep.IPAddress.String()
		}
		parts = append(parts, p)
	}
	slices.Sort(parts)
	return strings.Join(parts, "\x01")
}

// containerNetworks: per network, the names the container answers to.
// A live container (running, restarting or paused) attached to a network
// is inspected, since the list summary has no aliases; anything else
// keeps the summary's (its network names, usually without aliases). A
// container gone between the list and the inspect keeps the summary's;
// any other inspect error keeps them too, with unread set.
func (c *Client) containerNetworks(ctx context.Context, id, state string, ns *container.NetworkSettingsSummary) (names map[string][]string, unread bool) {
	out := networkNames(ns)
	if out == nil || (state != "running" && state != "restarting" && state != "paused") {
		return out, false
	}
	key := endpointKey(ns)
	c.names.mu.Lock()
	e, ok := c.names.m[id]
	c.names.mu.Unlock()
	if ok && e.key == key {
		return cloneNames(e.names), false
	}
	ictx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	res, err := c.api.ContainerInspect(ictx, id, client.ContainerInspectOptions{})
	if IsNotFound(err) {
		return out, false
	}
	if err != nil {
		return out, true
	}
	if res.Container.NetworkSettings != nil {
		for name, ep := range res.Container.NetworkSettings.Networks {
			if ep != nil {
				out[name] = addNames(out[name], append(slices.Clone(ep.Aliases), ep.DNSNames...))
			} else if _, ok := out[name]; !ok {
				out[name] = nil
			}
		}
	}
	c.names.mu.Lock()
	if c.names.m == nil {
		c.names.m = make(map[string]nameEntry)
	}
	c.names.m[id] = nameEntry{key: key, names: cloneNames(out), at: time.Now()}
	c.names.mu.Unlock()
	return out, false
}

func cloneNames(m map[string][]string) map[string][]string {
	out := make(map[string][]string, len(m))
	for k, v := range m {
		out[k] = slices.Clone(v)
	}
	return out
}

// addNames appends each non-empty name of add not yet in names.
func addNames(names, add []string) []string {
	for _, n := range add {
		if n != "" && !slices.Contains(names, n) {
			names = append(names, n)
		}
	}
	return names
}

// networkNames: per network of the list summary, the endpoint's aliases
// and DNS names (the summary carries none on Docker; inspected above).
func networkNames(ns *container.NetworkSettingsSummary) map[string][]string {
	if ns == nil || len(ns.Networks) == 0 {
		return nil
	}
	out := make(map[string][]string, len(ns.Networks))
	for name, ep := range ns.Networks {
		var names []string
		if ep != nil {
			names = addNames(nil, append(slices.Clone(ep.Aliases), ep.DNSNames...))
		}
		out[name] = names
	}
	return out
}

// ProjectFilter selects the containers of one compose project.
func ProjectFilter(project string) Filters {
	return Filters{"label": {LabelProject + "=" + project}}
}

func (c *Client) tty(ctx context.Context, id string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	res, err := c.api.ContainerInspect(ctx, id, client.ContainerInspectOptions{})
	if err != nil {
		return false, err
	}
	return res.Container.Config != nil && res.Container.Config.Tty, nil
}

// ContainerKill sends signal (e.g. "HUP") to container id (POST
// /containers/{id}/kill?signal=…): a reload, never a stop. An empty
// signal is refused (the daemon would send SIGKILL).
func (c *Client) ContainerKill(ctx context.Context, id, signal string) error {
	if signal == "" {
		return fmt.Errorf("container kill: no signal")
	}
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	_, err := c.api.ContainerKill(ctx, id, client.ContainerKillOptions{Signal: signal})
	return err
}

// ContainerRestart restarts container id (POST
// /containers/{id}/restart?t=<seconds>): the daemon stops it (SIGTERM,
// SIGKILL after timeout) and starts it again. The Hub's one use is core's
// mail container (contract §6 "Restarting core mail").
func (c *Client) ContainerRestart(ctx context.Context, id string, timeout time.Duration) error {
	if id == "" {
		return fmt.Errorf("container restart: no container")
	}
	secs := int(timeout / time.Second)
	ctx, cancel := context.WithTimeout(ctx, requestTimeout+timeout)
	defer cancel()
	_, err := c.api.ContainerRestart(ctx, id, client.ContainerRestartOptions{Timeout: &secs})
	return err
}

// State is runtime.State.
type State = runtime.State

// ContainerState inspects container id's run state.
func (c *Client) ContainerState(ctx context.Context, id string) (State, error) {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()
	res, err := c.api.ContainerInspect(ctx, id, client.ContainerInspectOptions{})
	if err != nil {
		return State{}, err
	}
	var st State
	if s := res.Container.State; s != nil {
		st.Running, st.Status, st.ExitCode = s.Running, string(s.Status), s.ExitCode
		if s.Health != nil {
			st.Health = string(s.Health.Status)
		}
	}
	return st, nil
}
