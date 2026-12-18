// Package docker is the docker backend of runtime.Instances: Docker and
// Podman through the compose CLI (up/down only: compose has no API) and
// the Engine API (internal/docker) for everything else. It moves code,
// not behaviour: every call reaches the engine and compose exactly as the
// Hub's own code did before the runtime interface.
package docker

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/compose"
	engine "github.com/portcullis/hub/internal/docker"
	"github.com/portcullis/hub/internal/runtime"
	"github.com/portcullis/hub/internal/runtime/archive"
)

// Engine is the part of the Docker Engine API the backend uses
// (*docker.Client; fakes in tests).
type Engine interface {
	ListContainers(ctx context.Context, f engine.Filters) ([]engine.Container, error)
	Logs(ctx context.Context, id string, tail int, timestamps bool) ([]byte, error)
	Exec(ctx context.Context, id string, cmd []string, timeout time.Duration) (*engine.ExecResult, error)
	Events(ctx context.Context, f engine.Filters, fn func(engine.Event)) error
	// Volumes and volume I/O (instance backups, guarded delete, the
	// volume collision check; docker/volumes.go).
	ListVolumes(ctx context.Context, f engine.Filters) ([]engine.Volume, error)
	InspectVolume(ctx context.Context, name string) (engine.Volume, error)
	CreateVolume(ctx context.Context, v engine.Volume) error
	RemoveVolume(ctx context.Context, name string) error
	EnsureImage(ctx context.Context, ref string) error
	// PullWithProgress downloads ref unless present (docker/pull.go).
	PullWithProgress(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error
	CreateHelper(ctx context.Context, s engine.HelperSpec) (string, error)
	RemoveContainer(ctx context.Context, id string) error
	CopyFromContainer(ctx context.Context, id, path string) (io.ReadCloser, error)
	CopyToContainer(ctx context.Context, id, path string, content io.Reader) error
	// ContainerKill signals a container (a settings reload, §13.8);
	// ContainerState is its run state and health.
	ContainerKill(ctx context.Context, id, signal string) error
	// ContainerRestart restarts a container (core's mail only, §6).
	ContainerRestart(ctx context.Context, id string, timeout time.Duration) error
	ContainerState(ctx context.Context, id string) (engine.State, error)
	// ExecStdin runs a settings hook (§13.8): argv, stdin written then
	// closed, no TTY; ExecRunning: a timed-out exec still runs.
	ExecStdin(ctx context.Context, id string, in engine.ExecInput) (*engine.ExecResult, error)
	// ExecStdinSplit runs an AI hook (§15.5, G6): stdout and stderr apart.
	ExecStdinSplit(ctx context.Context, id string, in engine.ExecInput) (*engine.ExecSplitResult, error)
	ExecRunning(ctx context.Context, execID string) (bool, error)
	// RunHelper runs the shared-folder fixer, a STARTED helper (contract
	// §6); InspectContainer inspects a container; SecurityOptions is the
	// daemon's Info (userns / rootless refusal).
	RunHelper(ctx context.Context, s engine.RunSpec, out func(tar io.Reader) error) (*engine.RunResult, error)
	InspectContainer(ctx context.Context, id string) (engine.ContainerInfo, error)
	SecurityOptions(ctx context.Context) ([]string, error)
	// DockerRootDir is the daemon's data root (no shared folder at,
	// above or under it).
	DockerRootDir(ctx context.Context) (string, error)
	// APIVersion is the daemon's highest Engine API version.
	APIVersion(ctx context.Context) (string, error)
	// ListNetworks lists the engine's networks with their subnets.
	ListNetworks(ctx context.Context) ([]engine.Network, error)
	// The usage page (contract §6 "Resource usage"): one stats sample, a
	// writable layer's size, an image's size and the host's CPUs and
	// memory.
	ContainerStats(ctx context.Context, id string) (runtime.UnitStats, error)
	ContainerSizeRw(ctx context.Context, id string) (int64, error)
	ImageSize(ctx context.Context, ref string) (int64, error)
	HostResources(ctx context.Context) (cpus int, mem int64, err error)
}

// Options configure a Backend.
// HelperImage is the volume I/O helper's image: core's pinned alpine
// (shared by the Hub and the worker agent; the agent pulls only it and
// the bundles' images).
const HelperImage = "docker.io/library/alpine:3.24.3@sha256:be2656061b536c1883c4034790e21d0a09c5aaaf51968b89368a3c0371ea2c9a"

type Options struct {
	// Kind is docker or podman (HUB_CONTAINER_RUNTIME).
	Kind runtime.Kind
	// Guard is the engine runtime guard (nil: unit tests, always
	// verified); the engine client and the compose CLI hold it too.
	Guard *engine.Guard
	// HelperImage is the volume I/O helpers' image (pinned).
	HelperImage string
	// CoreDir is core's checkout on the host (PROJECT_HOST_DIR): the
	// compose working directory of core's own containers
	// (RestartService; empty: refused).
	CoreDir string
}

// Backend serves runtime.Instances from a compose runner and an engine.
type Backend struct {
	opt     Options
	compose compose.Runner
	engine  Engine
}

var _ runtime.Instances = (*Backend)(nil)

// New returns the docker backend (eng nil: unit tests, EngineAbsent).
func New(runner compose.Runner, eng Engine, opt Options) *Backend {
	if opt.Kind == "" {
		opt.Kind = runtime.KindDocker
	}
	return &Backend{opt: opt, compose: runner, engine: eng}
}

// EngineAbsent: the backend has a compose runner and no engine (unit
// tests only; the Hub then skips everything that reads the engine).
func (b *Backend) EngineAbsent() bool { return b.engine == nil }

func (b *Backend) Kind() runtime.Kind { return b.opt.Kind }

func (b *Backend) Env() []string { return b.compose.Env() }

// Info folds the daemon's security options, data root, API version and
// networks together with the guard's state. Any read failing is the
// error (naming what failed).
func (b *Backend) Info(ctx context.Context) (runtime.Info, error) {
	i := runtime.Info{Kind: b.opt.Kind, Verified: true}
	if g := b.opt.Guard; g != nil {
		if err := g.Err(); err != nil {
			i.Verified, i.Why = false, err.Error()
		}
	}
	opts, err := b.engine.SecurityOptions(ctx)
	if err != nil {
		return i, err
	}
	i.SecurityOptions = opts
	i.SELinux = runtime.SecurityOption(opts, "selinux")
	i.Remapped = engine.RemappedIDs(opts)
	i.IDMapped = i.Remapped != ""
	root, err := b.engine.DockerRootDir(ctx)
	if err != nil {
		return i, fmt.Errorf("the data root: %w", err)
	}
	i.ForbiddenRoots = []string{root}
	if i.APIVersion, err = b.engine.APIVersion(ctx); err != nil {
		return i, fmt.Errorf("the API version: %w", err)
	}
	// The engine's own version from /version's Components (Ruling R-POD:
	// Podman's compat API always says 1.41; its own version decides).
	if vr, ok := b.engine.(engine.VersionReader); ok {
		if cs, cerr := vr.Components(ctx); cerr == nil {
			want := engine.ComponentDocker
			if b.opt.Kind == runtime.KindPodman {
				want = engine.ComponentPodman
			}
			for _, c := range cs {
				if c.Name == want {
					i.EngineVersion = c.Version
				}
			}
		}
	}
	if i.Networks, err = b.engine.ListNetworks(ctx); err != nil {
		return i, fmt.Errorf("the networks: %w", err)
	}
	// Best effort (L10): the Usage page's host line only; 0 = unknown,
	// never a failed Info.
	if cpus, mem, err := b.engine.HostResources(ctx); err == nil {
		i.CPUs, i.MemoryBytes = cpus, mem
	}
	return i, nil
}

func (b *Backend) Create(ctx context.Context, p runtime.Project) error {
	return b.compose.Create(ctx, p.Files)
}

// Up runs compose up; onPull is never called (Pull already downloaded
// every image, compose runs with --pull never).
func (b *Backend) Up(ctx context.Context, p runtime.Project, _ func(string, int64, int64, bool)) error {
	return b.compose.Up(ctx, p.Files)
}

func (b *Backend) Down(ctx context.Context, p runtime.Project) error {
	return b.compose.Down(ctx, p.Files)
}

func (b *Backend) DownByName(ctx context.Context, name string) error {
	return b.compose.DownByName(ctx, name)
}

func (b *Backend) Pull(ctx context.Context, ref string, onBytes func(done, total int64, sized bool)) error {
	return b.engine.PullWithProgress(ctx, ref, onBytes)
}

// filters is f as Engine API filters: zero = none (every container), All
// = every compose project's, Instance its project's (+ Service), Helper
// the helpers'.
func filters(f runtime.Filter) engine.Filters {
	var labels []string
	switch {
	case f.Helper:
		labels = append(labels, engine.LabelHelper)
	case f.Instance != "":
		labels = append(labels, engine.LabelProject+"="+runtime.ProjectName(f.Instance))
		if f.Service != "" {
			labels = append(labels, engine.LabelService+"="+f.Service)
		}
	case f.All:
		labels = append(labels, engine.LabelProject)
	}
	if labels == nil {
		return nil
	}
	return engine.Filters{"label": labels}
}

// unit converts a listed container.
func unit(c engine.Container) runtime.Unit {
	u := runtime.Unit{ID: c.ID, Name: c.Name(), Project: c.Project(), Service: c.Service(), Image: c.Image,
		State: c.State, Status: c.Status, Labels: c.Labels, Created: c.Created, Networks: c.Networks, NamesUnread: c.NamesUnread}
	if len(u.Project) > len(runtime.ProjectPrefix) && u.Project[:len(runtime.ProjectPrefix)] == runtime.ProjectPrefix {
		u.Instance = u.Project[len(runtime.ProjectPrefix):]
	}
	return u
}

// namesLister is the engine's alias-reading list (*docker.Client): a
// fake without it lists its Networks as they are.
type namesLister interface {
	ListContainersNames(ctx context.Context, f engine.Filters) ([]engine.Container, error)
}

func (b *Backend) List(ctx context.Context, f runtime.Filter) ([]runtime.Unit, error) {
	list := b.engine.ListContainers
	if nl, ok := b.engine.(namesLister); ok && f.Names {
		list = nl.ListContainersNames
	}
	cs, err := list(ctx, filters(f))
	if err != nil {
		return nil, err
	}
	var out []runtime.Unit
	for _, c := range cs {
		out = append(out, unit(c))
	}
	return out, nil
}

func (b *Backend) Inspect(ctx context.Context, id string) (runtime.UnitInfo, error) {
	return b.engine.InspectContainer(ctx, id)
}

func (b *Backend) Logs(ctx context.Context, id string, tail int, ts bool) ([]byte, error) {
	return b.engine.Logs(ctx, id, tail, ts)
}

// Exec runs in: with NoStdin the Engine's plain exec (no stdin, the
// container's user), else stdin attached (written, then closed).
func (b *Backend) Exec(ctx context.Context, id string, in runtime.ExecInput) (*runtime.ExecResult, error) {
	if in.NoStdin {
		if in.User != "" || in.Stdin != nil {
			return nil, errors.New("exec: NoStdin takes no user and no stdin")
		}
		return b.engine.Exec(ctx, id, in.Cmd, in.Timeout)
	}
	return b.engine.ExecStdin(ctx, id, in)
}

func (b *Backend) ExecSplit(ctx context.Context, id string, in runtime.ExecInput) (*runtime.ExecSplitResult, error) {
	return b.engine.ExecStdinSplit(ctx, id, in)
}

func (b *Backend) ExecRunning(ctx context.Context, execID string) (bool, error) {
	return b.engine.ExecRunning(ctx, execID)
}

func (b *Backend) Signal(ctx context.Context, id, sig string) error {
	return b.engine.ContainerKill(ctx, id, sig)
}

// labelOneOff marks compose's one-off containers (run, never restarted).
const labelOneOff = "com.docker.compose.oneoff"

func (b *Backend) RestartService(ctx context.Context, project, service string, timeout time.Duration) error {
	if project == "" || service == "" || project == "portcullis" {
		return fmt.Errorf("restart: %q / %q is no instance service the Hub may restart", project, service)
	}
	cs, err := b.engine.ListContainers(ctx, engine.Filters{"label": []string{engine.LabelProject + "=" + project, engine.LabelService + "=" + service}})
	if err != nil {
		return fmt.Errorf("listing containers: %w", err)
	}
	var ids []string
	for _, c := range cs {
		if c.Labels[engine.LabelProject] != project || c.Labels[engine.LabelService] != service || strings.EqualFold(c.Labels[labelOneOff], "true") {
			continue
		}
		// An exited leftover isn't the serving container (L20): only a
		// live one counts.
		if c.State == "exited" || c.State == "dead" || c.State == "created" {
			continue
		}
		ids = append(ids, c.ID)
	}
	switch len(ids) {
	case 0:
		return fmt.Errorf("%s's %s container was not found", project, service)
	case 1:
		return b.engine.ContainerRestart(ctx, ids[0], timeout)
	}
	return fmt.Errorf("%d containers are %s's %s: none was restarted", len(ids), project, service)
}

func (b *Backend) State(ctx context.Context, id string) (runtime.State, error) {
	return b.engine.ContainerState(ctx, id)
}

// Events streams container events matching f.
func (b *Backend) Events(ctx context.Context, f runtime.Filter, fn func(runtime.Event)) error {
	ef := filters(f)
	if ef == nil {
		ef = engine.Filters{}
	}
	ef["type"] = []string{"container"}
	return b.engine.Events(ctx, ef, fn)
}

func (b *Backend) ListVolumes(ctx context.Context, f runtime.Filter) ([]runtime.Volume, error) {
	return b.engine.ListVolumes(ctx, filters(f))
}

func (b *Backend) InspectVolume(ctx context.Context, name string) (runtime.Volume, error) {
	return b.engine.InspectVolume(ctx, name)
}

func (b *Backend) CreateVolume(ctx context.Context, v runtime.Volume) error {
	return b.engine.CreateVolume(ctx, v)
}

func (b *Backend) RemoveVolume(ctx context.Context, name string) error {
	return b.engine.RemoveVolume(ctx, name)
}

// createHelper creates a never-started helper container mounting volume
// at path (read-only for reads).
func (b *Backend) createHelper(ctx context.Context, instance, volume, path string, readOnly bool) (string, error) {
	hid, err := b.engine.CreateHelper(ctx, engine.HelperSpec{Image: b.opt.HelperImage, Volumes: map[string]string{volume: path}, ReadOnly: readOnly, Instance: instance})
	if err != nil {
		return "", fmt.Errorf("helper container: %w", err)
	}
	return hid, nil
}

func (b *Backend) removeHelper(ctx context.Context, instance, hid string) {
	if rerr := b.engine.RemoveContainer(context.WithoutCancel(ctx), hid); rerr != nil {
		log.Printf("instance %s: removing helper container %s: %v", instance, hid, rerr)
	}
}

// helperReader is an archive read from a helper; Close removes the
// helper.
type helperReader struct {
	io.ReadCloser
	done func()
}

func (r *helperReader) Close() error {
	err := r.ReadCloser.Close()
	r.done()
	return err
}

// VolumeOut streams volume through a read-only helper (the engine's
// archive of path, in the engine's own form: archive.Normalize reads
// every form); closing the stream removes the helper.
func (b *Backend) VolumeOut(ctx context.Context, instance, volume, path string) (io.ReadCloser, error) {
	hid, err := b.createHelper(ctx, instance, volume, path, true)
	if err != nil {
		return nil, err
	}
	rc, err := b.engine.CopyFromContainer(ctx, hid, path)
	if err != nil {
		b.removeHelper(ctx, instance, hid)
		return nil, err
	}
	return &helperReader{ReadCloser: rc, done: func() { b.removeHelper(ctx, instance, hid) }}, nil
}

// VolumeIn extracts r (canonical "<base of path>/…" entries) into volume
// through a writable helper. Docker extracts at "/" (only an upload to "/"
// applies the volume root's own owner and mode); Podman resolves an
// extract target to a volume only inside its mount, so there the entries
// go relative to the mount, extracted at it (archive.Relative).
func (b *Backend) VolumeIn(ctx context.Context, instance, volume, path string, r io.Reader) error {
	hid, err := b.createHelper(ctx, instance, volume, path, false)
	if err != nil {
		return err
	}
	defer b.removeHelper(ctx, instance, hid)
	if b.opt.Kind == runtime.KindPodman {
		pr, pw := io.Pipe()
		defer pr.Close()
		go func() { pw.CloseWithError(archive.Relative(r, pw, path)) }()
		if err := b.engine.CopyToContainer(ctx, hid, path, pr); err != nil {
			return fmt.Errorf("restoring volume %s: %w", volume, err)
		}
		return nil
	}
	if err := b.engine.CopyToContainer(ctx, hid, "/", r); err != nil {
		return fmt.Errorf("restoring volume %s: %w", volume, err)
	}
	return nil
}

func (b *Backend) RemoveHelper(ctx context.Context, id string) error {
	return b.engine.RemoveContainer(ctx, id)
}

func (b *Backend) RunFixer(ctx context.Context, s runtime.FixerSpec, out func(tar io.Reader) error) (*runtime.RunResult, error) {
	return b.engine.RunHelper(ctx, s, out)
}

func (b *Backend) Stats(ctx context.Context, id string) (runtime.UnitStats, error) {
	return b.engine.ContainerStats(ctx, id)
}

func (b *Backend) LayerSize(ctx context.Context, id string) (int64, error) {
	return b.engine.ContainerSizeRw(ctx, id)
}

func (b *Backend) ImageSize(ctx context.Context, ref string) (int64, error) {
	return b.engine.ImageSize(ctx, ref)
}

// EngineImages is runtime.ImageLister (*docker.Client has it; a test
// engine without it answers not measured).
func (b *Backend) EngineImages(ctx context.Context) ([]runtime.EngineImage, error) {
	if l, ok := b.engine.(runtime.ImageLister); ok {
		return l.EngineImages(ctx)
	}
	return nil, &runtime.NotMeasuredError{Why: "the engine can't list its images"}
}

func (b *Backend) EnsureImage(ctx context.Context, ref string) error {
	return b.engine.EnsureImage(ctx, ref)
}

// jobEngine is the engine part upgrade jobs need (contract §6 "Upgrade
// jobs"): *docker.Client has it; a test engine without it answers
// ErrUnsupported.
type jobEngine interface {
	RunJob(ctx context.Context, s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error)
	ReadVolumeFiles(ctx context.Context, id, root string, paths []string, max int64) (map[string]runtime.VolumeFile, error)
}

// VolumeRead reads files of volume through a read-only, never-started
// helper mounting it at /data.
func (b *Backend) VolumeRead(ctx context.Context, instance, volume string, paths []string, max int64) (map[string]runtime.VolumeFile, error) {
	je, ok := b.engine.(jobEngine)
	if !ok {
		return nil, runtime.ErrUnsupported
	}
	hid, err := b.createHelper(ctx, instance, volume, "/data", true)
	if err != nil {
		return nil, err
	}
	defer b.removeHelper(ctx, instance, hid)
	return je.ReadVolumeFiles(ctx, hid, "/data", paths, max)
}

// RunJob runs an upgrade job (runtime.JobSpec).
func (b *Backend) RunJob(ctx context.Context, s runtime.JobSpec, onLine func(string)) (*runtime.JobResult, error) {
	je, ok := b.engine.(jobEngine)
	if !ok {
		return nil, runtime.ErrUnsupported
	}
	return je.RunJob(ctx, s, onLine)
}
