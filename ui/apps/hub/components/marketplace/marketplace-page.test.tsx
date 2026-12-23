import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { CatalogEntry, InstanceView } from '@portcullis/api';
import MarketplaceRoute from '../../app/apps/marketplace/page';
import type { SetupLauncher } from '../apps/launchers';
import { AXE_RULES, renderApps, serveApps, stubWide } from '../../test/test-render';
import { appsInstances } from '../../test/fixtures/apps';
import { MAILCOW_REASON, mktCatalogList, mktRuntime, mktStatus } from '../../test/fixtures/marketplace';
import { json } from '../../../../packages/ui/test/session-fixture';

/** next/navigation with a URL the page's router.replace changes. */
const nav = vi.hoisted(() => {
  let search = '';
  const subs = new Set<() => void>();
  return {
    get: () => search,
    set(s: string) {
      search = s;
      subs.forEach((f) => f());
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => void subs.delete(f);
    },
    replaced: [] as string[],
  };
});

vi.mock('next/navigation', async () => {
  const React = await import('react');
  return {
    usePathname: () => '/apps/marketplace/',
    useSearchParams: () => new URLSearchParams(React.useSyncExternalStore(nav.subscribe, nav.get, nav.get)),
    useRouter: () => ({
      replace: (url: string) => {
        nav.replaced.push(url);
        nav.set(new URL(url, 'http://hub.test').search);
      },
      push: () => {},
    }),
  };
});

beforeEach(() => {
  stubWide(true);
  nav.set('');
  nav.replaced.length = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function serve(o: { templates?: () => Response; instances?: () => InstanceView[]; catalog?: CatalogEntry[] } = {}) {
  return serveApps({
    'GET /api/templates': o.templates ?? (() => json(o.catalog ?? mktCatalogList)),
    'GET /api/runtime': () => json(mktRuntime),
    'GET /api/status': () => json(mktStatus),
    'GET /api/instances': () => json(o.instances ? o.instances() : appsInstances),
  });
}

const root = () => document.getElementById('mkt-root')!;
const cards = () => Array.from(root().querySelectorAll<HTMLElement>('[data-mkt-card]')).map((c) => c.getAttribute('data-mkt-card'));
const cat = (slug: string) => root().querySelector<HTMLButtonElement>(`[data-mkt-cat="${slug}"]`)!;
const toggle = (key: string) => root().querySelector<HTMLButtonElement>(`[data-mkt-toggle="${key}"]`)!;
const search = () => root().querySelector<HTMLInputElement>('[data-mkt-search]')!;
/** next/link drops the trailing slash in jsdom; the export keeps it (trailingSlash). */
const href = (el: Element) => (el.getAttribute('href') || '').replace(/^\/apps(?=\?|$)/, '/apps/');
const loaded = () => waitFor(() => expect(cards().length).toBeGreaterThan(0));

describe('<MarketplacePage>', () => {
  it('renders #mkt-root cards with hooks', async () => {
    const base = mktCatalogList.find((t) => t.id === 'kanboard')!;
    const evil: CatalogEntry = {
      ...base,
      id: 'evil',
      template: 'evil',
      source: 'community',
      manifest: {
        ...base.manifest,
        name: '<img src=x onerror=alert(1)>',
        description: '<script>alert(1)</script><b>bold</b>',
      },
    };
    serve({ catalog: [...mktCatalogList, evil] });
    const inner = vi.spyOn(Element.prototype, 'innerHTML', 'set');
    const { container } = renderApps(<MarketplaceRoute />);
    await loaded();

    const crumb = root().querySelector<HTMLAnchorElement>('[data-goto-tab="apps"]')!;
    expect(crumb.textContent).toBe('Apps');
    expect(href(crumb)).toBe('/apps/');
    expect(crumb.parentElement!.textContent).toBe('Apps / Add an app');
    expect(screen.getByRole('heading', { level: 1, name: 'Marketplace' })).toBeTruthy();
    await screen.findByText('38 apps from 2 sources · 9 installed');

    const s = search();
    expect(s.type).toBe('search');
    expect(s.getAttribute('aria-label')).toBe('Search apps');
    expect(s.placeholder).toBe('Search apps by name, description or tag');

    // Grouped by category in rank order, Other last; cards by name.
    const sections = Array.from(root().querySelectorAll<HTMLElement>('[data-mkt-for]'));
    expect(sections.map((x) => [x.getAttribute('data-mkt-for'), x.querySelector('h2')!.textContent])).toEqual([
      ['files', 'Files & documents'],
      ['mail', 'Mail'],
      ['media', 'Media'],
      ['other', 'Other'],
    ]);
    expect(cards()).toEqual([
      'nextcloud', 'paperless', 'samba', 'mailcow', 'stalwart', 'immich', 'jellyfin', 'matrix-synapse', 'evil', 'kanboard',
    ]);
    expect(root().querySelector('[data-mkt-card="stalwart"] [data-mail-badge]')).toBeTruthy();
    expect(root().querySelector('[data-no-web-page="samba"]')).toBeTruthy();

    // TestMarketplaceJSSafe: the markup in a manifest is text, never HTML.
    const e = root().querySelector<HTMLElement>('[data-mkt-card="evil"]')!;
    expect(within(e).getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(within(e).getByText('<script>alert(1)</script><b>bold</b>')).toBeTruthy();
    expect(root().querySelector('script, img[src="x"], b')).toBeNull();
    expect(inner).not.toHaveBeenCalled();

    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('Details sets ?id= (the drawer seam)', async () => {
    serve();
    renderApps(<MarketplaceRoute />);
    await loaded();
    await userEvent.click(root().querySelector<HTMLElement>('[data-mkt-open="nextcloud"]')!);
    expect(nav.replaced).toEqual(['/apps/marketplace/?id=nextcloud']);
  });

  it('search narrows and counts follow', async () => {
    serve();
    const user = userEvent.setup();
    renderApps(<MarketplaceRoute />);
    await loaded();
    expect(cat('').textContent).toBe('All 9');

    await user.type(search(), 'NEXTCLOUD');
    await waitFor(() => expect(cards()).toEqual(['nextcloud']));
    expect([cat('').textContent, cat('files').textContent, cat('mail').textContent]).toEqual([
      'All 1',
      'Files & documents 1',
      'Mail 0',
    ]);

    // Regex characters are plain text (Review Focus 4).
    await user.clear(search());
    await user.type(search(), 'next(');
    await waitFor(() => expect(root().querySelector('[data-mkt-empty]')).toBeTruthy());

    // Trimmed; a tag matches too.
    await user.clear(search());
    await user.type(search(), ' Immich ');
    await waitFor(() => expect(cards()).toEqual(['immich']));
    await user.clear(search());
    await user.type(search(), 'time-machine');
    await waitFor(() => expect(cards()).toEqual(['samba']));
  });

  it('category chip and toggles', async () => {
    serve();
    const user = userEvent.setup();
    renderApps(<MarketplaceRoute />);
    await loaded();

    await user.click(cat('mail'));
    expect(cat('mail').getAttribute('aria-pressed')).toBe('true');
    expect(cat('').getAttribute('aria-pressed')).toBe('false');
    expect(cards()).toEqual(['mailcow', 'stalwart']);

    await user.click(toggle('installed'));
    expect(toggle('installed').getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(cards()).toEqual(['stalwart']));
    // The counts follow the filters, not the category.
    expect([cat('').textContent, cat('media').textContent]).toEqual(['All 6', 'Media 2']);

    await user.click(cat(''));
    await user.click(toggle('installed'));
    await user.click(toggle('works'));
    expect(cards()).not.toContain('mailcow');
    expect(cards()).toContain('matrix-synapse');
    await user.click(toggle('multi'));
    expect(cards()).toEqual(['nextcloud', 'samba']);
    await user.click(toggle('noweb'));
    expect(cards()).toEqual(['samba']);
  });

  it('refused card says why and Install is disabled', async () => {
    serve();
    renderApps(<MarketplaceRoute />);
    await loaded();
    const card = root().querySelector<HTMLElement>('[data-mkt-card="mailcow"]')!;
    expect(within(card).getByText("Can't run under rootless Podman: " + MAILCOW_REASON)).toBeTruthy();
    expect(card.querySelector('[data-compat-badge="refused"]')!.textContent).toBe("can't run here");
    expect(card.querySelector<HTMLButtonElement>('[data-install="mailcow"]')!.disabled).toBe(true);
  });

  it('Show in Apps links to /apps/?filter=nextcloud', async () => {
    serve();
    renderApps(<MarketplaceRoute />);
    await loaded();
    const foot = root().querySelector<HTMLElement>('[data-mkt-use="nextcloud"]')!;
    expect(within(foot).getByText('in use · 2 instances')).toBeTruthy();
    const link = within(foot).getByRole('link', { name: 'Show in Apps' });
    expect(link.getAttribute('data-apps-filter')).toBe('nextcloud');
    expect(href(link)).toBe('/apps/?filter=nextcloud');
  });

  it('Install opens the setup launcher', async () => {
    serve();
    const setup = { open: vi.fn<SetupLauncher['open']>() };
    renderApps(<MarketplaceRoute />, { setup });
    await loaded();
    await userEvent.click(root().querySelector<HTMLElement>('[data-install="matrix-synapse"]')!);
    expect(setup.open).toHaveBeenCalledWith('matrix-synapse');
    await userEvent.click(root().querySelector<HTMLElement>('[data-add-instance="nextcloud"]')!);
    expect(setup.open).toHaveBeenLastCalledWith('nextcloud', { another: true });
  });

  it('empty state and Clear filters', async () => {
    serve();
    const user = userEvent.setup();
    renderApps(<MarketplaceRoute />);
    await loaded();
    await user.click(cat('media'));
    await user.click(toggle('works'));
    await user.click(toggle('installed'));
    await user.type(search(), 'kanban');
    const empty = await waitFor(() => {
      const el = root().querySelector<HTMLElement>('[data-mkt-empty]');
      if (!el) throw new Error('no empty state');
      return el;
    });
    expect(within(empty).getByText('No app matches “kanban” with these filters.')).toBeTruthy();
    expect(within(empty).getByText('Media · Works here · Installed')).toBeTruthy();
    expect(root().querySelectorAll('[data-mkt-card]').length).toBe(0);

    await user.click(empty.querySelector<HTMLElement>('[data-mkt-clear]')!);
    expect(cards().length).toBe(9);
    expect(search().value).toBe('');
    expect(cat('').getAttribute('aria-pressed')).toBe('true');
    expect(toggle('works').getAttribute('aria-pressed')).toBe('false');
  });

  it('read error with Try again', async () => {
    let calls = 0;
    serve({
      templates: () =>
        ++calls === 1 ? json({ error: 'the template source community answered 502' }, 502) : json(mktCatalogList),
    });
    renderApps(<MarketplaceRoute />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Couldn’t read the templates: the template source community answered 502');
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await loaded();
    expect(calls).toBe(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('unknown ?filter= note', async () => {
    nav.set('?filter=nosuch');
    serve();
    renderApps(<MarketplaceRoute />);
    await loaded();
    const note = await screen.findByText('No category nosuch: showing all');
    expect(note.closest('[role="status"]')).toBeTruthy();
    expect(cards().length).toBe(9);
    expect(cat('').getAttribute('aria-pressed')).toBe('true');
    cleanup();

    nav.set('?filter=mail');
    serve();
    renderApps(<MarketplaceRoute />);
    await loaded();
    expect(cat('mail').getAttribute('aria-pressed')).toBe('true');
    expect(cards()).toEqual(['mailcow', 'stalwart']);
    expect(screen.queryByText(/No category/)).toBeNull();
  });

  it("refresh keeps the focused card's Details button focused", async () => {
    let list = appsInstances;
    let templateCalls = 0;
    serve({
      instances: () => list,
      templates: () => {
        templateCalls++;
        return json(mktCatalogList.map((t) => ({ ...t })));
      },
    });
    const { client } = renderApps(<MarketplaceRoute />);
    await loaded();
    const details = root().querySelector<HTMLButtonElement>('[data-mkt-open="nextcloud"]')!;
    const card = root().querySelector('[data-mkt-card="nextcloud"]');
    details.focus();
    list = appsInstances.filter((i) => i.id !== 'nextcloud-family');
    await client.invalidateQueries({ queryKey: ['instances'] });
    await waitFor(() =>
      expect(within(root().querySelector<HTMLElement>('[data-mkt-use="nextcloud"]')!).getByText('in use · 1 instance')).toBeTruthy()
    );
    expect(root().querySelector('[data-mkt-open="nextcloud"]')).toBe(details);
    expect(root().querySelector('[data-mkt-card="nextcloud"]')).toBe(card);
    expect(document.activeElement).toBe(details);

    // A templates refetch with equal data: every card stays the same node.
    const other = root().querySelector('[data-mkt-card="immich"]')!;
    const before = templateCalls;
    await client.invalidateQueries({ queryKey: ['templates'] });
    await waitFor(() => expect(templateCalls).toBe(before + 1));
    expect(root().querySelector('[data-mkt-card="immich"]')).toBe(other);
    expect(root().querySelector('[data-mkt-open="nextcloud"]')).toBe(details);
    expect(document.activeElement).toBe(details);
  });
});
