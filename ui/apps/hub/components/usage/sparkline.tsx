/**
 * Plan 5 Task 9: <Sparkline> (ported from web/usage.js sparkHtml).
 * SVG with one <polyline> per run of finite numbers; non-finite breaks the line.
 * Never writes NaN or uses inline style.
 *
 * perf/usage-sweep: the sampler takes a point every 15 s while someone watches
 * and every 60 s otherwise, so with `t` (the history's times, one per value)
 * each point sits at its time, not its index. Without usable times (another
 * length, unparsable, out of order, no span) the points are evenly spaced.
 * With times, a gap over GAP_BREAK_MS (3 × the idle 60 s: the sampler or the
 * container was down) breaks the line, as a null does.
 */

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

/** A gap between two points' times over this breaks the line (3 × 60 s). */
export const GAP_BREAK_MS = 180_000;

export interface SparklineProps {
  values: (number | null | undefined)[];
  /** The points' times (RFC 3339), one per value: x by time. */
  t?: readonly string[];
  w: number;
  h: number;
}

export function Sparkline({ values, t, w, h }: SparklineProps) {
  const nums = values.filter(isNum);
  if (!nums.length) {
    return <span className="text-text-muted">no history yet</span>;
  }

  const max = Math.max(...nums) || 1;
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  const ms = timesMs(t, values.length);
  const xAt = (i: number): number => (ms ? (((ms.at[i] ?? ms.first) - ms.first) / ms.span) * w : i * step);
  const lines: string[][] = [];
  let pts: string[] = [];

  values.forEach((v, i) => {
    if (ms && i > 0 && (ms.at[i] ?? 0) - (ms.at[i - 1] ?? 0) > GAP_BREAK_MS && pts.length) {
      lines.push(pts);
      pts = [];
    }
    if (!isNum(v)) {
      if (pts.length) lines.push(pts);
      pts = [];
      return;
    }
    const x = xAt(i).toFixed(1);
    const y = (h - ((h - 2) * v) / max - 1).toFixed(1);
    pts.push(`${x},${y}`);
  });
  if (pts.length) lines.push(pts);

  return (
    <svg className="usage-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {lines.map((line, i) => (
        <polyline key={i} fill="none" stroke="currentColor" strokeWidth="1.5" points={line.join(' ')} />
      ))}
    </svg>
  );
}

/** timesMs: t as epoch ms when usable for x (n of them, non-decreasing, a span), else null. */
function timesMs(t: readonly string[] | undefined, n: number): { at: number[]; first: number; span: number } | null {
  if (!t || t.length !== n || n < 2) return null;
  const at: number[] = [];
  let prev = -Infinity;
  for (const s of t) {
    const v = Date.parse(s);
    if (!isFinite(v) || v < prev) return null;
    at.push(v);
    prev = v;
  }
  const first = at[0] ?? 0;
  const span = prev - first;
  return span > 0 ? { at, first, span } : null;
}
