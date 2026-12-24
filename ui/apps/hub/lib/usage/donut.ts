/**
 * Plan 5 Task 10: the donut's pure parts, ported from web/donut.js.
 * Geometry (stroked arcs, clockwise from 12 o'clock, a 2 px gap between
 * slices), the largest-remainder shares and the "not measured" prefix.
 * The React donut (Task 11) draws these paths; every number in a path goes
 * through num(), so the markup never carries NaN, Infinity or an exponent.
 */

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

/** The gap between two slices, in px along the ring. */
export const GAP_PX = 2;

/** A finite number with 2 decimals ("0" for NaN or Infinity; never "-0.00" or an exponent). */
export function num(v: number): string {
  const n = Number(v);
  if (!isFinite(n)) return '0';
  const s = n.toFixed(2);
  if (s === '-0.00') return '0.00';
  // toFixed switches to an exponent from 1e21: write such numbers out.
  return /e/i.test(s) ? n.toLocaleString('en-US', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 }) : s;
}

/** A reason as "not measured: …", the prefix once (the API's reasons mostly carry it). */
export function nm(why: string | null | undefined): string {
  const w = why == null || why === '' ? 'no figure' : String(why);
  return /^not measured/i.test(w) ? w : 'not measured: ' + w;
}

function point(cx: number, cy: number, r: number, a: number): [number, number] {
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
}

/** One stroked arc from angle a0 to a1 (radians, clockwise from 12 o'clock), a1 − a0 < 2π. */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const [x0, y0] = point(cx, cy, r, a0);
  const [x1, y1] = point(cx, cy, r, a1);
  const large = a1 - a0 > Math.PI ? '1' : '0';
  return 'M ' + num(x0) + ' ' + num(y0) + ' A ' + num(r) + ' ' + num(r) + ' 0 ' + large + ' 1 ' + num(x1) + ' ' + num(y1);
}

export type Side = 'top' | 'right' | 'bottom' | 'left';

/** The ring's side an angle points to (the tooltip opens there). */
export function sideOf(m: number): Side {
  const q = ((m % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  if (q < Math.PI / 4 || q >= (7 * Math.PI) / 4) return 'top';
  if (q < (3 * Math.PI) / 4) return 'right';
  if (q < (5 * Math.PI) / 4) return 'bottom';
  return 'left';
}

export interface LayoutOpts {
  /** The SVG's width and height (default 160). */
  size?: number;
  /** The hole, as a fraction of the diameter (0 < hole < 1, default 0.62). */
  hole?: number;
  /** The whole ring (default: the slices' sum; never below it). */
  total?: number | null;
}

export interface DonutPath {
  key: string;
  d: string;
  side: Side;
}

export interface DonutLayout {
  size: number;
  /** The ring's centre (x = y). */
  c: number;
  /** The stroke's radius (the middle of the ring). */
  r: number;
  /** The stroke width. */
  thick: number;
  /** The ring's total (0: nothing to draw, the empty ring). */
  total: number;
  /** One path per drawn slice, in order; none when total is 0. */
  paths: DonutPath[];
}

/**
 * The donut's paths. A value that isn't a finite number ≥ 0 is dropped; a
 * zero slice draws nothing; a single 100 % slice is two half arcs (an arc
 * from a point to itself draws nothing); a slice thinner than the gap is
 * skipped.
 */
export function layout(slices: readonly { key: string; value: number }[], opts: LayoutOpts = {}): DonutLayout {
  const size = isNum(opts.size) && opts.size > 0 ? opts.size : 160;
  const hole = isNum(opts.hole) && opts.hole > 0 && opts.hole < 1 ? opts.hole : 0.62;
  const thick = (size / 2) * (1 - hole);
  const r = size / 2 - thick / 2;
  const c = size / 2;
  const good = slices.filter((s) => isNum(s.value) && s.value >= 0);
  const sum = good.reduce((a, s) => a + s.value, 0);
  const total = isNum(opts.total) && opts.total > sum ? opts.total : sum;
  const out: DonutLayout = { size, c, r, thick, total, paths: [] };
  if (!(total > 0)) return out;
  const drawn = good.filter((s) => s.value > 0);
  const gap = drawn.length > 1 ? GAP_PX / r : 0;
  let a = 0;
  for (const s of drawn) {
    const sweep = (s.value / total) * 2 * Math.PI;
    if (sweep >= 2 * Math.PI - 1e-9) {
      const top = num(c) + ' ' + num(c - r);
      const bottom = num(c) + ' ' + num(c + r);
      const rr = num(r) + ' ' + num(r);
      out.paths.push({ key: s.key, side: 'top', d: 'M ' + top + ' A ' + rr + ' 0 0 1 ' + bottom + ' A ' + rr + ' 0 0 1 ' + top });
    } else if (sweep > gap) {
      out.paths.push({ key: s.key, side: sideOf(a + sweep / 2), d: arcPath(c, c, r, a + gap / 2, a + sweep - gap / 2) });
    }
    a += sweep;
  }
  return out;
}

/**
 * Each value's percentage of total, by largest remainder: the column sums
 * to exactly 100 % when the values sum to total. Never "100 %" beside
 * another non-zero row ("> 99 %"), never "0 %" for a non-zero one ("< 1 %").
 * A total that isn't positive: '' for every row.
 */
export function shares(values: readonly number[], total: number | null | undefined): string[] {
  if (!(isNum(total) && total > 0)) return values.map(() => '');
  const exact = values.map((v) => (isNum(v) && v > 0 ? (100 * v) / total : 0));
  const floor = exact.map(Math.floor);
  let left = Math.round(exact.reduce((a, b) => a + b, 0)) - floor.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((p, q) => q[0] - p[0] || p[1] - q[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floor[i] = (floor[i] ?? 0) + 1;
    left--;
  }
  const nonZero = exact.filter((x) => x > 0).length;
  return floor.map((p, i) => {
    if (!((exact[i] ?? 0) > 0)) return '0 %';
    if (p < 1) return '< 1 %';
    if (p >= 100 && nonZero > 1) return '> 99 %';
    return p + ' %';
  });
}
