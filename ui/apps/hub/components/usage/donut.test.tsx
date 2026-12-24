/**
 * Plan 5 Task 11: <Donut> (ported from web/donut.js svg()). The node test
 * TestShareCSPFriendly's assertions, for React: no style attribute, no
 * <title>, every server value a text node or an attribute value, the
 * colours as classes.
 */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { assignSlots } from '../../lib/usage/colours';
import { diskDonut, disks, slices, type Donut as DonutModel } from '../../lib/usage/share';
import { ext, storage, view } from '../../test/fixtures/share';
import { AXE_RULES } from '../../test/test-render';
import { Donut } from './donut';

function memDonut() {
  const v = view();
  v.apps[1]!.name = 'Be<ta> "q"';
  const d = slices(v, 'mem', 'primary');
  return { d, slots: assignSlots([d], new Map()) };
}

describe('<Donut>', () => {
  it('slices carry the share hooks and names; no style attributes', async () => {
    const { d, slots } = memDonut();
    const { container } = render(<Donut donut={d} slots={slots} label="Memory" tab />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('role')).toBe('group');
    expect(svg.getAttribute('aria-label')).toBe('Memory donut');
    const paths = [...svg.querySelectorAll('path[data-share-key]')];
    expect(paths.map((p) => p.getAttribute('data-share-key'))).toEqual(['app:a', 'app:b', 'core', 'other', 'free']);
    for (const p of paths) {
      expect(p.getAttribute('class')).toMatch(/^share-slice cat-([1-7]|core|more|other|free)$/);
      for (const a of ['data-share-tip', 'data-share-sub', 'data-share-side']) expect(p.getAttribute(a), a).not.toBeNull();
      expect(p.getAttribute('d')).not.toMatch(/NaN|Infinity|e[+-]/);
    }
    const b = paths[1]!;
    // A name with markup is an attribute value, never markup.
    expect(b.getAttribute('data-share-tip')).toBe('Be<ta> "q"');
    expect(b.getAttribute('data-share-sub')).toBe('1.0 GiB · 6 %');
    expect(b.getAttribute('data-share-side')).toBe('right');
    expect(b.getAttribute('data-share-app')).toBe('b');
    expect(b.getAttribute('role')).toBe('button');
    expect(b.getAttribute('tabindex')).toBe('0');
    expect(b.getAttribute('aria-label')).toBe('Be<ta> "q": 1.0 GiB · 6 %, select it; again: open its containers');
    const free = paths[4]!;
    expect(free.getAttribute('role')).toBe('img');
    expect(free.getAttribute('data-share-app')).toBeNull();
    expect(free.getAttribute('tabindex')).toBeNull();
    expect(free.getAttribute('aria-label')).toBe('Free: 8.0 GiB · 50 %');
    // Colours: the app slots, core and the neutrals.
    expect(paths.map((p) => p.getAttribute('class'))).toEqual([
      'share-slice cat-1',
      'share-slice cat-2',
      'share-slice cat-core',
      'share-slice cat-other',
      'share-slice cat-free',
    ]);
    expect(container.querySelector('[style]')).toBeNull();
    expect(container.querySelector('title')).toBeNull();
    expect(container.innerHTML).not.toContain('<ta>');
    // The centre: the used share.
    expect(svg.querySelector('text')!.textContent).toBe('50 % used');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('only the first donut is in the tab order; selection dims the others', () => {
    const { d, slots } = memDonut();
    const { container } = render(<Donut donut={d} slots={slots} label="Memory" selected="free" />);
    expect(container.querySelector('path[data-share-app]')!.getAttribute('tabindex')).toBe('-1');
    expect(container.querySelector('svg')!.getAttribute('class')).toBe('share-donut share-has-sel');
    expect([...container.querySelectorAll('path.share-sel')].map((p) => p.getAttribute('data-share-key'))).toEqual(['free']);
  });

  it('nothing to draw: "nothing measured", or "not measured" with its reason', async () => {
    const empty: DonutModel = { slices: [], total: 0, unit: 'bps', caption: '', missing: [] };
    const a = render(<Donut donut={empty} slots={new Map()} label="Network" />);
    expect(a.container.querySelector('text')!.textContent).toBe('nothing measured');
    expect(a.container.querySelector('path')).toBeNull();
    expect((await axe(a.container, AXE_RULES)).violations).toEqual([]);
    a.unmount();
    const why: DonutModel = { ...empty, why: "the host's figure is not measured" };
    const b = render(<Donut donut={why} slots={new Map()} label="Disk IO" />);
    expect(b.container.querySelector('text')!.textContent).toBe('not measured');
    expect(b.container.querySelector('svg')!.getAttribute('aria-label')).toBe("Disk IO donut: not measured: the host's figure is not measured");
  });

  it('a lower bound reads "≥"; Unused images is hatched over the images slot (an SVG pattern)', () => {
    const v = view();
    const st = ext(storage());
    const d = diskDonut(v, st, disks(st, 'primary').find((k) => k.dev === 7)!);
    const slots = assignSlots([d], new Map());
    const { container } = render(<Donut donut={d} slots={slots} label="Docker data" />);
    const by = (k: string) => container.querySelector(`path[data-share-key="${k}"]`)!;
    const unused = by('unused-images');
    expect(unused.getAttribute('data-share-sub')).toMatch(/^≥ 100 B · 10 % — 5 images no container uses/);
    expect(unused.getAttribute('class')).toBe('share-slice cat-6 share-hatched');
    const id = /^url\(#(.+)\)$/.exec(unused.getAttribute('stroke') || '')?.[1];
    expect(id).toBeTruthy();
    const pattern = container.querySelector('pattern')!;
    expect(pattern.getAttribute('id')).toBe(id);
    expect(pattern.querySelector('.cat-6')).not.toBeNull();
    expect(by('images').getAttribute('class')).toBe('share-slice cat-6');
    expect(by('backups').getAttribute('class')).toMatch(/^share-slice cat-[1-7]$/);
    expect(container.querySelector('[class*="disk-"]')).toBeNull();
    expect(container.querySelector('[style]')).toBeNull();
  });
});
