package signinhistory

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/portcullis/hub/internal/gatelogs"
)

// Opened is one line of the opened log as the Live page reads it
// (contract §11.13): who opened which host when, and the administrator
// signed in as them (By, "" when nobody was). Never the session, IP or
// browser.
type Opened struct {
	Time time.Time
	User string
	Host string
	App  string
	By   string
}

// Since is every user's opened lines with since <= time <= now, newest
// first: the day files of since's UTC day to today's (both across UTC
// midnight), each its newest OpenedScan bytes, deduped on (session,
// host) within a day (the earliest kept). Torn and unparsable lines and
// lines without a user, host or time are skipped; skipped counts them. A
// missing mount is an error, a missing log no lines. A day file whose
// newest OpenedScan bytes start after since answers *Partial (with the
// lines read); from Src (Kubernetes HA) a replica that couldn't be read
// answers *Incomplete (with the lines read; OverBudget when the byte
// budget stopped a read too), and a read stopped only by its byte budget
// *Partial.
func (l OpenedLog) Since(ctx context.Context, since time.Time) (out []Opened, skipped int, err error) {
	now := l.now()
	out = []Opened{}
	if since.After(now) {
		return out, 0, nil
	}
	if l.Src != nil {
		return l.srcSince(ctx, since, now)
	}
	ok, err := l.usable()
	if err != nil || !ok {
		return out, 0, err
	}
	var partial error
	for day := since.UTC().Truncate(24 * time.Hour); !day.After(now); day = day.AddDate(0, 0, 1) {
		if err := ctx.Err(); err != nil {
			return nil, 0, err
		}
		raw, n, err := l.readDayRaw(day)
		if err != nil {
			return nil, 0, err
		}
		lines, bad := parseOpened(raw)
		skipped += bad
		if n >= OpenedScan && (len(lines) == 0 || earliest(lines).After(since)) {
			partial = &Partial{Through: day, Why: "a day file of the opened log is longer than its read limit"}
		}
		out = append(out, sinceLines(lines, since, now)...)
	}
	slices.SortStableFunc(out, func(a, b Opened) int { return b.Time.Compare(a.Time) })
	return out, skipped, partial
}

// srcSince is Since from group-gate's replicas: one read of the window
// (OpenedTotalScan bytes at most), every line kept.
func (l OpenedLog) srcSince(ctx context.Context, since, now time.Time) ([]Opened, int, error) {
	b, err := l.Src.Read(ctx, gatelogs.Query{From: since, To: now, Budget: gatelogs.NewBudget(l.maxScan())})
	if err != nil && !gatelogs.IsIncomplete(err) {
		return nil, 0, err
	}
	lines, bad := parseOpened(b)
	// Each replica's day files are deduped per day, as the files are.
	var out []Opened
	byDay := map[time.Time][]openedLine{}
	for _, ln := range lines {
		d := ln.Time.UTC().Truncate(24 * time.Hour)
		byDay[d] = append(byDay[d], ln)
	}
	for _, ls := range byDay {
		out = append(out, sinceLines(ls, since, now)...)
	}
	if out == nil {
		out = []Opened{}
	}
	slices.SortStableFunc(out, func(a, b Opened) int { return b.Time.Compare(a.Time) })
	if err != nil {
		var gi *gatelogs.Incomplete
		errors.As(err, &gi)
		// A replica missed (or none listed) vs. the byte budget spent:
		// each is worded as what it is.
		if gi.Listed == 0 || len(gi.Unread) > 0 {
			return out, bad, &Incomplete{Why: "a group-gate replica's opened log couldn't be read", OverBudget: gi.OverBudget}
		}
		through := now
		if len(out) > 0 {
			through = out[len(out)-1].Time
		}
		return out, bad, &Partial{Through: through, Why: "the opened log is longer than one read's limit"}
	}
	return out, bad, nil
}

// parseOpened decodes buf's lines; bad counts the ones skipped (torn,
// unparsable, or without a time, user or host).
func parseOpened(buf []byte) (lines []openedLine, bad int) {
	for _, raw := range bytes.Split(buf, []byte("\n")) {
		if len(bytes.TrimSpace(raw)) == 0 {
			continue
		}
		var ln openedLine
		if json.Unmarshal(raw, &ln) != nil || ln.Time.IsZero() || strings.TrimSpace(ln.User) == "" || strings.TrimSpace(ln.Host) == "" {
			bad++
			continue
		}
		lines = append(lines, ln)
	}
	return lines, bad
}

func earliest(lines []openedLine) time.Time {
	t := lines[0].Time
	for _, ln := range lines[1:] {
		if ln.Time.Before(t) {
			t = ln.Time
		}
	}
	return t
}

// sinceLines are one day's lines deduped on (session, host), the
// earliest kept, then those with since <= time <= now.
func sinceLines(lines []openedLine, since, now time.Time) []Opened {
	slices.SortStableFunc(lines, func(a, b openedLine) int { return a.Time.Compare(b.Time) })
	seen := map[[3]string]bool{}
	var out []Opened
	for _, ln := range lines {
		user := strings.ToLower(strings.TrimSpace(ln.User))
		k := [3]string{user, ln.Session, strings.ToLower(ln.Host)}
		if seen[k] {
			continue
		}
		seen[k] = true
		if ln.Time.Before(since) || ln.Time.After(now) {
			continue
		}
		e := openedEntry(ln)
		out = append(out, Opened{Time: e.Time, User: Clean(user, maxBy), Host: Clean(strings.ToLower(ln.Host), maxApp), App: e.App, By: e.By})
	}
	return out
}
