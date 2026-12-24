// Package uiroute turns the hash links the Hub hands out (the doctor's
// finding links, the Live page's operation links) into the new UI's
// routes: a fixed export path plus query parameters (contract §14.5
// "Links").
//
// The table mirrors ui/packages/routes/legacy.json, the new UI's
// old-link table, for the entries the Hub emits: the same regexes and
// targets, in its order (first match wins). TestFromHashMatchesLegacyTable
// keeps the two equal; it is compiled in, never read at run time.
package uiroute

import (
	"regexp"
	"strconv"
	"strings"
)

// Link is a new-UI page: a fixed export path plus query parameters, and
// its words.
type Link struct {
	Route  string            `json:"route"`            // e.g. "/apps/instance/", "/settings/", "/usage/"
	Params map[string]string `json:"params,omitempty"` // e.g. {"id":"immich","tab":"settings"}
	Label  string            `json:"label"`
}

type entry struct {
	hash, to string
	re       *regexp.Regexp
}

func e(hash, to string) entry { return entry{hash: hash, to: to, re: regexp.MustCompile(hash)} }

// legacy.json's Hub entries for the doctor's pages (doctor.LinkHashPattern)
// and liveOpLink's, verbatim. Every capture's character set excludes '%',
// so legacy.ts's percent-decoding is the identity here.
var table = []entry{
	e(`^apps/([a-z0-9-]+)(?:/([a-z]+)(?:/([A-Za-z0-9_.-]+))?)?$`, "/apps/instance/?id=$1&tab=$2&opt=$3"),
	e(`^updates$`, "/updates/"),
	e(`^backups(?:\?instance=([a-z0-9-]{1,63}))?$`, "/backups/?instance=$1"),
	e(`^backups/core$`, "/backups/?section=core"),
	e(`^doctor$`, "/doctor/"),
	e(`^usage(?:/(share|apps|containers|storage))?$`, "/usage/?view=$1"),
	e(`^access(?:/ssh(?:/([a-z]+))?)?$`, "/access/?section=ssh&sub=$1"),
	e(`^access/vpn$`, "/access/?section=vpn"),
	e(`^settings(?:/([a-z]+))?$`, "/settings/?section=$1"),
}

// FromHash maps a hash the Hub emits ("#apps/x/settings", "#usage/storage",
// …) to its route, exactly as ui/packages/routes/legacy.json does: a `$N`
// parameter takes capture N, and an empty capture drops the parameter.
// false: not a known hash.
func FromHash(hash string) (route string, params map[string]string, ok bool) {
	h, found := strings.CutPrefix(hash, "#")
	if !found || h == "" {
		return "", nil, false
	}
	for _, en := range table {
		m := en.re.FindStringSubmatch(h)
		if m == nil {
			continue
		}
		path, query, _ := strings.Cut(en.to, "?")
		for _, pair := range strings.Split(query, "&") {
			key, v, _ := strings.Cut(pair, "=")
			if key == "" {
				continue
			}
			if n, isCap := strings.CutPrefix(v, "$"); isCap {
				i, err := strconv.Atoi(n)
				if err != nil || i >= len(m) {
					return "", nil, false
				}
				v = m[i]
			}
			if v == "" {
				continue
			}
			if params == nil {
				params = map[string]string{}
			}
			params[key] = v
		}
		return path, params, true
	}
	return "", nil, false
}
