package docker

import (
	"archive/tar"
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"regexp"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/runtime"

	"github.com/moby/moby/api/pkg/stdcopy"
	"github.com/moby/moby/api/types/container"
	"github.com/moby/moby/api/types/mount"
	"github.com/moby/moby/client"
)

// JobSpec is runtime.JobSpec; JobResult runtime.JobResult.
type (
	JobSpec   = runtime.JobSpec
	JobResult = runtime.JobResult
)

// jobUserRe: a numeric uid:gid whose uid is never 0.
var jobUserRe = regexp.MustCompile(`^[1-9][0-9]{0,9}:[0-9]{1,10}$`)

// CheckJobSpec refuses a job the contract doesn't allow (§6 "Upgrade
// jobs"): an image not pinned by digest, root, no limits, a volume or
// tmpfs path that isn't absolute and clean.
func CheckJobSpec(s JobSpec) error {
	switch {
	case !DigestRef(s.Image):
		return fmt.Errorf("job image %q is not pinned by digest", s.Image)
	case !jobUserRe.MatchString(s.User):
		return fmt.Errorf("job user %q must be a numeric non-root uid:gid", s.User)
	case s.Label == "":
		return errors.New("job needs a label")
	case s.Pids <= 0 || s.Memory <= 0 || s.Timeout <= 0:
		return errors.New("job needs pids, memory and timeout limits")
	case s.Volume.Name == "" || len(s.Volume.Name) > 255 || slices.ContainsFunc([]byte(s.Volume.Name), func(b byte) bool { return b == '/' || b < 0x21 }):
		return fmt.Errorf("job volume %q is not a volume name", s.Volume.Name)
	case !cleanAbsPath(s.Volume.Target) || s.Volume.Target == "/":
		return fmt.Errorf("job volume target %q is not an absolute, clean path", s.Volume.Target)
	}
	if len(s.Entrypoint) > 0 && !cleanAbsPath(s.Entrypoint[0]) {
		return errors.New("job entrypoint must start with an absolute path")
	}
	for t, size := range s.Tmpfs {
		if !cleanAbsPath(t) || t == "/" || t == s.Volume.Target || size <= 0 {
			return fmt.Errorf("job tmpfs %q: want an absolute, clean, distinct path and a size", t)
		}
	}
	return nil
}

// RunJob runs an upgrade job (see runtime.JobSpec): create → start →
// follow its output (onLine per line) → wait (Timeout or ctx done: SIGKILL
// and an error) → remove, always. A non-zero exit is not an error.
func (c *Client) RunJob(ctx context.Context, s JobSpec, onLine func(string)) (*JobResult, error) {
	if err := CheckJobSpec(s); err != nil {
		return nil, err
	}
	tmpfs := map[string]string{}
	for t, size := range s.Tmpfs {
		// 1777: the job's non-root user writes there (sockets, logs).
		tmpfs[t] = "rw,nosuid,nodev,noexec,mode=1777,size=" + strconv.FormatInt(size, 10)
	}
	pids := s.Pids
	cctx, cancel := context.WithTimeout(ctx, requestTimeout)
	created, err := c.api.ContainerCreate(cctx, client.ContainerCreateOptions{
		Config: &container.Config{
			Image:           s.Image,
			Entrypoint:      slices.Clone(s.Entrypoint),
			Cmd:             slices.Clone(s.Cmd),
			User:            s.User,
			Env:             slices.Clone(s.Env),
			Healthcheck:     &container.HealthConfig{Test: []string{"NONE"}},
			NetworkDisabled: true,
			Labels:          map[string]string{LabelHelper: s.Label},
		},
		HostConfig: &container.HostConfig{
			NetworkMode:    "none",
			IpcMode:        container.IPCModePrivate,
			CgroupnsMode:   container.CgroupnsModePrivate,
			ReadonlyRootfs: true,
			CapDrop:        []string{"ALL"},
			SecurityOpt:    []string{"no-new-privileges:true"},
			Mounts: []mount.Mount{{Type: mount.TypeVolume, Source: s.Volume.Name, Target: s.Volume.Target,
				VolumeOptions: &mount.VolumeOptions{NoCopy: true}}},
			Tmpfs:     tmpfs,
			LogConfig: container.LogConfig{Type: "json-file", Config: map[string]string{"max-size": "4m", "max-file": "1"}},
			Resources: container.Resources{PidsLimit: &pids, Memory: s.Memory, MemorySwap: s.Memory},
		},
	})
	cancel()
	if err != nil {
		return nil, fmt.Errorf("create job: %w", err)
	}
	id := created.ID
	defer func() {
		rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), requestTimeout)
		defer cancel()
		if _, err := c.api.ContainerRemove(rctx, id, client.ContainerRemoveOptions{Force: true, RemoveVolumes: true}); err != nil && !IsNotFound(err) {
			log.Printf("docker: removing job %s (%s): %v", shortID(id), s.Label, err)
		}
	}()
	sctx, cancel := context.WithTimeout(ctx, requestTimeout)
	_, err = c.api.ContainerStart(sctx, id, client.ContainerStartOptions{})
	cancel()
	if err != nil {
		return nil, fmt.Errorf("start job: %w", err)
	}
	out := &tailBuffer{max: MaxRunStdout}
	var mu sync.Mutex
	lw := &lineWriter{fn: func(l string) {
		mu.Lock()
		out.Write([]byte(l + "\n"))
		mu.Unlock()
		if onLine != nil {
			onLine(l)
		}
	}}
	lctx, lcancel := context.WithCancel(context.WithoutCancel(ctx))
	followed := make(chan struct{})
	go func() {
		defer close(followed)
		rc, err := c.api.ContainerLogs(lctx, id, client.ContainerLogsOptions{ShowStdout: true, ShowStderr: true, Follow: true})
		if err != nil {
			return
		}
		defer rc.Close()
		_, _ = stdcopy.StdCopy(lw, lw, rc)
		lw.flush()
	}()
	code, werr := c.waitHelper(ctx, id, s.Timeout)
	// The follow ends with the container; bounded anyway.
	select {
	case <-followed:
	case <-time.After(requestTimeout):
		lcancel()
		<-followed
	}
	lcancel()
	mu.Lock()
	res := &JobResult{ExitCode: code, Output: append([]byte(nil), out.bytes()...), Clipped: out.clipped}
	mu.Unlock()
	if werr != nil {
		return res, werr
	}
	return res, nil
}

// lineWriter calls fn for every complete line written (a partial last
// line on flush); lines are cut at 4 KiB.
type lineWriter struct {
	mu  sync.Mutex
	buf bytes.Buffer
	fn  func(string)
}

func (w *lineWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.buf.Write(p)
	for {
		b := w.buf.Bytes()
		i := bytes.IndexByte(b, '\n')
		if i < 0 {
			if w.buf.Len() > 4096 {
				w.fn(string(b[:4096]))
				w.buf.Next(4096)
				continue
			}
			return len(p), nil
		}
		l := string(b[:min(i, 4096)])
		w.buf.Next(i + 1)
		w.fn(l)
	}
}

func (w *lineWriter) flush() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.buf.Len() > 0 {
		w.fn(w.buf.String())
		w.buf.Reset()
	}
}

// ReadVolumeFiles reads paths (relative to the volume root) out of a
// never-started helper container id that mounts the volume at root; a
// missing path is left out. Each file must be a regular file of at most
// max bytes.
func (c *Client) ReadVolumeFiles(ctx context.Context, id, root string, paths []string, max int64) (map[string]runtime.VolumeFile, error) {
	out := map[string]runtime.VolumeFile{}
	for _, p := range paths {
		if p == "" || !cleanAbsPath("/"+p) {
			return nil, fmt.Errorf("volume path %q is not clean", p)
		}
		rc, err := c.CopyFromContainer(ctx, id, root+"/"+p)
		if err != nil {
			if IsNotFound(err) {
				continue
			}
			return nil, err
		}
		f, err := firstRegular(rc, max)
		rc.Close()
		if err != nil {
			return nil, fmt.Errorf("%s: %w", p, err)
		}
		out[p] = f
	}
	return out, nil
}

func firstRegular(r io.Reader, max int64) (runtime.VolumeFile, error) {
	tr := tar.NewReader(bufio.NewReader(r))
	hdr, err := tr.Next()
	if err != nil {
		return runtime.VolumeFile{}, err
	}
	if !hdr.FileInfo().Mode().IsRegular() {
		return runtime.VolumeFile{}, errors.New("not a regular file")
	}
	if hdr.Size > max {
		return runtime.VolumeFile{}, fmt.Errorf("larger than %d bytes", max)
	}
	b, err := io.ReadAll(io.LimitReader(tr, max+1))
	if err != nil {
		return runtime.VolumeFile{}, err
	}
	return runtime.VolumeFile{Data: b, UID: hdr.Uid, GID: hdr.Gid, Mode: hdr.Mode}, nil
}
