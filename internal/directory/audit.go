package directory

import (
	"bytes"
	"encoding/json"
	"io"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/portcullis/hub/internal/fsutil"
)

// AuditEntry is one line of the audit log. It never contains a password.
type AuditEntry struct {
	Time   time.Time `json:"time"`
	Actor  string    `json:"actor"`
	Action string    `json:"action"`
	Target string    `json:"target"`
	Detail string    `json:"detail,omitempty"`
	Result string    `json:"result"` // "ok", "refused" or "error"
	Error  string    `json:"error,omitempty"`
	// Via is "ai" (ViaAI) on entries made through the Portcullis MCP, else
	// absent; Client is then the AI client (the token's azp). Set only from
	// the identity the gate sent on the MCP listener (contract §9.5, §15.7).
	Via    string `json:"via,omitempty"`
	Client string `json:"client,omitempty"`
}

// AuditLog appends JSON lines to a file (mode 0600).
type AuditLog struct {
	Path string
	mu   sync.Mutex
}

// Append writes e (Time defaults to now).
func (l *AuditLog) Append(e AuditEntry) error {
	if e.Time.IsZero() {
		e.Time = time.Now().UTC()
	}
	b, err := json.Marshal(e)
	if err != nil {
		return err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return fsutil.AppendFile(l.Path, append(b, '\n'), 0600)
}

// auditTail is how much of the file Recent reads.
const auditTail = 256 << 10

// AuditScan is how much of the file a filtered view reads at most (the
// last 8 MiB, contract §9.7).
const AuditScan = 8 << 20

// auditChunk is how much RecentMatching reads at a time.
const auditChunk = 256 << 10

// Recent returns up to n entries, newest first.
func (l *AuditLog) Recent(n int) ([]AuditEntry, error) {
	return l.RecentMatching(n, auditTail, nil)
}

// RecentMatching returns up to n entries for which keep says true (nil:
// every entry), newest first, reading at most the last maxScan bytes of
// the file — backwards, a chunk at a time, so it stops as soon as it has
// n. A line cut by the scan limit, or one that doesn't parse, is skipped.
func (l *AuditLog) RecentMatching(n int, maxScan int64, keep func(AuditEntry) bool) ([]AuditEntry, error) {
	out, _, err := l.RecentMatchingScan(n, maxScan, keep)
	return out, err
}

// RecentMatchingScan is RecentMatching that also reports whether the
// whole file was read (whole false: the scan stopped at maxScan bytes
// or at n entries before the file's first line, so older matching
// entries may exist). It is RecentMatchingBefore from the file's end.
func (l *AuditLog) RecentMatchingScan(n int, maxScan int64, keep func(AuditEntry) bool) (out []AuditEntry, whole bool, err error) {
	out, next, _, err := l.RecentMatchingBefore(n, maxScan, -1, keep)
	return out, next == -1, err
}

// RecentMatchingBefore returns up to n entries for which keep says true
// (nil: every entry) that end before byte offset end (-1, or past the
// file: its end), newest first, reading at most maxScan bytes back from
// end — backwards, a chunk at a time, stopping as soon as it has n. next
// is the byte offset of the oldest line read (where the next page ends:
// no gap, no duplicate), or -1 when the scan reached the file's start
// (a missing or empty file: -1). n 0 reads nothing: next is end (the
// file's size for -1), which pins a page's end. A line the scan limit
// cuts is the next page's; one longer than maxScan is skipped (next is
// then the scan's start), as is a line that doesn't parse. oldest is the
// time of the oldest line read that parses, matched or not (zero: none),
// so a caller merging another list by time knows how far back this page
// looked even when it matched nothing. The log is append-only, so
// offsets stay valid (GET /api/audit's cursor).
func (l *AuditLog) RecentMatchingBefore(n int, maxScan, end int64, keep func(AuditEntry) bool) (out []AuditEntry, next int64, oldest time.Time, err error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	out = []AuditEntry{}
	f, err := os.Open(l.Path)
	if os.IsNotExist(err) {
		return out, -1, time.Time{}, nil
	}
	if err != nil {
		return nil, 0, time.Time{}, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, 0, time.Time{}, err
	}
	if end < 0 || end > st.Size() {
		end = st.Size()
	}
	start := max(end-maxScan, 0)
	next = end // nothing read yet
	pos := end
	var carry []byte // the start of the line the last chunk began inside
	for pos > start && len(out) < n {
		off := max(pos-auditChunk, start)
		buf := make([]byte, pos-off, pos-off+int64(len(carry)))
		if _, err := f.ReadAt(buf, off); err != nil && err != io.EOF {
			return nil, 0, time.Time{}, err
		}
		data := append(buf, carry...)
		carry = nil
		base := off // data's offset in the file
		if off > 0 {
			nl := bytes.IndexByte(data, '\n')
			if nl < 0 {
				carry = data // one line longer than the chunk
				pos = off
				continue
			}
			if off > start {
				carry = data[:nl]
			} // else: cut by the scan limit (partial first line, the next page's)
			data = data[nl+1:]
			base = off + int64(nl) + 1
		}
		out, next, oldest = appendEntries(out, data, base, next, oldest, n, keep)
		pos = off
	}
	if n > 0 && next == end && end > 0 && pos <= start {
		// Not one whole line within maxScan: skip past it.
		next = start
	}
	if next <= 0 {
		next = -1
	}
	return out, next, oldest, nil
}

// appendEntries appends data's lines, last first, to out while it holds
// fewer than n (keep nil: every entry); base is data's offset in the
// file, next the oldest line read so far and oldest the time of the
// oldest one that parses, both returned updated.
func appendEntries(out []AuditEntry, data []byte, base, next int64, oldest time.Time, n int, keep func(AuditEntry) bool) ([]AuditEntry, int64, time.Time) {
	lines := bytes.Split(data, []byte("\n"))
	at := base + int64(len(data)) + 1 // just past the last piece
	for i := len(lines) - 1; i >= 0 && len(out) < n; i-- {
		at -= int64(len(lines[i])) + 1
		if len(bytes.TrimSpace(lines[i])) == 0 {
			continue
		}
		next = at
		var e AuditEntry
		if json.Unmarshal(lines[i], &e) != nil {
			continue
		}
		oldest = e.Time
		if keep == nil || keep(e) {
			out = append(out, e)
		}
	}
	return out, next, oldest
}

// ForGroup keeps the entries for group g (contract §9.7 ?group=): target
// exactly g, or starting with "g:" (group.sync's "<g>:<id>", a member's
// "<g>:<u>"). Exact, case-sensitive; never a substring.
func ForGroup(g string) func(AuditEntry) bool {
	return func(e AuditEntry) bool {
		return e.Target == g || strings.HasPrefix(e.Target, g+":")
	}
}

// ForUser keeps the entries for user u (contract §9.7 ?user=), compared
// lowercased: target exactly u, or "<group>:<u>" (the part after the
// last ':'; group.sync's targets carry the LLDAP user id, the username),
// or a detail holding the token user=<u> followed by a space or the end;
// group.add_member / group.remove_member on a manual group (target the
// group, detail the bare username first) also when the detail's first
// field is u.
func ForUser(u string) func(AuditEntry) bool {
	u = strings.ToLower(u)
	return func(e AuditEntry) bool {
		t := strings.ToLower(e.Target)
		if t == u || t[strings.LastIndex(t, ":")+1:] == u {
			return true
		}
		d := strings.ToLower(e.Detail)
		if (e.Action == "group.add_member" || e.Action == "group.remove_member") && firstField(d) == u {
			return true
		}
		return hasUserToken(d, u)
	}
}

// firstField is d's first space-separated field, without the ';' an
// appended confirmation ("<detail>; confirmation …") leaves on it.
func firstField(d string) string {
	if f := strings.Fields(d); len(f) > 0 {
		return strings.TrimSuffix(f[0], ";")
	}
	return ""
}

// hasUserToken: d (lowercase) holds "user=<u>" starting the text or after
// a space, and followed by a space or the end.
func hasUserToken(d, u string) bool {
	tok := "user=" + u
	for i := 0; ; {
		j := strings.Index(d[i:], tok)
		if j < 0 {
			return false
		}
		j += i
		if (j == 0 || d[j-1] == ' ') && (j+len(tok) == len(d) || d[j+len(tok)] == ' ') {
			return true
		}
		i = j + 1
	}
}
