package runtime

import "bytes"

// A job's protocol (the database upgrade helpers' "PCU " lines, contract
// §13.19) travels only on its stdout, one line each. Backends hand a job's
// stderr lines on prefixed with StderrPrefix (diagnostic text only: no
// such line can be read as a protocol line), and cut every line at
// MaxJobLine bytes — the rest of a longer line, up to its newline, is
// dropped, never handed on as a line of its own (a fragment could start
// with "PCU ").
const (
	StderrPrefix = "stderr: "
	MaxJobLine   = 4096
)

// LineSplitter calls Fn for every line written (the newline removed),
// cutting lines at MaxJobLine as above; Flush hands on a last partial
// line. Not safe for concurrent use.
type LineSplitter struct {
	Fn   func(string)
	buf  []byte
	drop bool // inside a cut line: discard up to its newline
}

func (s *LineSplitter) Write(p []byte) (int, error) {
	n := len(p)
	for len(p) > 0 {
		i := bytes.IndexByte(p, '\n')
		if i < 0 {
			if !s.drop {
				s.buf = append(s.buf, p...)
				if len(s.buf) > MaxJobLine {
					s.Fn(string(s.buf[:MaxJobLine]))
					s.buf, s.drop = s.buf[:0], true
				}
			}
			return n, nil
		}
		if s.drop {
			s.drop = false
		} else {
			s.buf = append(s.buf, p[:i]...)
			s.Fn(string(s.buf[:min(len(s.buf), MaxJobLine)]))
		}
		s.buf = s.buf[:0]
		p = p[i+1:]
	}
	return n, nil
}

// Flush hands on a partial last line (none inside a cut one).
func (s *LineSplitter) Flush() {
	if len(s.buf) > 0 && !s.drop {
		s.Fn(string(s.buf))
	}
	s.buf, s.drop = s.buf[:0], false
}
