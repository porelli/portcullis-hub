package httpapi

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"testing"
)

// The new UI's old-link table (ui/packages/routes/legacy.json): each old
// hash link becomes a query-parameter route of the Next export. The
// regexes stay in the subset Go's regexp shares with JavaScript.

type legacyEntry struct {
	Hash     string      `json:"hash"`
	To       string      `json:"to"`
	App      string      `json:"app"`
	From     []string    `json:"from"`
	Examples [][2]string `json:"examples"`
}

func legacyTable(t *testing.T) []legacyEntry {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "ui", "packages", "routes", "legacy.json"))
	if err != nil {
		t.Fatal(err)
	}
	var out []legacyEntry
	if err := json.Unmarshal(b, &out); err != nil {
		t.Fatalf("legacy.json: %v", err)
	}
	return out
}

// TestEveryEmittedHashHasANewRoute: every hash the Hub hands out (the
// collector of TestEmittedHashesRoute: notifications, mail, CLI output,
// MCP text and the old page's own links) matches an entry the Hub's root
// page follows, so no old link lands on nothing after the cutover.
func TestEveryEmittedHashHasANewRoute(t *testing.T) {
	table := legacyTable(t)
	var res []*regexp.Regexp
	for _, e := range table {
		re, err := regexp.Compile(e.Hash)
		if err != nil {
			t.Fatalf("legacy.json %q: %v", e.Hash, err)
		}
		for _, ex := range e.Examples {
			if !re.MatchString(ex[0]) {
				t.Errorf("legacy.json %q: its example #%s doesn't match in Go", e.Hash, ex[0])
			}
		}
		for _, f := range e.From {
			if f == "hub" {
				res = append(res, re)
			}
		}
	}
	hashes := emittedHashes(t)
	if len(hashes) < 10 {
		t.Fatalf("only %d emitted hashes collected", len(hashes))
	}
	var missing []string
	for h, at := range hashes {
		// As in TestEmittedHashesRoute: a variable view or section is one
		// of the route's.
		probe := strings.NewReplacer("usage/x", "usage/storage", "access/x", "access/vpn").Replace(h)
		ok := false
		for _, re := range res {
			if re.MatchString(probe) {
				ok = true
				break
			}
		}
		if !ok {
			missing = append(missing, "#"+h+" ("+at+")")
		}
	}
	sort.Strings(missing)
	for _, m := range missing {
		t.Errorf("%s matches no legacy.json entry the Hub follows", m)
	}
}

// TestLegacyTableCoversHubRoutes: each regex of the old page's ROUTES is
// an entry the Hub follows, but for the two that were reshaped on purpose:
// the empty hash renders the new root page (only #apps redirects), and the
// Settings forms are one entry per subtab (each keeps its own params).
func TestLegacyTableCoversHubRoutes(t *testing.T) {
	block, _ := hubRoutes(t)
	have := map[string]bool{}
	for _, e := range legacyTable(t) {
		for _, f := range e.From {
			if f == "hub" {
				have[e.Hash] = true
			}
		}
	}
	reshaped := map[string][]string{
		`^(?:apps)?$`:                   {`^apps$`},
		`^settings/(network|ai)\?(.+)$`: {`^settings/network\?(.+)$`, `^settings/ai\?(.+)$`},
	}
	for _, m := range regexp.MustCompile(`(?m)^      \[/(.+?)/, `).FindAllStringSubmatch(block, -1) {
		src := strings.ReplaceAll(m[1], `\/`, `/`)
		want, ok := reshaped[src]
		if !ok {
			want = []string{src}
		}
		for _, w := range want {
			if !have[w] {
				t.Errorf("ROUTES /%s/: legacy.json has no Hub entry %q", m[1], w)
			}
		}
	}
}
