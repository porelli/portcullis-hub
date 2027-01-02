package hostcare

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

// vectorCase is one case of a testdata/contract/<doc>/v1/ vectors file
// (core's byte copies, never edited or regenerated).
type vectorCase struct {
	Name       string          `json:"name"`
	Supersedes string          `json:"supersedes"`
	Doc        json.RawMessage `json:"doc"`
	Valid      bool            `json:"valid"`
	Why        *string         `json:"why"`
	Now        *string         `json:"now"`
	LastSeq    *uint64         `json:"last_seq"`
}

// readVectors: one vectors file's cases (none when the file is missing).
func readVectors(t *testing.T, path string) []vectorCase {
	t.Helper()
	b, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		V     int          `json:"v"`
		Cases []vectorCase `json:"cases"`
	}
	if err := json.Unmarshal(b, &f); err != nil || f.V != 1 || len(f.Cases) == 0 {
		t.Fatalf("%s: %v (v %d, %d cases)", path, err, f.V, len(f.Cases))
	}
	return f.Cases
}

// loadVectors: a document's v1 cases (core's vectors README): the released
// <doc>/v1/<doc>_vectors.json without the cases compat_vectors.json
// supersedes, then every compat case (§21.18; a superseding case takes
// the released case's document and now).
func loadVectors(t *testing.T, doc string) []vectorCase {
	t.Helper()
	dir := filepath.Join("testdata", "contract", doc, "v1")
	base := readVectors(t, filepath.Join(dir, doc+"_vectors.json"))
	compat := readVectors(t, filepath.Join(dir, "compat_vectors.json"))
	if compat == nil {
		t.Fatalf("%s: compat_vectors.json is missing", dir)
	}
	byName := map[string]vectorCase{}
	for _, c := range base {
		byName[c.Name] = c
	}
	gone := map[string]bool{}
	var fresh []vectorCase
	for _, c := range compat {
		if c.Supersedes == "" {
			if _, dup := byName[c.Name]; dup {
				t.Fatalf("%s: compat case %q reuses a released name", doc, c.Name)
			}
			fresh = append(fresh, c)
			continue
		}
		old, ok := byName[c.Supersedes]
		if !ok || gone[c.Supersedes] || c.Doc != nil {
			t.Fatalf("%s: compat case %q: bad supersedes %q", doc, c.Name, c.Supersedes)
		}
		gone[c.Supersedes] = true
		c.Doc = old.Doc
		if c.Now == nil {
			c.Now = old.Now
		}
		if c.LastSeq == nil {
			c.LastSeq = old.LastSeq
		}
		fresh = append(fresh, c)
	}
	var out []vectorCase
	for _, c := range base {
		if !gone[c.Name] {
			out = append(out, c)
		}
	}
	return append(out, fresh...)
}

// caseBytes returns a case's exact bytes: the decoded raw_b64, or the doc
// value compacted (the vectors file's indentation is not the document's).
func caseBytes(t *testing.T, c vectorCase) []byte {
	t.Helper()
	var raw map[string]json.RawMessage
	if json.Unmarshal(c.Doc, &raw) == nil && len(raw) == 1 && raw["raw_b64"] != nil {
		var s string
		if err := json.Unmarshal(raw["raw_b64"], &s); err != nil {
			t.Fatal(err)
		}
		b, err := base64.StdEncoding.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	var buf bytes.Buffer
	if err := json.Compact(&buf, c.Doc); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func caseNow(t *testing.T, c vectorCase) time.Time {
	t.Helper()
	if c.Now == nil {
		t.Fatalf("%s: no now", c.Name)
	}
	now, err := time.Parse(time.RFC3339, *c.Now)
	if err != nil {
		t.Fatal(err)
	}
	return now
}

func errID(err error) string {
	if err == nil {
		return ""
	}
	var de *DocError
	if !errors.As(err, &de) {
		return "not a *DocError: " + err.Error()
	}
	return de.ID
}

func checkOutcome(t *testing.T, c vectorCase, err error) bool {
	t.Helper()
	if c.Valid {
		if err != nil {
			t.Errorf("%q: want valid, got %v", c.Name, err)
			return false
		}
		return true
	}
	if c.Why == nil {
		t.Fatalf("%q: invalid case without why", c.Name)
	}
	if got := errID(err); got != *c.Why {
		t.Errorf("%q: want %s, got %q", c.Name, *c.Why, got)
	}
	return false
}

// roundTrip encodes v, checks the bytes are compact and within the cap, and
// decodes them back to the same value.
func roundTrip[T any](t *testing.T, name string, v T, max int, enc func(T) ([]byte, error), dec func([]byte) (T, error)) {
	t.Helper()
	b, err := enc(v)
	if err != nil {
		t.Errorf("%q: encode: %v", name, err)
		return
	}
	var buf bytes.Buffer
	if err := json.Compact(&buf, b); err != nil || !bytes.Equal(buf.Bytes(), b) {
		t.Errorf("%q: encoding is not compact JSON: %s", name, b)
	}
	if len(b) > max {
		t.Errorf("%q: encoding is %d bytes, over the cap %d", name, len(b), max)
	}
	back, err := dec(b)
	if err != nil {
		t.Errorf("%q: decode of the encoding: %v\n%s", name, err, b)
		return
	}
	if !reflect.DeepEqual(back, v) {
		t.Errorf("%q: round trip differs:\n got %+v\nwant %+v", name, back, v)
	}
}

func TestContractVectors(t *testing.T) {
	t.Run("settings", func(t *testing.T) {
		for _, c := range loadVectors(t, "settings") {
			s, err := DecodeSettings(caseBytes(t, c))
			if err == nil && c.LastSeq != nil && s.Seq <= *c.LastSeq {
				// §21.3 "Not newer": a last_seq case's stored content differs
				// from the doc's (vectors README), so only seq decides.
				err = &DocError{ID: "seq_not_newer"}
			}
			if checkOutcome(t, c, err) {
				roundTrip(t, c.Name, s, MaxSettings, EncodeSettings, DecodeSettings)
			}
		}
	})
	t.Run("request", func(t *testing.T) {
		for _, c := range loadVectors(t, "request") {
			now := caseNow(t, c)
			r, err := DecodeRequest(caseBytes(t, c), now)
			if checkOutcome(t, c, err) {
				roundTrip(t, c.Name, r, MaxRequest, EncodeRequest, func(b []byte) (Request, error) { return DecodeRequest(b, now) })
			}
		}
	})
	t.Run("running_ops", func(t *testing.T) {
		for _, c := range loadVectors(t, "running_ops") {
			now := caseNow(t, c)
			o, err := DecodeRunningOps(caseBytes(t, c), now)
			if checkOutcome(t, c, err) {
				if f := o.Freshness(now); f != "fresh" {
					t.Errorf("%q: valid but Freshness %q", c.Name, f)
				}
				roundTrip(t, c.Name, o, MaxRunningOps, EncodeRunningOps, func(b []byte) (RunningOps, error) { return DecodeRunningOps(b, now) })
			}
		}
	})
	t.Run("status", func(t *testing.T) {
		for _, c := range loadVectors(t, "status") {
			st, err := DecodeStatus(caseBytes(t, c))
			if checkOutcome(t, c, err) {
				roundTrip(t, c.Name, st, MaxStatus, EncodeStatus, DecodeStatus)
			}
		}
	})
	// config and maintenance have compat cases only (§21.18).
	t.Run("config", func(t *testing.T) {
		for _, c := range loadVectors(t, "config") {
			cfg, err := DecodeConfig(caseBytes(t, c))
			if checkOutcome(t, c, err) {
				roundTrip(t, c.Name, cfg, MaxConfig, EncodeConfig, DecodeConfig)
			}
		}
	})
	t.Run("maintenance", func(t *testing.T) {
		for _, c := range loadVectors(t, "maintenance") {
			now := caseNow(t, c)
			m, err := DecodeMaintenanceFile(caseBytes(t, c), now)
			if checkOutcome(t, c, err) {
				roundTrip(t, c.Name, m, MaxMaintenance, EncodeMaintenanceFile, func(b []byte) (MaintenanceFile, error) { return DecodeMaintenanceFile(b, now) })
			}
		}
	})
}

// TestEncodeKeysAlwaysPresent: the encoders write every key, nulls as null
// and empty lists as [] (§21.6 "Keys are always present").
func TestEncodeKeysAlwaysPresent(t *testing.T) {
	o := RunningOps{V: 1, WrittenAt: time.Date(2026, 12, 27, 10, 0, 30, 0, time.UTC)}
	b, err := EncodeRunningOps(o)
	if err != nil {
		t.Fatal(err)
	}
	if want := `{"v":1,"written_at":"2026-12-27T10:00:30Z","ops":[]}`; string(b) != want {
		t.Errorf("got %s, want %s", b, want)
	}

	var st Status
	for _, c := range loadVectors(t, "status") {
		if strings.HasPrefix(c.Name, "reader rules base: a lean valid primary") {
			if st, err = DecodeStatus(caseBytes(t, c)); err != nil {
				t.Fatal(err)
			}
		}
	}
	st.Reboot.Services = nil
	st.Kernel.Groups = nil
	st.Fixes = nil
	st.Updates.Held = nil
	b, err = EncodeStatus(st)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`"services":[]`, `"groups":[]`, `"fixes":[]`, `"held":[]`, `"maintenance":null`, `"postponed":null`, `"next_step":null`} {
		if !strings.Contains(string(b), want) {
			t.Errorf("encoding lacks %s: %s", want, b)
		}
	}
}

// TestEncodeRefusesInvalid: the encoders validate first, so the Hub can't
// write a document hostcare would refuse.
func TestEncodeRefusesInvalid(t *testing.T) {
	at := time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)
	good := Settings{V: 1, Seq: 8, Mode: "C", Window: Window{Days: []string{"sun"}, Start: "03:00", Minutes: 120}, GraceDays: 14, Updates: "security", WrittenAt: at, Actor: "alice"}
	if _, err := EncodeSettings(good); err != nil {
		t.Fatalf("good settings: %v", err)
	}
	rome, err := time.LoadLocation("Europe/Rome")
	if err != nil {
		t.Skip("no tzdata:", err)
	}
	for _, tc := range []struct {
		name string
		edit func(*Settings)
		why  string
	}{
		{"v 0", func(s *Settings) { s.V = 0 }, "bad_version"},
		{"seq 0", func(s *Settings) { s.Seq = 0 }, "bad_seq"},
		{"seq 2^53", func(s *Settings) { s.Seq = 1 << 53 }, "bad_seq"},
		{"days nil", func(s *Settings) { s.Window.Days = nil }, "bad_days"},
		{"days twice", func(s *Settings) { s.Window.Days = []string{"mon", "mon"} }, "duplicate_day"},
		{"grace -1", func(s *Settings) { s.GraceDays = -1 }, "bad_grace"},
		{"a fraction of a second", func(s *Settings) { s.WrittenAt = at.Add(time.Millisecond) }, "bad_time"},
		{"not UTC", func(s *Settings) { s.WrittenAt = at.In(rome) }, "bad_time"},
		{"actor with a space", func(s *Settings) { s.Actor = "a b" }, "bad_actor"},
	} {
		s := good
		s.Window.Days = append([]string(nil), good.Window.Days...)
		tc.edit(&s)
		if _, err := EncodeSettings(s); errID(err) != tc.why {
			t.Errorf("%s: got %v, want %s", tc.name, err, tc.why)
		}
	}

	if _, err := EncodeRequest(Request{V: 1, ID: "3F9A0C1D2E4B5A69", Kind: "reboot_now", At: at, Actor: "alice"}); errID(err) != "bad_id" {
		t.Errorf("request uppercase id: got %v", err)
	}
	ops := make([]Op, 257)
	for i := range ops {
		ops[i] = Op{OpID: "a1b2c3d4e5f60718", Op: "backup", Key: "k", StartedAt: at}
	}
	if _, err := EncodeRunningOps(RunningOps{V: 1, WrittenAt: at, Ops: ops}); errID(err) != "too_many_ops" {
		t.Errorf("257 ops: got %v", err)
	}
}

func TestFreshness(t *testing.T) {
	w := time.Date(2026, 12, 27, 10, 0, 30, 0, time.UTC)
	o := RunningOps{V: 1, WrittenAt: w, Ops: []Op{}}
	for _, tc := range []struct {
		now  time.Time
		want string
	}{
		{w, "fresh"},
		{w.Add(10 * time.Minute), "fresh"},
		{w.Add(10*time.Minute + time.Second), "stale"},
		{w.Add(-5 * time.Minute), "fresh"},
		{w.Add(-5*time.Minute - time.Second), "future"},
	} {
		if got := o.Freshness(tc.now); got != tc.want {
			t.Errorf("now %s: got %s, want %s", tc.now.Format(time.RFC3339), got, tc.want)
		}
	}
}

// TestParseFaults covers parse faults the vectors don't spell out.
func TestParseFaults(t *testing.T) {
	for _, tc := range []struct {
		in, why string
	}{
		{``, "bad_json"},
		{`[]`, "bad_json"},
		{`{"v":1,`, "bad_json"},
		{`{"v":01}`, "bad_json"},
		{"{\"v\":1,\"actor\":\"a\x01\"}", "bad_json"},
		{`{"v":1} {}`, "trailing_data"},
		{`{"v":1,"actor":"\ud800\ud800"}`, "bad_utf8"},
		{`{"v":1,"actor":"\udc00"}`, "bad_utf8"},
		{"{\"v\":1,\"actor\":\"\xed\xa0\x80\"}", "bad_utf8"},
		{`{"v":1}`, "missing_key"},
		{strings.Repeat("[", 200) + strings.Repeat("]", 200), "bad_json"},
	} {
		if _, err := DecodeSettings([]byte(tc.in)); errID(err) != tc.why {
			t.Errorf("%q: got %v, want %s", tc.in, err, tc.why)
		}
	}
}
