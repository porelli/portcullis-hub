package uiroute_test

import (
	"encoding/json"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"testing"

	"github.com/portcullis/hub/internal/doctor"
	"github.com/portcullis/hub/internal/uiroute"
)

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
	var es []legacyEntry
	if err := json.Unmarshal(b, &es); err != nil {
		t.Fatalf("legacy.json: %v", err)
	}
	return es
}

// TestFromHashMatchesLegacyTable: FromHash is legacy.json's Hub entries
// for the hashes the Hub emits (doctor links, Live ops), entry for entry
// and example for example; the doctor's own hashes (every one Route can
// build) all map, and nothing else does.
func TestFromHashMatchesLegacyTable(t *testing.T) {
	es := legacyTable(t)
	// Every Go entry is a legacy.json Hub entry, verbatim, in its order.
	last := -1
	for _, g := range uiroute.Entries() {
		found := -1
		for i, e := range es {
			if e.Hash == g[0] {
				found = i
				if e.To != g[1] || e.App != "hub" {
					t.Errorf("entry %s: to %q app %s, legacy.json has to %q app %s", g[0], g[1], "hub", e.To, e.App)
				}
			}
		}
		if found < 0 {
			t.Errorf("entry %s isn't in legacy.json", g[0])
		} else if found < last {
			t.Errorf("entry %s is out of legacy.json's order (first match wins)", g[0])
		} else {
			last = found
		}
	}
	// Every example the doctor's pattern accepts maps, and every example
	// FromHash maps goes where legacy.json sends it.
	re := regexp.MustCompile(doctor.LinkHashPattern)
	checked := 0
	for _, e := range es {
		if e.App != "hub" {
			continue
		}
		for _, ex := range e.Examples {
			route, params, ok := uiroute.FromHash(ex[0])
			if re.MatchString("#"+ex[0]) && !ok {
				t.Errorf("#%s (a doctor link) doesn't map", ex[0])
			}
			if !ok {
				continue
			}
			checked++
			u, err := url.Parse(ex[1])
			if err != nil {
				t.Fatal(err)
			}
			want := map[string]string{}
			for k, v := range u.Query() {
				want[k] = v[0]
			}
			if route != u.Path || !maps.Equal(params, want) {
				t.Errorf("#%s → %s %v, legacy.json %s", ex[0], route, params, ex[1])
			}
		}
	}
	if checked < 10 {
		t.Errorf("only %d legacy examples checked", checked)
	}
	// A leading '#' is not part of the key: "#apps/a" doesn't map.
	for _, bad := range []string{"evil", "", "#", "#apps/a", "#doctor", "apps", "apps/A", "settings/network?add=x", "users/bob", "live", "apps/a/b/c/d"} {
		if _, _, ok := uiroute.FromHash(bad); ok {
			t.Errorf("%q maps", bad)
		}
	}
}

// TestUIRouteLinkURL: a Link as a URL on a base: the route without its
// leading slash, then the params sorted and encoded (url.Values.Encode);
// no "?" without params, and an empty param is dropped (as legacy.json
// drops an empty capture).
func TestUIRouteLinkURL(t *testing.T) {
	cases := []struct {
		l    uiroute.Link
		base string
		want string
	}{
		{uiroute.Link{Route: "/settings/", Params: map[string]string{"section": "network", "add": "example.org"}}, "https://hub.example.org/",
			"https://hub.example.org/settings/?add=example.org&section=network"},
		{uiroute.Link{Route: "/"}, "https://people.example.org/", "https://people.example.org/"},
		{uiroute.Link{Route: "/my-apps/"}, "https://people.example.org/", "https://people.example.org/my-apps/"},
		{uiroute.Link{Route: "/people/", Params: map[string]string{"action": "new", "username": "erin", "email": "e@x.org", "display_name": ""}}, "https://people.example.org/",
			"https://people.example.org/people/?action=new&email=e%40x.org&username=erin"},
		{uiroute.Link{Route: "/people/", Params: map[string]string{"name": "a&b c/..", "action": "invite"}}, "https://people.example.org/",
			"https://people.example.org/people/?action=invite&name=a%26b+c%2F.."},
		{uiroute.Link{Route: "/doctor/", Params: map[string]string{"x": ""}}, "https://hub.example.org/", "https://hub.example.org/doctor/"},
	}
	for _, c := range cases {
		if got := c.l.URL(c.base); got != c.want {
			t.Errorf("%+v.URL(%q) = %q, want %q", c.l, c.base, got, c.want)
		}
	}
}

// TestFromHashParams: empty captures drop their parameter.
func TestFromHashParams(t *testing.T) {
	cases := []struct {
		hash, route string
		params      map[string]string
	}{
		{"apps/immich", "/apps/instance/", map[string]string{"id": "immich"}},
		{"apps/immich/settings/smtp.host", "/apps/instance/", map[string]string{"id": "immich", "tab": "settings", "opt": "smtp.host"}},
		{"settings/servers", "/settings/", map[string]string{"section": "servers"}},
		{"access/ssh/certs", "/access/", map[string]string{"section": "ssh", "sub": "certs"}},
		{"usage", "/usage/", nil},
		{"doctor", "/doctor/", nil},
	}
	for _, c := range cases {
		route, params, ok := uiroute.FromHash(c.hash)
		if !ok || route != c.route || !maps.Equal(params, c.params) {
			t.Errorf("%s → %s %v %v, want %s %v", c.hash, route, params, ok, c.route, c.params)
		}
	}
}
