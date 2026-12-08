package templates

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"

	"gopkg.in/yaml.v3"
)

// Major is a database engine's major version in the engine's own unit
// (contract §13.19, plan 2 P2-R8): PostgreSQL's is a number (18);
// MariaDB's, MySQL's and MongoDB's are release series "X.Y" (11.8, 8.4,
// 7.0). In a manifest a series is a quoted string (an unquoted YAML float
// would read 11.10 as 11.1, so it is refused); a number is a number. It
// is written back the way it is read: numbers as numbers (the state's
// and the plan hash's PostgreSQL records are unchanged), series as
// strings.
type Major struct {
	// N is the major (PostgreSQL) or the series' first part.
	N int
	// M is the series' second part (Series only).
	M int
	// Series: an "X.Y" release series.
	Series bool
}

// PG is a PostgreSQL-style major n.
func PG(n int) Major { return Major{N: n} }

// SeriesOf is release series x.y.
func SeriesOf(x, y int) Major { return Major{N: x, M: y, Series: true} }

var majorTextRe = regexp.MustCompile(`^([0-9]{1,3})(?:\.([0-9]{1,3}))?$`)

// ParseMajor reads "18" or "11.8" (a series needs its dot).
func ParseMajor(s string) (Major, error) {
	m := majorTextRe.FindStringSubmatch(s)
	if m == nil {
		return Major{}, fmt.Errorf("%q is not a major version (18) or a release series (\"8.4\")", s)
	}
	n, _ := strconv.Atoi(m[1])
	if m[2] == "" {
		return Major{N: n}, nil
	}
	y, _ := strconv.Atoi(m[2])
	return Major{N: n, M: y, Series: true}, nil
}

// MustMajor is ParseMajor for constants and tests.
func MustMajor(s string) Major {
	m, err := ParseMajor(s)
	if err != nil {
		panic(err)
	}
	return m
}

// IsZero: no version.
func (m Major) IsZero() bool { return m == Major{} }

func (m Major) String() string {
	if m.Series {
		return fmt.Sprintf("%d.%d", m.N, m.M)
	}
	return strconv.Itoa(m.N)
}

// Cmp orders two majors (series by their first part, then their second).
func (m Major) Cmp(o Major) int {
	switch {
	case m.N != o.N:
		if m.N < o.N {
			return -1
		}
		return 1
	case m.M != o.M:
		if m.M < o.M {
			return -1
		}
		return 1
	}
	return 0
}

// Less: m is older than o.
func (m Major) Less(o Major) bool { return m.Cmp(o) < 0 }

// MarshalJSON writes a number or a series string.
func (m Major) MarshalJSON() ([]byte, error) {
	if m.Series {
		return json.Marshal(m.String())
	}
	return json.Marshal(m.N)
}

// UnmarshalJSON reads a number (an integer) or a string ("11.8", "18").
func (m *Major) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err == nil {
		v, err := ParseMajor(s)
		if err != nil {
			return err
		}
		*m = v
		return nil
	}
	var n int
	if err := json.Unmarshal(b, &n); err != nil {
		return fmt.Errorf("a major must be an integer or a quoted release series (\"8.4\"), not %s", b)
	}
	*m = Major{N: n}
	return nil
}

// MarshalYAML writes a number or a series string.
func (m Major) MarshalYAML() (any, error) {
	if m.Series {
		return m.String(), nil
	}
	return m.N, nil
}

// UnmarshalYAML reads an integer, or a quoted string; a float is refused
// (11.10 would read as 11.1).
func (m *Major) UnmarshalYAML(n *yaml.Node) error {
	if n.Kind != yaml.ScalarNode {
		return fmt.Errorf("line %d: a major must be a scalar", n.Line)
	}
	switch n.ShortTag() {
	case "!!int":
		v, err := strconv.Atoi(n.Value)
		if err != nil || v < 0 {
			return fmt.Errorf("line %d: %q is not a major version", n.Line, n.Value)
		}
		*m = Major{N: v}
		return nil
	case "!!str":
		v, err := ParseMajor(n.Value)
		if err != nil {
			return fmt.Errorf("line %d: %v", n.Line, err)
		}
		*m = v
		return nil
	case "!!float":
		return fmt.Errorf("line %d: write the release series %s quoted (\"%s\"): unquoted it is a number", n.Line, n.Value, n.Value)
	}
	return fmt.Errorf("line %d: %q is not a major version", n.Line, n.Value)
}

// majorsText lists majors ("16, 17").
func majorsText(xs []Major) string {
	s := ""
	for i, x := range xs {
		if i > 0 {
			s += ", "
		}
		s += x.String()
	}
	return s
}
