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
});
