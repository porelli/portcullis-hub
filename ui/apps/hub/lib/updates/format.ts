import type { UpdateChange, UpdateView } from '@portcullis/api';

/**
 * The Updates area's small shared rules: words, clocks, refs and links.
 * A leaf module: model.ts and batch.ts import it, it imports neither.
 */

/** "N word" or "N words" depending on count. */
export function plural(n: number, one: string): string {
  return n + ' ' + one + (n === 1 ? '' : 's');
}

/**
 * isPending: an app whose update still waits (the sidebar badges' and the
 * header's count): available, behind a database upgrade, paused (failed),
 * or a held mail provider.
 */
export function isPending(u: UpdateView): boolean {
  return (
    u.status === 'available' ||
    u.status === 'database' ||
    u.status === 'failed' ||
    (u.status === 'mail' && !!u.mail_held)
  );
}

/** An instance's page, optionally on one of its tabs. */
export function instanceHref(id: string, tab?: string): string {
  return `/apps/instance/?id=${encodeURIComponent(id)}${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`;
}

/** tagOf: an image ref without its digest (the part after @). */
export function tagOf(ref: string | undefined): string {
  const str = ref || '';
  return str.split('@')[0] || '';
}

/** shortTag: the part after the last : of tagOf, or — when there is no colon. */
export function shortTag(ref: string | undefined): string {
  const tag = tagOf(ref);
  if (!tag) return '—';
  const parts = tag.split(':');
  return parts.length > 1 ? parts[parts.length - 1] || '—' : '—';
}

/** changeText: formats a change as "service from → to" using shortTag for the versions. */
export function changeText(c: UpdateChange): string {
  return `${c.service} ${shortTag(c.from)} → ${shortTag(c.to)}`;
}

/**
 * elapsed: formats elapsed time as "45s", "3m 05s" or "1h 02m".
 * Copied from web/updates.js since() function.
 */
export function elapsed(fromISO: string, now: Date): string {
  const t = Date.parse(fromISO);
  if (isNaN(t)) return '';
  const s = Math.max(0, Math.floor((now.getTime() - t) / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ' + String(s % 60).padStart(2, '0') + 's';
  return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
}

/**
 * clockOf: an absolute timestamp on the browser's clock: its HH:MM, whether
 * it is today (the same local date as now), and its short date ("Dec 21").
 */
export function clockOf(iso: string | undefined, now: Date): { time: string; today: boolean; date: string } | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const date = `${d.toLocaleDateString('en-US', { month: 'short' })} ${d.getDate()}`;
  return { time, today, date };
}

/**
 * opClock: clockOf in words: "14:21" today, "Dec 21 14:21" on another day,
 * '' when there is no valid time.
 */
export function opClock(iso: string | undefined, now: Date = new Date()): string {
  const c = clockOf(iso, now);
  if (!c) return '';
  return c.today ? c.time : `${c.date} ${c.time}`;
}
