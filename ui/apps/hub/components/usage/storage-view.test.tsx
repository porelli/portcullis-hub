/**
 * Plan 5 Task 13: <StorageView> (web/usage.js storageViewHtml,
 * diskCellsHtml, groupStorageHtml, itemRowHtml, folderRowsHtml, measure;
 * usage.html's Storage frames; TestUsageStorageView): Measure now and
 * "last full run", the running measurement's "measuring… 4 of 11" with
 * Show progress, the Disks (bars amber from 90 %, red from 97 %), the
 * Apps groups with Measure and their rows, Shared folders and Core, each
 * with the old empty words; Measure posts {instance?}, opens the _usage
 * sheet and toasts "Measuring storage"; a refusal shows inline; the
 * sheet's Stop asks the measurement's own question.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OpRecord, StorageView as StorageData } from '@portcullis/api';
import { toast } from '@portcullis/ui';
import { AXE_RULES, renderApps, stubWide } from '../../test/test-render';
import { IMPERSONATING, json, makeSession, mockApi } from '../../../../packages/ui/test/session-fixture';
import { StorageView } from './storage-view';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeEach(() => stubWide(true));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const GiB = 1024 ** 3;
const TiB = 1024 * GiB;
const NOW = new Date('2026-12-22T12:00:00Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();
const txt = (n: Element | null | undefined) => (n?.textContent || '').replace(/\s+/g, ' ').trim();

type Item = StorageData['core'][number];
const item = (o: Partial<Item>): Item => ({
  target: '',
  kind: 'volume',
  owner: '',
  alloc_bytes: null,
  apparent_bytes: null,
  partial: false,
  partial_reason: '',
  in_total: true,
  measured_at: ago(3),
  duration_ms: 0,
  ...o,
});

type Disk = StorageData['disks'][number];
const disk = (o: Partial<Disk>): Disk => ({
  server: 'primary',
  dev: 1,
  device: '0:1',
  role: 'other',
  free_bytes: 0,
  total_bytes: 0,
  used_percent: 0,
  owners: [],
  other_includes: [],
  reclaim: [],
  ...o,
});

/** The mockup's Storage view (usage.html "desktop · Storage, measuring"). */
function view(o: Partial<StorageData> = {}): StorageData {
  return {
    measured_at: ago(3),
    running_op: null,
    metrics_scraped: true,
    images: [],
    backups: null,
    disks: [
      disk({ dev: 7, role: 'docker_data', path: '/var/lib/docker', total_bytes: 915 * GiB, free_bytes: 369 * GiB, used_percent: 59.3, owners: ['immich', 'paperless', 'core'] }),
      disk({ dev: 9, role: 'folder_root', path: '/srv', total_bytes: 3.6 * TiB, free_bytes: 113 * GiB, used_percent: 97, owners: ['Family photos', 'Scans'] }),
      disk({ dev: 2, role: 'agent_data', path: '/', total_bytes: 94 * GiB, free_bytes: 65 * GiB, used_percent: 31, owners: ['core'] }),
      disk({ server: 'w1', dev: 3, device: '0:3', role: 'docker_data', total_bytes: 100 * GiB, free_bytes: 10 * GiB, used_percent: 90, owners: [] }),
    ],
    apps: [
      {
        instance: 'immich',
        name: 'Immich <b>',
        server: 'primary',
        total_alloc_bytes: 212 * GiB,
        partial: false,
        items: [
          item({ target: 'pc-immich_library', alloc_bytes: 198 * GiB }),
          item({ target: 'pc-immich_pgdata', alloc_bytes: 9.4 * GiB }),
          item({ kind: 'folder', target: '/srv/photos', alloc_bytes: 1.2 * TiB, partial: true, partial_reason: 'time', in_total: false }),
          item({ kind: 'image', target: 'ghcr.io/immich-app/immich-server:v2.4.1', alloc_bytes: 1.6 * GiB, in_total: false }),
          item({ target: 'pc-immich_old', alloc_bytes: 2 * GiB, measured_at: ago(50) }),
        ],
      },
      {
        instance: 'paperless',
        name: 'Paperless',
        server: 'primary',
        total_alloc_bytes: null,
        partial: false,
        items: [
          item({ target: 'pc-paperless_media', error: 'not measured: permission denied', why: 'permission denied' }),
          item({ kind: 'hub_files', target: 'Hub-managed files', in_total: false }),
        ],
      },
    ],
    folders: [
      { id: 'family-photos', name: 'Family photos', server: 'primary', alloc_bytes: 1.2 * TiB, partial: true, used_by: ['immich', 'nextcloud-family'], measured_at: ago(3) },
      { id: 'family-media', name: 'Family media', server: 'primary', alloc_bytes: 1.9 * TiB, partial: false, used_by: ['jellyfin'], measured_at: ago(3) },
      { id: 'scans', name: 'Scans', server: 'primary', alloc_bytes: 12 * GiB, partial: false, used_by: ['paperless'], measured_at: ago(72) },
      { id: 'music', name: 'Music', server: 'primary', alloc_bytes: null, partial: false, used_by: [], measured_at: null, note: 'not measured yet' },
    ],
    core: [item({ target: 'hub_data', alloc_bytes: 1.1 * GiB })],
    ...o,
  };
}

const running = (): NonNullable<StorageData['running_op']> => ({ op_id: 'm1', op: 'usage_measure', instance: '_usage', done: 4, total: 11 });

/** The measurement's op record as GET /api/usage/storage/op answers it. */
const measureRecord = (o: Partial<OpRecord> = {}): OpRecord =>
  ({
    op: 'usage_measure',
    op_id: 'm1',
    at: NOW.toISOString(),
    ok: false,
    running: true,
    stoppable: true,
    actor: 'admin@example.org',
    steps: [{ key: 'immich', label: 'immich', state: 'running', started_at: NOW.toISOString() }],
    ...o,
  }) as OpRecord;

interface Sent {
  path: string;
  body: unknown;
}

function serve(o: { measure?: (body: unknown) => Response; impersonating?: boolean } = {}) {
  const sent: Sent[] = [];
  const reads: string[] = [];
  mockApi({
    'GET /api/session': () => json(makeSession(o.impersonating ? { impersonation: IMPERSONATING } : {})),
    'GET /api/usage/storage/op': (req) => {
      const u = new URL(req.url);
      reads.push(u.pathname + u.search);
      return json(measureRecord({ op_id: u.searchParams.get('op_id') || 'm1' }));
    },
    'POST /api/usage/storage/measure': async (req) => {
      const body = await req.json();
      sent.push({ path: '/api/usage/storage/measure', body });
      return o.measure ? o.measure(body) : json({ op_id: 'm2', op: 'usage_measure', instance: '_usage', poll: '/api/usage/storage/op' }, 202);
    },
    'POST /api/usage/storage/op/stop': async (req) => {
      sent.push({ path: '/api/usage/storage/op/stop', body: await req.json() });
      return json(measureRecord({ stopping: true, stoppable: false }), 202);
    },
  });
  return { sent, reads };
}

/** Renders under the real providers and waits for the session (the view shows once it is read). */
async function mount(ui: React.ReactElement) {
  const r = renderApps(ui);
  await waitFor(() => {
    if (!r.container.querySelector('section[data-usage-storage]')) throw new Error('no storage view yet');
  });
  return r;
}

const section = (c: HTMLElement, name: string) => c.querySelector<HTMLElement>(`[data-usage-section="${name}"]`)!;
const measureNow = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('button[data-usage-measure=""]')!;
const measureOf = (c: HTMLElement, id: string) => c.querySelector<HTMLButtonElement>(`button[data-usage-measure="${id}"]`)!;

describe('<StorageView>', () => {
  it('disks, apps, folders and core sections', async () => {
    serve();
    const { container } = await mount(<StorageView storage={view()} now={NOW} />);
    const root = container.querySelector<HTMLElement>('section[data-usage-storage]')!;
    expect(root).toBeTruthy();

    // The bar: Measure now and the last full run; nothing measuring.
    await waitFor(() => expect(measureNow(root).disabled).toBe(false));
    expect(txt(measureNow(root))).toBe('Measure now');
    expect(txt(root.querySelector('[data-usage-lastrun]'))).toBe('last full run 3 h ago');
    expect(root.querySelector('[data-usage-measuring]')).toBeNull();

    // The four sections in order, each with its heading.
    expect([...root.querySelectorAll('[data-usage-section]')].map((s) => [s.getAttribute('data-usage-section'), txt(s.querySelector('h3'))])).toEqual([
      ['disks', 'Disks'],
      ['apps', 'Apps'],
      ['folders', 'Shared folders'],
      ['core', 'Core'],
    ]);

    // Disks: the figures, the owners and the bar's tone (amber from 90 %, red from 97 %).
    const disks = [...section(root, 'disks').querySelectorAll<HTMLElement>('[data-usage-disk]')];
    expect(disks.map((d) => [d.getAttribute('data-usage-disk'), txt(d.querySelector('[data-usage-disk-title]')), txt(d.querySelector('[data-usage-disk-fig]')), txt(d.querySelector('[data-usage-disk-owners]'))])).toEqual([
      ['ok', '/var/lib/docker Docker data', '546 GiB / 915 GiB · 59 % used, 369 GiB free', 'immich, paperless, core'],
      ['bad', '/srv Shared folders', '3.5 TiB / 3.6 TiB · 97 % used, 113 GiB free', 'Family photos, Scans'],
      ['ok', '/ Portcullis data', '29.0 GiB / 94.0 GiB · 31 % used, 65.0 GiB free', 'core'],
      ['warn', 'Disk 0:3 Engine data on w1', '90.0 GiB / 100 GiB · 90 % used, 10.0 GiB free', 'nothing measured on it'],
    ]);
    expect(disks.map((d) => d.querySelector('svg.usage-bar')!.getAttribute('class'))).toEqual([
      'usage-bar usage-bar-ok',
      'usage-bar usage-bar-bad',
      'usage-bar usage-bar-ok',
      'usage-bar usage-bar-warn',
    ]);

    // Apps: one group per app, its total, its Measure, and 3e's storage rows.
    const groups = [...section(root, 'apps').querySelectorAll<HTMLElement>('[data-usage-group]')];
    expect(groups.map((g) => [g.getAttribute('data-usage-group'), txt(g.querySelector('h4'))])).toEqual([
      ['immich', 'Immich <b> total 212 GiB'],
      ['paperless', 'Paperless total not measured'],
    ]);
    expect(txt(measureOf(root, 'immich'))).toBe('Measure');
    expect(measureOf(root, 'paperless')).toBeTruthy();
    const rows = (g: HTMLElement) =>
      [...g.querySelectorAll<HTMLElement>('tbody tr')].map((r) => [...r.querySelectorAll('td')].map(txt).concat(r.hasAttribute('data-usage-dim') ? ['dim'] : []));
    expect(rows(groups[0]!)).toEqual([
      ['volume', 'pc-immich_library', '198 GiB', 'measured 3 h ago'],
      ['volume', 'pc-immich_pgdata', '9.4 GiB', 'measured 3 h ago'],
      ['shared folder', '/srv/photos', '≥ 1.2 TiB', 'stopped after 2 min · shared, not in total'],
      ['image', 'ghcr.io/immich-app/immich-server:v2.4.1', '1.6 GiB', 'shared, not in total'],
      ['volume', 'pc-immich_old', '2.0 GiB', 'measured 50 h ago', 'dim'],
    ]);
    expect(rows(groups[1]!)).toEqual([
      ['volume', 'pc-paperless_media', 'not measured (permission denied)', ''],
      ['Hub-managed files', 'Hub-managed files', 'not measured (small, written by the Hub)', ''],
    ]);
    // Targets in mono; the Hub's own files are words.
    expect([...groups[0]!.querySelectorAll('tbody code')].map(txt)).toContain('pc-immich_library');
    expect(groups[1]!.querySelectorAll('tbody code')).toHaveLength(1);
    // "not measured" is never 0.
    expect(groups[1]!.textContent).not.toMatch(/\b0 B\b/);

    // Shared folders: Folder, Size and Used by.
    const folders = section(root, 'folders');
    expect([...folders.querySelectorAll('thead th')].map(txt)).toEqual(['Folder', 'Size', 'Used by']);
    expect(
      [...folders.querySelectorAll<HTMLElement>('tbody tr')].map((r) => [...r.querySelectorAll('td')].map(txt).concat(r.hasAttribute('data-usage-dim') ? ['dim'] : []))
    ).toEqual([
      // A lower bound keeps its age (the old sizeHtml); "not measured" is said once.
      ['Family photos family-photos', '≥ 1.2 TiB the figure is a lower bound · measured 3 h ago', 'immich, nextcloud-family'],
      ['Family media family-media', '1.9 TiB measured 3 h ago', 'jellyfin'],
      ['Scans scans', '12.0 GiB measured 72 h ago', 'paperless', 'dim'],
      ['Music music', 'not measured yet', '—'],
    ]);

    // Core.
    expect(rows(section(root, 'core'))).toEqual([['volume', 'hub_data', '1.1 GiB', 'measured 3 h ago']]);

    // Values are text nodes.
    expect(root.querySelector('b, img, i')).toBeNull();
    // (the shared <Button> sets its touch-size min-height through the DOM, not markup)
    expect(root.querySelector('[style]:not(button)')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The old empty words.
    cleanup();
    serve();
    const empty = await mount(<StorageView storage={view({ disks: [], apps: [], folders: [], core: [], measured_at: null })} now={NOW} />);
    const e = empty.container;
    expect(txt(e.querySelector('[data-usage-lastrun]'))).toBe('last full run never');
    expect(txt(section(e, 'disks').querySelector('p'))).toBe('No filesystem measured yet.');
    expect(txt(section(e, 'apps').querySelector('p'))).toBe('No app storage measured yet: Measure now.');
    expect(txt(section(e, 'folders').querySelector('p'))).toBe('No shared folders.');
    expect(txt(section(e, 'core').querySelector('p'))).toBe('Core volumes not measured yet.');
    expect((await axe(e, AXE_RULES)).violations).toEqual([]);

    // Loading, and a read that failed.
    cleanup();
    serve();
    await mount(<StorageView storage={undefined} now={NOW} />);
    expect(txt(screen.getByRole('status'))).toBe('Loading…');
    cleanup();
    serve();
    await mount(<StorageView storage={undefined} error={new Error('boom')} now={NOW} />);
    expect(txt(screen.getByRole('alert'))).toBe("Storage can't be read: boom");

    // No markup from strings, no style attributes.
    const src = readFileSync(join(__dirname, 'storage-view.tsx'), 'utf8');
    expect(src).not.toMatch(/dangerouslySetInnerHTML|innerHTML|style=\{/);
  });

  it('stacks the rows below md, as drawn', async () => {
    stubWide(false);
    serve();
    const { container } = await mount(<StorageView storage={view()} now={NOW} />);
    const groups = [...container.querySelectorAll<HTMLElement>('[data-usage-group]')];
    expect(groups[0]!.querySelector('table')).toBeNull();
    const lrows = [...groups[0]!.querySelectorAll<HTMLElement>('[data-usage-item]')];
    expect(lrows.map((r) => [txt(r.querySelector('[data-usage-l1]')), txt(r.querySelector('[data-usage-l2]'))])).toEqual([
      ['pc-immich_library 198 GiB', 'volume · measured 3 h ago'],
      ['pc-immich_pgdata 9.4 GiB', 'volume · measured 3 h ago'],
      ['/srv/photos ≥ 1.2 TiB', 'shared folder · stopped after 2 min · shared, not in total'],
      ['ghcr.io/immich-app/immich-server:v2.4.1 1.6 GiB', 'image · shared, not in total'],
      ['pc-immich_old 2.0 GiB', 'volume · measured 50 h ago'],
    ]);
    expect(lrows[4]!.hasAttribute('data-usage-dim')).toBe(true);
    const folders = [...container.querySelectorAll<HTMLElement>('[data-usage-section="folders"] [data-usage-item]')];
    expect(folders.map((r) => [txt(r.querySelector('[data-usage-l1]')), txt(r.querySelector('[data-usage-l2]'))])).toEqual([
      ['Family photos ≥ 1.2 TiB', 'the figure is a lower bound · measured 3 h ago · used by immich, nextcloud-family'],
      ['Family media 1.9 TiB', 'measured 3 h ago · used by jellyfin'],
      ['Scans 12.0 GiB', 'measured 72 h ago · used by paperless'],
      ['Music not measured', 'not measured yet'],
    ]);
    expect(container.querySelector('[data-usage-section="folders"] table')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('measuring shows done of total, Measure now off, Show progress opens _usage', async () => {
    const user = userEvent.setup();
    const { reads } = serve();
    const { container } = await mount(<StorageView storage={view({ running_op: running() })} now={NOW} />);
    await waitFor(() => expect(container.querySelector('[data-usage-measuring]')).toBeTruthy());
    expect(txt(container.querySelector('[data-usage-measuring]'))).toBe('measuring… 4 of 11');
    expect(measureNow(container).disabled).toBe(true);
    expect(reads).toEqual([]);

    await user.click(within(container).getByRole('button', { name: 'Show progress' }));
    const sheet = await screen.findByRole('dialog', { name: 'Measuring storage' });
    expect(sheet).toBeTruthy();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads[0]).toMatch(/^\/api\/usage\/storage\/op/);
    expect((await axe(document.body, { rules: { ...AXE_RULES.rules, region: { enabled: false } } })).violations).toEqual([]);

    // 0 of 0 while the measurement lists its targets: just "measuring…".
    cleanup();
    serve();
    const listing = await mount(<StorageView storage={view({ running_op: { ...running(), done: 0, total: 0 } })} now={NOW} />);
    expect(txt(listing.container.querySelector('[data-usage-measuring]'))).toBe('measuring…');
  });

  it('measure posts the instance and a refusal shows inline', async () => {
    const user = userEvent.setup();
    const { sent } = serve();
    const { container } = await mount(<StorageView storage={view()} now={NOW} />);
    await waitFor(() => expect(measureOf(container, 'immich').disabled).toBe(false));

    await user.click(measureOf(container, 'immich'));
    await waitFor(() => expect(sent).toEqual([{ path: '/api/usage/storage/measure', body: { instance: 'immich' } }]));
    expect(await screen.findByText('Measuring storage', { selector: '[data-sonner-toast] [data-title]' })).toBeTruthy();
    expect(await screen.findByRole('dialog', { name: 'Measuring storage' })).toBeTruthy();

    // Measure now measures everything: {}.
    cleanup();
    const all = serve();
    const second = await mount(<StorageView storage={view()} now={NOW} />);
    await waitFor(() => expect(measureNow(second.container).disabled).toBe(false));
    await user.click(measureNow(second.container));
    await waitFor(() => expect(all.sent).toEqual([{ path: '/api/usage/storage/measure', body: {} }]));

    // A refusal: inline under the button that asked, no sheet, no success toast.
    cleanup();
    // (sonner keeps its toasts across renders: spy rather than read the DOM)
    const success = vi.spyOn(toast, 'success');
    const refused = serve({ measure: () => json({ error: 'a storage measurement is already running' }, 409) });
    const third = await mount(<StorageView storage={view()} now={NOW} />);
    await waitFor(() => expect(measureOf(third.container, 'paperless').disabled).toBe(false));
    await user.click(measureOf(third.container, 'paperless'));
    await waitFor(() => expect(refused.sent).toHaveLength(1));
    const group = third.container.querySelector<HTMLElement>('[data-usage-group="paperless"]')!;
    const alert = await within(group).findByRole('alert');
    expect(txt(alert)).toBe('Measure: a storage measurement is already running');
    expect(measureOf(third.container, 'paperless').getAttribute('aria-describedby')).toContain(alert.id);
    expect(third.container.querySelector('[data-usage-group="immich"] [role="alert"]')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(success).not.toHaveBeenCalled();

    // Measure now's refusal sits under Measure now.
    await user.click(measureNow(third.container));
    await waitFor(() => expect(refused.sent).toHaveLength(2));
    const barAlert = await within(third.container.querySelector<HTMLElement>('[data-usage-bar]')!).findByRole('alert');
    expect(txt(barAlert)).toBe('Measure: a storage measurement is already running');
    expect(group.querySelector('[role="alert"]')).toBeNull();
    expect(success).not.toHaveBeenCalled();
    success.mockRestore();

    // Every Measure is a write: blocked while impersonating.
    cleanup();
    serve({ impersonating: true });
    const ro = await mount(<StorageView storage={view()} now={NOW} />);
    await waitFor(() => expect(ro.container.querySelector('[data-write-blocked]')).toBeTruthy());
    const buttons = [...ro.container.querySelectorAll<HTMLButtonElement>('button[data-usage-measure]')];
    expect(buttons).toHaveLength(3);
    expect(buttons.every((b) => b.disabled)).toBe(true);
  });

  it('stop question for a measurement', async () => {
    const user = userEvent.setup();
    const { sent } = serve();
    const { container } = await mount(<StorageView storage={view({ running_op: running() })} now={NOW} />);
    await user.click(within(container).getByRole('button', { name: 'Show progress' }));
    await screen.findByRole('dialog', { name: 'Measuring storage' });
    const stop = await waitFor(() => {
      const b = document.querySelector<HTMLButtonElement>('[data-opp-stop]');
      if (!b) throw new Error('no Stop');
      return b;
    });
    await user.click(stop);
    expect(txt(document.getElementById('opp-confirm-q'))).toBe(
      'Stop measuring? The targets done so far keep their new figures; the rest keep the old ones.'
    );
    const keep = document.querySelector<HTMLButtonElement>('[data-opp-stop-cancel]')!;
    expect(txt(keep)).toBe('Keep going');
    expect(document.activeElement).toBe(keep);
    const go = document.querySelector<HTMLButtonElement>('[data-opp-stop-go]')!;
    expect(txt(go)).toBe('Stop');
    expect((await axe(document.body, { rules: { ...AXE_RULES.rules, region: { enabled: false } } })).violations).toEqual([]);
    await user.click(go);
    await waitFor(() => expect(sent).toEqual([{ path: '/api/usage/storage/op/stop', body: { op_id: 'm1' } }]));
  });
});
