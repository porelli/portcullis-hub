// Package host is portcullis-nodeagent, the fixed-function root host
// service on every cluster node (contract §20.3, §20.4, §20.11): the join,
// the mesh pcmesh (kernel WireGuard through wgctrl), the RTT echo, the host
// checks, the public ingress probes, the k3s token steps, the etcd member
// removal and the k3s uninstall. It is its own binary
// (cmd/portcullis-nodeagent): the Hub never imports it.
//
// Secrets: the node-cluster key and the pcmesh private key are generated
// here and never leave the node; they and the k3s tokens never reach a log
// line, an error, an answer, argv or the environment.
package host

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// Cmd is one fixed program run: a name, its arguments (never a secret),
// extra environment (never a secret) and stdin.
type Cmd struct {
	Name  string
	Args  []string
	Env   []string
	Stdin []byte
	// Out receives the output when set (else it is returned, ≤ 64 KiB).
	Out io.Writer
}

// Runner runs programs without a shell.
type Runner interface {
	Run(ctx context.Context, c Cmd) ([]byte, error)
}

// ExecRunner is the real Runner: os/exec, a fixed PATH.
type ExecRunner struct{}

const fixedPath = "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

func (ExecRunner) Run(ctx context.Context, c Cmd) ([]byte, error) {
	cmd := exec.CommandContext(ctx, c.Name, c.Args...)
	cmd.Env = append([]string{fixedPath, "LC_ALL=C"}, c.Env...)
	if c.Stdin != nil {
		cmd.Stdin = bytes.NewReader(c.Stdin)
	}
	var buf limitedBuffer
	buf.max = 64 << 10
	if c.Out != nil {
		cmd.Stdout, cmd.Stderr = c.Out, c.Out
	} else {
		cmd.Stdout, cmd.Stderr = &buf, &buf
	}
	// ctx ending kills the program with SIGKILL (os/exec's default, pinned
	// here belt and braces for R64: the client runs no code of its own on
	// the way out). systemd-run itself never stops its unit: src/run/run.c
	// has no StopUnit / KillUnit on any path and installs signal handlers
	// only in PTY mode, so a hostcare unit lives on in PID 1 when its
	// `systemd-run --wait` client is killed. WaitDelay: with --pipe the
	// unit holds the write ends of our output pipes, so a killed client
	// doesn't close them; their read ends are closed 5 s after the kill.
	cmd.Cancel = func() error { return cmd.Process.Kill() }
	cmd.WaitDelay = 5 * time.Second
	// Start apart from Wait: a Start failure (no such program, or ctx had
	// ended, R64) is a *StartError — the program never ran — while
	// anything after it (a kill included) is not.
	if err := cmd.Start(); err != nil {
		cause := errors.Unwrap(err)
		if cause == nil {
			cause = err
		}
		return nil, &StartError{Name: filepath.Base(c.Name), Err: cause}
	}
	err := cmd.Wait()
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return buf.Bytes(), &ExitError{Name: filepath.Base(c.Name), Code: ee.ExitCode()}
		}
		return buf.Bytes(), fmt.Errorf("%s: %v", filepath.Base(c.Name), errors.Unwrap(err))
	}
	return buf.Bytes(), nil
}

// StartError is a program that never started (Start failed: not found,
// not executable, or its ctx had ended first).
type StartError struct {
	Name string
	Err  error
}

func (e *StartError) Error() string { return fmt.Sprintf("%s: %v", e.Name, e.Err) }
func (e *StartError) Unwrap() error { return e.Err }

// ExitError is a program that ran and exited non-zero (its code: hostcare's
// exit codes mean something, contract §21.14).
type ExitError struct {
	Name string
	Code int
}

func (e *ExitError) Error() string { return fmt.Sprintf("%s exited %d", e.Name, e.Code) }

// exitCode is err's exit code: 0 for nil, the code of an ExitError, and 1
// for a program that couldn't be run at all.
func exitCode(err error) int {
	var ee *ExitError
	switch {
	case err == nil:
		return 0
	case errors.As(err, &ee) && ee.Code > 0:
		return ee.Code
	}
	return 1
}

type limitedBuffer struct {
	bytes.Buffer
	max int
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if room := b.max - b.Len(); room > 0 {
		if len(p) > room {
			b.Buffer.Write(p[:room])
		} else {
			b.Buffer.Write(p)
		}
	}
	return len(p), nil
}

// fsys is the host's file system under a root (tests: a temp dir).
type fsys struct{ root string }

func (f fsys) p(path string) string {
	if f.root == "" {
		return path
	}
	return filepath.Join(f.root, path)
}

func (f fsys) read(path string) ([]byte, error) { return os.ReadFile(f.p(path)) }

func (f fsys) readTrim(path string) string {
	b, err := f.read(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(b))
}

func (f fsys) exists(path string) bool {
	_, err := os.Stat(f.p(path))
	return err == nil
}

// write writes data atomically (a temp file in the same directory, then a
// rename) with mode, creating the parent directories with dirMode.
func (f fsys) write(path string, data []byte, mode, dirMode os.FileMode) error {
	full := f.p(path)
	dir := filepath.Dir(full)
	if err := os.MkdirAll(dir, dirMode); err != nil {
		return fmt.Errorf("creating %s: %w", filepath.Dir(path), unwrapPath(err))
	}
	tmp, err := os.CreateTemp(dir, "."+filepath.Base(full)+".tmp*")
	if err != nil {
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	name := tmp.Name()
	ok := false
	defer func() {
		if !ok {
			os.Remove(name)
		}
	}()
	if err := tmp.Chmod(mode); err != nil {
		tmp.Close()
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	if err := os.Rename(name, full); err != nil {
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	ok = true
	// The rename itself durable (a token or node.pem never falls back to
	// the old one on power loss).
	if d, err := os.Open(dir); err == nil {
		serr := d.Sync()
		d.Close()
		if serr != nil {
			return fmt.Errorf("writing %s: syncing its directory: %w", path, serr)
		}
	}
	return nil
}

// writeInPlace writes an existing file in place (a sysctl under /proc).
func (f fsys) writeInPlace(path string, data []byte) error {
	fh, err := os.OpenFile(f.p(path), os.O_WRONLY|os.O_TRUNC, 0)
	if err != nil {
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	_, err = fh.Write(data)
	if cerr := fh.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	return nil
}

// magicClose opens a watchdog device, writes the magic close character and
// closes it: the kernel stops a watchdog that allows it (nowayout 0).
func (f fsys) magicClose(path string) error {
	fh, err := os.OpenFile(f.p(path), os.O_WRONLY, 0)
	if err != nil {
		return fmt.Errorf("opening %s: %w", path, unwrapPath(err))
	}
	_, err = fh.Write([]byte("V"))
	if cerr := fh.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return fmt.Errorf("writing %s: %w", path, unwrapPath(err))
	}
	return nil
}

func (f fsys) remove(path string) error {
	err := os.Remove(f.p(path))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("removing %s: %w", path, unwrapPath(err))
	}
	return nil
}

func (f fsys) removeAll(path string) error {
	if err := os.RemoveAll(f.p(path)); err != nil {
		return fmt.Errorf("removing %s: %w", path, unwrapPath(err))
	}
	return nil
}

// unwrapPath drops the *PathError's path (the root prefix in tests; the
// caller names the host path).
func unwrapPath(err error) error {
	var pe *os.PathError
	if errors.As(err, &pe) {
		return pe.Err
	}
	return err
}
