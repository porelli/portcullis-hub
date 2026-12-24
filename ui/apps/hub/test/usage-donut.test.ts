/**
 * Plan 5 Task 10: donut geometry, largest-remainder shares and nm(),
 * ported from internal/httpapi/webui_share_test.go (TestDonutGeometry,
 * TestShareCapacityNode's share cases). The escaping half of
 * TestDonutGeometry belongs to the React donut (Task 11): React escapes.
 */
import { describe, it, expect } from 'vitest';
import type { UsageView } from '@portcullis/api';
import { arcPath, layout, nm, num, shares, sideOf } from '../lib/usage/donut';
import { slices } from '../lib/usage/share';

/** Every token of a path's d is M, A or a plain decimal (no NaN, Infinity, exponent). */
function plainNumbers(d: string): string[] {
  return d
    .trim()
    .split(/[ ,]+/)
    .filter((t) => t !== 'M' && t !== 'A' && t !== '' && !/^-?\d+(\.\d+)?$/.test(t));
}

describe('lib/usage/donut', () => {
  it('donut geometry', () => {
    // One 100 % slice: two half arcs in one path.
    const one = layout([{ key: 'a', value: 5 }], { size: 160, hole: 0.6 });
    expect(one.paths).toHaveLength(1);
    const only = one.paths[0]!;
    expect(only.d.split(' A ').length - 1).toBe(2);
    expect(only.d).toBe('M 80.00 16.00 A 64.00 64.00 0 0 1 80.00 144.00 A 64.00 64.00 0 0 1 80.00 16.00');
    expect(only.side).toBe('top');
    expect(one.r).toBe(64);
    expect(one.thick).toBe(32);

    // [0, 0]: nothing to draw (the empty ring).
    const zero = layout([{ key: 'a', value: 0 }, { key: 'b', value: 0 }], { size: 160, hole: 0.6 });
    expect(zero.paths).toEqual([]);
    expect(zero.total).toBe(0);

    // Values that aren't finite numbers ≥ 0 are dropped: nothing to draw.
    const nil = layout(
      [
        { key: 'a', value: null as unknown as number },
        { key: 'b', value: 'x' as unknown as number },
      ],
      { size: 160, hole: 0.6 },
    );
    expect(nil.paths).toEqual([]);

    // Apps reading above the host: no negative slice, other = 0.
    const over = slices(
      {
        hosts: { primary: { cpus: 2, cpu_used_cores: 1 } },
        apps: [
          { instance: 'a', name: 'A', server: 'primary', totals: { cpu_cores: 1.5 } },
          { instance: 'b', name: 'B', server: 'primary', totals: { cpu_cores: 1.5 } },
        ],
        core: null,
      } as unknown as UsageView,
      'cpu',
      'primary',
    );
    for (const s of over.slices) expect(s.value).toBeGreaterThanOrEqual(0);
    expect(over.slices.find((s) => s.key === 'other')?.value).toBe(0);
    const overLayout = layout(over.slices, { size: 160, hole: 0.6, total: over.total });

    // The tooltip's side follows the middle angle.
    expect([0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2, 2 * Math.PI].map(sideOf)).toEqual(['top', 'right', 'bottom', 'left', 'top']);

    // Mixed: NaN, Infinity and -3 dropped; two arcs with a gap; sides by middle angle.
    const mixed = layout(
      [
        { key: 'a', value: 1 },
        { key: 'b"', value: 2 },
        { key: 'c', value: NaN },
        { key: 'd', value: Infinity },
        { key: 'e', value: -3 },
      ],
      { size: 120, hole: 0.5 },
    );
    expect(mixed.paths.map((p) => [p.key, p.side])).toEqual([
      ['a', 'right'],
      ['b"', 'left'],
    ]);

    // Every number in every d is a plain 2-decimal number.
    for (const l of [one, zero, nil, overLayout, mixed]) {
      for (const p of l.paths) expect(plainNumbers(p.d)).toEqual([]);
    }
    expect(num(NaN)).toBe('0');
    expect(num(Infinity)).toBe('0');
    expect(num(-0.001)).toBe('0.00');
    expect(num(1e21)).not.toMatch(/e/);
    expect(arcPath(80, 80, 64, 0, Math.PI / 2)).toBe('M 80.00 16.00 A 64.00 64.00 0 0 1 144.00 80.00');
    // Larger than half a turn: the large-arc flag.
    expect(arcPath(80, 80, 64, 0, (3 * Math.PI) / 2)).toBe('M 80.00 16.00 A 64.00 64.00 0 1 1 16.00 80.00');
  });

  it('shares sum to 100', () => {
    // TestShareCapacityNode: 8 CPUs, the host using 4, an app reading 6.
    const v = {
      hosts: { primary: { cpus: 8, cpu_used_cores: 4, memory_bytes: 100, mem_used_bytes: 50 } },
      apps: [{ instance: 'a', name: 'A', server: 'primary', totals: { cpu_cores: 6, mem_bytes: 10 } }],
      core: null,
    } as unknown as UsageView;
    const d = slices(v, 'cpu', 'primary');
    expect(shares(d.slices.map((s) => s.value), d.total)).toEqual(['75 %', '0 %', '25 %']);
    expect(shares([1, 1, 1], 3)).toEqual(['34 %', '33 %', '33 %']);
    expect(shares([996, 4], 1000)).toEqual(['> 99 %', '< 1 %']);
    expect(shares([999, 1], 1000)).toEqual(['> 99 %', '< 1 %']);
    expect(shares([5, 0, 5], 10)).toEqual(['50 %', '0 %', '50 %']);
    expect(shares([5], 5)).toEqual(['100 %']);
    expect(shares([1, 2], 0)).toEqual(['', '']);
    let ok = true;
    for (let n = 0; n < 200; n++) {
      const vals = Array.from({ length: 1 + (n % 7) }, (_, i) => ((n * 37 + i * 101) % 97) + 0.3 * i);
      const tot = vals.reduce((a, b) => a + b, 0);
      if (!(tot > 0)) continue;
      const got = shares(vals, tot);
      const sum = got.map((x) => (x === '< 1 %' ? 0 : x === '> 99 %' ? 99 : parseInt(x, 10))).reduce((a, b) => a + b, 0);
      if (sum !== 100 && !got.some((x) => x === '< 1 %' || x === '> 99 %')) ok = false;
      // Never "100 %" beside another non-zero row, never "0 %" for a non-zero one.
      const nonZero = vals.filter((v) => v > 0).length;
      got.forEach((x, i) => {
        if ((vals[i] ?? 0) > 0 && x === '0 %') ok = false;
        if (nonZero > 1 && x === '100 %') ok = false;
      });
    }
    expect(ok).toBe(true);
  });

  it('nm prefix once', () => {
    expect(nm('not measured on Kubernetes')).toBe('not measured on Kubernetes');
    expect(nm('Not measured: x')).toBe('Not measured: x');
    expect(nm('w2 is unreachable')).toBe('not measured: w2 is unreachable');
    expect(nm('')).toBe('not measured: no figure');
    expect(nm(undefined)).toBe('not measured: no figure');
    expect(nm(null)).toBe('not measured: no figure');
  });
});
