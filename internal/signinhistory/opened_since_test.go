package signinhistory

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/portcullis/hub/internal/gatelogs"
)

// sinceSource serves fixed bytes as group-gate's replicas would.
type sinceSource struct {
	b   []byte
	err error
	q   gatelogs.Query
}

func (s *sinceSource) Read(_ context.Context, q gatelogs.Query) ([]byte, error) {
	s.q = q
	return s.b, s.err
}

// TestOpenedSinceAcrossMidnight (contract §11.13): every user's lines of
// the window, yesterday's and today's day files both read across UTC
// midnight, deduped on (session, host) per day, newest first; torn,
// unparsable and incomplete lines skipped and counted; act carried
// through as By; the IP and browser never kept.
func TestOpenedSinceAcrossMidnight(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 18, 0, 5, 0, 0, time.UTC)
	today := now.Truncate(24 * time.Hour)
	writeDay(t, dir, today.AddDate(0, 0, -1),
		line(now.Add(-30*time.Minute), "alice", "s1", "files.example.com"), // before the window
		line(now.Add(-10*time.Minute), "bob", "s2", "Wiki.Example.com"),
		line(now.Add(-8*time.Minute), "bob", "s2", "wiki.example.com"), // same (session, host, day)
	)
	writeDay(t, dir, today,
		line(now.Add(-2*time.Minute), "bob", "s2", "wiki.example.com"), // another day: kept
		strings.Replace(line(now.Add(-time.Minute), "carol", "s3", "files.example.com"), `"act":""`, `"act":"root"`, 1),
		`{"time":"2026-12-18T00:04:00Z","user":"dave","sess`, // torn
		`{"time":"2026-12-18T00:04:00Z","user":"","host":"x"}`,
		line(now.Add(time.Minute), "erin", "s4", "files.example.com"), // after now
	)
	l := OpenedLog{Dir: dir, Now: func() time.Time { return now }}
	got, skipped, err := l.Since(context.Background(), now.Add(-15*time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if skipped != 2 {
		t.Errorf("skipped = %d, want 2", skipped)
	}
	if len(got) != 3 {
		t.Fatalf("lines = %+v", got)
	}
	if got[0].User != "carol" || got[0].By != "root" || got[0].App != "Files" || got[0].Host != "files.example.com" || !got[0].Time.Equal(now.Add(-time.Minute)) {
		t.Errorf("newest = %+v", got[0])
	}
	if got[1].User != "bob" || !got[1].Time.Equal(now.Add(-2*time.Minute)) || got[2].User != "bob" || !got[2].Time.Equal(now.Add(-10*time.Minute)) || got[2].Host != "wiki.example.com" {
		t.Errorf("bob = %+v %+v", got[1], got[2])
	}
	// No opened/ yet: none; no mount: an error.
	if got, _, err := (OpenedLog{Dir: t.TempDir(), Now: l.Now}).Since(context.Background(), now.Add(-time.Hour)); err != nil || len(got) != 0 {
		t.Errorf("no opened dir: %v %v", got, err)
	}
	if _, _, err := (OpenedLog{Dir: filepath.Join(dir, "missing"), Now: l.Now}).Since(context.Background(), now.Add(-time.Hour)); err == nil {
		t.Error("a missing mount read as empty")
	}
}

// TestOpenedSinceScanBound: a day file past OpenedScan is read from its
// newest 8 MiB; when those start after since, the answer is *Partial
// with the lines read.
func TestOpenedSinceScanBound(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	pad := strings.Repeat("x", OpenedScan)
	writeDay(t, dir, now.Truncate(24*time.Hour), line(now.Add(-50*time.Minute), "alice", "old", "a.example.com"), pad, line(now.Add(-5*time.Minute), "bob", "new", "b.example.com"))
	l := OpenedLog{Dir: dir, Now: func() time.Time { return now }}
	got, _, err := l.Since(context.Background(), now.Add(-time.Hour))
	var p *Partial
	if !errors.As(err, &p) || len(got) != 1 || got[0].User != "bob" {
		t.Errorf("past the scan = %+v, %v", got, err)
	}
	// The window starts after the oldest line read: complete.
	if got, _, err := l.Since(context.Background(), now.Add(-4*time.Minute)); err != nil || len(got) != 0 {
		t.Errorf("window inside the scan = %+v, %v", got, err)
	}
}

// TestOpenedSinceSrc: from group-gate's replicas, one read of the window
// with no line filter; a replica that couldn't be read is *Incomplete
// with the lines read; another error is the source's.
func TestOpenedSinceSrc(t *testing.T) {
	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	b := []byte(strings.Join([]string{
		line(now.Add(-5*time.Minute), "alice", "s1", "a.example.com"),
		line(now.Add(-4*time.Minute), "alice", "s1", "a.example.com"),
		line(now.Add(-3*time.Minute), "bob", "s2", "a.example.com"),
	}, "\n"))
	src := &sinceSource{b: b}
	l := OpenedLog{Src: src, Now: func() time.Time { return now }}
	got, _, err := l.Since(context.Background(), now.Add(-15*time.Minute))
	if err != nil || len(got) != 2 || got[0].User != "bob" {
		t.Errorf("src = %+v, %v", got, err)
	}
	if src.q.Keep != nil || !src.q.From.Equal(now.Add(-15*time.Minute)) || !src.q.To.Equal(now) || src.q.Budget == nil {
		t.Errorf("query = %+v", src.q)
	}
	src.err = &gatelogs.Incomplete{Listed: 2, Unread: []string{"gate-1"}}
	got, _, err = l.Since(context.Background(), now.Add(-15*time.Minute))
	var inc *Incomplete
	if !errors.As(err, &inc) || len(got) != 2 || inc.OverBudget || !strings.Contains(err.Error(), "replica") {
		t.Errorf("a replica missed = %+v, %v", got, err)
	}
	// The byte budget spent, every replica read: *Partial, worded as a
	// read limit — never as a replica that couldn't be read.
	src.err = &gatelogs.Incomplete{Listed: 2, OverBudget: true, Why: "budget"}
	got, _, err = l.Since(context.Background(), now.Add(-15*time.Minute))
	var p *Partial
	if !errors.As(err, &p) || errors.As(err, &inc) || len(got) != 2 || strings.Contains(err.Error(), "replica") || !strings.Contains(err.Error(), "limit") {
		t.Errorf("over budget = %+v, %v", got, err)
	}
	// A replica missed and the budget spent: *Incomplete with OverBudget.
	src.err = &gatelogs.Incomplete{Listed: 2, Unread: []string{"gate-1"}, OverBudget: true}
	if _, _, err = l.Since(context.Background(), now.Add(-15*time.Minute)); !errors.As(err, &inc) || !inc.OverBudget {
		t.Errorf("both = %v", err)
	}
	// None listed is a replica problem, not a budget one.
	src.err = &gatelogs.Incomplete{Why: "no replica is running"}
	if _, _, err = l.Since(context.Background(), now.Add(-15*time.Minute)); !errors.As(err, &inc) {
		t.Errorf("none listed = %v", err)
	}
	src.err, src.b = errors.New("down"), nil
	if _, _, err := l.Since(context.Background(), now.Add(-15*time.Minute)); err == nil || errors.As(err, &inc) {
		t.Errorf("down = %v", err)
	}
}
