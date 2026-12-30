package host

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	na "github.com/portcullis/hub/internal/nodeagent"
)

// TestAgentUpgrade (Task 30 fix round 1): nodeadm names the sums; the
// node downloads its architecture's binary from nodeadm's public path,
// installs it only when its sha256 is the named one, answers "upgraded"
// and restarts its unit; the same binary again is "current" (no
// download); a wrong sum installs nothing; the first node (adopted)
// refuses; only nodeadm.control may ask.
func TestAgentUpgrade(t *testing.T) {
	r := newRig(t, "agent")
	newBin := []byte("#!/bin/sh\necho new nodeagent\n")
	sum := sha256.Sum256(newBin)
	good := hex.EncodeToString(sum[:])
	var gets []string
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		gets = append(gets, q.URL.Path)
		if q.URL.Path != "/node/nodeagent-"+runtime.GOARCH {
			http.NotFound(w, q)
			return
		}
		w.Write(newBin)
	}))
	t.Cleanup(srv.Close)
	setEndpoint(t, r, srv.URL+"/node")
	r.a.cfg.HTTP = srv.Client()
	writeFile(t, r.root, AgentBinary, "old nodeagent\n", 0o755)
	s := r.server()
	other := strings.Repeat("0", 64)
	body := func(s string) string {
		if runtime.GOARCH == "arm64" {
			return `{"amd64":"` + other + `","arm64":"` + s + `","hostcare_amd64":"` + other + `","hostcare_arm64":"` + other + `"}`
		}
		return `{"amd64":"` + s + `","arm64":"` + other + `","hostcare_amd64":"` + other + `","hostcare_arm64":"` + other + `"}`
	}
	bin := filepath.Join(r.root, AgentBinary)
	// A sum the download doesn't have: nothing installed, no restart.
	if code, out := do(t, r.client(r.ca, na.CNNodeadm), "POST", s.URL+"/v1/agent/upgrade", body(strings.Repeat("e", 64))); code != 502 {
		t.Fatalf("a wrong sum: %d %s", code, out)
	}
	if b, _ := os.ReadFile(bin); string(b) != "old nodeagent\n" {
		t.Fatalf("a wrong sum replaced the binary: %q", b)
	}
	// Only nodeadm.control.
	if code, _ := do(t, r.client(r.ca, na.CNHub), "POST", s.URL+"/v1/agent/upgrade", body(good)); code != 403 {
		t.Fatalf("the Hub may upgrade: %d", code)
	}
	code, out := do(t, r.client(r.ca, na.CNNodeadm), "POST", s.URL+"/v1/agent/upgrade", body(good))
	if code != 200 || !strings.Contains(out, `"state":"upgraded"`) {
		t.Fatalf("upgrade: %d %s", code, out)
	}
	if b, _ := os.ReadFile(bin); string(b) != string(newBin) {
		t.Fatalf("the binary %q", b)
	}
	if fi, _ := os.Stat(bin); fi.Mode().Perm() != 0o755 {
		t.Fatalf("mode %v", fi.Mode())
	}
	deadline := time.Now().Add(3 * time.Second)
	for !r.ran("systemctl restart --no-block " + UnitName) {
		if time.Now().After(deadline) {
			t.Fatal("the unit wasn't restarted")
		}
		time.Sleep(20 * time.Millisecond)
	}
	n := len(gets)
	if code, out := do(t, r.client(r.ca, na.CNNodeadm), "POST", s.URL+"/v1/agent/upgrade", body(good)); code != 200 || !strings.Contains(out, `"state":"current"`) || len(gets) != n {
		t.Fatalf("the same binary again: %d %s (downloads %d → %d)", code, out, n, len(gets))
	}
	if code, _ := do(t, r.client(r.ca, na.CNNodeadm), "POST", s.URL+"/v1/agent/upgrade", `{"amd64":"x","arm64":"y","hostcare_amd64":"x","hostcare_arm64":"y"}`); code != 400 {
		t.Fatalf("malformed sums: %d", code)
	}
	// The first node is the CLI's.
	r.a.mu.Lock()
	r.a.st.Adopted = true
	r.a.mu.Unlock()
	if code, _ := do(t, r.client(r.ca, na.CNNodeadm), "POST", s.URL+"/v1/agent/upgrade", body(strings.Repeat("d", 64))); code != 409 {
		t.Fatalf("an adopted node: %d", code)
	}
	_ = context.Background()
}

// ran: the fake runner saw this command line.
func (r *rig) ran(line string) bool {
	r.run.mu.Lock()
	defer r.run.mu.Unlock()
	for _, c := range r.run.cmds {
		if strings.Join(append([]string{c.Name}, c.Args...), " ") == line {
			return true
		}
	}
	return false
}

// upgradeRig is a node whose nodeagent binary is the one nodeadm serves
// (so only hostcare can differ) and a fake nodeadm serving both binaries.
type upgradeRig struct {
	*rig
	agentSum, hcSum string
	newHC           []byte
	mu              sync.Mutex
	gets            []string
}

func newUpgradeRig(t *testing.T) *upgradeRig {
	r := &upgradeRig{rig: newRig(t, "agent")}
	agentBin := []byte("nodeagent as served\n")
	r.newHC = []byte("#!/bin/sh\necho new hostcare\n")
	r.agentSum, r.hcSum = sha256hex(agentBin), sha256hex(r.newHC)
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		r.mu.Lock()
		r.gets = append(r.gets, q.URL.Path)
		r.mu.Unlock()
		switch q.URL.Path {
		case "/node/nodeagent-" + runtime.GOARCH:
			w.Write(agentBin)
		case "/node/hostcare-" + runtime.GOARCH:
			w.Write(r.newHC)
		default:
			http.NotFound(w, q)
		}
	}))
	t.Cleanup(srv.Close)
	setEndpoint(t, r.rig, srv.URL+"/node")
	r.a.cfg.HTTP = srv.Client()
	writeFile(t, r.root, AgentBinary, string(agentBin), 0o755)
	return r
}

func sha256hex(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

func (r *upgradeRig) body(agent, hc string) string {
	return `{"amd64":"` + agent + `","arm64":"` + agent + `","hostcare_amd64":"` + hc + `","hostcare_arm64":"` + hc + `"}`
}

func (r *upgradeRig) fetched(path string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Contains(r.gets, path)
}

// upgrade_replaces_hostcare: a node with host care on takes nodeadm's
// hostcare (temp + rename, 0755); a wrong sum replaces nothing; the same
// binaries again are current.
func TestUpgradeReplacesHostcare(t *testing.T) {
	r := newUpgradeRig(t)
	writeFile(t, r.root, HostCareBinary, "old hostcare\n", 0o755)
	s := r.server()
	c := r.client(r.ca, na.CNNodeadm)
	if code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, strings.Repeat("e", 64))); code != 502 {
		t.Fatalf("a wrong hostcare sum: %d %s", code, out)
	}
	bin := filepath.Join(r.root, HostCareBinary)
	if b, _ := os.ReadFile(bin); string(b) != "old hostcare\n" {
		t.Fatalf("a wrong sum replaced hostcare: %q", b)
	}
	code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, r.hcSum))
	if code != 200 || !strings.Contains(out, `"state":"upgraded"`) {
		t.Fatalf("upgrade: %d %s", code, out)
	}
	if b, _ := os.ReadFile(bin); string(b) != string(r.newHC) {
		t.Fatalf("hostcare %q", b)
	}
	if fi, _ := os.Stat(bin); fi.Mode().Perm() != 0o755 {
		t.Fatalf("mode %v", fi.Mode())
	}
	if m, _ := filepath.Glob(filepath.Join(filepath.Dir(bin), ".hostcare*")); len(m) != 0 {
		t.Fatalf("a temp file left: %v", m)
	}
	if code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, r.hcSum)); code != 200 || !strings.Contains(out, `"state":"current"`) {
		t.Fatalf("again: %d %s", code, out)
	}
	if code, _ := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, "x")); code != 400 {
		t.Fatalf("a malformed hostcare sum: %d", code)
	}
	if code, _ := do(t, c, "POST", s.URL+"/v1/agent/upgrade", `{"amd64":"`+r.agentSum+`","arm64":"`+r.agentSum+`"}`); code != 400 {
		t.Fatalf("without the hostcare sums: %d", code)
	}
}

// R18 M7: a hostcare replacement while the host-care lock is held (a
// round or a local switch running) answers 503 and changes nothing;
// nodeadm's retry after the lock is free replaces it.
func TestUpgradeHostcare503WhileLocked(t *testing.T) {
	r := newUpgradeRig(t)
	writeFile(t, r.root, HostCareBinary, "old hostcare\n", 0o755)
	s := r.server()
	c := r.client(r.ca, na.CNNodeadm)
	rel, err := r.a.hcLock(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, r.hcSum))
	if code != 503 {
		t.Fatalf("under the lock: %d %s", code, out)
	}
	if b, _ := os.ReadFile(filepath.Join(r.root, HostCareBinary)); string(b) != "old hostcare\n" {
		t.Fatalf("replaced under the lock: %q", b)
	}
	r.mu.Lock()
	gets := slices.Clone(r.gets)
	r.mu.Unlock()
	if slices.Contains(gets, "/node/hostcare-"+runtime.GOARCH) {
		t.Fatalf("downloaded under the lock: %v", gets)
	}
	rel()
	if code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, r.hcSum)); code != 200 || !strings.Contains(out, `"state":"upgraded"`) {
		t.Fatalf("after the lock: %d %s", code, out)
	}
	if b, _ := os.ReadFile(filepath.Join(r.root, HostCareBinary)); string(b) != string(r.newHC) {
		t.Fatalf("hostcare %q", b)
	}
}

// upgrade_hostcare_only_no_restart (P4): only hostcare changed →
// "upgraded", the nodeagent's unit isn't restarted; with the nodeagent
// changed too it is.
func TestUpgradeHostcareOnlyNoRestart(t *testing.T) {
	r := newUpgradeRig(t)
	writeFile(t, r.root, HostCareBinary, "old hostcare\n", 0o755)
	s := r.server()
	c := r.client(r.ca, na.CNNodeadm)
	code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, r.hcSum))
	if code != 200 || !strings.Contains(out, `"state":"upgraded"`) {
		t.Fatalf("upgrade: %d %s", code, out)
	}
	time.Sleep(800 * time.Millisecond) // past the restart's delay
	if r.ran("systemctl restart --no-block " + UnitName) {
		t.Fatal("a hostcare-only upgrade restarted the nodeagent")
	}
	if r.fetched("/node/nodeagent-" + runtime.GOARCH) {
		t.Fatal("the nodeagent was downloaded")
	}
	// The nodeagent changed as well: restarted.
	writeFile(t, r.root, AgentBinary, "an older nodeagent\n", 0o755)
	writeFile(t, r.root, HostCareBinary, "old hostcare\n", 0o755)
	if code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, r.hcSum)); code != 200 || !strings.Contains(out, `"state":"upgraded"`) {
		t.Fatalf("both: %d %s", code, out)
	}
	deadline := time.Now().Add(3 * time.Second)
	for !r.ran("systemctl restart --no-block " + UnitName) {
		if time.Now().After(deadline) {
			t.Fatal("the upgraded nodeagent wasn't restarted")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// upgrade_skips_hostcare_when_absent (P5): no hostcare binary (host care
// off) → the hostcare sums ignored, nothing installed or downloaded; the
// answer is the nodeagent's alone. Nor while a disable is in progress.
func TestUpgradeSkipsHostcareWhenAbsent(t *testing.T) {
	r := newUpgradeRig(t)
	s := r.server()
	c := r.client(r.ca, na.CNNodeadm)
	code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, r.hcSum))
	if code != 200 || !strings.Contains(out, `"state":"current"`) {
		t.Fatalf("upgrade: %d %s", code, out)
	}
	if _, err := os.Lstat(filepath.Join(r.root, HostCareBinary)); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("hostcare installed on a node without it: %v", err)
	}
	if r.fetched("/node/hostcare-" + runtime.GOARCH) {
		t.Fatal("hostcare was downloaded")
	}
	writeFile(t, r.root, HostCareBinary, "old hostcare\n", 0o755)
	writeFile(t, r.root, hcDisabling, "", 0o600)
	if code, out := do(t, c, "POST", s.URL+"/v1/agent/upgrade", r.body(r.agentSum, r.hcSum)); code != 200 || !strings.Contains(out, `"state":"current"`) {
		t.Fatalf("while disabling: %d %s", code, out)
	}
	if b, _ := os.ReadFile(filepath.Join(r.root, HostCareBinary)); string(b) != "old hostcare\n" {
		t.Fatalf("hostcare replaced while a disable is in progress: %q", b)
	}
}
