/**
 * Plan 5 Task 9: <Sparkline> (ported from web/usage.js sparkHtml).
 * SVG with one <polyline> per run of finite numbers; non-finite breaks the line.
 * Never writes NaN or uses inline style.
 */

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

export interface SparklineProps {
  values: (number | null | undefined)[];
  w: number;
  h: number;
}

export function Sparkline({ values, w, h }: SparklineProps) {
  const nums = values.filter(isNum);
  if (!nums.length) {
    return <span className="text-text-muted">no history yet</span>;
  }

  const max = Math.max(...nums) || 1;
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  const lines: string[][] = [];
  let pts: string[] = [];

  values.forEach((v, i) => {
    if (!isNum(v)) {
      if (pts.length) lines.push(pts);
      pts = [];
      return;
    }
    const x = (i * step).toFixed(1);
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
