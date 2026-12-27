/**
 * The datetime-local inputs (Until, Ends at) read and written in the Hub's
 * zone (session.time_zone), never the browser's: both ways go through
 * Intl.DateTimeFormat with timeZone.
 */

const formats = new Map<string, Intl.DateTimeFormat>();

function format(zone: string): Intl.DateTimeFormat {
  let f = formats.get(zone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      // A zone this browser doesn't know: UTC, as the Hub's own dates do.
      f = format('UTC');
    }
    formats.set(zone, f);
  }
  return f;
}

/** The wall-clock fields of instant ms in zone, as a UTC timestamp of the same fields. */
function wallMs(ms: number, zone: string): number {
  const p: Record<string, number> = {};
  for (const part of format(zone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  const n = (k: string) => p[k] ?? 0;
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second'));
}

const pad = (n: number) => String(n).padStart(2, '0');

/** "2027-01-31T18:00" for iso in zone; '' for none, `never` or an unreadable time. */
export function isoToHubLocal(iso: string | null | undefined, zone: string): string {
  if (!iso || iso === 'never') return '';
  const ms = new Date(iso).getTime();
  if (isNaN(ms)) return '';
  const w = new Date(wallMs(ms, zone));
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}`;
}

export const PICK_FUTURE = 'Pick a time in the future.';

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/**
 * The instant (ISO, UTC) of a datetime-local value read in zone; '' → null
 * (no end). An invalid value or a time not after nowMs throws "Pick a time
 * in the future."
 */
export function hubLocalToISO(v: string, zone: string, nowMs = Date.now()): string | null {
  const s = v.trim();
  if (!s) return null;
  const m = LOCAL.exec(s);
  if (!m) throw new Error(PICK_FUTURE);
  const [y = 0, mo = 0, d = 0, h = 0, mi = 0, sec = 0] = m.slice(1).map((x) => Number(x || 0));
  const want = Date.UTC(y, mo - 1, d, h, mi, sec);
  const back = new Date(want);
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59) throw new Error(PICK_FUTURE);
  // Guess the zone's offset at the wanted wall time, then once more at the
  // instant it gives (an offset change between the two: summer time).
  let t = want - (wallMs(want, zone) - want);
  t = want - (wallMs(t, zone) - t);
  if (!(t > nowMs)) throw new Error(PICK_FUTURE);
  return new Date(t).toISOString().replace('.000Z', 'Z');
}
