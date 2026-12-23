'use client';

/**
 * Times in the Hub's time zone (session.time_zone), never the browser's:
 * schedules run at the Hub's hours, so every instant reads in that zone
 * ("22 Dec 2026, 02:30"), with the old ago() words beside it.
 */
import * as React from 'react';
import { useSession } from '@portcullis/ui';

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();
const hhmmFormats = new Map<string, Intl.DateTimeFormat>();

function cached(cache: Map<string, Intl.DateTimeFormat>, zone: string, opts: Intl.DateTimeFormatOptions) {
  let f = cache.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { ...opts, hourCycle: 'h23', timeZone: zone });
    cache.set(zone, f);
  }
  return f;
}

function format(cache: Map<string, Intl.DateTimeFormat>, iso: string, zone: string, opts: Intl.DateTimeFormatOptions) {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? String(iso || '') : cached(cache, zone, opts).format(d);
}

/** "22 Dec 2026, 02:30" in zone; an unreadable time reads as given. */
export function formatHubDateTime(iso: string, zone: string): string {
  return format(dateTimeFormats, iso, zone, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "02:30" in zone. */
export function formatHubHHMM(iso: string, zone: string): string {
  return format(hhmmFormats, iso, zone, { hour: '2-digit', minute: '2-digit' });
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
    }),
    [zone]
  );
}
