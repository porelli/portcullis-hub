/**
 * Plan 5 Task 9: <Sparkline> (ported from web/usage.js sparkHtml).
 * SVG with one <polyline> per run of finite numbers; non-finite breaks the line.
 */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Sparkline } from './sparkline';

describe('<Sparkline>', () => {
  it('numbers only, gaps break the line (TestUsageSparklineNumbersOnly)', () => {
    const { container } = render(<Sparkline values={[1, 2, null, 3, 4]} w={100} h={20} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute('aria-hidden')).toBe('true');
    const polylines = svg!.querySelectorAll('polyline');
    expect(polylines).toHaveLength(2);
    // No NaN in points
    const points = Array.from(polylines).map((p) => p.getAttribute('points'));
    expect(points.every((p) => !p?.includes('NaN'))).toBe(true);
  });

  it('no history yet', () => {
    const { container } = render(<Sparkline values={[]} w={100} h={20} />);
    expect(container.textContent).toContain('no history yet');
  });

  it('numbers use toFixed(1)', () => {
    const { container } = render(<Sparkline values={[1.234, 2.567]} w={100} h={20} />);
    const polyline = container.querySelector('polyline');
    const points = polyline?.getAttribute('points');
    expect(points).toMatch(/\d+\.\d /);
  });

  it('no inline style', () => {
    const { container } = render(<Sparkline values={[1, 2, 3]} w={100} h={20} />);
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('style')).toBeNull();
    const polyline = container.querySelector('polyline');
    expect(polyline?.getAttribute('style')).toBeNull();
  });

  it('breaks on non-numbers', () => {
    const { container } = render(<Sparkline values={[1, 2, NaN, 3, 4, 'x' as unknown as number, 5]} w={100} h={20} />);
    const polylines = container.querySelectorAll('polyline');
    expect(polylines.length).toBeGreaterThan(1);
  });

  it('places points by their time: a mixed 60 s / 15 s hour (perf/usage-sweep)', () => {
    // 45 min at 60 s (nobody watching), then 15 min at 15 s (watched).
    const t0 = Date.parse('2026-12-28T10:00:00Z');
    const t: string[] = [];
    for (let i = 0; i <= 45; i++) t.push(new Date(t0 + i * 60_000).toISOString());
    for (let i = 1; i <= 60; i++) t.push(new Date(t0 + 45 * 60_000 + i * 15_000).toISOString());
    const values = t.map((_, i) => i + 1);
    const { container } = render(<Sparkline values={values} t={t} w={120} h={20} />);
    const xs = container
      .querySelector('polyline')!
      .getAttribute('points')!
      .split(' ')
      .map((p) => Number(p.split(',')[0]));
    expect(xs).toHaveLength(values.length);
    expect(xs[0]).toBe(0);
    expect(xs[xs.length - 1]).toBe(120);
    // The switch to 15 s is at minute 45 of 60: three quarters across,
    // not at point 45 of 105 (43 % across, as by index).
    expect(xs[45]).toBeCloseTo(90, 1);
    // Steps follow the time: 2 px a minute, 0.5 px per 15 s.
    expect(xs[1]! - xs[0]!).toBeCloseTo(2, 1);
    expect(xs[47]! - xs[46]!).toBeCloseTo(0.5, 1);
  });

  it('falls back to the index when the times are unusable', () => {
    const at = (s: string[]) => {
      const { container } = render(<Sparkline values={[1, 2, 3]} t={s} w={100} h={20} />);
      return container
        .querySelector('polyline')!
        .getAttribute('points')!
        .split(' ')
        .map((p) => Number(p.split(',')[0]));
    };
    const even = [0, 50, 100];
    expect(at(['2026-12-28T10:00:00Z', '2026-12-28T10:01:00Z'])).toEqual(even); // wrong length
    expect(at(['x', 'y', 'z'])).toEqual(even); // not times
    expect(at(['2026-12-28T10:00:00Z', '2026-12-28T10:00:00Z', '2026-12-28T10:00:00Z'])).toEqual(even); // no span
    expect(at(['2026-12-28T10:02:00Z', '2026-12-28T10:01:00Z', '2026-12-28T10:03:00Z'])).toEqual(even); // out of order
  });

  it('breaks the line at a gap over 3 min (an outage), not at 60 s', () => {
    const t0 = Date.parse('2026-12-28T10:00:00Z');
    const at = (min: number) => new Date(t0 + min * 60_000).toISOString();
    // 0..3 at 60 s, a 10 min outage, then 13..14 at 60 s.
    const t = [at(0), at(1), at(2), at(3), at(13), at(14)];
    const { container } = render(<Sparkline values={[1, 2, 3, 4, 5, 6]} t={t} w={140} h={20} />);
    const lines = Array.from(container.querySelectorAll('polyline')).map((p) => p.getAttribute('points')!.split(' ').length);
    expect(lines).toEqual([4, 2]);
    // Exactly 3 min apart: one line.
    const { container: c2 } = render(<Sparkline values={[1, 2, 3]} t={[at(0), at(3), at(6)]} w={60} h={20} />);
    expect(c2.querySelectorAll('polyline')).toHaveLength(1);
  });
});
