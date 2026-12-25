'use client';

/**
 * Times in the Hub's time zone (session.time_zone), never the browser's:
 * schedules run at the Hub's hours, so every instant reads in that zone
 * ("22 Dec 2026, 02:30"), with the old ago() words beside it.
 *
 * The pure formatters live in @portcullis/ui (packages/ui/src/lib/hub-time.ts:
 * the confirm page needs them in both apps, ruling R2) and are re-exported
 * here, so imports from this file stay as they were. The hooks are here.
 */
import * as React from 'react';
import {
  agoWords,
  formatHubDateTime,
  formatHubHHMM,
  hubDate,
  shortHubDateTime,
  useSession,
} from '@portcullis/ui';

export { agoWords, formatHubDateTime, formatHubHHMM, hubDate, shortHubDateTime };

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

/**
 * The current time (ms), read at mount and again every intervalMs: the
 * ago() words' "now". active false stops the ticks (e.g. while the tab
 * is hidden); turning it on again reads the time at once.
 */
export function useNow(intervalMs = 60000, active = true): number {
  const [now, setNow] = React.useState(() => Date.now());
  const paused = React.useRef(false);
  React.useEffect(() => {
    if (!active) {
      paused.current = true;
      return;
    }
    if (paused.current) {
      paused.current = false;
      setNow(Date.now());
    }
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs, active]);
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
