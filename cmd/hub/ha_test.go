package main

import (
	"bytes"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestHubHAChecklist: `hub ha checklist` prints GET /host/ha's answer;
// a refusal (Docker: 404, or the page's 409) is the text on stderr and 1;
// anything else is usage (2).
func TestHubHAChecklist(t *testing.T) {
	dir, err := os.MkdirTemp("", "ha")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	var stdout, stderr bytes.Buffer
	if code := haMain([]string{"checklist"}, &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "the Hub isn't running") {
		t.Fatalf("no socket: %d %q", code, stderr.String())
	}
	for _, bad := range [][]string{nil, {"enable"}, {"checklist", "x"}} {
		if code := haMain(bad, &stdout, &stderr, sock); code != 2 {
			t.Errorf("%v: %d", bad, code)
		}
	}
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	refuse := false
	var paths []string
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.Method+" "+r.URL.Path)
		if refuse {
			http.Error(w, "high availability needs Kubernetes", 409)
			return
		}
		w.Write([]byte(`{"experimental":true,"command":"./portcullis ha enable"}`))
	})}
	go srv.Serve(l)
	defer srv.Close()
	stdout.Reset()
	stderr.Reset()
	if code := haMain([]string{"checklist"}, &stdout, &stderr, sock); code != 0 || stdout.String() != `{"experimental":true,"command":"./portcullis ha enable"}` {
		t.Errorf("checklist: %d %q %q", code, stdout.String(), stderr.String())
	}
	refuse = true
	stdout.Reset()
	if code := haMain([]string{"checklist"}, &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "needs Kubernetes") || stdout.Len() != 0 {
		t.Errorf("refused: %d %q", code, stderr.String())
	}
	// Q8: an answer cut mid-stream, or over the bound: 1, nothing printed.
	refuse = false
	haAnswerMax = 10
	stdout.Reset()
	stderr.Reset()
	if code := haMain([]string{"checklist"}, &stdout, &stderr, sock); code != 1 || stdout.Len() != 0 || !strings.Contains(stderr.String(), "the Hub's answer was cut: over 10 bytes") {
		t.Errorf("over the bound: %d %q %q", code, stdout.String(), stderr.String())
	}
	haAnswerMax = 4 << 20
	if strings.Join(paths, "|") != "GET /host/ha|GET /host/ha|GET /host/ha" {
		t.Errorf("requests %q", paths)
	}
}

// TestHubHAChecklistCutAnswer (Q8): a body cut mid-stream (the
// connection closed before Content-Length) is 1, nothing printed.
func TestHubHAChecklistCutAnswer(t *testing.T) {
	dir, err := os.MkdirTemp("", "ha")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", "1000")
		w.Write([]byte(`{"experimental":tr`))
		w.(http.Flusher).Flush()    // the headers and part of the body are out
		panic(http.ErrAbortHandler) // the connection drops mid-body
	})}
	go srv.Serve(l)
	defer srv.Close()
	var stdout, stderr bytes.Buffer
	if code := haMain([]string{"checklist"}, &stdout, &stderr, sock); code != 1 || stdout.Len() != 0 || !strings.Contains(stderr.String(), "the Hub's answer was cut") {
		t.Errorf("cut: %d %q %q", code, stdout.String(), stderr.String())
	}
}

// TestHubHAMaintenance: `hub ha maintenance <node> on|off [--confirm]`
// posts the body to /host/ha/maintenance and prints the answer; a 4xx is
// 1 with the text, usage 2.
func TestHubHAMaintenance(t *testing.T) {
	dir, err := os.MkdirTemp("", "ha")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	var stdout, stderr bytes.Buffer
	for _, bad := range [][]string{{"maintenance"}, {"maintenance", "n2"}, {"maintenance", "n2", "up"}, {"maintenance", "Bad!", "on"},
		{"maintenance", "n2", "off", "--confirm"}, {"maintenance", "n2", "on", "--force"}} {
		if code := haMain(bad, &stdout, &stderr, sock); code != 2 {
			t.Errorf("%v: %d", bad, code)
		}
	}
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	var bodies []string
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		bodies = append(bodies, r.Method+" "+r.URL.Path+" "+string(b))
		if strings.Contains(string(b), `"confirm":false`) && strings.Contains(string(b), `"on":true`) {
			http.Error(w, "maintenance on n2 leaves 2 servers working (confirm to go on)", 409)
			return
		}
		w.Write([]byte(`{"node":"n2","on":true}`))
	})}
	go srv.Serve(l)
	defer srv.Close()
	if code := haMain([]string{"maintenance", "n2", "on"}, &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "confirm to go on") {
		t.Errorf("refused: %d %q", code, stderr.String())
	}
	if code := haMain([]string{"maintenance", "n2", "on", "--confirm"}, &stdout, &stderr, sock); code != 0 || stdout.String() != `{"node":"n2","on":true}` {
		t.Errorf("on: %d %q", code, stdout.String())
	}
	if len(bodies) != 2 || bodies[1] != `POST /host/ha/maintenance {"confirm":true,"node":"n2","on":true}` {
		t.Errorf("requests %q", bodies)
	}
}

// TestHubHADBHold: `hub ha db-hold on|off` posts {"on"} to
// /host/ha/db-hold and prints the answer; a 4xx is 1 with the text, a 5xx
// 3, usage 2.
func TestHubHADBHold(t *testing.T) {
	dir, err := os.MkdirTemp("", "ha")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	sock := filepath.Join(dir, "s.sock")
	var stdout, stderr bytes.Buffer
	for _, bad := range [][]string{{"db-hold"}, {"db-hold", "up"}, {"db-hold", "on", "--force"}} {
		if code := haMain(bad, &stdout, &stderr, sock); code != 2 {
			t.Errorf("%v: %d", bad, code)
		}
	}
	if code := haMain([]string{"db-hold", "on"}, &stdout, &stderr, sock); code != 3 {
		t.Errorf("no Hub: %d", code)
	}
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	var bodies []string
	refuse := 409
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		bodies = append(bodies, r.Method+" "+r.URL.Path+" "+string(b))
		if refuse != 0 {
			http.Error(w, "a revocation is under way ([n4]): revocation comes first", refuse)
			return
		}
		w.Write([]byte(`{"on":true,"until":"2026-12-09T12:00:00Z"}`))
	})}
	go srv.Serve(l)
	defer srv.Close()
	stderr.Reset()
	if code := haMain([]string{"db-hold", "on"}, &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "revocation comes first") {
		t.Errorf("refused: %d %q", code, stderr.String())
	}
	refuse = 502
	if code := haMain([]string{"db-hold", "on"}, &stdout, &stderr, sock); code != 3 {
		t.Errorf("5xx: %d", code)
	}
	refuse = 0
	stdout.Reset()
	if code := haMain([]string{"db-hold", "on"}, &stdout, &stderr, sock); code != 0 || !strings.Contains(stdout.String(), `"until"`) {
		t.Errorf("on: %d %q", code, stdout.String())
	}
	if code := haMain([]string{"db-hold", "off"}, &stdout, &stderr, sock); code != 0 {
		t.Errorf("off: %d", code)
	}
	if len(bodies) != 4 || bodies[2] != `POST /host/ha/db-hold {"on":true}` || bodies[3] != `POST /host/ha/db-hold {"on":false}` {
		t.Errorf("requests %q", bodies)
	}
}
