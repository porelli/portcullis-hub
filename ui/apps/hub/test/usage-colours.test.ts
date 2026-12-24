/**
 * Plan 5 Task 10, Review Focus 3: app-stable colour slots. Nine apps whose
 * memory order swaps between polls: no colour repeats within one donut, an
 * app keeps its slot across polls and donuts while 7 or fewer apps are
 * named, and core is always cat-core.
 */
import { describe, it, expect } from 'vitest';
import type { StorageView, UsageView } from '@portcullis/api';
import { assignSlots, slotClass } from '../lib/usage/colours';
import { diskDonut, disks, slices, type Donut, type Slice } from '../lib/usage/share';
import { storage, view } from './fixtures/share';

const IDS = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'];

/** Nine apps on the primary, memory largest first in `order`; CPU in another order. */
function poll(order: string[]): { v: UsageView; st: StorageView } {
  const v = view();
  const base = v.apps[1]!;
  v.apps = IDS.map((id) => {
    const rank = order.indexOf(id);
    return {
      ...base,
      instance: id,
      name: id.toUpperCase(),
      totals: { ...base.totals, mem_bytes: (100 - rank) * 1_000_000, cpu_cores: 0.01 * (IDS.indexOf(id) + 1) },
    };
  });
  const st = storage();
  st.apps = IDS.map((id, i) => ({
    instance: id,
    name: id.toUpperCase(),
    server: 'primary',
    partial: false,
    total_alloc_bytes: null,
    items: [{ kind: 'volume', target: id + '_data', dev: 7, alloc_bytes: 10 + i, in_total: true } as never],
  }));
  return { v, st };
}

function donuts(order: string[]): Donut[] {
  const { v, st } = poll(order);
  const d7 = disks(st, 'primary').find((k) => k.dev === 7)!;
  return [slices(v, 'cpu', 'primary'), slices(v, 'mem', 'primary'), slices(v, 'io', 'primary'), diskDonut(v, st, d7)];
}

/** Every donut's app → class, checking no class repeats within a donut. */
function classes(ds: Donut[], slots: Map<string, number>): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of ds) {
    const seen = new Set<string>();
    for (const s of d.slices) {
      const c = slotClass(s, slots);
      if (s.key === 'core') expect(c).toBe('cat-core');
      if (s.key === 'more') expect(c).toBe('cat-more');
      if (s.key === 'other') expect(c).toBe('cat-other');
      if (s.key === 'free') expect(c).toBe('cat-free');
      if (!s.app) continue;
      expect(c).toMatch(/^cat-[1-7]$/);
      expect(seen.has(c), 'repeat of ' + c + ' in one donut').toBe(false);
      seen.add(c);
      const was = out.get(s.app);
      if (was) expect(c, s.app + ' across donuts').toBe(was);
      out.set(s.app, c);
    }
  }
  return out;
}

describe('lib/usage/colours', () => {
  it('an app keeps its slot across donuts and polls; no repeat within a donut', () => {
    const sticky = new Map<string, number>();
    const first = classes(donuts(IDS), assignSlots(donuts(IDS), sticky));
    expect([...first.keys()].sort()).toEqual(IDS.slice(0, 7));
    // Cold start: lowest free first, in memory order (the memory donut is
    // passed), although CPU (the first donut) leads with a7.
    expect(IDS.slice(0, 7).map((id) => first.get(id))).toEqual(['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6', 'cat-7']);

    // The memory order swaps: a9 … a3 are named, a1 and a2 fold.
    const swapped = [...IDS].reverse();
    const second = classes(donuts(swapped), assignSlots(donuts(swapped), sticky));
    expect([...second.keys()].sort()).toEqual(IDS.slice(2));
    for (const id of IDS.slice(2, 7)) expect(second.get(id), id).toBe(first.get(id));
    // The newcomers take the slots a1 and a2 freed, lowest first, in memory
    // order (a9 has the most).
    expect(second.get('a9')).toBe('cat-1');
    expect(second.get('a8')).toBe('cat-2');

    // Back to the first order: every app has its first slot again.
    const third = classes(donuts(IDS), assignSlots(donuts(IDS), sticky));
    for (const id of IDS.slice(0, 7)) expect(third.get(id), id).toBe(first.get(id));
    // The newcomers' slots stay sticky while they're folded.
    expect([sticky.get('a9'), sticky.get('a8')]).toEqual([1, 2]);

    // A clash: a8 and a2 hold sticky slot 2, and both are named (a7 folds).
    // Still no repeat; the one met first (a8 leads CPU, the first donut)
    // keeps it, a2 takes the lowest free slot (a7's, 7) and keeps its own
    // sticky one.
    const clash = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a8', 'a7', 'a9'];
    const before = new Map(sticky);
    const fourth = classes(donuts(clash), assignSlots(donuts(clash), sticky));
    expect(fourth.size).toBe(7);
    for (const id of ['a1', 'a3', 'a4', 'a5', 'a6']) expect(fourth.get(id), id).toBe(first.get(id));
    expect(fourth.get('a8')).toBe('cat-2');
    expect(fourth.get('a2')).toBe('cat-7');
    expect(sticky).toEqual(before);
  });

  it('a named app missing from the first donut keeps its slot from a newcomer', () => {
    // A holds slot 1 and is still named, but has no CPU figure: it is only in
    // the later (memory) donut. N is new and met first, in the CPU donut.
    const app = (id: string, value: number): Slice => ({ key: 'app:' + id, label: id, value, cls: 'cat-1', app: id });
    const cpu: Donut = { slices: [app('N', 1)], total: 1, unit: 'cores', metric: 'cpu', caption: '', missing: [{ label: 'A', why: 'no figure' }] };
    const mem: Donut = { slices: [app('N', 5), app('A', 3)], total: 8, unit: 'bytes', metric: 'mem', caption: '', missing: [] };
    const sticky = new Map([['A', 1]]);
    const slots = assignSlots([cpu, mem], sticky);
    expect(slots.get('A')).toBe(1);
    expect(slots.get('N')).toBe(2);
    expect(sticky).toEqual(new Map([['A', 1], ['N', 2]]));
    classes([cpu, mem], slots);
  });

  it('without a memory donut, newcomers follow the order first met', () => {
    const app = (id: string, value: number): Slice => ({ key: 'app:' + id, label: id, value, cls: 'cat-1', app: id });
    const cpu: Donut = { slices: [app('B', 2), app('A', 1)], total: 3, unit: 'cores', metric: 'cpu', caption: '', missing: [] };
    const io: Donut = { slices: [app('C', 9), app('A', 1)], total: 10, unit: 'bps', metric: 'io', caption: '', missing: [] };
    const slots = assignSlots([cpu, io], new Map());
    expect([slots.get('B'), slots.get('A'), slots.get('C')]).toEqual([1, 2, 3]);
  });

  it('past seven named apps the extras are neutral, never a repeated slot', () => {
    // Two servers' donuts in one call: 10 distinct named apps.
    const app = (id: string): Slice => ({ key: 'app:' + id, label: id, value: 1, cls: 'cat-1', app: id });
    const one: Donut = { slices: ['p1', 'p2', 'p3', 'p4', 'p5'].map(app), total: 5, unit: 'cores', metric: 'cpu', caption: '', missing: [] };
    const two: Donut = { slices: ['w1', 'w2', 'w3', 'w4', 'w5'].map(app), total: 5, unit: 'cores', metric: 'cpu', caption: '', missing: [] };
    const sticky = new Map<string, number>();
    const slots = assignSlots([one, two], sticky);
    expect(slots.size).toBe(7);
    expect(new Set(slots.values()).size).toBe(7);
    const cls = [...one.slices, ...two.slices].map((s) => slotClass(s, slots));
    expect(cls.filter((c) => c === 'cat-more')).toHaveLength(3);
    const slotted = cls.filter((c) => c !== 'cat-more');
    expect(new Set(slotted).size).toBe(slotted.length);
    expect(slotClass(two.slices[4]!, slots)).toBe('cat-more');
    expect(sticky.size).toBe(7);
  });

  it('core and the neutral slices never take an app slot', () => {
    const sticky = new Map<string, number>();
    const ds = donuts(IDS);
    const slots = assignSlots(ds, sticky);
    expect(slots.has('core')).toBe(false);
    expect([...slots.values()].every((n) => n >= 1 && n <= 7)).toBe(true);
    // A slice that isn't an app keeps its own class.
    expect(slotClass({ key: 'backups', label: 'App backups', value: 1, cls: 'disk-backups' }, slots)).toBe('disk-backups');
  });
});
