package main

import (
	"bytes"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/portcullis/hub/internal/hub"
)

// hostCareSocket serves the control socket's host-care routes: each
// request recorded, answered by answer.
func hostCareSocket(t *testing.T, answer func(w http.ResponseWriter, r *http.Request, body string)) (string, func() []string) {
	t.Helper()
	dir, err := os.MkdirTemp("", "hc")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	sock := filepath.Join(dir, "s.sock")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var got []string
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		got = append(got, r.Method+" "+r.URL.Path+" "+string(b))
		mu.Unlock()
		answer(w, r, string(b))
	})}
	go srv.Serve(l)
	t.Cleanup(func() { srv.Close() })
	return sock, func() []string {
		mu.Lock()
		defer mu.Unlock()
		return append([]string(nil), got...)
	}
}

// hub_hostcare_cli_cluster_off: `cluster off` is the Hub's off for "*",
// `node <id> off` for that node, with the operator's actor; a refusal is
// its text and 1, a Hub error 3. --actor cli:<user> is required (R24).
func TestHubHostCareCLIClusterOff(t *testing.T) {
	refuse := 0
	sock, got := hostCareSocket(t, func(w http.ResponseWriter, r *http.Request, _ string) {
		switch refuse {
		case 404:
			http.Error(w, "unknown server", 404)
		case 502:
			http.Error(w, "nodeadm doesn't answer", 502)
		default:
			w.WriteHeader(204)
		}
	})
	var stdout, stderr bytes.Buffer
	if code := hostCareMain([]string{"cluster", "off", "--actor", "cli:pc"}, nil, &stdout, &stderr, sock); code != 0 || stdout.Len() != 0 {
		t.Fatalf("cluster off: %d %q %q", code, stdout.String(), stderr.String())
	}
	if code := hostCareMain([]string{"node", "n2", "off", "--actor", "cli:ops"}, nil, &stdout, &stderr, sock); code != 0 {
		t.Fatalf("node off: %d %q", code, stderr.String())
	}
	refuse = 404
	if code := hostCareMain([]string{"node", "n9", "off", "--actor", "cli:pc"}, nil, &stdout, &stderr, sock); code != 1 || !strings.Contains(stderr.String(), "unknown server") {
		t.Fatalf("unknown: %d %q", code, stderr.String())
	}
	refuse = 502
	if code := hostCareMain([]string{"cluster", "off", "--actor", "cli:pc"}, nil, &stdout, &stderr, sock); code != 3 {
		t.Fatalf("502: %d", code)
	}
	want := []string{
		`POST /host/hostcare/off {"actor":"cli:pc","node":"*"}`,
		`POST /host/hostcare/off {"actor":"cli:ops","node":"n2"}`,
		`POST /host/hostcare/off {"actor":"cli:pc","node":"n9"}`,
		`POST /host/hostcare/off {"actor":"cli:pc","node":"*"}`,
	}
	if g := got(); strings.Join(g, "\n") != strings.Join(want, "\n") {
		t.Fatalf("requests:\n%s", strings.Join(g, "\n"))
	}
	for _, bad := range [][]string{nil, {"cluster"}, {"cluster", "off", "x"}, {"node", "off"}, {"node", "N2", "off"}, {"node", "n2"},
		{"cluster", "off"}, {"node", "n2", "off"}, {"cluster", "off", "--actor", "cli:host", "x"},
		{"cluster", "off", "--actor", "alice"}, {"cluster", "off", "--actor"}, {"status", "--yaml"}, {"settings", "x"}, {"enable"}} {
		if code := hostCareMain(bad, nil, &stdout, &stderr, sock); code != 2 {
			t.Errorf("%v: %d", bad, code)
		}
	}
	if len(got()) != 4 {
		t.Errorf("usage errors reached the Hub: %v", got())
	}
	os.Remove(sock)
	if code := hostCareMain([]string{"cluster", "off", "--actor", "cli:pc"}, nil, &stdout, &stderr, sock); code != 3 || !strings.Contains(stderr.String(), "the Hub isn't running") {
		t.Fatalf("no socket: %d %q", code, stderr.String())
	}
}

// hub_hostcare_cli_on_refused: there is no on; the on-node text, exit 2,
// nothing sent.
func TestHubHostCareCLIOnRefused(t *testing.T) {
	sock, got := hostCareSocket(t, func(w http.ResponseWriter, r *http.Request, _ string) { w.WriteHeader(204) })
	for _, args := range [][]string{{"cluster", "on"}, {"node", "n2", "on"}, {"cluster", "on", "--actor", "cli:pc"}} {
		var stdout, stderr bytes.Buffer
		if code := hostCareMain(args, nil, &stdout, &stderr, sock); code != 2 || strings.TrimSpace(stderr.String()) != hub.HostCareOnNodeText || stdout.Len() != 0 {
			t.Errorf("%v: %d %q", args, code, stderr.String())
		}
	}
	if len(got()) != 0 {
		t.Fatalf("sent %v", got())
	}
}

// settings goes from stdin as it is; status prints the JSON or one line
// per node.
func TestHubHostCareCLISettingsAndStatus(t *testing.T) {
	// R34: the answer carries the cluster's stored settings (or null); --json
	// passes it through as it is, the text form lists the nodes.
	const status = `{"nodes":[{"node":"n1","enabled":false,"status":null,"last_off":null},{"node":"n2","enabled":false,"status":null,"last_off":{"actor":"alice","at":"2026-12-27T12:00:00Z"}}],` +
		`"settings":{"v":1,"seq":3,"mode":"C","window":{"days":["sun"],"start":"03:00","minutes":120},"grace_days":14,"updates":"security","written_at":"2026-12-27T00:00:00Z","actor":"cli:pc"}}`
	sock, got := hostCareSocket(t, func(w http.ResponseWriter, r *http.Request, body string) {
		if r.Method == "GET" {
			w.Write([]byte(status))
			return
		}
		w.Write([]byte(`{"seq":8}`))
	})
	var stdout, stderr bytes.Buffer
	doc := `{"v":1,"seq":1,"mode":"C"}`
	if code := hostCareMain([]string{"settings"}, strings.NewReader(doc), &stdout, &stderr, sock); code != 0 || stdout.String() != `{"seq":8}` {
		t.Fatalf("settings: %d %q %q", code, stdout.String(), stderr.String())
	}
	if g := got(); g[0] != "PUT /host/hostcare/settings "+doc {
		t.Fatalf("request %q", g[0])
	}
	if code := hostCareMain([]string{"settings"}, strings.NewReader(strings.Repeat(" ", 4097)), &stdout, &stderr, sock); code != 2 || len(got()) != 1 {
		t.Fatalf("oversized: %d", code)
	}
	stdout.Reset()
	if code := hostCareMain([]string{"status", "--json"}, nil, &stdout, &stderr, sock); code != 0 || stdout.String() != status {
		t.Fatalf("json: %d %q", code, stdout.String())
	}
	stdout.Reset()
	if code := hostCareMain([]string{"status"}, nil, &stdout, &stderr, sock); code != 0 ||
		stdout.String() != "n1: off\nn2: off (turned off by alice at 2026-12-27T12:00:00Z)\n" {
		t.Fatalf("text: %d %q", code, stdout.String())
	}
}

// R30: the Hub's 409 seq exhausted is exit 1 with its text, nothing on
// stdout.
func TestHubHostCareCLISettingsSeqExhausted(t *testing.T) {
	sock, _ := hostCareSocket(t, func(w http.ResponseWriter, _ *http.Request, _ string) {
		http.Error(w, hub.HostCareSeqExhaustedText, http.StatusConflict)
	})
	var stdout, stderr bytes.Buffer
	if code := hostCareMain([]string{"settings"}, strings.NewReader(`{"v":1}`), &stdout, &stderr, sock); code != 1 ||
		strings.TrimSpace(stderr.String()) != hub.HostCareSeqExhaustedText || stdout.Len() != 0 {
		t.Fatalf("exhausted: %d %q %q", code, stdout.String(), stderr.String())
	}
}
