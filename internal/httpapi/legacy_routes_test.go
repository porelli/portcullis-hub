package httpapi

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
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

// emittedEntry is one hash the old Hub handed out (legacy-emitted.json):
// the hash without its '#' (a variable part is "x"), the root page it
// landed on, and where the old code built it.
type emittedEntry struct {
	Hash  string `json:"hash"`
	From  string `json:"from"`
	WasAt string `json:"was_at"`
}

// legacyEmittedSHA256 pins legacy-emitted.json. The file was frozen at the
// cutover (Plan 11 Task 5) from the old Hub's collectors while web/ still
// existed: it is never regenerated, and this pin (and the counts below)
// are never edited — a change here means the list of old links that must
// keep landing was rewritten.
const (
	legacyEmittedSHA256 = "ee43695a5bbccae8d0ea050651149bfa9039536d19251ebb5bab68362ff5775c"
	legacyEmittedHub    = 26
	legacyEmittedPeople = 5
)

// TestLegacyEmittedFrozen: legacy-emitted.json is the frozen file, byte
// for byte, with its 26 Hub and 5 people hashes.
func TestLegacyEmittedFrozen(t *testing.T) {
	b, err := os.ReadFile(filepath.Join("..", "..", "ui", "packages", "routes", "legacy-emitted.json"))
	if err != nil {
		t.Fatal(err)
	}
	if got := fmt.Sprintf("%x", sha256.Sum256(b)); got != legacyEmittedSHA256 {
		t.Errorf("legacy-emitted.json changed (sha256 %s, frozen %s): it is never regenerated or edited", got, legacyEmittedSHA256)
	}
	if h, p := len(frozenEmitted(t, "hub")), len(frozenEmitted(t, "people")); h != legacyEmittedHub || p != legacyEmittedPeople {
		t.Errorf("legacy-emitted.json has %d hub / %d people hashes, frozen %d / %d", h, p, legacyEmittedHub, legacyEmittedPeople)
	}
}

// frozenEmitted is legacy-emitted.json's hashes landing on from's root
// page, by where they were built. The list was generated once from the
// old Hub (its pages' scripts and its Go code) before web/ went; it is
// never regenerated.
func frozenEmitted(t *testing.T, from string) map[string]string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "ui", "packages", "routes", "legacy-emitted.json"))
	if err != nil {
		t.Fatal(err)
	}
	var es []emittedEntry
	if err := json.Unmarshal(b, &es); err != nil {
		t.Fatalf("legacy-emitted.json: %v", err)
	}
	out := map[string]string{}
	for _, e := range es {
		if e.From != "hub" && e.From != "people" || e.Hash == "" || e.WasAt == "" {
			t.Fatalf("legacy-emitted.json: bad entry %+v", e)
		}
		if e.From == from {
			out[e.Hash] = e.WasAt
		}
	}
	return out
}

// TestEveryEmittedPeopleHashHasANewRoute: every people.<domain> hash the
// old Hub handed out (the frozen list) matches an entry the people root
// page follows.
func TestEveryEmittedPeopleHashHasANewRoute(t *testing.T) {
	res := legacyRegexps(t, "people")
	hashes := frozenEmitted(t, "people")
	for _, want := range []string{"invite?x", "people/x", "users/x?invite", "users/x?password", "myapps"} {
		if _, ok := hashes[want]; !ok {
			t.Errorf("legacy-emitted.json lacks the people #%s: %v", want, hashes)
		}
	}
	if len(hashes) < 5 {
		t.Fatalf("only %d emitted people hashes", len(hashes))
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

// TestEveryEmittedHashHasANewRoute: every hash the old Hub handed out
// (the frozen list: MCP text and the old page's own links, as
// the old TestEmittedHashesRoute's collector found them) matches an entry the
// Hub's root page follows, so no old link lands on nothing after the
// cutover.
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
	hashes := frozenEmitted(t, "hub")
	if len(hashes) < 10 {
		t.Fatalf("only %d emitted hashes collected", len(hashes))
	}
	var missing []string
	for h, at := range hashes {
		// As in the old TestEmittedHashesRoute: a variable view or section is one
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

// oldHubRoutes are the regexes of the old index.html's ROUTES table, as
// the old page read them (`\/` unescaped), frozen at the cutover (Plan 11
// Task 6) when web/ was deleted. Never edited: the old page is gone.
var oldHubRoutes = []string{
	`^(?:apps)?$`,
	`^apps/([a-z0-9-]+)(?:/([a-z]+)(?:/([A-Za-z0-9_.-]+))?)?$`,
	`^marketplace(?:\?filter=([a-z0-9-]{1,63}))?$`,
	`^marketplace/([a-z0-9-]+)$`,
	`^updates$`,
	`^backups(?:\?instance=([a-z0-9-]{1,63}))?$`,
	`^backups/core$`,
	`^doctor$`,
	`^usage(?:/(share|apps|containers|storage))?$`,
	`^live$`,
	`^access(?:/ssh(?:/([a-z]+))?)?$`,
	`^access/vpn$`,
	`^access/signins(?:\?user=([a-z0-9._-]{1,64}))?$`,
	`^settings/(network|ai)\?(.+)$`,
	`^settings(?:/([a-z]+))?$`,
	`^audit$`,
}

// oldPeopleHashRegexps are the old people page's hash regexes
// (directory.js's parseRoute and legacyUser, people.html's #invite), and
// oldPeopleTabs its tabs (directory.js's BUILTIN_TABS, people.html's
// extraTabs ids), frozen at the cutover like oldHubRoutes.
var (
	oldPeopleHashRegexps = []struct{ file, re string }{
		{"directory.js", `^people/(.+)$`},
		{"directory.js", `^groups(?:/(.+))?$`},
		{"directory.js", `^users/([^?]+)(?:\?(password|invite))?$`},
		{"people.html", `^invite(?:\?(.*))?$`},
	}
	oldPeopleTabs = []string{"people", "groups", "org", "setup", "myapps", "ssh"}
)

// TestLegacyTableCoversHubRoutes: each regex of the old page's ROUTES
// (oldHubRoutes) is an entry the Hub follows, but for the two that were
// reshaped on purpose: the empty hash renders the new root page (only
// #apps redirects), and the Settings forms are one entry per subtab (each
// keeps its own params).
func TestLegacyTableCoversHubRoutes(t *testing.T) {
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
	for _, src := range oldHubRoutes {
		want, ok := reshaped[src]
		if !ok {
			want = []string{src}
		}
		for _, w := range want {
			if !have[w] {
				t.Errorf("ROUTES /%s/: legacy.json has no Hub entry %q", src, w)
			}
		}
	}
}

// TestLegacyTableCoversPeopleRoutes: each hash regex of the old people
// page (oldPeopleHashRegexps) is an entry the people root page follows,
// but for the two split on purpose (the list and a page each get their
// own target); and each of its tabs (oldPeopleTabs) is an old link that
// entry matches.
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
	for _, o := range oldPeopleHashRegexps {
		want, ok := reshaped[o.re]
		if !ok {
			want = []string{o.re}
		}
		for _, w := range want {
			if !have[w] {
				t.Errorf("%s /%s/: legacy.json has no people entry %q", o.file, o.re, w)
			}
		}
	}
	res := legacyRegexps(t, "people")
	for _, tab := range oldPeopleTabs {
		if !anyMatch(res, tab) {
			t.Errorf("people tab #%s matches no legacy.json entry the people page follows", tab)
		}
	}
}
