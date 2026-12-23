package hub

import (
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/credentials"
	"github.com/portcullis/hub/internal/docker"
)

func TestLevelOf(t *testing.T) {
	for _, c := range []struct{ line, want string }{
		// 1. a JSON "level" or a logfmt level= value.
		{`{"level":"error","msg":"x"}`, "error"},
		{`{"time":"t", "level": "WARNING", "msg":"x"}`, "warn"},
		{`{"level":"fatal"}`, "error"},
		{`{"level":"crit"}`, "error"},
		{`{"level":"critical"}`, "error"},
		{`{"level":"err"}`, "error"},
		{`{"level":"notice"}`, "info"},
		{`{"level":"trace"}`, "debug"},
		{`ts=2026-12-22T07:41:12Z level=info msg="started"`, "info"},
		{`time="2026" level=debug msg="x ERROR y"`, "debug"},
		{`time="2026" level="warn" msg=x`, "warn"},
		// A numeric level isn't guessed.
		{`{"app":"files","message":"…","level":1}`, ""},
		// 2. a bracketed tag.
		{`[notice] Apache/2.4 configured -- resuming normal operations`, "info"},
		{`[Mon Dec 22 07:41:12 2026] [mpm_prefork:error] [pid 1] AH00169`, "error"},
		{`2026/12/22 07:41:12 [warn] 1#1: conflicting server name`, "warn"},
		{`[DEBUG] cache warm`, "debug"},
		// 3. a bare upper-case word.
		{`ERROR: loolwsd exited with status 1`, "error"},
		{`2026-12-22 07:41:12 WARNING something odd`, "warn"},
		{`main WARN low disk`, "warn"},
		{`I: INFO ready`, "info"},
		{`DEBUG dump`, "debug"},
		// 4. nothing.
		{`an error happened`, ""},
		{`ERRORS were few`, ""},
		{``, ""},
	} {
		if got := levelOf(c.line); got != c.want {
			t.Errorf("levelOf(%q) = %q, want %q", c.line, got, c.want)
		}
	}
}

// logLinesFixture: instance "other" with a web container and a worker
// container, their engine output as given.
func logLinesFixture(t *testing.T, web, worker string) *fixture {
	t.Helper()
	f := newFixture(t)
	f.engine.containers = []docker.Container{container("w1", "portcullis-other", "web", "running"), container("k1", "portcullis-other", "worker", "running")}
	f.engine.logs = map[string]string{"w1": web, "k1": worker}
	return f
}

func TestLogLinesParse(t *testing.T) {
	f := logLinesFixture(t,
		"2026-12-22T07:41:10.000000000Z GET / 200\n2026-12-22T07:41:13.500000000Z [warn] slow\n",
		"2026-12-22T07:41:12.000000000Z ERROR: loolwsd exited with status 1\nno stamp here\n")
	ctx := context.Background()
	v, err := f.h.LogLines(ctx, "other", "", 100)
	if err != nil {
		t.Fatal(err)
	}
	want := []LogLine{
		{Service: "worker", TS: "", Level: "", Line: "no stamp here"},
		{Service: "web", TS: "2026-12-22T07:41:10.000000000Z", Level: "", Line: "GET / 200"},
		{Service: "worker", TS: "2026-12-22T07:41:12.000000000Z", Level: "error", Line: "ERROR: loolwsd exited with status 1"},
		{Service: "web", TS: "2026-12-22T07:41:13.500000000Z", Level: "warn", Line: "[warn] slow"},
	}
	if !slices.Equal(v.Lines, want) {
		t.Errorf("lines =\n%+v\nwant\n%+v", v.Lines, want)
	}
	if !slices.Equal(v.Services, []string{"web", "worker"}) {
		t.Errorf("services = %v", v.Services)
	}
	// One service; at most `lines` per service (the newest).
	v, err = f.h.LogLines(ctx, "other", "web", 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(v.Lines) != 1 || v.Lines[0].Line != "[warn] slow" || !slices.Equal(v.Services, []string{"web", "worker"}) {
		t.Errorf("web, 1 line = %+v", v)
	}
	v, _ = f.h.LogLines(ctx, "other", "", 1)
	if len(v.Lines) != 2 || v.Lines[0].Service != "worker" || v.Lines[1].Service != "web" {
		t.Errorf("1 line per service = %+v", v.Lines)
	}
	// An empty service: an empty (never null) list.
	f.engine.logs["k1"] = ""
	v, _ = f.h.LogLines(ctx, "other", "worker", 10)
	if v.Lines == nil || len(v.Lines) != 0 {
		t.Errorf("empty service = %#v", v.Lines)
	}
	// The validation of Logs.
	for _, c := range []struct {
		svc   string
		lines int
	}{{"-f", 10}, {"notinfile", 10}, {"web", 0}, {"web", 10001}} {
		if _, err := f.h.LogLines(ctx, "other", c.svc, c.lines); statusOf(err) != 400 {
			t.Errorf("LogLines(%q, %d) = %v", c.svc, c.lines, err)
		}
	}
	if _, err := f.h.LogLines(ctx, "nope", "", 10); err != ErrNotFound {
		t.Errorf("unknown instance: %v", err)
	}
	// A container whose logs can't be read: the line Logs shows.
	delete(f.engine.logs, "w1")
	v, _ = f.h.LogLines(ctx, "other", "web", 10)
	if len(v.Lines) != 1 || !strings.HasPrefix(v.Lines[0].Line, "[hub: cannot read logs: ") || v.Lines[0].Service != "web" {
		t.Errorf("unreadable = %+v", v.Lines)
	}
}

// Review Focus 4: ANSI escapes are stripped on the server; markup stays
// text; a 5000-character line is kept whole.
func TestLogLinesStripANSI(t *testing.T) {
	long := strings.Repeat("x", 5000)
	f := logLinesFixture(t,
		"2026-12-22T07:41:10Z \x1b[31mred\x1b[0m\n"+
			"2026-12-22T07:41:11Z \x1b]0;title\x07\x1b[1;32mINFO\x1b[0m ok\r\n"+
			"2026-12-22T07:41:12Z <script>alert(1)</script>\n"+
			"2026-12-22T07:41:13Z "+long+"\n"+
			// nF (tput sgr0's ESC ( B) and Fp (ESC 7 / 8 / =) escapes.
			"2026-12-22T07:41:14Z \x1b(B\x1b[mreset\n"+
			"2026-12-22T07:41:15Z \x1b7save\x1b8\n"+
			"2026-12-22T07:41:16Z \x1b=k\n",
		"")
	v, err := f.h.LogLines(context.Background(), "other", "web", 100)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, l := range v.Lines {
		got = append(got, l.Line)
	}
	want := []string{"red", "INFO ok", "<script>alert(1)</script>", long, "reset", "save", "k"}
	if !slices.Equal(got, want) {
		t.Errorf("lines = %q, want %q", got, want)
	}
	for _, l := range got {
		if strings.Contains(l, "\x1b") {
			t.Errorf("an ESC byte survived in %q", l)
		}
	}
	if v.Lines[1].Level != "info" {
		t.Errorf("level after stripping = %q", v.Lines[1].Level)
	}
}

// An instance's credential hashes are blanked as in Logs (F44), a cut
// one included; unreadable hashes = 503.
func TestLogLinesRedacts(t *testing.T) {
	c := credSvcFixture(t)
	cc := c.create(t, "alice")
	hash := credentials.NTHash(cc.Password)
	credentials.Zero(cc.Password)
	c.f.engine.mu.Lock()
	c.f.engine.logs["smb-c"] = "2026-11-04T10:00:00Z importing " + hash + "\n2026-11-04T10:00:01Z " + strings.ToLower(hash) +
		"\n2026-11-04T10:00:02Z cut " + hash[:20] + "\n"
	c.f.engine.mu.Unlock()
	v, err := c.f.h.LogLines(context.Background(), smbID, "smb", 100)
	if err != nil {
		t.Fatal(err)
	}
	if len(v.Lines) != 3 {
		t.Fatalf("lines = %+v", v.Lines)
	}
	for _, l := range v.Lines {
		if strings.Contains(strings.ToUpper(l.Line), hash[:8]) || !strings.Contains(l.Line, "[redacted]") {
			t.Errorf("not redacted: %q", l.Line)
		}
	}
	lg, err := c.f.h.Logs(context.Background(), smbID, "smb", 100)
	if err != nil {
		t.Fatal(err)
	}
	var joined []string
	for _, l := range v.Lines {
		joined = append(joined, l.Line)
	}
	if strings.Join(joined, "\n")+"\n" != string(lg) {
		t.Errorf("LogLines %q differ from Logs %q", joined, lg)
	}
}
