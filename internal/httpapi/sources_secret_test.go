package httpapi

import (
	"bytes"
	"encoding/json"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

type lockedLog struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

// TestFailedSourceCloneNoSecretInAPI: POST /api/sources/add with a
// credential in the URL, whose clone fails (a git on PATH that echoes
// the URL with its credential and the bare token): the credential is in
// no git argv, not in the answer, the audit, the Hub log or GET
// /api/sources.
func TestFailedSourceCloneNoSecretInAPI(t *testing.T) {
	const marker = "srcAPIFAILMARKER4e2a"
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	bin, rec := t.TempDir(), filepath.Join(t.TempDir(), "argv")
	os.WriteFile(filepath.Join(bin, "git"), []byte("#!"+sh+"\nfor a in \"$@\"; do printf '%s\\n' \"$a\" >> "+rec+"; done\n"+
		"echo \"fatal: unable to access 'https://u:"+marker+"@git.example.invalid/x.git/': 403\" >&2\necho \"remote: "+marker+"\" >&2\nexit 128\n"), 0o755)
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	logs := &lockedLog{}
	prev := log.Writer()
	log.SetOutput(logs)
	t.Cleanup(func() { log.SetOutput(prev) })

	e := newInstEnv(t)
	for _, u := range []string{"https://u:" + marker + "@git.example.invalid/x.git", "https://" + marker + "@git.example.invalid/x.git"} {
		b, _ := json.Marshal(map[string]string{"name": "priv", "url": u})
		code, body := e.do(t, "root", "POST", "/api/sources/add", string(b))
		if code < 400 || strings.Contains(body, marker) || !strings.Contains(body, "git clone failed") {
			t.Errorf("POST /api/sources/add = %d %s", code, body)
		}
	}
	code, body := e.do(t, "root", "GET", "/api/sources", "")
	if code != 200 || strings.Contains(body, marker) {
		t.Errorf("GET /api/sources = %d %s", code, body)
	}
	argv, _ := os.ReadFile(rec)
	if len(argv) == 0 || strings.Contains(string(argv), marker) {
		t.Errorf("git argv:\n%s", argv)
	}
	audit, _ := os.ReadFile(e.audit)
	if !strings.Contains(string(audit), "source.add") || strings.Contains(string(audit), marker) {
		t.Errorf("audit:\n%s", audit)
	}
	if l := logs.String(); !strings.Contains(l, "git clone priv") || strings.Contains(l, marker) {
		t.Errorf("log:\n%s", l)
	}
}
