package hostcare

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

var fileNow = time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)

// fileFixture is a FileSource over <tmp>/hub (made) and <tmp>/host (made).
func fileFixture(t *testing.T) (*FileSource, string, string) {
	t.Helper()
	root := t.TempDir()
	in, out := filepath.Join(root, "hub"), filepath.Join(root, "host")
	for _, d := range []string{in, out} {
		if err := os.Mkdir(d, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	status := filepath.Join(out, "status.json")
	return NewFileSource(in, status, os.Getgid(), func() time.Time { return fileNow }), in, status
}

// writeStatus writes the first shared status vector (valid) with written_at
// at and edit applied.
func writeStatus(t *testing.T, path string, at time.Time, edit func(*Status)) {
	t.Helper()
	b := caseBytes(t, loadVectors(t, "status")[0])
	s, err := DecodeStatus(b)
	if err != nil {
		t.Fatal(err)
	}
	s.WrittenAt = at
	if edit != nil {
		edit(&s)
	}
	if b, err = EncodeStatus(s); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
}

func view(t *testing.T, f *FileSource) View {
	t.Helper()
	v, err := f.Status(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func testSettings(seq uint64) Settings {
	return Settings{V: 1, Seq: seq, Mode: "C", Window: Window{Days: []string{"sun"}, Start: "03:00", Minutes: 120},
		GraceDays: 14, Updates: "security", WrittenAt: fileNow, Actor: "alice"}
}

func testRequest() Request {
	return Request{V: 1, ID: "3f9a0c1d2e4b5a69", Kind: "reboot_now", At: fileNow, Actor: "alice"}
}

func TestFileSourceOffWhenMissing(t *testing.T) {
	f, _, status := fileFixture(t)
	for _, f := range []*FileSource{f, NewFileSource("", filepath.Join(filepath.Dir(status), "gone", "status.json"), 0, f.now)} {
		v := view(t, f)
		if v.State != Off || v.Status != nil || v.Err != "" || v.Server != "primary" || !v.ReadAt.Equal(fileNow) {
			t.Fatalf("view = %+v", v)
		}
	}
}

func TestFileSourceReadsStatus(t *testing.T) {
	f, in, status := fileFixture(t)
	writeStatus(t, status, fileNow.Add(-StaleAfter), nil)
	if v := view(t, f); v.State != On || v.Status == nil {
		t.Fatalf("view = %+v", v)
	}
	// The status is read without <in>.
	if err := os.Remove(in); err != nil {
		t.Fatal(err)
	}
	if v := view(t, f); v.State != On {
		t.Fatalf("view = %+v", v)
	}
}

func TestFileSourceStaleAfter2h(t *testing.T) {
	f, _, status := fileFixture(t)
	writeStatus(t, status, fileNow.Add(-StaleAfter-time.Second), nil)
	if v := view(t, f); v.State != Stale || v.Status == nil {
		t.Fatalf("view = %+v", v)
	}
}

func TestFileSourceUnreadableOnBadJSON(t *testing.T) {
	for name, c := range map[string]struct {
		make func(path string) error
		err  string
	}{
		"bad json":  {func(p string) error { return os.WriteFile(p, []byte("{"), 0o644) }, "bad_json"},
		"too large": {func(p string) error { return os.WriteFile(p, make([]byte, MaxStatus+1), 0o644) }, "too_large"},
		"directory": {func(p string) error { return os.Mkdir(p, 0o755) }, "not_regular"},
		"fifo":      {func(p string) error { return syscall.Mkfifo(p, 0o644) }, "not_regular"},
	} {
		t.Run(name, func(t *testing.T) {
			f, _, status := fileFixture(t)
			if err := c.make(status); err != nil {
				t.Fatal(err)
			}
			if v := view(t, f); v.State != Unreadable || v.Err != c.err || v.Status != nil {
				t.Fatalf("view = %+v", v)
			}
		})
	}
}

func TestFileSourceRefusesSymlinkOut(t *testing.T) {
	f, _, status := fileFixture(t)
	if err := os.Symlink("/etc/hosts", status); err != nil {
		t.Fatal(err)
	}
	if v := view(t, f); v.State != Unreadable || v.Err == "" || v.Status != nil {
		t.Fatalf("view = %+v", v)
	}
}

func TestWriteSettingsMode0640Gid(t *testing.T) {
	f, in, _ := fileFixture(t)
	ctx := context.Background()
	if err := f.WriteSettings(ctx, testSettings(7)); err != nil {
		t.Fatal(err)
	}
	if err := f.WriteRequest(ctx, testRequest()); err != nil {
		t.Fatal(err)
	}
	if err := f.PushRunningOps(ctx, RunningOps{V: 1, WrittenAt: fileNow}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"settings.json", "request.json", "running-ops.json"} {
		fi, err := os.Lstat(filepath.Join(in, name))
		if err != nil {
			t.Fatal(err)
		}
		if fi.Mode() != 0o640 || int(fi.Sys().(*syscall.Stat_t).Gid) != os.Getgid() {
			t.Fatalf("%s: mode %v, gid %d", name, fi.Mode(), fi.Sys().(*syscall.Stat_t).Gid)
		}
	}
	// An invalid document is never written.
	var de *DocError
	if err := f.WriteSettings(ctx, Settings{}); !errors.As(err, &de) {
		t.Fatalf("err = %v", err)
	}
}

func TestFileSourceWriteSettingsOffWithoutDir(t *testing.T) {
	ctx := context.Background()
	for name, gone := range map[string]func(t *testing.T, in string){
		"missing": func(t *testing.T, in string) {},
		"symlink": func(t *testing.T, in string) {
			if err := os.Symlink(t.TempDir(), in); err != nil {
				t.Fatal(err)
			}
		},
		"file": func(t *testing.T, in string) {
			if err := os.WriteFile(in, nil, 0o600); err != nil {
				t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			in := filepath.Join(t.TempDir(), "hostcare-data", "hub")
			if name != "missing" {
				if err := os.Mkdir(filepath.Dir(in), 0o755); err != nil {
					t.Fatal(err)
				}
			}
			gone(t, in)
			f := NewFileSource(in, "", os.Getgid(), func() time.Time { return fileNow })
			for _, err := range []error{
				f.WriteSettings(ctx, testSettings(1)),
				f.WriteRequest(ctx, testRequest()),
				f.PushRunningOps(ctx, RunningOps{V: 1, WrittenAt: fileNow}),
			} {
				if !errors.Is(err, ErrOff) {
					t.Fatalf("err = %v", err)
				}
			}
			if name == "missing" {
				if _, err := os.Lstat(filepath.Dir(in)); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("the directory was created: %v", err)
				}
			}
			if name == "symlink" {
				if e, err := os.ReadDir(in); err != nil || len(e) != 0 {
					t.Fatalf("written through the symlink: %v %v", e, err)
				}
			}
		})
	}
}

func TestFileSourcePending(t *testing.T) {
	f, _, status := fileFixture(t)
	ctx := context.Background()
	if err := f.WriteSettings(ctx, testSettings(7)); err != nil {
		t.Fatal(err)
	}
	if err := f.WriteRequest(ctx, testRequest()); err != nil {
		t.Fatal(err)
	}
	reached := func(seq uint64, id string) func(*Status) {
		return func(s *Status) {
			s.Settings.Seq = &seq
			s.Reboot.Request = &RequestRef{ID: id, Kind: "reboot_now", State: "accepted"}
		}
	}
	writeStatus(t, status, fileNow, reached(6, "0000000000000000"))
	if v := view(t, f); v.PendingSettings == nil || v.PendingSettings.Seq != 7 || v.PendingRequest == nil {
		t.Fatalf("not reached: %+v", v)
	}
	writeStatus(t, status, fileNow, reached(7, testRequest().ID))
	if v := view(t, f); v.PendingSettings != nil || v.PendingRequest != nil {
		t.Fatalf("reached: %+v", v)
	}
}

func TestFileSourceViewKeys(t *testing.T) {
	b, err := json.Marshal(View{Server: "primary", State: Unreadable, ReadAt: fileNow, Err: "secret-class"})
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"server":"primary","state":"unreadable","status":null,"read_at":"2026-12-28T12:00:00Z","pending_settings":null,"pending_request":null,"last_off":null,"zone":null,"windows":[]}`
	if string(b) != want {
		t.Fatalf("view = %s", b)
	}
}

func TestFileSourceRefusedSettingsNotPending(t *testing.T) {
	f, _, status := fileFixture(t)
	if err := f.WriteSettings(context.Background(), testSettings(7)); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		refused uint64
		pending bool
	}{{6, true}, {7, false}, {8, false}} {
		writeStatus(t, status, fileNow, func(s *Status) {
			applied := uint64(5)
			s.Settings.Seq = &applied
			s.Settings.Refused = &Refused{Seq: &c.refused, Why: "invalid"}
		})
		if v := view(t, f); (v.PendingSettings != nil) != c.pending {
			t.Fatalf("refused %d: pending = %+v", c.refused, v.PendingSettings)
		}
	}
}

func TestFileSourceExpiredRequestNotPending(t *testing.T) {
	for _, c := range []struct {
		kind    string
		age     time.Duration
		pending bool
	}{
		{"reboot_now", 6 * time.Hour, true},
		{"reboot_now", 6*time.Hour + time.Second, false},
		{"reboot_window", 8 * 24 * time.Hour, true},
		{"reboot_window", 8*24*time.Hour + time.Second, false},
	} {
		f, _, _ := fileFixture(t)
		r := testRequest()
		r.Kind, r.At = c.kind, fileNow.Add(-c.age)
		if err := f.WriteRequest(context.Background(), r); err != nil {
			t.Fatal(err)
		}
		if v := view(t, f); (v.PendingRequest != nil) != c.pending {
			t.Fatalf("%s aged %v: pending = %+v", c.kind, c.age, v.PendingRequest)
		}
	}
}

func TestFileSourceRefusesSymlinkedStatusDir(t *testing.T) {
	f, _, status := fileFixture(t)
	writeStatus(t, status, fileNow, nil)
	link := filepath.Join(t.TempDir(), "host")
	if err := os.Symlink(filepath.Dir(status), link); err != nil {
		t.Fatal(err)
	}
	f = NewFileSource(f.dir, filepath.Join(link, "status.json"), os.Getgid(), f.now)
	if v := view(t, f); v.State != Unreadable || v.Err != "not_directory" || v.Status != nil {
		t.Fatalf("view = %+v", v)
	}
}

func TestFileSourceSettingsSeq(t *testing.T) {
	f, in, _ := fileFixture(t)
	ctx := context.Background()
	want := func(n uint64) {
		t.Helper()
		if got, err := f.SettingsSeq(ctx); err != nil || got != n {
			t.Fatalf("seq = %d, %v; want %d", got, err, n)
		}
	}
	want(0) // none
	if err := f.WriteSettings(ctx, testSettings(9)); err != nil {
		t.Fatal(err)
	}
	want(9)
	path := filepath.Join(in, "settings.json")
	if err := os.WriteFile(path, []byte("{"), 0o640); err != nil {
		t.Fatal(err)
	}
	want(0) // doesn't decode
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(path, 0o750); err != nil {
		t.Fatal(err)
	}
	if _, err := f.SettingsSeq(ctx); err == nil {
		t.Fatal("a directory in the file's place reads as no settings")
	}
}

// A written_at more than 5 min ahead of the Hub's clock never reads as on.
func TestFileSourceFutureStatusIsStale(t *testing.T) {
	for ahead, want := range map[time.Duration]State{
		5 * time.Minute:             On,
		5*time.Minute + time.Second: Stale,
		30 * 24 * time.Hour:         Stale,
		-StaleAfter:                 On,
		-StaleAfter - time.Second:   Stale,
	} {
		f, _, status := fileFixture(t)
		writeStatus(t, status, fileNow.Add(ahead), nil)
		if v := view(t, f); v.State != want || v.Status == nil {
			t.Fatalf("written_at %v ahead: view = %+v, want %s", ahead, v, want)
		}
	}
}

// With ExpectWriter, a status another carrier or server wrote is unreadable.
func TestFileSourceExpectWriterRefusesOtherServer(t *testing.T) {
	worker := func(s *Status) { s.Carrier, s.Server = "worker", "nas" }
	for name, c := range map[string]struct {
		opts []FileOption
		edit func(*Status)
		want State
	}{
		"primary as expected": {[]FileOption{ExpectWriter("primary", "primary")}, nil, On},
		"a worker's status":   {[]FileOption{ExpectWriter("primary", "primary")}, worker, Unreadable},
		"a worker expected":   {[]FileOption{ExpectWriter("worker", "nas")}, worker, On},
		"another worker":      {[]FileOption{ExpectWriter("worker", "nas2")}, worker, Unreadable},
		"no expectation":      {nil, worker, On},
	} {
		t.Run(name, func(t *testing.T) {
			f, in, status := fileFixture(t)
			f = NewFileSource(in, status, os.Getgid(), f.now, c.opts...)
			writeStatus(t, status, fileNow, c.edit)
			v := view(t, f)
			if v.State != c.want {
				t.Fatalf("view = %+v, want %s", v, c.want)
			}
			if c.want == Unreadable && (v.Err != "wrong_server" || v.Status != nil) {
				t.Fatalf("view = %+v, want wrong_server", v)
			}
		})
	}
}

// A request host care rebooted for (at or after its at) is no longer
// pending, even when the status's request already names a later one.
func TestFileSourceRequestDoneByRebootNotPending(t *testing.T) {
	for _, c := range []struct {
		by      string
		at      time.Duration // the last reboot, from the request's at
		pending bool
	}{
		{"hostcare", 0, false},
		{"hostcare", time.Minute, false},
		{"hostcare", -time.Second, true},
		{"other", time.Minute, true},
	} {
		f, _, status := fileFixture(t)
		r := testRequest()
		r.At = fileNow.Add(-time.Hour)
		if err := f.WriteRequest(context.Background(), r); err != nil {
			t.Fatal(err)
		}
		writeStatus(t, status, fileNow, func(s *Status) {
			s.Reboot.Request = nil
			s.Reboot.Last = &LastReboot{At: r.At.Add(c.at), By: c.by, Result: "healthy", Detail: ""}
		})
		if v := view(t, f); (v.PendingRequest != nil) != c.pending {
			t.Fatalf("last by %s at %v: pending = %+v", c.by, c.at, v.PendingRequest)
		}
	}
}
