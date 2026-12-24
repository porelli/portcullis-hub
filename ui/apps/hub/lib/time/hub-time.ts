'use client';

/**
 * Times in the Hub's time zone (session.time_zone), never the browser's:
 * schedules run at the Hub's hours, so every instant reads in that zone
 * ("22 Dec 2026, 02:30"), with the old ago() words beside it.
 */
import * as React from 'react';
import { useSession } from '@portcullis/ui';

// Engines differ in en-GB's literals (WebKit: "22 Dec 2026 at 02:30") and
// short months (newer ICU: "Sept"), so Intl only supplies the numeric
// fields in the zone, and the string is joined here: the same everywhere.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const formats = new Map<string, Intl.DateTimeFormat>();

interface Fields {
  day: number;
  month: number;
  year: number;
  hour: number;
  minute: number;
}

const newFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
    timeZone,
  });

function fields(d: Date, zone: string): Fields {
  let f = formats.get(zone);
  if (!f) {
    // A zone this browser's ICU lacks (or one no browser knows) throws a
    // RangeError: UTC instead, cached under the zone so it throws once.
    try {
      f = newFormat(zone);
    } catch {
      f = newFormat('UTC');
    }
    formats.set(zone, f);
  }
  const out: Fields = { day: 0, month: 0, year: 0, hour: 0, minute: 0 };
  for (const p of f.formatToParts(d)) {
    if (p.type in out) out[p.type as keyof Fields] = parseInt(p.value, 10);
  }
  out.hour %= 24; // an engine that still writes midnight as 24
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

function withFields(iso: string, zone: string, join: (f: Fields) => string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso || '') : join(fields(d, zone));
}

/** "22 Dec 2026, 02:30" in zone; an unreadable time reads as given. */
export function formatHubDateTime(iso: string, zone: string): string {
  return withFields(
    iso,
    zone,
    (f) => `${f.day} ${MONTHS[f.month - 1] ?? '?'} ${f.year}, ${pad(f.hour)}:${pad(f.minute)}`
  );
}

/** "02:30" in zone: always HH:MM, 24 h. */
export function formatHubHHMM(iso: string, zone: string): string {
  return withFields(iso, zone, (f) => `${pad(f.hour)}:${pad(f.minute)}`);
}

// The old when(): none, an unreadable time or one before 2000 (Go's zero
// time) is "—".
function when(iso: string): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? null : d;
}

/**
 * "22 Dec, 11:40" in zone, or "22 Dec 2025, 11:40" when its year (in
 * zone) isn't nowMs's; "—" for none, an unreadable time or one before 2000.
 */
export function shortHubDateTime(iso: string, zone: string, nowMs: number): string {
  const d = when(iso);
  if (!d) return '—';
  const f = fields(d, zone);
  const year = f.year === fields(new Date(nowMs), zone).year ? '' : ` ${f.year}`;
  return `${f.day} ${MONTHS[f.month - 1] ?? '?'}${year}, ${pad(f.hour)}:${pad(f.minute)}`;
}

/** "29 Dec 2026" in zone (a date without a time); "—" as shortHubDateTime. */
export function hubDate(iso: string, zone: string): string {
  const d = when(iso);
  if (!d) return '—';
  const f = fields(d, zone);
  return `${f.day} ${MONTHS[f.month - 1] ?? '?'} ${f.year}`;
}

/** The old ago(): "9 days ago", "in 3 hours", "just now". */
export function agoWords(iso: string, nowMs: number): string {
  const s = Math.round((nowMs - new Date(iso).getTime()) / 1000);
  const a = Math.abs(s);
  let w;
  if (a < 90) w = a <= 1 ? 'a moment' : a + ' seconds';
  else if (a < 5400) w = Math.round(a / 60) + ' minutes';
  else if (a < 129600) w = Math.round(a / 3600) + ' hours';
  else w = Math.round(a / 86400) + ' days';
  if (w === 'a moment') return 'just now';
  return s >= 0 ? w + ' ago' : 'in ' + w;
}

export interface HubTime {
  zone: string;
  dateTime(iso: string): string;
  hhmm(iso: string): string;
  ago(iso: string, now?: number): string;
  /** shortHubDateTime against now (default: this moment). */
  short(iso: string, now?: number): string;
  /** hubDate. */
  date(iso: string): string;
}

/** The current time (ms), read at mount and again every intervalMs: the ago() words' "now". */
export function useNow(intervalMs = 60000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** The Hub-time formatters for the session's zone. */
export function useHubTime(): HubTime {
  const zone = useSession().time_zone || 'UTC';
  return React.useMemo(
    () => ({
      zone,
      dateTime: (iso: string) => formatHubDateTime(iso, zone),
      hhmm: (iso: string) => formatHubHHMM(iso, zone),
      ago: (iso: string, now: number = Date.now()) => agoWords(iso, now),
      short: (iso: string, now: number = Date.now()) => shortHubDateTime(iso, zone, now),
      date: (iso: string) => hubDate(iso, zone),
    }),
    [zone]
  );
}
