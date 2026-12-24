/**
 * Plan 5 Task 12: <UsagePage> at /usage/ (web/usage.js render, bind,
 * navHtml, refresh; usage.html): #usage-root, Share by default, the view
 * tabs and ?view= (the old #usage/<view> lands there), the CSV menu
 * (TestUsageCSVLinks), the Grafana link from session.metrics_url only
 * when scraped, values as text nodes (TestUsageJSEscapesAndDelegates), and
 * Review Focus 4: the window is part of the query key, so leaving Share
 * on the 1 h average shows the last sample, and an overtaken reply never
 * lands as live figures.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { redirectLegacyHash } from '@portcullis/routes';
import type { StorageView, UsageView } from '@portcullis/api';
import UsageRoute from '../../app/usage/page';
import { OpProgressProvider } from '../op/op-progress-context';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { GiB, pageView } from '../../test/fixtures/usage-page';
import { ext, storage } from '../../test/fixtures/share';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../../packages/ui/test/session-fixture';

const nav = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => '/usage',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  stubWide(true);
  nav.search = '';
  window.history.replaceState(null, '', '/usage/');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The page under the op sheet's provider (the Hub shell's, which Storage's Measure opens). */
const page = () => (
  <OpProgressProvider>
    <UsageRoute />
  </OpProgressProvider>
);

const txt = (n: Element | null | undefined) => (n?.textContent || '').replace(/\s+/g, ' ').trim();
const root = () => document.querySelector<HTMLElement>('#usage-root')!;
const find = (sel: string) =>
  waitFor(() => {
    const el = root()?.querySelector<HTMLElement>(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });
const pressed = () => [...root().querySelectorAll('button[data-usage-view]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('data-usage-view'));

/** A fresh sample: sampled 8 s before now. */
const fresh = (o: Partial<UsageView> = {}) => pageView({ sampled_at: new Date(Date.now() - 8000).toISOString(), ...o });
const st = (): StorageView => ({ ...ext(storage()), measured_at: new Date(Date.now() - 3 * 3600_000).toISOString() });

interface Reads {
  usage: string[];
  storage: number;
}

/** GET /api/usage answers by window (a function per read), the storage view and the session. */
function serve(o: { last?: Route; hour?: Route; session?: ReturnType<typeof makeSession> } = {}): Reads {
  const reads: Reads = { usage: [], storage: 0 };
  mockApi({
    'GET /api/session': () => json(o.session ?? makeSession()),
    'GET /api/usage': (req) => {
      const w = new URL(req.url).searchParams.get('window') || '';
      reads.usage.push(w);
      if (w === '1h') return (o.hour ?? (() => json(fresh({ window: '1h' }))))(req);
      return (o.last ?? (() => json(fresh())))(req);
    },
    'GET /api/usage/storage': () => {
      reads.storage++;
      return json(st());
    },
  });
  return reads;
}

/** A reply the test sends when it wants. */
function deferred() {
  let send: (r: Response) => void = () => {};
  const p = new Promise<Response>((res) => (send = res));
  return { route: (() => p) as Route, send };
}

describe('<UsagePage>', () => {
  it('renders in #usage-root and opens on Share', async () => {
    const reads = serve();
    const { container } = renderWithSession(page());
    await find('[data-usage-share] [data-share] [data-share-card]');
    expect(within(root()).getByRole('heading', { level: 1, name: 'Usage' })).toBeTruthy();
    expect(txt(root().querySelector('[data-usage-status]'))).toMatch(/^sampled [89] s ago · every 15 s while this page is shown$/);
    expect([...root().querySelectorAll('button[data-usage-view]')].map((b) => [b.getAttribute('data-usage-view'), b.textContent])).toEqual([
      ['share', 'Share'],
      ['apps', 'By app'],
      ['containers', 'By container'],
      ['storage', 'Storage'],
    ]);
    expect(pressed()).toEqual(['share']);
    expect(txt(root().querySelector('[data-usage-head] [data-usage-strip]'))).toContain('This server: 8 CPUs, 31.3 GiB');
    // Share reads the last sample and the storage view.
    await waitFor(() => expect(reads.storage).toBe(1));
    expect(reads.usage).toEqual(['last']);
    expect(root().querySelector('[data-share-wait]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('view tabs and ?view=', async () => {
    const user = userEvent.setup();
    const reads = serve();
    nav.search = '?view=apps';
    renderWithSession(page());
    await find('[data-usage-apps]');
    expect(pressed()).toEqual(['apps']);
    expect(root().querySelector('[data-usage-share]')).toBeNull();
    // By app needs no storage read.
    expect(reads.storage).toBe(0);

    await user.click(within(root()).getByRole('button', { name: 'By container' }));
    expect(pressed()).toEqual(['containers']);
    expect(window.location.search).toBe('?view=containers');
    await find('[data-usage-containers] input[data-usage-filter]');

    await user.click(within(root()).getByRole('button', { name: 'Storage' }));
    expect(window.location.search).toBe('?view=storage');
    // The Storage view, drawn from GET /api/usage/storage.
    await find('section[data-usage-storage] [data-usage-section="disks"] [data-usage-disk]');
    await waitFor(() => expect(reads.storage).toBe(1));
    expect(txt(root().querySelector('[data-usage-lastrun]'))).toBe('last full run 3 h ago');
    expect(root().querySelector('button[data-usage-measure=""]')).toBeTruthy();

    await user.click(within(root()).getByRole('button', { name: 'Share' }));
    expect(window.location.search).toBe('?view=share');
    await find('[data-usage-share] [data-share-card]');

    // An unknown view: Share.
    cleanup();
    nav.search = '?view=nope';
    renderWithSession(page());
    await find('[data-usage-share]');
    expect(pressed()).toEqual(['share']);
  });

  it('the old hash #usage/containers lands on By container', async () => {
    // The route /^usage(?:\/(share|apps|containers|storage))?$/ in legacy.json.
    const to = (hash: string) => new URL(redirectLegacyHash({ hash, search: '' }, { app: 'hub' })!, 'http://hub.test');
    expect(to('#usage').pathname + to('#usage').search).toBe('/usage/');
    const u = to('#usage/containers');
    expect([u.pathname, u.searchParams.get('view')]).toEqual(['/usage/', 'containers']);
    for (const v of ['share', 'apps', 'storage']) expect(to('#usage/' + v).searchParams.get('view')).toBe(v);
    serve();
    nav.search = u.search;
    renderWithSession(page());
    await find('[data-usage-containers]');
    expect(pressed()).toEqual(['containers']);
  });

  it('CSV menu links', async () => {
    const user = userEvent.setup();
    serve();
    renderWithSession(page());
    await find('[data-usage-head]');
    await user.click(within(root()).getByRole('button', { name: 'CSV' }));
    const menu = await screen.findByRole('menu');
    const links = within(menu).getAllByRole('menuitem');
    expect(links.map((a) => [a.tagName, a.textContent, a.getAttribute('href'), a.hasAttribute('download')])).toEqual([
      ['A', 'apps.csv', '/api/usage/export.csv?view=apps', true],
      ['A', 'containers.csv', '/api/usage/export.csv?view=containers', true],
      ['A', 'storage.csv', '/api/usage/export.csv?view=storage', true],
    ]);
    expect((await axe(document.body, { rules: { ...AXE_RULES.rules, region: { enabled: false } } })).violations).toEqual([]);
  });

  it('Grafana link from metrics_url only when scraped', async () => {
    serve();
    renderWithSession(page());
    await find('[data-usage-head]');
    const a = within(root()).getByRole('link', { name: 'History in Grafana ↗' });
    expect([a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')]).toEqual([
      'https://metrics.example.test/d/portcullis-usage',
      '_blank',
      'noopener',
    ]);

    // Not scraped: no link.
    cleanup();
    serve({ last: () => json(fresh({ metrics_scraped: false })) });
    renderWithSession(page());
    await find('[data-usage-head]');
    expect(within(root()).queryByRole('link', { name: 'History in Grafana ↗' })).toBeNull();

    // Scraped, but the session has no URL (no domain): no link.
    cleanup();
    serve({ session: makeSession({ metrics_url: '' }) });
    renderWithSession(page());
    await find('[data-usage-head]');
    expect(within(root()).queryByRole('link', { name: 'History in Grafana ↗' })).toBeNull();

    // Scraped, but the URL isn't https: (a javascript: one): no link.
    for (const bad of ['javascript:alert(1)', 'http://metrics.example.test/d/x', '//metrics.example.test/d/x']) {
      cleanup();
      serve({ session: makeSession({ metrics_url: bad }) });
      renderWithSession(page());
      await find('[data-usage-head]');
      expect(within(root()).queryByRole('link', { name: 'History in Grafana ↗' }), bad).toBeNull();
      expect(root().querySelector('a[href^="javascript"]')).toBeNull();
    }
  });

  it('leaving Share on 1 h shows the last sample; an overtaken reply is dropped', async () => {
    const user = userEvent.setup();
    // The last sample: Immich at 5 GiB. The hour: Immich at 7 GiB.
    const hourView = () => {
      const v = fresh({ window: '1h' });
      v.apps[1]!.totals.mem_bytes = 7 * GiB;
      return v;
    };
    const hour = deferred();
    let hourRoute: Route = hour.route;
    const reads = serve({ hour: (req) => hourRoute(req) });
    const { client } = renderWithSession(page());
    await find('[data-usage-share] [data-share-card]');
    const immichMem = () => {
      const card = [...root().querySelectorAll('[data-share-card]')].find((c) => c.getAttribute('data-share-card') === 'Memory')!;
      return txt(card.querySelector('tr[data-share-row="app:immich"]'));
    };
    expect(immichMem()).toContain('5.0 GiB');

    // 1 h average asked for: the last figures stay, marked as waiting.
    await user.click(within(root()).getByRole('button', { name: '1 h average' }));
    await waitFor(() => expect(reads.usage).toContain('1h'));
    expect(txt(root().querySelector('[data-share-wait]'))).toBe('Reading the 1 h average…');
    // Back to the last sample before the hour answers.
    await user.click(within(root()).getByRole('button', { name: 'Last sample' }));
    expect(root().querySelector('[data-share-wait]')).toBeNull();
    expect(immichMem()).toContain('5.0 GiB');
    // The overtaken reply arrives: it lands under its own key, never as live figures.
    await act(async () => {
      hour.send(json(hourView()));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(immichMem()).toContain('5.0 GiB');
    expect(root().textContent).not.toContain('7.0 GiB');
    expect(root().querySelector('[data-share-wait]')).toBeNull();
    // The window is part of the query key.
    expect((client.getQueryData(['usage', '1h']) as UsageView).window).toBe('1h');
    expect((client.getQueryData(['usage', 'last']) as UsageView).window).toBe('last');

    // On the 1 h average now (it answers at once).
    hourRoute = () => json(hourView());
    await user.click(within(root()).getByRole('button', { name: '1 h average' }));
    await waitFor(() => expect(immichMem()).toContain('7.0 GiB'));
    expect(root().querySelector('[data-share-wait]')).toBeNull();

    // Leaving Share while on 1 h: By app shows the last sample, read again.
    const before = reads.usage.filter((w) => w === 'last').length;
    await user.click(within(root()).getByRole('button', { name: 'By app' }));
    const apps = await find('[data-usage-apps]');
    const row = () => apps.querySelector('[data-usage-row="app:immich"]')!;
    expect(txt(row())).toContain('5.0 GiB / 6.0 GiB');
    expect(apps.textContent).not.toContain('7.0 GiB');
    await waitFor(() => expect(reads.usage.filter((w) => w === 'last').length).toBe(before + 1));
    // And the head too: the last sample's apps total.
    expect(txt(root().querySelector('[data-usage-strip]'))).toContain('Apps: 1.25 CPU, 10.5 GiB');

    // Back on Share: still the 1 h window it was left on.
    await user.click(within(root()).getByRole('button', { name: 'Share' }));
    await waitFor(() => expect(immichMem()).toContain('7.0 GiB'));
    expect(root().querySelector('button[data-share-window="1h"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('leaving Share on 1 h before any last sample: Loading…, never the hour', async () => {
    const user = userEvent.setup();
    const last = deferred();
    let lastRoute: Route = () => json(fresh());
    serve({
      last: (req) => lastRoute(req),
      hour: () => {
        const v = fresh({ window: '1h' });
        v.apps[1]!.totals.mem_bytes = 7 * GiB;
        return json(v);
      },
    });
    const { client } = renderWithSession(page());
    await find('[data-usage-share] [data-share-card]');
    await user.click(within(root()).getByRole('button', { name: '1 h average' }));
    await waitFor(() => expect(root().textContent).toContain('7.0 GiB'));
    // The last sample is gone from the cache and its next read hangs.
    client.removeQueries({ queryKey: ['usage', 'last'] });
    lastRoute = last.route;
    await user.click(within(root()).getByRole('button', { name: 'By container' }));
    expect(txt(root().querySelector('[data-usage-body]'))).toBe('Loading…');
    expect(root().textContent).not.toContain('7.0 GiB');
    await act(async () => {
      last.send(json(fresh()));
      await new Promise((r) => setTimeout(r, 20));
    });
    await find('[data-usage-containers]');
    expect(root().textContent).not.toContain('7.0 GiB');
  });

  it('values are text nodes', async () => {
    const user = userEvent.setup();
    const v = fresh();
    v.apps[0]!.name = '<img src=x onerror=alert(1)>';
    v.apps[0]!.containers[0]!.service = '<b>x</b>';
    v.apps[0]!.why = '<i>why</i>';
    serve({ last: () => json(v) });
    nav.search = '?view=containers';
    const { container } = renderWithSession(page());
    const box = await find('[data-usage-containers]');
    expect(box.textContent).toContain('<b>x</b>');
    expect(box.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelector('b, img, i')).toBeNull();

    await user.click(within(root()).getByRole('button', { name: 'By app' }));
    await find('[data-usage-apps]');
    await user.click(root().querySelector<HTMLButtonElement>('button[data-usage-toggle="app:nextcloud-family"]')!);
    expect(root().textContent).toContain('<b>x</b>');
    expect(root().textContent).toContain('<i>why</i>');
    expect(container.querySelector('b, img, i')).toBeNull();
    expect(container.querySelector('[style]:not(input)')).toBeNull();

    // No markup from strings, no style attributes, anywhere in the page's components.
    for (const f of ['usage-page.tsx', 'usage-head.tsx', 'by-app.tsx', 'by-container.tsx', 'cells.tsx', 'storage-view.tsx']) {
      const src = readFileSync(join(__dirname, f), 'utf8');
      expect(src, f).not.toMatch(/dangerouslySetInnerHTML|innerHTML|style=\{/);
    }
  });
});
