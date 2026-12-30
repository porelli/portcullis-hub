package agent

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/unix"

	"github.com/portcullis/hub/internal/agentapi"
	"github.com/portcullis/hub/internal/hostcare"
)

// Host care on a worker (contract §17.4 NEW (host care), §21.1): the agent
// is the carrier between the primary's Hub and the root hostcare binary. It
// writes three documents into <data>/hostcare/ and reads one back. It never
// runs anything for host care and never creates the directory (U3): only
// `./portcullis host enable` on the worker makes it, so a missing one means
// host care is off there.
//
// The directory is opened with O_NOFOLLOW|O_DIRECTORY and every file is
// read or written relative to that descriptor (openat semantics, as
// hostcare does it, §21.1): a symlinked or non-directory hostcare, and a
// symlink in a file's place, are refused, never followed.

const (
	hostCareOffMsg        = "host care is off on this server"
	hostCareUnreadableMsg = "host care's status is unreadable"
	hostCareStatusFile    = "status.json"
)

// errHostCareOff: <data>/hostcare is missing (off), or is not a real
// directory (a symlink, a file: treated as off, fail closed).
var errHostCareOff = errors.New(hostCareOffMsg)

// errHostCareMissing: hostcare/ is missing, so there is no status.
var errHostCareMissing = errors.New("host care is off: no status")

func (a *API) hostCareDir() string { return filepath.Join(a.cfg.DataDir, "hostcare") }

func (a *API) now() time.Time {
	if a.cfg.Now != nil {
		return a.cfg.Now()
	}
	return time.Now()
}

// openHostCareDir opens dir without following a symlink at its last
// component. A missing dir is errHostCareMissing; a symlink or a
// non-directory is errHostCareOff wrapping the cause.
func openHostCareDir(dir string) (int, error) {
	fd, err := unix.Open(dir, unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	switch {
	case err == nil:
		return fd, nil
	case errors.Is(err, unix.ENOENT):
		return -1, errHostCareMissing
	case errors.Is(err, unix.ELOOP), errors.Is(err, unix.ENOTDIR):
		return -1, fmt.Errorf("%w: hostcare is not a plain directory", errHostCareOff)
	}
	return -1, err
}

// hostCareDocError is the body of a refused §21 document (§21.1 "Refusing
// a document over the API"): the text and the reader id.
func hostCareDocError(w http.ResponseWriter, code int, doc, id string) {
	b, _ := json.Marshal(struct {
		Error string `json:"error"`
		Kind  string `json:"kind"`
	}{"the " + doc + " document is invalid: " + id, id})
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	w.Write(b)
}

// hostCarePut is a PUT of one §21 document: decoded strictly within its
// cap (413 too_large over it; 400 with the reader id when invalid), the
// clock checks at the agent's own clock, then the typed value re-encoded
// and written as <dir>/<file>, 0640 in the appfiles group (10001), 204.
func (a *API) hostCarePut(doc, file string, max int, reencode func(b []byte, now time.Time) ([]byte, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		fd, err := openHostCareDir(a.hostCareDir())
		if errors.Is(err, errHostCareMissing) || errors.Is(err, errHostCareOff) {
			writeError(w, http.StatusConflict, hostCareOffMsg)
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, "host care's directory can't be opened")
			return
		}
		defer unix.Close(fd)
		b, err := agentapi.ReadCapped(r.Body, int64(max))
		if errors.Is(err, agentapi.ErrTooLarge) {
			hostCareDocError(w, http.StatusRequestEntityTooLarge, doc, "too_large")
			return
		}
		if err != nil {
			writeError(w, http.StatusBadRequest, "the body can't be read")
			return
		}
		out, err := reencode(b, a.now())
		var de *hostcare.DocError
		if errors.As(err, &de) {
			hostCareDocError(w, http.StatusBadRequest, doc, de.ID)
			return
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, "the "+doc+" document can't be encoded")
			return
		}
		if err := writeAtDir(fd, file, out, 0o640, a.appfilesGID()); err != nil {
			writeError(w, http.StatusInternalServerError, clipMsg("host care's "+file+": "+err.Error()))
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func (a *API) hostCareSettings() http.HandlerFunc {
	return a.hostCarePut("settings", "settings.json", hostcare.MaxSettings, func(b []byte, _ time.Time) ([]byte, error) {
		s, err := hostcare.DecodeSettings(b)
		if err != nil {
			return nil, err
		}
		return hostcare.EncodeSettings(s)
	})
}

func (a *API) hostCareRequest() http.HandlerFunc {
	return a.hostCarePut("request", "request.json", hostcare.MaxRequest, func(b []byte, now time.Time) ([]byte, error) {
		q, err := hostcare.DecodeRequest(b, now)
		if err != nil {
			return nil, err
		}
		return hostcare.EncodeRequest(q)
	})
}

func (a *API) hostCareRunningOps() http.HandlerFunc {
	return a.hostCarePut("running-ops", "running-ops.json", hostcare.MaxRunningOps, func(b []byte, now time.Time) ([]byte, error) {
		o, err := hostcare.DecodeRunningOps(b, now)
		if err != nil {
			return nil, err
		}
		return hostcare.EncodeRunningOps(o)
	})
}

// hostCareStatus is GET /v1/hostcare/status: 200 with the status bytes as
// hostcare wrote them, 204 while there is none (off, or not written yet),
// 502 when it can't be read or is invalid.
func (a *API) hostCareStatus(w http.ResponseWriter, r *http.Request) {
	b, _, err := readHostCareStatus(a.hostCareDir())
	switch {
	case errors.Is(err, errHostCareMissing):
		w.WriteHeader(http.StatusNoContent)
	case err != nil:
		writeError(w, http.StatusBadGateway, hostCareUnreadableMsg)
	default:
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Write(b)
	}
}

// readHostCareStatus reads <dir>/status.json: O_NOFOLLOW relative to the
// O_NOFOLLOW directory descriptor, a regular file only (O_NONBLOCK keeps a
// FIFO from blocking before it is refused), at most MaxStatus bytes (one
// more is refused, never truncated), decoded strictly. errHostCareMissing
// when the directory or the file is missing; any other error is an
// unreadable status.
func readHostCareStatus(dir string) ([]byte, *hostcare.Status, error) {
	fd, err := openHostCareDir(dir)
	if err != nil {
		return nil, nil, err
	}
	defer unix.Close(fd)
	ffd, err := unix.Openat(fd, hostCareStatusFile, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if errors.Is(err, unix.ENOENT) {
		return nil, nil, errHostCareMissing
	}
	if err != nil {
		return nil, nil, err
	}
	f := os.NewFile(uintptr(ffd), hostCareStatusFile)
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return nil, nil, err
	}
	if !fi.Mode().IsRegular() {
		return nil, nil, ErrNotPlain
	}
	b, err := io.ReadAll(io.LimitReader(f, hostcare.MaxStatus+1))
	if err != nil {
		return nil, nil, err
	}
	if len(b) > hostcare.MaxStatus {
		return nil, nil, agentapi.ErrTooLarge
	}
	s, err := hostcare.DecodeStatus(b)
	if err != nil {
		return nil, nil, err
	}
	return b, &s, nil
}

// writeAtDir writes name in the directory dirfd atomically: a temporary
// file made with O_CREAT|O_EXCL|O_NOFOLLOW, its group (gid ≥ 0) and mode
// set before the rename, fsynced, renamed over name, then the directory
// fsynced. An existing name that is not a regular file (a symlink
// included) is refused, checked again just before the rename.
func writeAtDir(dirfd int, name string, data []byte, mode os.FileMode, gid int) error {
	plain := func() error {
		var st unix.Stat_t
		err := unix.Fstatat(dirfd, name, &st, unix.AT_SYMLINK_NOFOLLOW)
		if errors.Is(err, unix.ENOENT) {
			return nil
		}
		if err != nil {
			return err
		}
		if st.Mode&unix.S_IFMT != unix.S_IFREG {
			return fmt.Errorf("%s: %w", name, ErrNotPlain)
		}
		return nil
	}
	if err := plain(); err != nil {
		return err
	}
	tmp := ".tmp-" + randomID()
	tfd, err := unix.Openat(dirfd, tmp, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0o600)
	if err != nil {
		return err
	}
	f := os.NewFile(uintptr(tfd), tmp)
	_, err = f.Write(data)
	if err == nil && gid >= 0 {
		err = f.Chown(-1, gid)
	}
	if err == nil {
		err = f.Chmod(mode)
	}
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = plain()
	}
	if err == nil {
		err = unix.Renameat(dirfd, tmp, dirfd, name)
	}
	if err != nil {
		unix.Unlinkat(dirfd, tmp, 0)
		return err
	}
	return unix.Fsync(dirfd)
}
