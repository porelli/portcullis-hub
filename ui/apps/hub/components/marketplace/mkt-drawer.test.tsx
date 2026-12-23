import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { CatalogEntry, UsageView } from '@portcullis/api';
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

/** The mockup's Nextcloud drawer: every section filled in. */
const base = mktCatalogList.find((t) => t.id === 'nextcloud')!;
const nextcloud: CatalogEntry = {
  ...base,
  logo_url: '/api/catalog/nextcloud/logo.svg',
  screenshot_urls: ['/api/catalog/nextcloud/screenshots/0', '/api/catalog/nextcloud/screenshots/1'],
  primary_only_reasons: ['it uses a shared folder'],
  compat: { runtime: 'podman', status: 'degraded', reasons: ['Collabora runs without its seccomp profile under rootless Podman.'] },
  manifest: {
    ...base.manifest,
    links: { website: 'https://nextcloud.com/', source: 'https://github.com/nextcloud/server' },
    long_description_html:
      '<p>Nextcloud is a suite of client-server software for files, calendars, contacts and office documents.</p><p>Each person gets their own space; groups share folders.</p>',
    auth: {
      ...base.manifest.auth,
      notes: 'People sign in with Portcullis (OpenID Connect).',
      notes_html: '<p>People sign in with Portcullis (OpenID Connect). The first administrator is whoever is in <code>admin_nextcloud</code>.</p>',
    },
    settings: {
      options: [
        { key: 'quota', label: 'Default quota', type: 'string', required: true },
        { key: 'lang', label: 'Default language', type: 'string', required: true },
        { key: 'theme', label: 'Theme', type: 'string' },
      ],
    },
    ai: { mcp: [{ name: 'nextcloud-mcp' }] } as unknown as CatalogEntry['manifest']['ai'],
    resources: { min_memory_mib: 4096, min_disk_gib: 10 },
    screenshots: [
      { file: 'files.png', caption: 'Files' },
      { file: 'calendar.png', caption: 'Calendar' },
    ],
  },
};

/** A hostile community template: markup in its fields stays text; non-https links go. */
const kanboard = mktCatalogList.find((t) => t.id === 'kanboard')!;
const evil: CatalogEntry = {
  ...kanboard,
  id: 'evil',
  template: 'evil',
  source: 'community',
  manifest: {
    ...kanboard.manifest,
    name: '<img src=x onerror=alert(1)>',
    description: '<b>bold</b>',
    links: { website: 'http://insecure.example/', source: 'javascript:alert(1)' },
    long_description_html: '<p>ok<img src=x onerror=alert(1)><script>alert(1)</script><a href="javascript:1">j</a></p>',
  },
};

const catalog = mktCatalogList.map((t) => (t.id === 'nextcloud' ? nextcloud : t)).concat(evil);

const GiB = 1 << 30;
function usage(memory: number, disk: number): UsageView {
  return {
    sampled_at: null,
    interval_s: 0,
    stale: false,
    engine: { runtime: 'podman', verified: true },
    hosts: {
      primary: {
        name: 'primary',
        cpus: 4,
        memory_bytes: memory,
        disk_free_bytes: disk,
        cpu_used_cores: null,
        mem_used_bytes: null,
        blk_read_bps: null,
        blk_write_bps: null,
      },
    },
    apps: [],
    core: {
      instance: 'core',
      template: 'core',
      name: 'core',
      status: 'running',
      server: 'primary',
      jobs_done: 0,
      jobs_failed: 0,
      totals: {
        cpu_cores: null, mem_bytes: null, mem_limit_bytes: null, cpu_limit_cores: null, pids: null,
        pids_limit: null, net_rx_bps: null, net_tx_bps: null, blk_read_bps: null, blk_write_bps: null,
      },
      partial: false,
      containers: [],
    },
    unknown_projects: [],
    not_shown: 0,
    over_limit: 0,
    metrics_scraped: false,
    window: '',
  } as UsageView;
}

function serve(
  o: {
    runtime?: () => Response | Promise<Response>;
    usage?: UsageView;
    usageRoute?: () => Promise<Response>;
    templates?: () => CatalogEntry[];
  } = {}
) {
  return serveApps({
    'GET /api/templates': () => json(o.templates ? o.templates() : catalog),
    'GET /api/runtime': o.runtime ?? (() => json(mktRuntime)),
    'GET /api/status': () => json(mktStatus),
    'GET /api/instances': () => json(appsInstances),
    'GET /api/usage': o.usageRoute ?? (() => json(o.usage ?? usage(3 * GiB, 50 * GiB))),
  });
}

/** GET /api/usage answers only when the test says so. */
function heldUsage() {
  const held: Array<(r: Response) => void> = [];
  return {
    route: () => new Promise<Response>((res) => held.push(res)),
    answer(u: UsageView) {
      for (const res of held.splice(0)) res(json(u));
    },
    get waiting() {
      return held.length;
    },
  };
}

const root = () => document.getElementById('mkt-root')!;
const drawer = () => document.getElementById('mkt-drawer');
const loaded = () => waitFor(() => expect(root().querySelectorAll('[data-mkt-card]').length).toBeGreaterThan(0));
const details = (id: string) => root().querySelector<HTMLButtonElement>(`[data-mkt-open="${id}"]`)!;
const opened = () => waitFor(() => expect(drawer()).toBeTruthy()).then(() => drawer()!);

describe('<MktDrawer>', () => {
  it('opens from Details and ?id=', async () => {
    serve();
    const user = userEvent.setup();
    renderApps(<MarketplaceRoute />);
    await loaded();
    expect(drawer()).toBeNull();

    await user.click(details('nextcloud'));
    expect(nav.replaced).toEqual(['/apps/marketplace/?id=nextcloud']);
    const d = await opened();
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.getAttribute('data-mkt-for')).toBe('nextcloud');
    // The desktop drawer is a right-hand sheet, 600 px wide.
    expect(d.className).toContain('right-0');
    expect(d.className).toContain('sm:max-w-[600px]!');
    const dlg = within(d);

    // The header: logo and name, the description, the links line.
    expect(dlg.getByRole('heading', { name: 'Nextcloud' })).toBeTruthy();
    expect(d.querySelector('[data-app-logo="nextcloud"] img')!.getAttribute('src')).toBe('/api/catalog/nextcloud/logo.svg');
    const meta = d.querySelector<HTMLElement>('[data-mkt-meta]')!;
    expect(meta.textContent).toBe('Homepage ↗ · Source ↗ · Files & documents · from portcullis');
    const home = within(meta).getByRole('link', { name: 'Homepage ↗' });
    expect(home.getAttribute('href')).toBe('https://nextcloud.com/');
    expect(home.getAttribute('target')).toBe('_blank');
    expect(home.getAttribute('rel')).toBe('noopener noreferrer');
    expect(within(meta).getByRole('link', { name: 'Source ↗' }).getAttribute('href')).toBe('https://github.com/nextcloud/server');

    // The sections, in order.
    const body = d.querySelector<HTMLElement>('[data-mkt-body]')!;
    expect(Array.from(body.querySelectorAll('h3')).map((h) => h.textContent)).toEqual([
      'Sign-in notes', 'Settings', 'Capabilities', 'Resources', 'On this server', 'Screenshots',
    ]);
    const about = body.querySelector<HTMLElement>('[data-mkt-about]')!;
    expect(Array.from(about.querySelectorAll('p')).map((p) => p.textContent)).toEqual([
      'Nextcloud is a suite of client-server software for files, calendars, contacts and office documents.',
      'Each person gets their own space; groups share folders.',
    ]);
    expect(body.querySelector('[data-mkt-notes] code')!.textContent).toBe('admin_nextcloud');
    expect(dlg.getByText('3 settings · Required: Default quota, Default language')).toBeTruthy();
    expect(Array.from(body.querySelectorAll('[data-mkt-caps] li')).map((l) => l.textContent)).toEqual([
      'Single sign-on',
      'AI support: 1 companion',
      'Multi-instance',
      'Runs on the primary server only (it uses a shared folder)',
    ]);
    // Each badge with its meaning (the card shows only their words).
    const badges = Array.from(body.querySelectorAll('[data-mkt-badges] > div')).map((r) => r.textContent);
    expect(badges).toContain('SSOFull Single Sign-On support');
    expect(badges).toContain('Group AccessAccess restricted by LLDAP group');
    expect(badges).toContain('Group AdminAdmin role assigned by LLDAP group');
    expect(badges).toContain('oidcPeople sign in with Portcullis (OpenID Connect).');
    const compat = body.querySelector<HTMLElement>('[data-mkt-compat]')!;
    expect(compat.querySelector('[data-compat-badge="degraded"]')!.textContent).toBe('works, with limits');
    expect(compat.querySelector('li')!.textContent).toBe('Collabora runs without its seccomp profile under rootless Podman.');
    const shots = Array.from(body.querySelectorAll<HTMLImageElement>('[data-mkt-shots] img'));
    expect(shots.map((i) => [i.getAttribute('src'), i.alt])).toEqual([
      ['/api/catalog/nextcloud/screenshots/0', 'Files'],
      ['/api/catalog/nextcloud/screenshots/1', 'Calendar'],
    ]);

    // The sticky footer: in use, Show in Apps, Add instance.
    const foot = d.querySelector<HTMLElement>('[data-mkt-use="nextcloud"]')!;
    expect(foot.textContent).toContain('in use · 2 instances');
    expect(within(foot).getByRole('link', { name: 'Show in Apps' }).getAttribute('data-apps-filter')).toBe('nextcloud');
    expect(foot.querySelector<HTMLButtonElement>('[data-add-instance="nextcloud"]')!.disabled).toBe(false);

    // The × carries data-mkt-close and has the initial focus.
    const x = d.querySelector<HTMLButtonElement>('[data-mkt-close]')!;
    expect(x.getAttribute('type')).toBe('button');
    await waitFor(() => expect(document.activeElement).toBe(x));

    // A deep link (?id=) opens it too, on the phone as a full-height bottom sheet.
    cleanup();
    stubWide(false);
    nav.set('?id=evil');
    serve();
    renderApps(<MarketplaceRoute />);
    const e = await opened();
    expect(e.className).toContain('bottom-0');
    expect(e.className).toContain('h-dvh');
    // The hostile template: its fields stay text, its non-https links are gone.
    // (Its initials, aria-hidden, come first: "<".)
    expect(within(e).getByRole('heading', { level: 2 }).lastElementChild!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(within(e).getByText('<b>bold</b>')).toBeTruthy();
    expect(e.querySelector('[data-mkt-meta]')!.textContent).toBe('Other · from community');
    expect(e.querySelector('[data-mkt-about]')!.textContent).toBe('okj');
    expect(e.querySelectorAll('[data-mkt-body] img, script, [data-mkt-about] a')).toHaveLength(0);
    expect(e.innerHTML).not.toContain('javascript:');
    expect(e.innerHTML).not.toContain('insecure.example');
  });

  it('Esc closes and focus returns to Details', async () => {
    serve();
    const user = userEvent.setup();
    renderApps(<MarketplaceRoute />);
    await loaded();
    await user.click(details('nextcloud'));
    await opened();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(drawer()).toBeNull());
    expect(nav.replaced.at(-1)).toBe('/apps/marketplace/');
    await waitFor(() => expect(document.activeElement).toBe(details('nextcloud')));

    // × does the same, and keeps the other query parameters.
    nav.set('?filter=media');
    await user.click(details('immich'));
    expect(nav.replaced.at(-1)).toBe('/apps/marketplace/?filter=media&id=immich');
    const d = await opened();
    await user.click(d.querySelector<HTMLElement>('[data-mkt-close]')!);
    await waitFor(() => expect(drawer()).toBeNull());
    expect(nav.replaced.at(-1)).toBe('/apps/marketplace/?filter=media');
    await waitFor(() => expect(document.activeElement).toBe(details('immich')));
  });

  it('resources warn more than this server has', async () => {
    nav.set('?id=nextcloud');
    serve({ usage: usage(3 * GiB, 8 * GiB) });
    renderApps(<MarketplaceRoute />);
    const d = await opened();
    await waitFor(() => expect(d.querySelectorAll('[data-mkt-res-warn]')).toHaveLength(2));
    const items = Array.from(d.querySelectorAll('[data-mkt-resources] li'));
    expect(items.map((l) => l.textContent)).toEqual([
      'needs ≥ 4 GiB RAM more than this server has (3 GiB)',
      'needs ≥ 10 GiB free disk more than this server has free (8 GiB)',
    ]);
    expect(items[0]!.querySelector('[data-mkt-res-warn]')!.className).toContain('text-warn-text');

    // Enough RAM and disk: the needs, no warning.
    cleanup();
    serve({ usage: usage(16 * GiB, 500 * GiB) });
    renderApps(<MarketplaceRoute />);
    const ok = await opened();
    await waitFor(() => expect(ok.querySelectorAll('[data-mkt-resources] li')).toHaveLength(2));
    expect(Array.from(ok.querySelectorAll('[data-mkt-resources] li')).map((l) => l.textContent)).toEqual([
      'needs ≥ 4 GiB RAM',
      'needs ≥ 10 GiB free disk',
    ]);
    expect(ok.querySelector('[data-mkt-res-warn]')).toBeNull();
  });

  it('create closes then opens the launcher', async () => {
    serve();
    const seen: Array<[string, boolean, string]> = [];
    const setup: SetupLauncher = {
      open: vi.fn((id: string) => {
        // Called after the drawer asked to close: ?id= is already gone.
        seen.push([id, !!drawer(), nav.get()]);
      }),
    };
    const user = userEvent.setup();
    renderApps(<MarketplaceRoute />, { setup });
    await loaded();
    await user.click(details('nextcloud'));
    const d = await opened();
    await user.click(d.querySelector<HTMLElement>('[data-add-instance="nextcloud"]')!);
    expect(setup.open).toHaveBeenCalledWith('nextcloud', { another: true });
    expect(seen[0]?.[2]).toBe('');
    await waitFor(() => expect(drawer()).toBeNull());

    await user.click(details('matrix-synapse'));
    await user.click((await opened()).querySelector<HTMLElement>('[data-install="matrix-synapse"]')!);
    expect(setup.open).toHaveBeenLastCalledWith('matrix-synapse');
    expect(seen[1]?.[2]).toBe('');
    await waitFor(() => expect(drawer()).toBeNull());

    // A refused template's Install is disabled, with its reason on the drawer.
    await user.click(details('mailcow'));
    const m = await opened();
    const install = m.querySelector<HTMLButtonElement>('[data-install="mailcow"]')!;
    expect(install.disabled).toBe(true);
    const why = m.querySelector<HTMLElement>('[data-mkt-why]')!;
    expect(why.textContent).toBe("Can't run under rootless Podman: " + MAILCOW_REASON);
    expect(install.getAttribute('aria-describedby')).toBe(why.id);
    expect(setup.open).toHaveBeenCalledTimes(2);
  });

  it('usage still pending: a close or unmount opens nothing, ?id= stays removed, a newer open wins', async () => {
    // Close before /api/usage answers: nothing reopens, ?id= stays removed.
    let u = heldUsage();
    serve({ usageRoute: u.route });
    const user = userEvent.setup();
    renderApps(<MarketplaceRoute />);
    await loaded();
    await user.click(details('nextcloud'));
    await opened();
    await waitFor(() => expect(u.waiting).toBe(1));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(drawer()).toBeNull());
    const after = nav.replaced.length;
    u.answer(usage(1 * GiB, 1 * GiB));
    await new Promise((r) => setTimeout(r, 50));
    expect(drawer()).toBeNull();
    expect(nav.get()).toBe('');
    expect(nav.replaced.length).toBe(after);

    // A second Details while the first's usage is pending wins.
    cleanup();
    nav.set('');
    u = heldUsage();
    serve({ usageRoute: u.route });
    renderApps(<MarketplaceRoute />);
    await loaded();
    await user.click(details('immich'));
    await opened();
    await waitFor(() => expect(u.waiting).toBe(1));
    // The card behind the modal sheet, clicked as a script would.
    fireEvent.click(details('nextcloud'));
    await waitFor(() => expect(drawer()?.getAttribute('data-mkt-for')).toBe('nextcloud'));
    expect(nav.get()).toBe('?id=nextcloud');
    u.answer(usage(3 * GiB, 8 * GiB));
    await waitFor(() => expect(drawer()!.querySelectorAll('[data-mkt-res-warn]')).toHaveLength(2));
    expect(drawer()!.getAttribute('data-mkt-for')).toBe('nextcloud');
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(nav.get()).toBe('?id=nextcloud');

    // Unmounted (the admin left) before it answers: nothing opens, no error.
    cleanup();
    nav.set('');
    nav.replaced.length = 0;
    u = heldUsage();
    serve({ usageRoute: u.route });
    const errors = vi.spyOn(console, 'error');
    const { unmount } = renderApps(<MarketplaceRoute />);
    await loaded();
    await user.click(details('nextcloud'));
    await opened();
    await waitFor(() => expect(u.waiting).toBe(1));
    unmount();
    u.answer(usage(1 * GiB, 1 * GiB));
    await new Promise((r) => setTimeout(r, 50));
    expect(drawer()).toBeNull();
    expect(nav.replaced).toEqual(['/apps/marketplace/?id=nextcloud']);
    expect(errors).not.toHaveBeenCalled();
  });

  it('a reload that drops the open template removes its card and closes its drawer', async () => {
    let list = catalog;
    serve({ templates: () => list });
    const user = userEvent.setup();
    const { client } = renderApps(<MarketplaceRoute />);
    await loaded();
    await user.click(details('immich'));
    await opened();

    // A refetch with the same templates: the drawer stays.
    await client.invalidateQueries({ queryKey: ['templates'] });
    expect(drawer()?.getAttribute('data-mkt-for')).toBe('immich');

    // A reload without it: the card goes, the drawer closes, ?id= is removed (no note).
    list = catalog.filter((t) => t.id !== 'immich');
    await client.invalidateQueries({ queryKey: ['templates'] });
    await waitFor(() => expect(root().querySelector('[data-mkt-card="immich"]')).toBeNull());
    await waitFor(() => expect(drawer()).toBeNull());
    await waitFor(() => expect(nav.get()).toBe(''));
    expect(nav.replaced.at(-1)).toBe('/apps/marketplace/');
    expect(screen.queryByText(/No app immich/)).toBeNull();
    expect(root().querySelectorAll('[data-mkt-card]').length).toBe(catalog.length - 1);
  });

  it('unknown ?id= shows the note, no drawer', async () => {
    nav.set('?id=nosuch');
    serve();
    renderApps(<MarketplaceRoute />);
    await loaded();
    expect((await screen.findByText('No app nosuch: showing all')).getAttribute('role')).toBe('status');
    expect(drawer()).toBeNull();
    expect(root().querySelectorAll('[data-mkt-card]').length).toBe(catalog.length);
  });

  it('while the runtime is unknown or failed, a refused template stays refused on the card and the drawer', async () => {
    // Unknown: GET /api/runtime hasn't answered.
    nav.set('?id=mailcow');
    serve({ runtime: () => new Promise<Response>(() => {}) });
    renderApps(<MarketplaceRoute />);
    await loaded();
    const card = root().querySelector<HTMLElement>('[data-mkt-card="mailcow"]')!;
    expect(card.querySelector<HTMLButtonElement>('[data-install="mailcow"]')!.disabled).toBe(true);
    expect(card.querySelector('[data-mkt-why]')!.textContent).toBe("Can't run under rootless Podman: " + MAILCOW_REASON);
    expect(card.querySelector('[data-compat-badge="refused"]')).toBeTruthy();
    const d = await opened();
    expect(d.querySelector<HTMLButtonElement>('[data-install="mailcow"]')!.disabled).toBe(true);
    expect(d.querySelector('[data-mkt-why]')!.textContent).toBe("Can't run under rootless Podman: " + MAILCOW_REASON);
    expect(d.querySelector('[data-mkt-compat] [data-compat-badge="refused"]')).toBeTruthy();

    // Failed: its read error inline, and the verdict still stands.
    cleanup();
    nav.set('');
    serve({ runtime: () => json({ error: 'the engine is not verified' }, 503) });
    renderApps(<MarketplaceRoute />);
    await loaded();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Couldn’t read the container runtime: the engine is not verified');
    expect(root().querySelector<HTMLButtonElement>('[data-mkt-card="mailcow"] [data-install="mailcow"]')!.disabled).toBe(true);
  });

  it('vitest-axe passes with the drawer open', async () => {
    nav.set('?id=nextcloud');
    serve();
    renderApps(<MarketplaceRoute />);
    const d = await opened();
    await waitFor(() => expect(d.querySelectorAll('[data-mkt-resources] li')).toHaveLength(2));
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);

    cleanup();
    stubWide(false);
    nav.set('?id=mailcow');
    serve();
    renderApps(<MarketplaceRoute />);
    await opened();
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
  });
});
