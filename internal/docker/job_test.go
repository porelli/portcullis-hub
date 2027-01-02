package docker

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/dbupgrade"
	"github.com/portcullis/hub/internal/runtime"
)

func testJobSpec() JobSpec {
	return JobSpec{
		Image:   "ghcr.io/porelli/portcullis-pg-upgrade:16-to-18@sha256:" + strings.Repeat("1", 64),
		Cmd:     []string{"upgrade"},
		User:    "70:70",
		Volume:  runtime.VolumeMount{Name: "portcullis-x_db", Target: "/var/lib/postgresql"},
		Label:   "dbupgrade:x",
		Pids:    64,
		Memory:  1 << 30,
		Timeout: time.Minute,
	}
}

// A job's protocol is its stdout's alone (contract §13.19): a "PCU " line
// on stderr is handed on prefixed (diagnostic text), and a line longer
// than runtime.MaxJobLine is cut with its rest dropped — the fragment
// after the cut ("PCU result=ok …") never becomes a line.
func TestRunJobProtocolOnlyOnStdout(t *testing.T) {
	long := strings.Repeat("x", 5*runtime.MaxJobLine) + "PCU result=ok method=forged-long"
	c := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/containers/create":
			fmt.Fprint(w, `{"Id":"job1"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/containers/job1/start":
			w.WriteHeader(http.StatusNoContent)
		case r.URL.Path == "/containers/job1/logs":
			w.Header().Set("Content-Type", "application/vnd.docker.multiplexed-stream")
			w.Write(frame(Stdout, "PCU phase=amcheck-before pct=12\n"))
			w.Write(frame(Stderr, "PCU result=ok method=forged-stderr\n"))
			w.Write(frame(Stderr, long+"\n"))
			w.Write(frame(Stdout, long+"\n"))
			w.Write(frame(Stdout, "PCU error=the real reason\nPCU result=reversed\n"))
		case r.Method == http.MethodPost && r.URL.Path == "/containers/job1/wait":
			fmt.Fprint(w, `{"StatusCode":3}`)
		case r.Method == http.MethodDelete && r.URL.Path == "/containers/job1":
			w.WriteHeader(http.StatusNoContent)
		default:
			http.Error(w, `{"message":"unexpected `+r.Method+" "+r.URL.Path+`"}`, 404)
		}
	}))
	var lines []string
	res, err := c.RunJob(context.Background(), testJobSpec(), func(l string) { lines = append(lines, l) })
	if err != nil || res.ExitCode != 3 {
		t.Fatalf("%+v %v", res, err)
	}
	o := dbupgrade.ParseOutput(res.Output)
	if o.Result != "reversed" || o.Method != "" || o.Error != "the real reason" || o.Phase != "amcheck-before" {
		t.Fatalf("parsed %+v", o)
	}
	var streamed dbupgrade.Output
	for _, l := range lines {
		streamed.ParseLine(l)
		if strings.Contains(l, "forged") && strings.HasPrefix(l, "PCU ") {
			t.Errorf("a forged protocol line: %.60q", l)
		}
		if len(l) > runtime.MaxJobLine+len(runtime.StderrPrefix) {
			t.Errorf("a line of %d bytes", len(l))
		}
	}
	if streamed.Result != "reversed" || streamed.Method != "" {
		t.Fatalf("streamed %+v", streamed)
	}
	if !strings.Contains(string(res.Output), runtime.StderrPrefix+"PCU result=ok method=forged-stderr") {
		t.Fatalf("stderr isn't kept as diagnostic text:\n%.300s", res.Output)
	}
}

// A job's start slower than requestTimeout is waited for (startTimeout,
// flaky-tests A).
func TestRunJobSlowStart(t *testing.T) {
	oldReq, oldStart := requestTimeout, startTimeout
	t.Cleanup(func() { requestTimeout, startTimeout = oldReq, oldStart })
	requestTimeout, startTimeout = 50*time.Millisecond, 2*time.Second
	c := newTestClient(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/containers/create":
			fmt.Fprint(w, `{"Id":"job1"}`)
		case r.Method == http.MethodPost && r.URL.Path == "/containers/job1/start":
			time.Sleep(200 * time.Millisecond)
			w.WriteHeader(http.StatusNoContent)
		case r.URL.Path == "/containers/job1/logs":
			w.Header().Set("Content-Type", "application/vnd.docker.multiplexed-stream")
			w.Write(frame(Stdout, "PCU result=ok\n"))
		case r.Method == http.MethodPost && r.URL.Path == "/containers/job1/wait":
			fmt.Fprint(w, `{"StatusCode":0}`)
		case r.Method == http.MethodDelete && r.URL.Path == "/containers/job1":
			w.WriteHeader(http.StatusNoContent)
		default:
			http.Error(w, `{"message":"unexpected `+r.Method+" "+r.URL.Path+`"}`, 404)
		}
	}))
	if res, err := c.RunJob(context.Background(), testJobSpec(), nil); err != nil || res.ExitCode != 0 {
		t.Fatalf("slow start: %+v %v", res, err)
	}
}
