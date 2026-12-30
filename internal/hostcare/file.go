package hostcare

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/unix"

	"github.com/portcullis/hub/internal/fsutil"
)

// ErrOff refuses a write while the primary's input directory is not there:
// host care is off (§21.1).
var ErrOff = errors.New("host care is off on primary")

// The input files the Hub writes into <in> (§21.1).
const (
	settingsFile   = "settings.json"
	requestFile    = "request.json"
	runningOpsFile = "running-ops.json"
)

var (
	errNotRegular   = errors.New("not_regular")
	errNotDirectory = errors.New("not_directory")
	errWrongServer  = errors.New("wrong_server")
)

// FileSource is the primary's Source: the status hostcare writes, and the
// three documents the Hub writes into <in>.
type FileSource struct {
	dir        string
	statusFile string
	gid        int
	now        func() time.Time
	// carrier and server, when set, are who must have written the status.
	carrier, server string
}

var _ Source = (*FileSource)(nil)

// FileOption tunes a FileSource.
type FileOption func(*FileSource)

// ExpectWriter makes a status from any other carrier or server unreadable
// (wrong_server): a status file read for one server is that server's only.
func ExpectWriter(carrier, server string) FileOption {
	return func(f *FileSource) { f.carrier, f.server = carrier, server }
}

// NewFileSource reads statusFile and writes into dir, with group gid. It
// never creates dir: core mounts it only while host care is on.
func NewFileSource(dir, statusFile string, gid int, now func() time.Time, opts ...FileOption) *FileSource {
	f := &FileSource{dir: dir, statusFile: statusFile, gid: gid, now: now}
	for _, o := range opts {
		o(f)
	}
	return f
}

// Status reads the status file. A missing one is Off; any other failure is
// Unreadable with its class in Err, never an error. A written_at older than
// StaleAfter, or more than 5 min ahead of the Hub's clock, is Stale.
func (f *FileSource) Status(context.Context) (View, error) {
	now := f.now().UTC().Truncate(time.Second)
	v := View{Server: "primary", State: Off, ReadAt: now, Windows: []WindowEntry{}}
	s, err := f.readStatus()
	switch {
	case errors.Is(err, fs.ErrNotExist):
	case err != nil:
		v.State, v.Err = Unreadable, class(err)
	default:
		v.State, v.Status = freshness(s, now), &s
	}
	v.PendingSettings, v.PendingRequest = f.pending(v.Status, now)
	return v, nil
}

// freshness is a readable status's State: Stale when its written_at is
// older than StaleAfter or more than 5 min ahead of now, else On.
func freshness(s Status, now time.Time) State {
	if now.Sub(s.WrittenAt) > StaleAfter || s.WrittenAt.Sub(now) > futureSkew {
		return Stale
	}
	return On
}

func (f *FileSource) readStatus() (Status, error) {
	if f.statusFile == "" {
		return Status{}, fs.ErrNotExist
	}
	dir := filepath.Dir(f.statusFile)
	// As on the write side, a symlinked directory is refused.
	fi, err := os.Lstat(dir)
	if err != nil {
		return Status{}, err
	}
	if !fi.IsDir() {
		return Status{}, errNotDirectory
	}
	b, err := readCapped(dir, filepath.Base(f.statusFile), MaxStatus)
	if err != nil {
		return Status{}, err
	}
	s, err := DecodeStatus(b) // too_large over the cap
	if err == nil && f.carrier != "" && (s.Carrier != f.carrier || s.Server != f.server) {
		return Status{}, errWrongServer
	}
	return s, err
}

// readCapped reads at most max+1 bytes of the regular file name inside dir.
// The root refuses a symlink out of dir; O_NONBLOCK keeps a FIFO from
// blocking the open before it is refused.
func readCapped(dir, name string, max int) ([]byte, error) {
	root, err := fsutil.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	file, err := root.OpenFile(name, os.O_RDONLY|unix.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	fi, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !fi.Mode().IsRegular() {
		return nil, errNotRegular
	}
	return io.ReadAll(io.LimitReader(file, int64(max)+1))
}

// class is an error's kind without its path.
func class(err error) string {
	var de *DocError
	var pe *fs.PathError
	switch {
	case errors.As(err, &de):
		return de.ID
	case errors.As(err, &pe):
		return pe.Err.Error()
	}
	return err.Error()
}

// pending reads the Hub's own documents back from <in>: settings whose seq
// the status has neither reached nor refused, and a request whose id isn't
// the status's, that can still run and that no host care reboot since its
// at has dealt with (the status's request may already name a later one). A
// document that can't be read is not shown.
func (f *FileSource) pending(status *Status, now time.Time) (*Settings, *Request) {
	if !f.mounted() {
		return nil, nil
	}
	var ps *Settings
	if b, err := readCapped(f.dir, settingsFile, MaxSettings); err == nil {
		if s, err := DecodeSettings(b); err == nil {
			ps = &s
		}
	}
	var pr *Request
	if b, err := readCapped(f.dir, requestFile, MaxRequest); err == nil {
		if r, err := DecodeRequest(b, now); err == nil {
			pr = &r
		}
	}
	return pendingOf(status, ps, pr, now)
}

// pendingOf keeps the writer's last settings s while the status has
// neither applied nor refused its seq, and its last request r while it can
// still run and the status doesn't show it taken (nil: none).
func pendingOf(status *Status, s *Settings, r *Request, now time.Time) (*Settings, *Request) {
	if s != nil && status != nil && status.Settings.dealtWith(s.Seq) {
		s = nil
	}
	if r != nil && (expired(*r, now) || status.tookRequest(*r)) {
		r = nil
	}
	return s, r
}

// tookRequest says whether the status shows r taken: its request is r, or
// host care rebooted at or after r's at. A nil status took nothing.
func (s *Status) tookRequest(r Request) bool {
	if s == nil {
		return false
	}
	if s.Reboot.Request != nil && s.Reboot.Request.ID == r.ID {
		return true
	}
	last := s.Reboot.Last
	return last != nil && last.By == "hostcare" && !last.At.Before(r.At)
}

// dealtWith says whether the host applied or refused settings seq.
func (s StatusSettings) dealtWith(seq uint64) bool {
	return (s.Seq != nil && *s.Seq >= seq) ||
		(s.Refused != nil && s.Refused.Seq != nil && *s.Refused.Seq >= seq)
}

// How long after its at a request can still run (§21.4): reboot_now 6 h;
// reboot_window until the end of the first window after at, which is at
// most 7 days away and 6 h long, so 8 days bounds it.
const (
	rebootNowValid    = 6 * time.Hour
	rebootWindowValid = 8 * 24 * time.Hour
)

func expired(r Request, now time.Time) bool {
	valid := rebootWindowValid
	if r.Kind == "reboot_now" {
		valid = rebootNowValid
	}
	return now.After(r.At.Add(valid))
}

// SettingsSeq reads settings.json back. A document that doesn't decode is 0
// (the next save replaces it); one that can't be read is an error.
func (f *FileSource) SettingsSeq(context.Context) (uint64, error) {
	if !f.mounted() {
		return 0, nil
	}
	b, err := readCapped(f.dir, settingsFile, MaxSettings)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return 0, nil
	case err != nil:
		return 0, err
	}
	s, err := DecodeSettings(b)
	if err != nil {
		return 0, nil
	}
	return s.Seq, nil
}

// mounted says whether <in> is a real directory (not a symlink).
func (f *FileSource) mounted() bool {
	fi, err := os.Lstat(f.dir)
	return err == nil && fi.IsDir()
}

// WriteSettings writes settings.json.
func (f *FileSource) WriteSettings(_ context.Context, s Settings) error {
	b, err := EncodeSettings(s)
	if err != nil {
		return err
	}
	return f.write(settingsFile, b)
}

// WriteRequest writes request.json.
func (f *FileSource) WriteRequest(_ context.Context, r Request) error {
	b, err := EncodeRequest(r)
	if err != nil {
		return err
	}
	return f.write(requestFile, b)
}

// PushRunningOps writes running-ops.json.
func (f *FileSource) PushRunningOps(_ context.Context, o RunningOps) error {
	b, err := EncodeRunningOps(o)
	if err != nil {
		return err
	}
	return f.write(runningOpsFile, b)
}

// write puts an input file in <in>, 0640 and group gid. It creates no
// directory: without <in> it is ErrOff, also when <in> goes away mid-write.
func (f *FileSource) write(name string, b []byte) error {
	if !f.mounted() {
		return ErrOff
	}
	err := fsutil.WriteFileAtomicGroup(filepath.Join(f.dir, name), b, 0o640, f.gid)
	if err != nil && !f.mounted() {
		return ErrOff
	}
	return err
}
