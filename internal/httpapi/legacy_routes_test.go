package httpapi

import (
	"encoding/json"
	"io/fs"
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

// legacyRegexps: the table's regexes the root page of app follows.
func legacyRegexps(t *testing.T, app string) []*regexp.Regexp {
	t.Helper()
	var res []*regexp.Regexp
	for _, e := range legacyTable(t) {
		for _, f := range e.From {
			if f == app {
				res = append(res, regexp.MustCompile(e.Hash))
			}
		}
	}
	return res
}

func anyMatch(res []*regexp.Regexp, s string) bool {
	for _, re := range res {
		if re.MatchString(s) {
			return true
		}
	}
	return false
}

// emittedPeopleHashes: every people-page hash the Hub's Go code builds
// (s.peopleHome() + "#…": MCP invite, sign-in help and directory links),
// by where it was found.
func emittedPeopleHashes(t *testing.T) map[string]string {
	t.Helper()
	out := map[string]string{}
	re := regexp.MustCompile(`peopleHome\(\) \+ ("#)`)
	root := filepath.Join("..", "..", "internal")
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".go") || strings.HasSuffix(p, "_test.go") {
			return err
		}
		b, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		for n, line := range strings.Split(string(b), "\n") {
			for _, m := range re.FindAllStringSubmatchIndex(line, -1) {
				out[expandHash(line[m[2]:])] = p + ":" + itoa(n+1)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

// TestEveryEmittedPeopleHashHasANewRoute: every people.<domain> hash the
// Hub hands out matches an entry the people root page follows.
func TestEveryEmittedPeopleHashHasANewRoute(t *testing.T) {
	res := legacyRegexps(t, "people")
	hashes := emittedPeopleHashes(t)
	for _, want := range []string{"invite?x", "people/x", "users/x?invite", "users/x?password", "myapps"} {
		if _, ok := hashes[want]; !ok {
			t.Errorf("no emitted people #%s found (the scan missed it, or the link moved): %v", want, hashes)
		}
	}
	var missing []string
	for h, at := range hashes {
		if !anyMatch(res, h) {
			missing = append(missing, "#"+h+" ("+at+")")
		}
	}
	sort.Strings(missing)
	for _, m := range missing {
		t.Errorf("%s matches no legacy.json entry the people page follows", m)
	}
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

// TestLegacyTableCoversPeopleRoutes: each hash regex of the old people
// page (directory.js's parseRoute and legacyUser, people.html's #invite)
// is an entry the people root page follows, but for the two split on
// purpose (the list and a page each get their own target); and each of
// its tabs (BUILTIN_TABS, people.html's extraTabs ids) is an old link
// that entry matches.
func TestLegacyTableCoversPeopleRoutes(t *testing.T) {
	have := map[string]bool{}
	for _, e := range legacyTable(t) {
		for _, f := range e.From {
			if f == "people" {
				have[e.Hash] = true
			}
		}
	}
	reshaped := map[string][]string{
		`^groups(?:/(.+))?$`:                      {`^groups/?$`, `^groups/(.+)$`},
		`^users/([^?]+)(?:\?(password|invite))?$`: {`^users/([^?]+)\?(password|invite)$`, `^users/([^?]+)$`},
	}
	lit := regexp.MustCompile(`/\^#((?:\\/|[^/])+)/`)
	n := 0
	for _, f := range []string{"directory.js", "people.html"} {
		for _, m := range lit.FindAllStringSubmatch(webAsset(t, f), -1) {
			n++
			src := "^" + strings.ReplaceAll(m[1], `\/`, `/`)
			want, ok := reshaped[src]
			if !ok {
				want = []string{src}
			}
			for _, w := range want {
				if !have[w] {
					t.Errorf("%s /^#%s/: legacy.json has no people entry %q", f, m[1], w)
				}
			}
		}
	}
	if n < 4 {
		t.Fatalf("found %d people hash regexes (want #people/, #groups, #users/, #invite)", n)
	}
	var tabs []string
	bt := regexp.MustCompile(`const BUILTIN_TABS = \[([^\]]*)\]`).FindStringSubmatch(webAsset(t, "directory.js"))
	if bt == nil {
		t.Fatal("directory.js lacks BUILTIN_TABS")
	}
	for _, m := range regexp.MustCompile(`'([a-z]+)'`).FindAllStringSubmatch(bt[1], -1) {
		tabs = append(tabs, m[1])
	}
	for _, m := range regexp.MustCompile(`\{ id: '([a-z]+)'`).FindAllStringSubmatch(webAsset(t, "people.html"), -1) {
		tabs = append(tabs, m[1])
	}
	if len(tabs) < 6 {
		t.Fatalf("found tabs %v (want people groups org setup myapps ssh)", tabs)
	}
	res := legacyRegexps(t, "people")
	for _, tab := range tabs {
		if !anyMatch(res, tab) {
			t.Errorf("people tab #%s matches no legacy.json entry the people page follows", tab)
		}
	}
}
