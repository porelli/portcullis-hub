/**
 * The Overview's dates and sizes, as instance-overview.html draws them, on
 * the browser's clock: the last operation's "22 Dec 2026, 07:41", the
 * newest backup's "22 Dec 03:00" (its year only when it isn't this year's)
 * and "2.4 GB".
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

function parse(iso: string | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

/** "22 Dec 2026, 07:41"; the raw value when it isn't a date. */
export function fullDate(iso: string | undefined): string {
  const d = parse(iso);
  if (!d) return String(iso || '');
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "9 Dec 2026" (a secret's "updated …"); the raw value when it isn't a date. */
export function dayDate(iso: string | undefined): string {
  const d = parse(iso);
  if (!d) return String(iso || '');
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** "22 Dec 03:00" this year, "22 Dec 2025 03:00" another; the raw value when it isn't a date. */
export function shortDate(iso: string | undefined, now: Date = new Date()): string {
  const d = parse(iso);
  if (!d) return String(iso || '');
  const year = d.getFullYear() === now.getFullYear() ? '' : ' ' + d.getFullYear();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Bytes in decimal units: "512 B", "1.5 kB", "2.4 GB" ('' for no size). */
export function sizeText(n: number | undefined): string {
  if (typeof n !== 'number' || !(n >= 0)) return '';
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return (i ? n.toFixed(1) : String(n)) + ' ' + units[i];
}
