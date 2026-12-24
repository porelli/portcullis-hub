/**
 * Plan 5 Task 10, Review Focus 3: app-stable colour slots. Nine apps whose
 * memory order swaps between polls: no colour repeats within one donut, an
 * app keeps its slot across polls and donuts while 7 or fewer apps are
 * named, and core is always cat-core.
 */
import { describe, it, expect } from 'vitest';
import { assignSlots, isHatched, slotClass } from '../lib/usage/colours';
import { diskDonut, disks, slices, type Donut, type Slice } from '../lib/usage/share';
import { NINE as IDS, ext, nineApps, storage, view } from './fixtures/share';

function donuts(order: string[]): Donut[] {
  const { v, st } = nineApps(order);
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

describe('lib/usage/colours: disk categories (ruling R15)', () => {
  const app = (id: string, value = 1): Slice => ({ key: 'app:' + id, label: id, value, cls: 'cat-1', app: id });
  const cat = (key: string, cls: string): Slice => ({ key, label: key, value: 1, cls });
  const ALL_CATS = [
    cat('backups', 'disk-backups'),
    cat('shared', 'disk-shared'),
    cat('folders', 'disk-folders'),
    cat('images', 'disk-images'),
    cat('core-images', 'disk-core-images'),
    cat('other-images', 'disk-other-images'),
    cat('unused-images', 'disk-unused-images'),
  ];
  const disk = (apps: Slice[], cats: Slice[] = ALL_CATS): Donut => ({
    slices: [...apps, cat('core', 'cat-core'), ...cats, cat('other', 'cat-other'), cat('free', 'cat-free')],
    total: 100,
    unit: 'bytes',
    metric: 'storage',
    caption: '',
    missing: [],
  });
  const classesOf = (d: Donut, slots: ReturnType<typeof assignSlots>) =>
    Object.fromEntries(d.slices.map((s) => [s.key, slotClass(s, slots, d)]));
  /** No colour repeats within the donut but the neutrals (and Unused images, hatched over App images). */
  const noRepeat = (d: Donut, slots: ReturnType<typeof assignSlots>) => {
    const seen = new Set<string>();
    for (const s of d.slices) {
      const c = slotClass(s, slots, d);
      if (['cat-core', 'cat-more', 'cat-other', 'cat-free'].includes(c) || s.cls === 'disk-unused-images') continue;
      expect(seen.has(c), 'repeat of ' + c).toBe(false);
      seen.add(c);
    }
  };

  it('categories take the free slots after the apps, in order; App images prefers cat-6; Unused images is hatched over it', () => {
    const d = disk([app('A', 3), app('B', 2)]);
    const slots = assignSlots([d], new Map());
    const c = classesOf(d, slots);
    expect([c['app:A'], c['app:B']]).toEqual(['cat-1', 'cat-2']);
    expect(c).toMatchObject({
      backups: 'cat-3',
      shared: 'cat-4',
      folders: 'cat-5',
      images: 'cat-6',
      'core-images': 'cat-7',
      'other-images': 'cat-more',
      'unused-images': 'cat-6',
      core: 'cat-core',
      other: 'cat-other',
      free: 'cat-free',
    });
    expect(isHatched(d.slices.find((s) => s.key === 'unused-images')!)).toBe(true);
    expect(isHatched(d.slices.find((s) => s.key === 'images')!)).toBe(false);
    // The categories are no apps: the app map is unchanged.
    expect(slots.size).toBe(2);
    noRepeat(d, slots);
  });

  it('an app on cat-6 keeps it; App images then takes its turn in the fixed order; no free slot is cat-more', () => {
    const sticky = new Map([['F', 6]]);
    const d = disk([app('F', 5), app('A', 4), app('B', 3), app('C', 2), app('D', 1)]);
    const slots = assignSlots([d], sticky);
    const c = classesOf(d, slots);
    expect(c['app:F']).toBe('cat-6');
    // Apps A–D: 1–4. Free: 5, 7. Backups 5, shared 7, then nothing is left.
    expect(c).toMatchObject({ backups: 'cat-5', shared: 'cat-7', folders: 'cat-more', images: 'cat-more', 'unused-images': 'cat-more' });
    noRepeat(d, slots);
  });

  it('ruling R17: App images prefers cat-6 only when no named app holds it in any donut', () => {
    // F holds slot 6 in the CPU donut only; the disk has A (slot 1).
    const cpu: Donut = {
      slices: ['A', 'B', 'C', 'D', 'E', 'F'].map((id, i) => app(id, 6 - i)),
      total: 21,
      unit: 'cores',
      metric: 'cpu',
      caption: '',
      missing: [],
    };
    const d = disk([app('A')], [cat('backups', 'disk-backups'), cat('images', 'disk-images'), cat('unused-images', 'disk-unused-images')]);
    const slots = assignSlots([cpu, d], new Map());
    expect(slots.get('F')).toBe(6);
    const c = classesOf(d, slots);
    // The normal rule: backups the lowest slot no app holds anywhere (7);
    // App images then the lowest free in this donut (2), not F's cat-6.
    expect([c['app:A'], c.backups, c.images, c['unused-images']]).toEqual(['cat-1', 'cat-7', 'cat-2', 'cat-2']);
    noRepeat(d, slots);
  });

  it('Unused images without App images still takes the images slot; slots held by apps elsewhere come last', () => {
    // A (slot 1) is only in the CPU donut; B (slot 2) is on this disk.
    const cpu: Donut = { slices: [app('A', 2), app('B', 1)], total: 3, unit: 'cores', metric: 'cpu', caption: '', missing: [] };
    const d = disk([app('B')], [cat('backups', 'disk-backups'), cat('unused-images', 'disk-unused-images')]);
    const slots = assignSlots([cpu, d], new Map());
    const c = classesOf(d, slots);
    expect(c['app:B']).toBe('cat-2');
    // cat-1 is A's in another donut: backups takes 3 first.
    expect(c.backups).toBe('cat-3');
    expect(c['unused-images']).toBe('cat-6');
    noRepeat(d, slots);
  });

  it("a drill donut's shared slice avoids its containers' slots", () => {
    const d: Donut = {
      slices: [cat('web.1', 'cat-1'), cat('worker.1', 'cat-2'), cat('shared:web.1,worker.1', 'disk-shared'), cat('unmounted', 'cat-other')],
      total: 4,
      unit: 'bytes',
      caption: '',
      missing: [],
    };
    const slots = assignSlots([d], new Map());
    expect(classesOf(d, slots)).toEqual({ 'web.1': 'cat-1', 'worker.1': 'cat-2', 'shared:web.1,worker.1': 'cat-3', unmounted: 'cat-other' });
  });

  it('a donut with every slot taken by apps: every category is neutral', () => {
    const d = disk(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((id) => app(id)));
    const slots = assignSlots([d], new Map());
    const c = classesOf(d, slots);
    for (const k of ['backups', 'shared', 'folders', 'images', 'core-images', 'other-images', 'unused-images']) expect(c[k], k).toBe('cat-more');
    noRepeat(d, slots);
  });

  it('the real disk donut: no repeat, no disk-* class left', () => {
    const v = view();
    const st = ext(storage());
    const d7 = disks(st, 'primary').find((k) => k.dev === 7)!;
    const d = diskDonut(v, st, d7);
    const slots = assignSlots([slices(v, 'mem', 'primary'), d], new Map());
    for (const s of d.slices) expect(slotClass(s, slots, d)).toMatch(/^cat-([1-7]|core|more|other|free)$/);
    noRepeat(d, slots);
  });
});
