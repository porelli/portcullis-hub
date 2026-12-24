/**
 * Plan 5 Task 11: <ShareCard> (ported from web/share.js cardHtml and
 * legendHtml). The node test TestShareDiskHintsRenderNode's assertions,
 * the missing rows, and the nearly-full link to the Doctor finding.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { assignSlots } from '../../lib/usage/colours';
import { diskDonut, disks, slices } from '../../lib/usage/share';
import { doctorFindingHref } from '../../lib/doctor/model';
import { ext, storage, view } from '../../test/fixtures/share';
import { AXE_RULES, linkHref } from '../../test/test-render';
import { finding, report } from '../doctor/test-fixtures';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { ShareCard } from './share-card';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function diskCard(free = 300) {
  const v = view();
  const st = ext(storage());
  const d7 = disks(st, 'primary').find((k) => k.dev === 7)!;
  d7.core_backups = '/opt/<b>x</b>';
  d7.free_bytes = free;
  const d = diskDonut(v, st, d7);
  return { d, d7, slots: assignSlots([d], new Map()) };
}

const row = (c: HTMLElement, key: string) => c.querySelector(`tr[data-share-row="${key}"]`) as HTMLElement;

describe('<ShareCard>', () => {
  it('disk hints, upTo and reclaim commands render', async () => {
    const { d, d7, slots } = diskCard();
    const { container } = render(<ShareCard title="Docker data (/var/lib/docker) · 1000 B" donut={d} slots={slots} disk={d7} />);
    const card = container.querySelector('[data-share-card]') as HTMLElement;
    expect(card.getAttribute('data-share-card')).toBe('Docker data (/var/lib/docker) · 1000 B');
    expect(card.querySelector('.share-title')!.textContent).toBe('Docker data (/var/lib/docker) · 1000 B');
    expect(card.textContent).toContain('of this disk');

    // Unused images: its hint with the upper bound, the "≥" lower bound.
    const unused = row(card, 'unused-images');
    expect(unused.querySelector('.share-hint')!.textContent).toBe(
      "5 images no container uses (old versions left by updates, apps turned off or removed, 2 without a tag); at least this much: layers shared with other images aren't counted (up to 150 B)",
    );
    const cells = unused.querySelectorAll('td');
    expect([cells[1]!.textContent, cells[2]!.textContent]).toEqual(['≥ 100 B', '10 %']);
    const slice = card.querySelector('path[data-share-key="unused-images"]')!;
    expect(slice.getAttribute('data-share-sub')).toMatch(/^≥ 100 B · 10 % — 5 images no container uses/);
    expect(slice.getAttribute('aria-label')).toMatch(/^Unused images: ≥ 100 B · 10 % — 5 images/);
    expect(unused.querySelector('.share-swatch')!.getAttribute('class')).toBe('share-swatch cat-6 share-hatched');

    // Other used: the server's list, the path as text (never markup).
    expect(row(card, 'other').textContent).toContain("Portcullis core's own backups (/opt/<b>x</b>)");
    expect([...card.querySelectorAll('*')].some((n) => n.tagName === 'B')).toBe(false);

    // App backups: its hint and the link to Backups.
    const bk = row(card, 'backups');
    expect(bk.querySelector('td')!.textContent).toBe('App backups3 backups of app instances, kept by the Hub. Open Backups');
    expect(linkHref(within(bk).getByRole('link', { name: 'Open Backups' }))).toBe('/backups/');

    // Reclaim: the heading, each command copyable with what it frees.
    const rc = card.querySelector('[data-share-reclaim]') as HTMLElement;
    expect(rc.querySelector('.share-reclaim-h')!.textContent).toBe('To free space, run on the host (the Hub deletes none of this)');
    expect([...rc.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['docker image prune -a', 'docker builder prune']);
    expect([...rc.querySelectorAll('.share-reclaim-d')].map((c) => c.textContent)).toEqual([
      'Unused images. An app you turn on again pulls its own back.',
      'The build cache (part of "Other used").',
    ]);
    expect(within(rc).getAllByRole('button', { name: /^Copy / })).toHaveLength(2);

    // Every slice has its row; the legend is always shown.
    for (const p of card.querySelectorAll('path[data-share-key]')) expect(row(card, p.getAttribute('data-share-key')!), p.getAttribute('data-share-key')!).not.toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Who' })).toBeTruthy();
    expect(container.querySelector('[style]')).toBeNull();
    expect(card.textContent).not.toContain('Nearly full');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('missing rows say why', async () => {
    const v = view();
    const d = slices(v, 'cpu', 'primary');
    const { container } = render(<ShareCard title="CPU" donut={d} slots={assignSlots([d], new Map())} tab />);
    const nm = [...container.querySelectorAll('[data-share-why]')];
    expect(nm.map((n) => n.textContent)).toEqual(['Nil · not measured: w2 is unreachable']);
    expect(nm[0]!.closest('tr')!.getAttribute('data-share-row')).toBeNull();
    // The app's legend name drills in (a button).
    expect(screen.getByRole('button', { name: 'Alpha <b>' }).getAttribute('data-share-app')).toBe('a');
    expect(container.textContent).toContain("of the host's CPUs");
    // A donut with a why says it under the donut.
    const io = slices(v, 'io', 'w1');
    cleanup();
    const b = render(<ShareCard title="Disk IO" donut={io} slots={assignSlots([io], new Map())} />);
    expect(b.container.querySelector('.share-why')!.textContent).toBe("not measured: the host's figure is not measured");
    expect((await axe(b.container, AXE_RULES)).violations).toEqual([]);
  });

  it('a disk at 97 % or more: "Nearly full", linked to its Doctor finding', async () => {
    const { d, d7, slots } = diskCard(30);
    const f = finding({ fp: 'fp-d7', kind: 'disk_nearly_full', paths: ['/var/lib/docker'], severity: 'problem' });
    mockApi({ 'GET /api/session': () => json(makeSession()), 'GET /api/doctor': () => json(report([finding({ fp: 'other', kind: 'disk_nearly_full', paths: ['/srv'] }), f])) });
    const { container } = renderWithSession(<ShareCard title="Docker data" donut={d} slots={slots} disk={d7} />);
    const link = await screen.findByRole('link', { name: 'Open the Doctor finding' });
    expect(linkHref(link)).toBe(doctorFindingHref('fp-d7'));
    expect(link.closest('[data-share-full]')!.textContent).toBe('Nearly full. Open the Doctor finding');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('nearly full without a finding: the words, no link', async () => {
    const { d, d7, slots } = diskCard(30);
    mockApi({ 'GET /api/session': () => json(makeSession()), 'GET /api/doctor': () => json(report([])) });
    const { container } = renderWithSession(<ShareCard title="Docker data" donut={d} slots={slots} disk={d7} />);
    await waitFor(() => expect(container.querySelector('[data-share-full]')!.getAttribute('data-share-full')).toBe('read'));
    expect(container.querySelector('[data-share-full]')!.textContent).toBe('Nearly full.');
    expect(screen.queryByRole('link', { name: /Doctor/ })).toBeNull();
  });
});
