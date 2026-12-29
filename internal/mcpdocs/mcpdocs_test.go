package mcpdocs

import (
	"bytes"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// docsPages are the docs copies the Portcullis MCP serves (sync.sh),
// by their place in porelli/portcullis-docs.
var docsPages = []string{
	"guides/integration-contracts.md", "operations/hub.md", "operations/auth-policies.md",
	"operations/groups.md", "operations/backups.md", "operations/file-sharing.md",
	"operations/ai.md", "operations/servers.md", "guides/connect-your-ai.md", "operations/ssh-access.md",
	"operations/high-availability.md",
}

// TestDocsCopies: every page sync.sh copies is embedded, non-empty and a
// docs page (starts with a heading); nothing else is.
func TestDocsCopies(t *testing.T) {
	files, err := fs.Glob(Docs, "*.md")
	if err != nil {
		t.Fatal(err)
	}
	var want []string
	for _, p := range docsPages {
		want = append(want, filepath.Base(p))
	}
	slices.Sort(want)
	if !slices.Equal(files, want) {
		t.Errorf("embedded docs %v, want %v", files, want)
	}
	for _, f := range files {
		b, _ := fs.ReadFile(Docs, f)
		if len(b) < 1000 || !strings.HasPrefix(string(b), "# ") {
			t.Errorf("%s: %d bytes, not a docs page", f, len(b))
		}
	}
	sh, err := os.ReadFile("sync.sh")
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range docsPages {
		if !strings.Contains(string(sh), p) {
			t.Errorf("sync.sh doesn't copy %s", p)
		}
	}
}

// TestDocsCopiesInSync compares the copies with a docs checkout when
// PORTCULLIS_DOCS_DIR names one (run `go generate ./internal/mcpdocs` to
// refresh).
func TestDocsCopiesInSync(t *testing.T) {
	dir := os.Getenv("PORTCULLIS_DOCS_DIR")
	if dir == "" {
		t.Skip("PORTCULLIS_DOCS_DIR not set")
	}
	for _, p := range docsPages {
		src, err := os.ReadFile(filepath.Join(dir, "docs", p))
		if err != nil {
			t.Fatal(err)
		}
		got, _ := fs.ReadFile(Docs, filepath.Base(p))
		if !bytes.Equal(src, got) {
			t.Errorf("internal/mcpdocs/%s differs from %s: run go generate ./internal/mcpdocs", filepath.Base(p), p)
		}
	}
}
