import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { UsageView } from '@portcullis/api';
import { UsageTab } from './usage-tab';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { USAGE_NOW, familyHost, familyUsage, hoursAgo, item } from '../../test/fixtures/usage';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const GiB = 1024 ** 3;
const USAGE = `GET /api/usage/instances/${FAMILY}`;
const overview = { hosts: { primary: familyHost } } as unknown as UsageView;

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(USAGE_NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function serve(g = familyUsage) {
  return servePage({ routes: { [USAGE]: () => json(g), 'GET /api/usage': () => json(overview) } });
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const card = (k: string) => q(`[data-usage-card="${k}"]`)!;

describe('<UsageTab>', () => {
  it('cards words', async () => {
    serve();
    const { container } = renderPage(<UsageTab id={FAMILY} />);
    await waitFor(() => expect(card('cpu')).toHaveTextContent('7 %'));
    expect(card('cpu')).toHaveTextContent('CPU7 %of 4 cores');
    expect(card('memory')).toHaveTextContent('Memory1.9 GiBlimit 2.3 GiB · 82 % of it');
    expect(card('disk')).toHaveTextContent('Disk213 GiBmeasured 3 h ago');

    const ctrs = screen.getByRole('table', { name: 'Containers' });
    expect(within(ctrs).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Container', 'CPU', 'Memory']);
    const rows = within(ctrs).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual(['app4.1 %820 MiB', 'db1.8 %610 MiB', 'office0.9 %402 MiB', 'redis0.2 %41.0 MiB']);

    const st = screen.getByRole('table', { name: 'Storage' });
    expect(within(st).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Kind', 'What', 'Size']);
    expect(screen.getByText('Figures older than 48 h are dimmed. Refreshes every 15 s while shown.')).toBeInTheDocument();
    const srows = within(st).getAllByRole('row').slice(1);
    expect(srows).toHaveLength(6);
    expect(srows[2]).toHaveTextContent('shared folder/srv/photos≥ 1.2 TiB stopped after 2 min · shared, not in total');
    expect(srows[5]).toHaveTextContent('Hub-managed filesHub-managed filesnot measured (small, written by the Hub)');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('stale rows are dimmed, say their age and carry data-usage-age', async () => {
    const old = item('volume', 'pc-nextcloud-family_old', 2 * GiB, { measured_at: hoursAgo(50) });
    serve({ ...familyUsage, storage: { ...familyUsage.storage!, items: [...familyUsage.storage!.items, old] } });
    renderPage(<UsageTab id={FAMILY} />);
    const row = await waitFor(() => {
      const el = q('[data-usage-age]');
      if (!el) throw new Error('no stale row');
      return el;
    });
    expect(row).toHaveAttribute('data-usage-age', 'measured 50 h ago');
    expect(row).toHaveTextContent('pc-nextcloud-family_old2.0 GiB measured 50 h ago');
    // Dimmed by the muted colour, never an opacity (it took the muted words below AA).
    expect(row.className).toMatch(/\btext-text-muted\b/);
    expect(row.className).not.toMatch(/opacity-/);
    // Only the stale row.
    expect(document.querySelectorAll('[data-usage-age]')).toHaveLength(1);
    // The Disk card is dimmed and says so too.
    expect(card('disk')).toHaveTextContent('measured 50 h ago');
    expect(card('disk')).toHaveAttribute('data-usage-stale');
  });

  it('polls at 15 s only while shown', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(USAGE_NOW);
    vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
    const sent = serve();
    const reads = () => sent.filter((s) => s.path === `/api/usage/instances/${FAMILY}`).length;
    const advance = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    const { unmount } = renderPage(<UsageTab id={FAMILY} />);
    await advance(0);
    expect(reads()).toBe(1);
    await advance(14_900);
    expect(reads()).toBe(1);
    await advance(200);
    expect(reads()).toBe(2);
    await advance(15_000);
    expect(reads()).toBe(3);
    // Another tab shown: the Usage tab is unmounted, and nothing is read any more.
    unmount();
    await advance(60_000);
    expect(reads()).toBe(3);
  });

  it('a read failure says why', async () => {
    servePage({ routes: { [USAGE]: () => json({ error: 'no such instance' }, 404), 'GET /api/usage': () => json(overview) } });
    renderPage(<UsageTab id={FAMILY} />);
    expect(await screen.findByRole('alert')).toHaveTextContent("Usage can't be read: no such instance");
  });

  it('phone: rows stack', async () => {
    stubWide(false);
    serve();
    const { container } = renderPage(<UsageTab id={FAMILY} />);
    await waitFor(() => expect(q('[data-usage-store]')).not.toBeNull());
    expect(screen.queryByRole('table')).toBeNull();
    const stacked = Array.from(document.querySelectorAll<HTMLElement>('[data-usage-store]'));
    expect(stacked).toHaveLength(6);
    expect(stacked[0]).toHaveTextContent('pc-nextcloud-family_data201 GiBvolume · measured 3 h ago');
    expect(stacked[2]).toHaveTextContent('/srv/photos≥ 1.2 TiBshared folder · stopped after 2 min · shared, not in total');
    expect(stacked[5]).toHaveTextContent('Hub-managed filesHub-managed files · not measured (small, written by the Hub)');
    expect(document.querySelectorAll('[data-usage-ctr]')).toHaveLength(4);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('last hour sparklines while the tab is shown', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(USAGE_NOW);
    vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
    const withHistory = {
      ...familyUsage,
      history: {
        t: ['2026-12-22T09:00:00Z', '2026-12-22T09:30:00Z', '2026-12-22T10:00:00Z'],
        cpu_cores: { app: [0.1, 0.2, 0.3] },
        mem_bytes: { app: [100 * 1024 ** 2, 200 * 1024 ** 2, 300 * 1024 ** 2] },
      },
    };
    const sent = serve(withHistory);
    const reads = () => sent.filter((s) => s.path === `/api/usage/instances/${FAMILY}`).length;
    const advance = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    const { unmount } = renderPage(<UsageTab id={FAMILY} />);
    await advance(0);
    await waitFor(() => expect(q('[data-usage-history]')).not.toBeNull());
    expect(reads()).toBe(1);
    // Sparklines are shown
    expect(document.querySelectorAll('[data-usage-history] svg')).not.toHaveLength(0);
    // Unmount the tab (another tab shown): the old poll's data-ipane check
    // (stop while its pane isn't the active one) is the tab leaving.
    unmount();
    await advance(60_000);
    // No new reads while the tab is hidden
    expect(reads()).toBe(1);
  });
});
