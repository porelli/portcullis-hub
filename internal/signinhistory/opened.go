package signinhistory

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/portcullis/hub/internal/fsutil"
	"github.com/portcullis/hub/internal/gatelogs"
)

// OpenedDirName is the opened log's directory in group_gate_data.
const OpenedDirName = "opened"

// OpenedScan is how much of each day file is read at most: its newest
// 8 MiB (§8.2).
const OpenedScan = 8 << 20

// OpenedTotalScan bounds the bytes one read takes over all day files: past
// it the read stops at a day boundary with *Partial (the history goes on
// from that day on its next page).
const OpenedTotalScan = 64 << 20

// dayFileRe is a day file's name, <YYYY-MM-DD>.jsonl (UTC day).
var dayFileRe = regexp.MustCompile(`^([0-9]{4}-[0-9]{2}-[0-9]{2})\.jsonl$`)

// OpenedLog is group-gate's opened log (§4 "Opened log"): Dir is the
// mount of group_gate_data (the log is <Dir>/opened); Now is the clock
// (nil: time.Now); MaxScan the bytes one read takes over all day files
// (0: OpenedTotalScan). Src, when set (Kubernetes HA, contract §20.10),
// is the log read from group-gate's replicas instead of Dir: the same
// lines, the same per-day dedupe; a replica that can't be read makes the
// answer *Incomplete (with the others' entries); the gates prune their
// own logs (Prune does nothing).
type OpenedLog struct {
	Dir     string
	Now     func() time.Time
	MaxScan int64
	Src     gatelogs.Source
}

// openedLine is one line of a day file.
type openedLine struct {
	Time    time.Time `json:"time"`
	User    string    `json:"user"`
	Session string    `json:"session"`
	Host    string    `json:"host"`
	App     string    `json:"app"`
	Methods []string  `json:"methods"`
	IP      string    `json:"ip"`
	UA      string    `json:"ua"`
	Act     string    `json:"act"`
}

func (l OpenedLog) now() time.Time {
	if l.Now != nil {
		return l.Now().UTC()
	}
	return time.Now().UTC()
}

func (l OpenedLog) maxScan() int64 {
	if l.MaxScan > 0 {
		return l.MaxScan
	}
	return OpenedTotalScan
}

func (l OpenedLog) dir() string { return filepath.Join(l.Dir, OpenedDirName) }

// usable: the mount must be there (a missing mount is an unknown source);
// a missing opened/ in it only means nothing was logged yet.
func (l OpenedLog) usable() (bool, error) {
	if l.Dir == "" {
		return false, errors.New("opened log: no group-gate data directory")
	}
	if st, err := os.Stat(l.Dir); err != nil {
		return false, fmt.Errorf("opened log: %w", err)
	} else if !st.IsDir() {
		return false, fmt.Errorf("opened log: %s is not a directory", l.Dir)
	}
	st, err := os.Lstat(l.dir())
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	} else if err != nil {
		return false, fmt.Errorf("opened log: %w", err)
	}
	// Never followed: a symlink (or anything but a directory) is refused,
	// for reads and for Prune alike.
	if !st.IsDir() {
		return false, fmt.Errorf("opened log: %s is not a directory (%s)", OpenedDirName, st.Mode().Type())
	}
	return true, nil
}

// Entries are user's opened entries with since <= time < before, newest
// first, at most limit: the day files from before's day back to since's,
// each read (its newest OpenedScan bytes) and deduped on (session, host)
// keeping the day's first line. Torn and unparsable lines are skipped; a
// missing day file is an empty day. Past OpenedTotalScan bytes the read
// stops before the next day with *Partial{Through: the end of that day}.
func (l OpenedLog) Entries(ctx context.Context, user string, since, before time.Time, limit int) ([]Entry, error) {
	if l.Src != nil {
		return l.srcEntries(ctx, user, since, before, limit)
	}
	out := []Entry{}
	ok, err := l.usable()
	if err != nil || !ok {
		return out, err
	}
	user = strings.ToLower(strings.TrimSpace(user))
	if user == "" || limit < 1 || !since.Before(before) {
		return out, nil
	}
	first := since.UTC().Truncate(24 * time.Hour)
	var total int64
	for day := before.UTC().Truncate(24 * time.Hour); !day.Before(first) && len(out) < limit; day = day.AddDate(0, 0, -1) {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if total >= l.maxScan() {
			// Every day after this one was read whole.
			return out, &Partial{Through: day.Add(24*time.Hour - time.Nanosecond), Why: "the opened log's read budget ran out"}
		}
		lines, n, err := l.readDay(day, user)
		total += n
		if err != nil {
			return nil, err
		}
		var es []Entry
		for _, ln := range dedupe(lines, user) {
			if ln.Time.Before(since) || !ln.Time.Before(before) {
				continue
			}
			es = append(es, openedEntry(ln))
		}
		slices.SortStableFunc(es, func(a, b Entry) int { return b.Time.Compare(a.Time) })
		out = append(out, es[:min(len(es), limit-len(out))]...)
	}
	return out, nil
}

// dedupe keeps user's lines (exactly: the log's names are lowercase), the first (earliest) per (session, host).
func dedupe(lines []openedLine, user string) []openedLine {
	slices.SortStableFunc(lines, func(a, b openedLine) int { return a.Time.Compare(b.Time) })
	seen := map[[2]string]bool{}
	var out []openedLine
	for _, ln := range lines {
		if ln.User != user || ln.Time.IsZero() {
			continue
		}
		k := [2]string{ln.Session, strings.ToLower(ln.Host)}
		if seen[k] {
			continue
		}
		seen[k] = true
		out = append(out, ln)
	}
	return out
}

func openedEntry(ln openedLine) Entry {
	app := Clean(ln.App, maxApp)
	if app == "" {
		app = Clean(ln.Host, maxApp)
	}
	ms := make([]string, len(ln.Methods))
	copy(ms, ln.Methods)
	// act: an administrator signed in as the person opened it (D44).
	return withScore(Entry{Time: ln.Time.UTC(), Kind: KindOpened, Methods: Methods(ms), App: app,
		IP: IP(ln.IP), Browser: Browser(ln.UA), By: Clean(ln.Act, maxBy)})
}

// ActApps are the apps user opened with act (an administrator signed in
// as them, D44) between from and to, both included: the app names of
// the matching lines (the host when a line has none), once each, in time
// order. The day files of from's day to to's day are read (each its
// newest OpenedScan bytes); a missing mount is an error, a missing log
// no apps. A day file longer than OpenedScan (its older lines unread)
// answers the apps read with *Partial: the list may be missing some.
func (l OpenedLog) ActApps(user, act string, from, to time.Time) ([]string, error) {
	return l.ActAppsContext(context.Background(), user, act, from, to)
}

// ActAppsContext is ActApps within ctx (which bounds a read from Src;
// the files ignore it). From Src, a replica that couldn't be read
// answers the apps read with *Incomplete.
func (l OpenedLog) ActAppsContext(ctx context.Context, user, act string, from, to time.Time) ([]string, error) {
	out := []string{}
	user = strings.ToLower(strings.TrimSpace(user))
	act = strings.ToLower(strings.TrimSpace(act))
	if l.Src != nil {
		if user == "" || act == "" || to.Before(from) {
			return out, nil
		}
		lines, err := l.srcLines(ctx, user, from, to, gatelogs.NewBudget(l.maxScan()))
		if err != nil && !gatelogs.IsIncomplete(err) {
			return nil, err
		}
		out = actApps(lines, user, act, from, to)
		if err != nil {
			// A replica missed, or the budget cut the read: some may be missing.
			return out, &Incomplete{Why: "the opened log couldn't all be read from group-gate's replicas"}
		}
		return out, nil
	}
	ok, err := l.usable()
	if err != nil || !ok {
		return out, err
	}
	if user == "" || act == "" || to.Before(from) {
		return out, nil
	}
	var lines []openedLine
	var partial *Partial
	for day := from.UTC().Truncate(24 * time.Hour); !day.After(to.UTC()); day = day.AddDate(0, 0, 1) {
		got, n, err := l.readDay(day, user)
		if err != nil {
			return nil, err
		}
		if n >= OpenedScan {
			partial = &Partial{Through: day, Why: "a day file of the opened log is longer than its read limit"}
		}
		lines = append(lines, got...)
	}
	out = actApps(lines, user, act, from, to)
	if partial != nil {
		return out, partial
	}
	return out, nil
}

// actApps is ActApps' answer from the lines read: user's lines with act
// between from and to, their apps once each, in time order.
func actApps(lines []openedLine, user, act string, from, to time.Time) []string {
	out := []string{}
	slices.SortStableFunc(lines, func(a, b openedLine) int { return a.Time.Compare(b.Time) })
	seen := map[string]bool{}
	for _, ln := range lines {
		if ln.User != user || ln.Act != act || ln.Time.Before(from) || ln.Time.After(to) {
			continue
		}
		app := openedEntry(ln).App
		if app == "" || seen[app] {
			continue
		}
		seen[app] = true
		out = append(out, app)
	}
	return out
}

// srcLines are Src's lines holding user (as readDay: matched on the raw
// line first, then on the parsed user exactly; unparsable ones skipped)
// with from <= time <= to, read within budget; an *gatelogs.Incomplete
// error comes with the lines that were read.
func (l OpenedLog) srcLines(ctx context.Context, user string, from, to time.Time, budget *gatelogs.Budget) ([]openedLine, error) {
	needle := []byte(user)
	b, err := l.Src.Read(ctx, gatelogs.Query{From: from, To: to, Budget: budget,
		Keep: func(raw []byte) bool { return bytes.Contains(raw, needle) }})
	if err != nil && !gatelogs.IsIncomplete(err) {
		return nil, err
	}
	var lines []openedLine
	for _, raw := range bytes.Split(b, []byte("\n")) {
		var ln openedLine
		if len(raw) > 0 && json.Unmarshal(raw, &ln) == nil && ln.User == user && !ln.Time.Before(from) && !ln.Time.After(to) {
			lines = append(lines, ln)
		}
	}
	return lines, err
}

// srcStopMargin: a history read from Src starts no new day with less
// than this left before its deadline (it answers *Partial instead).
const srcStopMargin = 2 * time.Second

// srcEntries is Entries from Src, as the files are read: day by day (the
// gate's day files are UTC days), newest first, each day's lines deduped
// on (session, host), until limit entries; one byte budget (MaxScan)
// over every day and replica. When the budget, or the read's deadline,
// stops it before a day, the answer is *Partial{Through: the end of that
// day} (every newer day was read whole); a replica that couldn't be read
// makes it *Incomplete (with every entry that was read).
func (l OpenedLog) srcEntries(ctx context.Context, user string, since, before time.Time, limit int) ([]Entry, error) {
	out := []Entry{}
	user = strings.ToLower(strings.TrimSpace(user))
	if user == "" || limit < 1 || !since.Before(before) {
		return out, nil
	}
	budget := gatelogs.NewBudget(l.maxScan())
	incomplete := false
	first := since.UTC().Truncate(24 * time.Hour)
	newest := before.UTC().Truncate(24 * time.Hour)
	for day := newest; !day.Before(first) && len(out) < limit; day = day.AddDate(0, 0, -1) {
		partial := &Partial{Through: day.Add(24*time.Hour - time.Nanosecond), Why: "the opened log's read budget ran out"}
		if day.Before(newest) {
			if dl, ok := ctx.Deadline(); budget.Spent() || ctx.Err() != nil || ok && time.Until(dl) < srcStopMargin {
				return out, l.srcEnd(partial, incomplete)
			}
		}
		from, to := maxTime(day, since), minTime(day.Add(24*time.Hour-time.Nanosecond), before)
		lines, err := l.srcLines(ctx, user, from, to, budget)
		var inc *gatelogs.Incomplete
		switch {
		case err == nil:
		case errors.As(err, &inc) && inc.OverBudget && len(inc.Unread) == 0:
			// This day was cut: it isn't claimed (the page ends after it).
			return out, l.srcEnd(partial, incomplete)
		case errors.As(err, &inc):
			incomplete = true
		case day.Before(newest) && ctx.Err() != nil:
			return out, l.srcEnd(partial, incomplete)
		default:
			return nil, err
		}
		var es []Entry
		for _, ln := range dedupe(lines, user) {
			if ln.Time.Before(since) || !ln.Time.Before(before) {
				continue
			}
			es = append(es, openedEntry(ln))
		}
		slices.SortStableFunc(es, func(a, b Entry) int { return b.Time.Compare(a.Time) })
		out = append(out, es[:min(len(es), limit-len(out))]...)
	}
	if incomplete {
		return out, srcIncomplete
	}
	return out, nil
}

// srcIncomplete: a group-gate replica couldn't be read.
var srcIncomplete = &Incomplete{Why: "a group-gate replica's opened log couldn't be read"}

// srcEnd is a cut read's error: *Partial, or *Incomplete when a replica
// was also missed (the history then names the source unknown).
func (l OpenedLog) srcEnd(p *Partial, incomplete bool) error {
	if incomplete {
		return srcIncomplete
	}
	return p
}

func maxTime(a, b time.Time) time.Time {
	if a.After(b) {
		return a
	}
	return b
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

// readDay reads day's file: its newest OpenedScan bytes (n, the bytes
// read), the first line dropped when the scan starts inside it, lines
// that don't hold user skipped before they are decoded, unparsable ones
// after. A missing file is no lines; a file that isn't a regular file (a
// symlink included: never followed) is an error.
func (l OpenedLog) readDay(day time.Time, user string) (lines []openedLine, n int64, err error) {
	buf, n, err := l.readDayRaw(day)
	if err != nil {
		return nil, n, err
	}
	needle := []byte(user)
	for _, raw := range bytes.Split(buf, []byte("\n")) {
		if !bytes.Contains(raw, needle) {
			continue
		}
		var ln openedLine
		if json.Unmarshal(raw, &ln) == nil {
			lines = append(lines, ln)
		}
	}
	return lines, n, nil
}

// readDayRaw is day's file as readDay reads it, every line kept: its
// newest OpenedScan bytes (n, the bytes read), the first line dropped
// when the scan starts inside it. A missing file is no bytes; a file that
// isn't a regular file (a symlink included: never followed) is an error.
func (l OpenedLog) readDayRaw(day time.Time) (buf []byte, n int64, err error) {
	p := filepath.Join(l.dir(), day.Format("2006-01-02")+".jsonl")
	f, err := os.OpenFile(p, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, fmt.Errorf("opened log %s: %w", filepath.Base(p), err)
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, 0, fmt.Errorf("opened log %s: %w", filepath.Base(p), err)
	}
	if !st.Mode().IsRegular() {
		return nil, 0, fmt.Errorf("opened log %s: not a regular file", filepath.Base(p))
	}
	off := max(st.Size()-OpenedScan, 0)
	buf = make([]byte, st.Size()-off)
	got, err := f.ReadAt(buf, off)
	if err != nil && err != io.EOF {
		return nil, int64(got), fmt.Errorf("opened log %s: %w", filepath.Base(p), err)
	}
	buf = buf[:got]
	if off > 0 {
		nl := bytes.IndexByte(buf, '\n')
		if nl < 0 {
			return nil, int64(got), nil
		}
		buf = buf[nl+1:]
	}
	return buf, int64(got), nil
}

// Prune deletes the day files older than days (their day before today −
// days, UTC); today's file (and any later one) is never deleted, whatever
// days is. Other names are left alone. A missing log prunes nothing.
func (l OpenedLog) Prune(days int) (removed int, err error) {
	if l.Src != nil {
		return 0, nil // each gate prunes its own (contract §20.10)
	}
	ok, err := l.usable()
	if err != nil || !ok {
		return 0, err
	}
	ents, err := os.ReadDir(l.dir())
	if err != nil {
		return 0, fmt.Errorf("opened log: %w", err)
	}
	today := l.now().Truncate(24 * time.Hour)
	cutoff := today.AddDate(0, 0, -max(days, 0))
	var errs []error
	for _, de := range ents {
		m := dayFileRe.FindStringSubmatch(de.Name())
		if m == nil || de.IsDir() {
			continue
		}
		day, perr := time.Parse("2006-01-02", m[1])
		if perr != nil || !day.Before(cutoff) || !day.Before(today) {
			continue
		}
		if rerr := fsutil.Remove(filepath.Join(l.dir(), de.Name())); rerr != nil && !errors.Is(rerr, fs.ErrNotExist) {
			errs = append(errs, rerr)
			continue
		}
		removed++
	}
	return removed, errors.Join(errs...)
}
