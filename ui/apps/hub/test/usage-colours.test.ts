/**
 * Plan 5 Task 10, Review Focus 3: app-stable colour slots. Nine apps whose
 * memory order swaps between polls: no colour repeats within one donut, an
 * app keeps its slot across polls and donuts while 7 or fewer apps are
 * named, and core is always cat-core.
 */
import { describe, it, expect } from 'vitest';
import type { StorageView, UsageView } from '@portcullis/api';
import { assignSlots, slotClass } from '../lib/usage/colours';
import { diskDonut, disks, slices, type Donut } from '../lib/usage/share';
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
    // No sticky slots yet: lowest free first, in the first donut's order
    // (CPU, where a7 leads).
    expect(IDS.slice(0, 7).map((id) => first.get(id))).toEqual(['cat-7', 'cat-6', 'cat-5', 'cat-4', 'cat-3', 'cat-2', 'cat-1']);

    // The memory order swaps: a9 … a3 are named, a1 and a2 fold.
    const swapped = [...IDS].reverse();
    const second = classes(donuts(swapped), assignSlots(donuts(swapped), sticky));
    expect([...second.keys()].sort()).toEqual(IDS.slice(2));
    for (const id of IDS.slice(2, 7)) expect(second.get(id), id).toBe(first.get(id));
    // The newcomers take the slots a1 and a2 freed, lowest first, in the
    // first donut's order (a9 leads CPU).
    expect(second.get('a9')).toBe(first.get('a2'));
    expect(second.get('a8')).toBe(first.get('a1'));

    // Back to the first order: every app has its first slot again.
    const third = classes(donuts(IDS), assignSlots(donuts(IDS), sticky));
    for (const id of IDS.slice(0, 7)) expect(third.get(id), id).toBe(first.get(id));
    // The newcomers' slots stay sticky while they're folded.
    expect(['cat-' + sticky.get('a8'), 'cat-' + sticky.get('a9')]).toEqual([first.get('a1'), first.get('a2')]);

    // A clash: a8 and a1 hold the same sticky slot, and both are named (a7
    // folds). Still no repeat; the one met first (a8 leads CPU) keeps it, a1
    // takes the lowest free slot (a7's) and keeps its own sticky one.
    const clash = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a8', 'a7', 'a9'];
    const before = new Map(sticky);
    const fourth = classes(donuts(clash), assignSlots(donuts(clash), sticky));
    expect(fourth.size).toBe(7);
    for (const id of ['a2', 'a3', 'a4', 'a5', 'a6']) expect(fourth.get(id), id).toBe(first.get(id));
    expect(fourth.get('a8')).toBe(first.get('a1'));
    expect(fourth.get('a1')).toBe(first.get('a7'));
    expect(sticky).toEqual(before);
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
