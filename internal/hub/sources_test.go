package hub

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/portcullis/hub/internal/state"
	"github.com/portcullis/hub/internal/templates"
)

// credSourceURL is a source URL stored with a credential (state.yaml
// written by hand, or before AddSource split credentials off).
const credSourceURL = "https://bob:ghp_x1@git.example.org/me/t.git?private_token=y#z"

func TestCleanSourceURL(t *testing.T) {
	for _, c := range []struct{ in, want string }{
		{credSourceURL, "https://git.example.org/me/t.git"},
		{"https://tok@host/r.git", "https://host/r.git"},
		{"ssh://git@host:2222/r.git", "ssh://host:2222/r.git"},
		{"git@github.com:me/t.git", "git@github.com:me/t.git"},
		{"tok@host:me/t.git?private_token=y", "(invalid URL)"},
		{"git@host:me/t.git#ghp_x1", "(invalid URL)"},
		{"-x", "(invalid URL)"},
		{"", "(invalid URL)"},
		{"https:///no-host", "(invalid URL)"},
	} {
		if got := CleanSourceURL(c.in); got != c.want {
			t.Errorf("CleanSourceURL(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

// TestSourceViews: the default source is marked, a credential (in the
// stored URL, or in its file) is a flag and never text, and apps lists
// the enabled instances whose template comes from the source, sorted.
func TestSourceViews(t *testing.T) {
	h, _ := newSourceHub(t)
	if err := h.saveSourceCred("private", &sourceCredential{Username: "u", Password: "p"}); err != nil {
		t.Fatal(err)
	}
	h.mu.Lock()
	h.st.Sources = []state.Source{
		{Name: DefaultSourceName, URL: "https://github.com/example/templates.git", Path: "/data/repos/portcullis"},
		{Name: "my-templates", URL: credSourceURL, Path: "/data/repos/my-templates"},
		{Name: "private", URL: "https://git.example.org/me/p.git", Path: "/data/repos/private"},
		{Name: "scp", URL: "git@github.com:me/t.git", Path: "/data/repos/scp"},
		{Name: "scp-query", URL: "tok@host:me/t.git?private_token=y", Path: "/data/repos/scp-query"},
	}
	h.instances = []templates.Template{
		{ID: "wiki-team", Source: "my-templates"},
		{ID: "recipes", Source: "my-templates"},
		{ID: "old-notes", Source: "my-templates"},
		{ID: "grafana", Source: DefaultSourceName},
	}
	h.st.Enabled = []string{"wiki-team", "grafana", "recipes"}
	h.mu.Unlock()

	got := h.SourceViews()
	want := []SourceView{
		{Name: DefaultSourceName, URL: "https://github.com/example/templates.git", Default: true, Apps: []string{"grafana"}},
		{Name: "my-templates", URL: "https://git.example.org/me/t.git", Credentials: true, Apps: []string{"recipes", "wiki-team"}},
		{Name: "private", URL: "https://git.example.org/me/p.git", Credentials: true, Apps: []string{}},
		{Name: "scp", URL: "git@github.com:me/t.git", Apps: []string{}},
		{Name: "scp-query", URL: "(invalid URL)", Credentials: true, Apps: []string{}},
	}
	if len(got) != len(want) {
		t.Fatalf("SourceViews = %+v", got)
	}
	for i := range want {
		g, w := got[i], want[i]
		if g.Name != w.Name || g.URL != w.URL || g.Credentials != w.Credentials || g.Default != w.Default || !slices.Equal(g.Apps, w.Apps) || g.Apps == nil {
			t.Errorf("SourceViews[%d] = %+v, want %+v", i, g, w)
		}
	}
	b, _ := json.Marshal(got)
	for _, bad := range []string{"bob", "ghp_x1", "private_token", `"path"`, "/data/repos", "null"} {
		if strings.Contains(string(b), bad) {
			t.Errorf("SourceViews JSON holds %q: %s", bad, b)
		}
	}
	if !strings.Contains(string(b), `"apps":[]`) {
		t.Errorf("no empty apps list: %s", b)
	}
}

// TestSourceCredentialsFlag: what counts as a credential in a stored URL.
func TestSourceCredentialsFlag(t *testing.T) {
	for u, want := range map[string]bool{
		"https://user:pass@host/r.git": true,
		"https://token@host/r.git":     true,
		"http://token@host/r.git":      true,
		"https://host/r.git?t=1":       true,
		"ssh://git@host/r.git?t=1":     true,
		"ssh://git:pw@host/r.git":      true,
		"ssh://git@host:2222/r.git":    false,
		"git@github.com:me/t.git":      false,
		"tok@host:me/t.git?t=1":        true,
		"git@host:me/t.git#tok":        true,
		"https://host/r.git":           false,
		"https://host/r.git#frag":      false,
		"-x":                           false,
	} {
		if got := urlCarriesCredentials(u); got != want {
			t.Errorf("urlCarriesCredentials(%q) = %v, want %v", u, got, want)
		}
	}
}
