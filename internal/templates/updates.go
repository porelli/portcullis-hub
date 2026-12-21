package templates

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
)

// App updates (contract §11.12, §13.21; design 2026-12-09): the optional
// manifest updates: block (the template's own major, the updates that fix
// advisories), the image-change classification and the security matcher.
// The shared vectors are testdata/updates_vectors.json (templates
// tests/updates_vectors.json, byte for byte).

// HookUpdated runs in an app update's verify step, after the app started
// on its new revision: a non-zero exit fails the update (rolled back).
// Not exclusive (it may be combined with start).
const HookUpdated = "updated"

// UpdatesSpec is the manifest's updates: block.
type UpdatesSpec struct {
	// Major is the template's own major (0 = unset = 1): raised for a
	// breaking template change, it makes the update a major one.
	Major int `yaml:"major" json:"major,omitempty"`
	// Security lists the updates that fix advisories.
	Security []SecurityFix `yaml:"security" json:"security,omitempty"`
}

// SecurityFix: an update that moves Service's image tag from below
// FixedIn to it or later fixes Advisories.
type SecurityFix struct {
	Service    string   `yaml:"service" json:"service"`
	FixedIn    string   `yaml:"fixed_in" json:"fixed_in"`
	Advisories []string `yaml:"advisories" json:"advisories"`
}

// TemplateMajor is the manifest's updates.major (1 when unset).
func (m *Manifest) TemplateMajor() int {
	if m.Updates == nil || m.Updates.Major <= 0 {
		return 1
	}
	return m.Updates.Major
}

// Change is one image's (or a whole update's) kind.
type Change string

// The kinds, lowest first.
const (
	ChangeNone  Change = "none"
	ChangePatch Change = "patch"
	ChangeMinor Change = "minor"
	ChangeMajor Change = "major"
)

// Rank orders the kinds (none < patch < minor < major).
func (c Change) Rank() int {
	switch c {
	case ChangePatch:
		return 1
	case ChangeMinor:
		return 2
	case ChangeMajor:
		return 3
	}
	return 0
}

// MaxChange is the higher of a and b.
func MaxChange(a, b Change) Change {
	if b.Rank() > a.Rank() {
		return b
	}
	if a == "" {
		return ChangeNone
	}
	return a
}

// ImageRef is a parsed image reference.
type ImageRef struct {
	Repo   string // normalised: docker.io/library/<name> for official images
	Tag    string
	Digest string
}

// ParseImageRef splits "[registry/]repo[:tag][@digest]".
func ParseImageRef(ref string) ImageRef {
	var r ImageRef
	if i := strings.Index(ref, "@"); i >= 0 {
		r.Digest = ref[i+1:]
		ref = ref[:i]
	}
	if i := strings.LastIndex(ref, ":"); i >= 0 && !strings.Contains(ref[i+1:], "/") {
		r.Tag = ref[i+1:]
		ref = ref[:i]
	}
	r.Repo = normalizeRepo(ref)
	return r
}

func normalizeRepo(repo string) string {
	parts := strings.Split(repo, "/")
	first := parts[0]
	if len(parts) == 1 {
		return "docker.io/library/" + repo
	}
	if !strings.ContainsAny(first, ".:") && first != "localhost" {
		return "docker.io/" + repo
	}
	if first == "index.docker.io" {
		return "docker.io/" + strings.Join(parts[1:], "/")
	}
	return repo
}

// tagVersion is a tag read as a version: its optional prefix, leading numbers
// and the rest (the variant), split into its letters and its numbers.
type tagVersion struct {
	prefix         string
	nums           []int
	variantLetters string
	variantNums    string
}

var (
	tagVersionRe = regexp.MustCompile(`^([a-zA-Z]+[-_])?v?([0-9]+(?:\.[0-9]+)*)(.*)$`)
	versionRe    = regexp.MustCompile(`^v?[0-9]+(?:\.[0-9]+)*$`)
	verNumsRe    = regexp.MustCompile(`[0-9.]+`)
)

func parseTagVersion(tag string) (tagVersion, bool) {
	m := tagVersionRe.FindStringSubmatch(tag)
	if m == nil {
		return tagVersion{}, false
	}
	var v tagVersion
	v.prefix = m[1]
	for _, p := range strings.Split(m[2], ".") {
		n, err := strconv.Atoi(p)
		if err != nil || len(p) > 9 {
			return tagVersion{}, false
		}
		v.nums = append(v.nums, n)
	}
	v.variantLetters = verNumsRe.ReplaceAllString(m[3], "")
	v.variantNums = strings.Join(verNumsRe.FindAllString(m[3], -1), ",")
	return v, true
}

// TagIsVersion reports whether tag reads as a version (fixed_in compares
// with it).
func TagIsVersion(tag string) bool {
	_, ok := parseTagVersion(tag)
	return ok
}

func numAt(n []int, i int) int {
	if i < len(n) {
		return n[i]
	}
	return 0
}

// compareNums compares two version number lists (missing parts are 0).
func compareNums(a, b []int) int {
	for i := 0; i < max(len(a), len(b)); i++ {
		x, y := numAt(a, i), numAt(b, i)
		if x != y {
			if x < y {
				return -1
			}
			return 1
		}
	}
	return 0
}

// ClassifyImage is the kind of the change from image ref from to to: a
// service added or removed (an empty side), another repository, an
// unparsable tag that changes, a prefix that differs or appears on one
// side only, the variant's letters or the first number (the second for
// 0.x) → major; the second number or the variant's numbers → minor;
// anything else that differs (a later number, the digest) → patch.
func ClassifyImage(from, to string) Change {
	if from == to {
		return ChangeNone
	}
	if from == "" || to == "" {
		return ChangeMajor
	}
	a, b := ParseImageRef(from), ParseImageRef(to)
	if a.Repo != b.Repo {
		return ChangeMajor
	}
	if a.Tag == b.Tag {
		if a.Digest == b.Digest {
			return ChangeNone
		}
		return ChangePatch
	}
	va, oka := parseTagVersion(a.Tag)
	vb, okb := parseTagVersion(b.Tag)
	if !oka || !okb || va.prefix != vb.prefix || va.variantLetters != vb.variantLetters {
		return ChangeMajor
	}
	for i := 0; i < max(len(va.nums), len(vb.nums)); i++ {
		if numAt(va.nums, i) == numAt(vb.nums, i) {
			continue
		}
		switch {
		case i == 0:
			return ChangeMajor
		case i == 1 && numAt(va.nums, 0) == 0:
			return ChangeMajor
		case i == 1:
			return ChangeMinor
		}
		return ChangePatch
	}
	if va.variantNums != vb.variantNums {
		return ChangeMinor
	}
	return ChangePatch
}

// FixedBy reports whether moving an image from ref from to ref to crosses
// fixedIn (from's version below it, to's at or above it). Unparsable
// versions never match. When tags have a prefix, the comparison uses only
// their numbers (fixedIn is always a bare version).
func FixedBy(fixedIn, from, to string) bool {
	if !versionRe.MatchString(fixedIn) {
		return false
	}
	fv, _ := parseTagVersion(fixedIn)
	a, b := ParseImageRef(from), ParseImageRef(to)
	va, oka := parseTagVersion(a.Tag)
	vb, okb := parseTagVersion(b.Tag)
	if !oka || !okb {
		return false
	}
	// When tags have different prefixes, fail safe (never call it fixed).
	if va.prefix != vb.prefix {
		return false
	}
	return compareNums(va.nums, fv.nums) < 0 && compareNums(vb.nums, fv.nums) >= 0
}

var advisoryRe = regexp.MustCompile(`^(GHSA(-[23456789cfghjmpqrvwx]{4}){3}|CVE-[0-9]{4}-[0-9]{4,7})$`)

// ValidateUpdates checks the updates: block against the compose file
// (contract §13.21; the texts are the vectors').
func ValidateUpdates(m *Manifest, compose []byte) error {
	u := m.Updates
	if u == nil {
		return nil
	}
	switch {
	case u.Major < 0:
		return fmt.Errorf("updates.major %d must be 1 or more", u.Major)
	case u.Major > 1000:
		return fmt.Errorf("updates.major %d must be 1000 or less", u.Major)
	}
	if len(u.Security) > 50 {
		return fmt.Errorf("updates.security: at most 50 entries")
	}
	images := ServiceImages(compose)
	for i, s := range u.Security {
		img, ok := images[s.Service]
		if !ok {
			return fmt.Errorf("updates.security[%d]: service %q is not a compose service", i, s.Service)
		}
		at := fmt.Sprintf("updates.security[%d] (%s)", i, s.Service)
		if !versionRe.MatchString(s.FixedIn) || len(s.FixedIn) > 40 {
			return fmt.Errorf("%s: fixed_in %q is not a version (numbers and dots, like 2.8.1)", at, s.FixedIn)
		}
		if tag := ParseImageRef(img).Tag; !TagIsVersion(tag) {
			return fmt.Errorf("%s: its image's tag %q is not a version fixed_in can be compared with", at, tag)
		}
		if len(s.Advisories) == 0 || len(s.Advisories) > 20 {
			return fmt.Errorf("%s: advisories must list 1 to 20 ids", at)
		}
		for _, a := range s.Advisories {
			if !advisoryRe.MatchString(a) {
				return fmt.Errorf("%s: advisory %q is not a GHSA or CVE id (GHSA-xxxx-xxxx-xxxx, CVE-2026-12345)", at, a)
			}
		}
	}
	return nil
}
