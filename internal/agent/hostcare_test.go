package agent

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/hostcare"
)

// The shared §21 vectors and metrics goldens (core's byte copies, plan 03).
var hcContract = filepath.Join("..", "hostcare", "testdata", "contract")

type hcCase struct {
	Name       string          `json:"name"`
	Supersedes string          `json:"supersedes"`
	Doc        json.RawMessage `json:"doc"`
	Valid      bool            `json:"valid"`
	Why        *string         `json:"why"`
	Now        *string         `json:"now"`
	LastSeq    *uint64         `json:"last_seq"`
}

// hcReadVectors: one vectors file's cases (none when the file is missing).
func hcReadVectors(t *testing.T, path string) []hcCase {
	t.Helper()
	b, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	var f struct {
		V     int      `json:"v"`
		Cases []hcCase `json:"cases"`
	}
	if err := json.Unmarshal(b, &f); err != nil || f.V != 1 || len(f.Cases) == 0 {
		t.Fatalf("%s: %v (v %d, %d cases)", path, err, f.V, len(f.Cases))
	}
	return f.Cases
}

// hcVectors: a document's v1 cases (core's vectors README): the released
// <doc>/v1/<doc>_vectors.json without the cases compat_vectors.json
// supersedes, then every compat case (§21.18; a superseding case takes
// the released case's document and now).
func hcVectors(t *testing.T, doc string) []hcCase {
	t.Helper()
	dir := filepath.Join(hcContract, doc, "v1")
	base := hcReadVectors(t, filepath.Join(dir, doc+"_vectors.json"))
	compat := hcReadVectors(t, filepath.Join(dir, "compat_vectors.json"))
	if compat == nil {
		t.Fatalf("%s: compat_vectors.json is missing", dir)
	}
	byName := map[string]hcCase{}
	for _, c := range base {
		byName[c.Name] = c
	}
	gone := map[string]bool{}
	var fresh []hcCase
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
	var out []hcCase
	for _, c := range base {
		if !gone[c.Name] {
			out = append(out, c)
		}
	}
	return append(out, fresh...)
}

// hcBytes is a case's exact bytes: raw_b64 decoded, else the doc compacted.
func hcBytes(t *testing.T, c hcCase) []byte {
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

func hcStatusBytes(t *testing.T, name string) []byte {
	t.Helper()
	for _, c := range hcVectors(t, "status") {
		if c.Name == name {
			return hcBytes(t, c)
		}
	}
	t.Fatalf("no status vector %q", name)
	return nil
}

const (
	hcFullStatus = "full: primary, every nullable field set but maintenance"
	hcNoneStatus = "settings source none (never any valid settings)"
	hcCapStatus  = "65536 bytes: 50 groups + whitespace (at the cap)"
)

// hcAPI is a projects API whose data dir has hostcare/ when on, with its
// clock at now. Requests go straight to the API's mux (the guard is
// TestHostCareRoutesNeedReadyAndControl's).
func hcAPI(t *testing.T, on bool, now time.Time) (*API, string) {
	t.Helper()
	f := newAPI(t)
	f.api.cfg.Now = func() time.Time { return now }
	dir := filepath.Join(f.data, "hostcare")
	if on {
		if err := os.Mkdir(dir, 0o750); err != nil {
			t.Fatal(err)
		}
	}
	return f.api, dir
}

// hcMust fails the test at once on a setup error: no negative case may pass
// because its setup silently didn't happen (final review M1-4).
func hcMust(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func hcDo(a http.Handler, method, path string, body []byte) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, bytes.NewReader(body))
	rec := httptest.NewRecorder()
	a.ServeHTTP(rec, r)
	return rec
}

var hcAt = time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)

const hcSettings = `{"v":1,"seq":7,"mode":"C","window":{"days":["sun"],"start":"03:00","minutes":120},"grace_days":14,"updates":"security","written_at":"2026-12-27T10:00:00Z","actor":"alice"}`

// hcErr decodes an error body: exactly error and, for a §21 fault, kind.
func hcErr(t *testing.T, rec *httptest.ResponseRecorder) (msg, kind string) {
	t.Helper()
	var m map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatalf("error body %q: %v", rec.Body, err)
	}
	for k := range m {
		if k != "error" && k != "kind" {
			t.Errorf("error body key %q: %s", k, rec.Body)
		}
	}
	return m["error"], m["kind"]
}

var hcPuts = map[string][]byte{
	"/v1/hostcare/settings":    []byte(hcSettings),
	"/v1/hostcare/request":     []byte(`{"v":1,"id":"3f9a0c1d2e4b5a69","kind":"reboot_now","at":"2026-12-27T10:00:00Z","actor":"alice"}`),
	"/v1/hostcare/running-ops": []byte(`{"v":1,"written_at":"2026-12-27T10:00:00Z","ops":[]}`),
}

// TestHostCareOffIs409: without <data>/hostcare every write route answers
// 409 "host care is off on this server", and status 204.
func TestHostCareOffIs409(t *testing.T) {
	a, _ := hcAPI(t, false, hcAt)
	for p, body := range hcPuts {
		rec := hcDo(a, "PUT", p, body)
		if msg, kind := hcErr(t, rec); rec.Code != 409 || msg != "host care is off on this server" || kind != "" {
			t.Errorf("%s: %d %s", p, rec.Code, rec.Body)
		}
	}
	if rec := hcDo(a, "GET", "/v1/hostcare/status", nil); rec.Code != 204 || rec.Body.Len() != 0 {
		t.Errorf("status while off: %d %q", rec.Code, rec.Body)
	}
}

// TestHostCareNeverCreatesDir (U3): a write with the directory missing is
// 409 and the directory is still missing; a symlinked or non-directory
// hostcare counts as off too (never followed).
func TestHostCareNeverCreatesDir(t *testing.T) {
	a, dir := hcAPI(t, false, hcAt)
	for p, body := range hcPuts {
		if rec := hcDo(a, "PUT", p, body); rec.Code != 409 {
			t.Errorf("%s: %d", p, rec.Code)
		}
		if _, err := os.Lstat(dir); !os.IsNotExist(err) {
			t.Fatalf("%s created %s: %v", p, dir, err)
		}
	}
	elsewhere := t.TempDir()
	if err := os.Symlink(elsewhere, dir); err != nil {
		t.Fatal(err)
	}
	for p, body := range hcPuts {
		if rec := hcDo(a, "PUT", p, body); rec.Code != 409 {
			t.Errorf("symlinked dir, %s: %d %s", p, rec.Code, rec.Body)
		}
	}
	if ents, err := os.ReadDir(elsewhere); err != nil || len(ents) != 0 {
		t.Errorf("wrote through the symlinked dir: %v %v", ents, err)
	}
	if rec := hcDo(a, "GET", "/v1/hostcare/status", nil); rec.Code != 502 {
		t.Errorf("status through a symlinked dir: %d", rec.Code)
	}
	hcMust(t, os.Remove(dir))
	if err := os.WriteFile(dir, nil, 0o640); err != nil {
		t.Fatal(err)
	}
	if rec := hcDo(a, "PUT", "/v1/hostcare/settings", []byte(hcSettings)); rec.Code != 409 {
		t.Errorf("a file named hostcare: %d", rec.Code)
	}
}

// TestHostCareSettingsWritten0640: settings.json is the request's bytes
// as they came (§21.18 rule 6: never a re-encoding), 0640, in the
// configured group, with no temporary file left behind.
func TestHostCareSettingsWritten0640(t *testing.T) {
	a, dir := hcAPI(t, true, hcAt)
	gid := os.Getgid()
	if gs, _ := os.Getgroups(); len(gs) > 0 {
		gid = gs[len(gs)-1]
	}
	a.cfg.AppfilesGID = gid
	sent := []byte(strings.ReplaceAll(hcSettings, ",", ", ") + "\n")
	if rec := hcDo(a, "PUT", "/v1/hostcare/settings", sent); rec.Code != 204 {
		t.Fatalf("settings: %d %s", rec.Code, rec.Body)
	}
	b, err := os.ReadFile(filepath.Join(dir, "settings.json"))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(b, sent) {
		t.Errorf("settings.json = %q, want the bytes sent %q", b, sent)
	}
	fi, err := os.Lstat(filepath.Join(dir, "settings.json"))
	hcMust(t, err)
	if fi.Mode() != 0o640 {
		t.Errorf("mode %v", fi.Mode())
	}
	if st := fi.Sys().(*syscall.Stat_t); int(st.Gid) != gid {
		t.Errorf("gid %d, want %d", st.Gid, gid)
	}
	for p, body := range hcPuts {
		if rec := hcDo(a, "PUT", p, body); rec.Code != 204 {
			t.Errorf("%s: %d %s", p, rec.Code, rec.Body)
		}
	}
	ents, err := os.ReadDir(dir)
	hcMust(t, err)
	var names []string
	for _, e := range ents {
		names = append(names, e.Name())
	}
	if strings.Join(names, " ") != "request.json running-ops.json settings.json" {
		t.Errorf("dir holds %v", names)
	}
	// A symlink in the target's place is refused, never followed.
	target := filepath.Join(t.TempDir(), "x")
	hcMust(t, os.Remove(filepath.Join(dir, "request.json")))
	if err := os.Symlink(target, filepath.Join(dir, "request.json")); err != nil {
		t.Fatal(err)
	}
	if rec := hcDo(a, "PUT", "/v1/hostcare/request", hcPuts["/v1/hostcare/request"]); rec.Code < 400 {
		t.Errorf("a symlinked request.json: %d", rec.Code)
	}
	if _, err := os.Lstat(target); !os.IsNotExist(err) {
		t.Errorf("wrote through the symlink: %v", err)
	}
}

// TestHostCareSettingsUnknownField400: an unknown key crit names is 400
// with kind unknown_critical (FR9, §21.18), and nothing is written.
func TestHostCareSettingsUnknownField400(t *testing.T) {
	a, dir := hcAPI(t, true, hcAt)
	body := strings.Replace(hcSettings, `"v":1,`, `"v":1,"crit":["enabled"],"enabled":true,`, 1)
	rec := hcDo(a, "PUT", "/v1/hostcare/settings", []byte(body))
	if msg, kind := hcErr(t, rec); rec.Code != 400 || kind != "unknown_critical" || msg == "" || len([]rune(msg)) > 200 {
		t.Errorf("unknown critical key: %d %s", rec.Code, rec.Body)
	}
	if _, err := os.Lstat(filepath.Join(dir, "settings.json")); !os.IsNotExist(err) {
		t.Errorf("an invalid document was written: %v", err)
	}
}

// TestHostCareRunningOpsStale400 (FR2): written_at checked at the agent's
// own clock: over 10 min old is stale, over 5 min ahead future; a
// malformed time is bad_time.
func TestHostCareRunningOpsStale400(t *testing.T) {
	a, _ := hcAPI(t, true, hcAt.Add(10*time.Minute+time.Second))
	ops := hcPuts["/v1/hostcare/running-ops"]
	if rec := hcDo(a, "PUT", "/v1/hostcare/running-ops", ops); rec.Code != 400 {
		t.Errorf("stale: %d", rec.Code)
	} else if _, kind := hcErr(t, rec); kind != "stale" {
		t.Errorf("stale kind %q", kind)
	}
	a.cfg.Now = func() time.Time { return hcAt.Add(-5*time.Minute - time.Second) }
	if rec := hcDo(a, "PUT", "/v1/hostcare/running-ops", ops); rec.Code != 400 {
		t.Errorf("future: %d", rec.Code)
	} else if _, kind := hcErr(t, rec); kind != "future" {
		t.Errorf("future kind %q", kind)
	}
	a.cfg.Now = func() time.Time { return hcAt }
	bad := bytes.Replace(ops, []byte("10:00:00Z"), []byte("10:00:00+00:00"), 1)
	if rec := hcDo(a, "PUT", "/v1/hostcare/running-ops", bad); rec.Code != 400 {
		t.Errorf("bad time: %d", rec.Code)
	} else if _, kind := hcErr(t, rec); kind != "bad_time" {
		t.Errorf("bad time kind %q", kind)
	}
	if rec := hcDo(a, "PUT", "/v1/hostcare/running-ops", ops); rec.Code != 204 {
		t.Errorf("fresh: %d %s", rec.Code, rec.Body)
	}
}

// TestHostCareRequestFuture400 (FR2): a request's at more than 5 min ahead
// of the agent's clock is future; 5 min exactly is accepted.
func TestHostCareRequestFuture400(t *testing.T) {
	req := hcPuts["/v1/hostcare/request"]
	a, _ := hcAPI(t, true, hcAt.Add(-5*time.Minute-time.Second))
	if rec := hcDo(a, "PUT", "/v1/hostcare/request", req); rec.Code != 400 {
		t.Errorf("future: %d", rec.Code)
	} else if _, kind := hcErr(t, rec); kind != "future" {
		t.Errorf("kind %q", kind)
	}
	a.cfg.Now = func() time.Time { return hcAt.Add(-5 * time.Minute) }
	if rec := hcDo(a, "PUT", "/v1/hostcare/request", req); rec.Code != 204 {
		t.Errorf("5 min ahead: %d %s", rec.Code, rec.Body)
	}
}

// TestHostCareVectorsAtAgent: every shared vector case through its PUT
// route, the clock at the case's now: valid → 204, every other (too_large
// included, ruling R26) → 400 with the case's why as kind. The agent doesn't apply the
// host's seq rule (§21.3), so a seq_not_newer case is a valid document
// to it.
func TestHostCareVectorsAtAgent(t *testing.T) {
	for doc, path := range map[string]string{"settings": "/v1/hostcare/settings", "request": "/v1/hostcare/request", "running_ops": "/v1/hostcare/running-ops"} {
		for _, c := range hcVectors(t, doc) {
			now := hcAt
			if c.Now != nil {
				var err error
				if now, err = time.Parse(time.RFC3339, *c.Now); err != nil {
					t.Fatal(err)
				}
			}
			a, _ := hcAPI(t, true, now)
			rec := hcDo(a, "PUT", path, hcBytes(t, c))
			switch {
			case c.Valid || (c.Why != nil && *c.Why == "seq_not_newer"):
				if rec.Code != 204 {
					t.Errorf("%s %q: want 204, got %d %s", doc, c.Name, rec.Code, rec.Body)
				}
			default:
				want := 400
				_, kind := hcErr(t, rec)
				if rec.Code != want || kind != *c.Why {
					t.Errorf("%s %q: want %d %s, got %d %s", doc, c.Name, want, *c.Why, rec.Code, rec.Body)
				}
			}
		}
	}
}

// TestHostCareRunningOpsCap400 (the plan's TestHostCareRunningOpsCap413,
// renamed by ruling R26, which supersedes R6): 64 KiB is accepted, one byte
// more is 400 with kind too_large (§21.1: every invalid document is 400)
// and nothing is written.
func TestHostCareRunningOpsCap400(t *testing.T) {
	a, dir := hcAPI(t, true, hcAt)
	ops := hcPuts["/v1/hostcare/running-ops"]
	atCap := append(append([]byte{}, ops...), bytes.Repeat([]byte(" "), hostcare.MaxRunningOps-len(ops))...)
	if rec := hcDo(a, "PUT", "/v1/hostcare/running-ops", atCap); rec.Code != 204 {
		t.Fatalf("at the cap: %d %s", rec.Code, rec.Body)
	}
	if err := os.Remove(filepath.Join(dir, "running-ops.json")); err != nil {
		t.Fatal(err)
	}
	rec := hcDo(a, "PUT", "/v1/hostcare/running-ops", append(atCap, ' '))
	if _, kind := hcErr(t, rec); rec.Code != 400 || kind != "too_large" {
		t.Errorf("over the cap: %d %s", rec.Code, rec.Body)
	}
	if _, err := os.Lstat(filepath.Join(dir, "running-ops.json")); !os.IsNotExist(err) {
		t.Errorf("an oversized document was written: %v", err)
	}
}

// TestHostCareStatusMissing204: host care on but no status yet → 204; a
// status there → 200 with its exact bytes.
func TestHostCareStatusMissing204(t *testing.T) {
	a, dir := hcAPI(t, true, hcAt)
	if rec := hcDo(a, "GET", "/v1/hostcare/status", nil); rec.Code != 204 || rec.Body.Len() != 0 {
		t.Errorf("no status: %d %q", rec.Code, rec.Body)
	}
	st := append(hcStatusBytes(t, hcFullStatus), '\n')
	if err := os.WriteFile(filepath.Join(dir, "status.json"), st, 0o644); err != nil {
		t.Fatal(err)
	}
	rec := hcDo(a, "GET", "/v1/hostcare/status", nil)
	if rec.Code != 200 || !bytes.Equal(rec.Body.Bytes(), st) || rec.Header().Get("Content-Type") != "application/json" {
		t.Errorf("status: %d %s %q", rec.Code, rec.Header().Get("Content-Type"), rec.Body)
	}
}

// TestAgentStatusTooLargeRefused (agent_status_too_large_refused): a status
// of 64 KiB is served, 64 KiB + 1 is refused (502), as is an invalid one.
func TestAgentStatusTooLargeRefused(t *testing.T) {
	a, dir := hcAPI(t, true, hcAt)
	atCap := hcStatusBytes(t, hcCapStatus)
	if len(atCap) != hostcare.MaxStatus {
		t.Fatalf("the at-cap vector is %d bytes", len(atCap))
	}
	p := filepath.Join(dir, "status.json")
	hcMust(t, os.WriteFile(p, atCap, 0o644))
	if rec := hcDo(a, "GET", "/v1/hostcare/status", nil); rec.Code != 200 || rec.Body.Len() != hostcare.MaxStatus {
		t.Errorf("at the cap: %d (%d bytes)", rec.Code, rec.Body.Len())
	}
	for name, b := range map[string][]byte{
		"64 KiB + 1":           append(append([]byte{}, atCap...), ' '),
		"invalid":              []byte(`{"v":1}`),
		"unknown critical key": bytes.Replace(hcStatusBytes(t, hcFullStatus), []byte(`{"v":1,`), []byte(`{"v":1,"crit":["x"],"x":1,`), 1),
	} {
		hcMust(t, os.WriteFile(p, b, 0o644))
		rec := hcDo(a, "GET", "/v1/hostcare/status", nil)
		if msg, _ := hcErr(t, rec); rec.Code != 502 || msg != "host care's status is unreadable" {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body)
		}
	}
}

// TestHostCareStatusSymlinkRefused: a symlinked status.json (O_NOFOLLOW)
// and a non-regular one are unreadable (502), never followed.
func TestHostCareStatusSymlinkRefused(t *testing.T) {
	a, dir := hcAPI(t, true, hcAt)
	src := filepath.Join(dir, "real.json")
	hcMust(t, os.WriteFile(src, hcStatusBytes(t, hcFullStatus), 0o644))
	p := filepath.Join(dir, "status.json")
	// The symlink's target is a valid status (served as a plain file): only
	// O_NOFOLLOW refuses it.
	hcMust(t, os.Link(src, p))
	if rec := hcDo(a, "GET", "/v1/hostcare/status", nil); rec.Code != 200 {
		t.Fatalf("the plain status: %d %s", rec.Code, rec.Body)
	}
	hcMust(t, os.Remove(p))
	hcMust(t, os.Symlink(src, p))
	if rec := hcDo(a, "GET", "/v1/hostcare/status", nil); rec.Code != 502 {
		t.Errorf("symlink: %d %s", rec.Code, rec.Body)
	}
	hcMust(t, os.Remove(p))
	hcMust(t, syscall.Mkfifo(p, 0o644))
	if rec := hcDo(a, "GET", "/v1/hostcare/status", nil); rec.Code != 502 {
		t.Errorf("fifo: %d %s", rec.Code, rec.Body)
	}
	hcMust(t, os.Remove(p))
	hcMust(t, os.Mkdir(p, 0o755))
	if rec := hcDo(a, "GET", "/v1/hostcare/status", nil); rec.Code != 502 {
		t.Errorf("directory: %d %s", rec.Code, rec.Body)
	}
}

func hcMetrics(t *testing.T, data string) string {
	t.Helper()
	ag := &Agent{cfg: Config{DataDir: data, Runtime: "docker", Now: time.Now}}
	rec := httptest.NewRecorder()
	ag.handleMetrics(rec, httptest.NewRequest("GET", "/v1/metrics", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "portcullis_agent_info{") {
		t.Fatalf("metrics: %d %s", rec.Code, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain; version=0.0.4") {
		t.Errorf("content type %q", ct)
	}
	return rec.Body.String()
}

func hcGolden(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(hcContract, "metrics", "v1", name))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// TestHostCareMetricsGolden (FR7): GET /v1/metrics ends with exactly
// metrics_golden.prom for the full status (no server label: link adds it).
func TestHostCareMetricsGolden(t *testing.T) {
	_, dir := hcAPI(t, true, hcAt)
	hcMust(t, os.WriteFile(filepath.Join(dir, "status.json"), hcStatusBytes(t, hcFullStatus), 0o644))
	got := hcMetrics(t, filepath.Dir(dir))
	if want := hcGolden(t, "metrics_golden.prom"); !strings.HasSuffix(got, "\n"+want) || strings.Count(got, "portcullis_host_") != strings.Count(want, "portcullis_host_") {
		t.Errorf("metrics don't end with the golden:\n%s", got)
	}
}

// TestHostCareMetricsGoldenNone (FR7): settings source none.
func TestHostCareMetricsGoldenNone(t *testing.T) {
	_, dir := hcAPI(t, true, hcAt)
	hcMust(t, os.WriteFile(filepath.Join(dir, "status.json"), hcStatusBytes(t, hcNoneStatus), 0o644))
	got := hcMetrics(t, filepath.Dir(dir))
	if want := hcGolden(t, "metrics_golden_none.prom"); !strings.HasSuffix(got, "\n"+want) || strings.Count(got, "portcullis_host_") != strings.Count(want, "portcullis_host_") {
		t.Errorf("metrics don't end with the none golden:\n%s", got)
	}
}

// TestHostCareMetricsNoStatus: off, no status, or an unreadable one: no
// host family at all (never stale or partial numbers).
func TestHostCareMetricsNoStatus(t *testing.T) {
	_, dir := hcAPI(t, false, hcAt)
	data := filepath.Dir(dir)
	if got := hcMetrics(t, data); strings.Contains(got, "portcullis_host_") {
		t.Errorf("off: %s", got)
	}
	hcMust(t, os.Mkdir(dir, 0o750))
	if got := hcMetrics(t, data); strings.Contains(got, "portcullis_host_") {
		t.Errorf("no status: %s", got)
	}
	full := hcStatusBytes(t, hcFullStatus)
	hcMust(t, os.WriteFile(filepath.Join(dir, "status.json"), full[:len(full)-1], 0o644))
	if got := hcMetrics(t, data); strings.Contains(got, "portcullis_host_") {
		t.Errorf("unreadable status: %s", got)
	}
}

// TestHostCareRoutesNeedReadyAndControl: through the agent's guard,
// link.control is 403 on every host-care route; an enrolling agent answers
// the guard's 403 "the agent is enrolling: …" and another state the
// guard's 409; hub.control on a ready agent reaches them (ruling R3).
func TestHostCareRoutesNeedReadyAndControl(t *testing.T) {
	a, _ := hcAPI(t, true, hcAt)
	ca := newCA(t, "example.org Node CA")
	routes := map[string]string{"/v1/hostcare/settings": "PUT", "/v1/hostcare/request": "PUT", "/v1/hostcare/running-ops": "PUT", "/v1/hostcare/status": "GET"}
	call := func(state, cn, p string) *httptest.ResponseRecorder {
		ag := &Agent{cfg: Config{Routes: a, Now: time.Now}, state: state, ca: ca.cert}
		leaf, _ := ca.issue(t, cn, nil, time.Now().Add(-time.Minute), time.Now().Add(time.Hour), x509.ExtKeyUsageClientAuth)
		r := httptest.NewRequest(routes[p], p, bytes.NewReader(hcPuts[p]))
		r.TLS = &tls.ConnectionState{PeerCertificates: []*x509.Certificate{leaf, ca.cert}}
		rec := httptest.NewRecorder()
		ag.Handler().ServeHTTP(rec, r)
		return rec
	}
	for p := range routes {
		if rec := call(StateReady, CNLink, p); rec.Code != 403 {
			t.Errorf("link.control %s: %d %s", p, rec.Code, rec.Body)
		}
		if rec := call(StateEnrolling, CNControl, p); rec.Code != 403 || !strings.Contains(rec.Body.String(), "the agent is enrolling") {
			t.Errorf("enrolling %s: %d %s", p, rec.Code, rec.Body)
		}
		if rec := call(StateNone, CNControl, p); rec.Code != 409 {
			t.Errorf("state none %s: %d %s", p, rec.Code, rec.Body)
		}
		want := 204
		if rec := call(StateReady, CNControl, p); rec.Code != want {
			t.Errorf("hub.control %s: %d %s", p, rec.Code, rec.Body)
		}
	}
}

// TestHostCareRelaysUnchanged: §21.18 rule 6. Each document with a crit
// this agent knows and keys it doesn't (top level and nested) is written
// byte for byte; one whose crit names a key it doesn't know is refused
// (unknown_critical) and the file keeps its previous bytes.
func TestHostCareRelaysUnchanged(t *testing.T) {
	a, dir := hcAPI(t, true, hcAt)
	docs := map[string]struct{ file, doc, bad string }{
		"/v1/hostcare/settings": {"settings.json",
			`{"v":1,"seq":7,"mode":"C","window":{"days":["sun"],"start":"03:00","minutes":120,"tz":"Europe/Rome"},"grace_days":14,` +
				`"updates":"security","written_at":"2026-12-27T10:00:00Z","actor":"alice","crit":["window.start"],"x_new":{"a":[1,null]}}`,
			`"crit":["window.tz"]`},
		"/v1/hostcare/request": {"request.json",
			`{"v":1,"id":"3f9a0c1d2e4b5a69","kind":"reboot_now","at":"2026-12-27T10:00:00Z","actor":"alice","crit":["kind"],"x_why":"kept"}`,
			`"crit":["x_why"]`},
		"/v1/hostcare/running-ops": {"running-ops.json",
			`{"v":1,"written_at":"2026-12-27T10:00:00Z","ops":[{"op_id":"0123456789abcdef","op":"backup","key":"core","started_at":"2026-12-27T09:59:00Z","x_step":3}],"crit":["ops.key"],"x":true}`,
			`"crit":["ops.x_step"]`},
	}
	for p, c := range docs {
		if rec := hcDo(a, "PUT", p, []byte(c.doc)); rec.Code != 204 {
			t.Fatalf("%s: %d %s", p, rec.Code, rec.Body)
		}
		b, err := os.ReadFile(filepath.Join(dir, c.file))
		hcMust(t, err)
		if string(b) != c.doc {
			t.Errorf("%s = %s, want the bytes sent %s", c.file, b, c.doc)
		}
		i := strings.Index(c.doc, `"crit":[`)
		j := i + strings.Index(c.doc[i:], "]") + 1
		bad := c.doc[:i] + c.bad + c.doc[j:]
		rec := hcDo(a, "PUT", p, []byte(bad))
		if _, kind := hcErr(t, rec); rec.Code != 400 || kind != "unknown_critical" {
			t.Errorf("%s with an unknown crit: %d %s", p, rec.Code, rec.Body)
		}
		if b2, _ := os.ReadFile(filepath.Join(dir, c.file)); !bytes.Equal(b2, b) {
			t.Errorf("%s changed after a refusal: %s", c.file, b2)
		}
	}
}
