import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RootLayout from '../app/layout';
import { HubShell } from '../app/hub-shell';
import { appsDrift, appsInstances, appsMissingGroups, appsOps } from './fixtures/apps';
import { json, makeSession, mockApi } from '../../../packages/ui/test/session-fixture';
import { hydrateDocument } from '../../../packages/ui/test/hydrate';
import { hoistThemeInit } from '../../../scripts/hoist-theme-init.mjs';

/**
 * The export as the build ships it: Next puts meta charset, its stylesheet
 * and its async chunks ahead of the layout's <head> children, then
 * scripts/hoist-theme-init.mjs puts the no-referrer meta, then moves
 * /freshauth-callback.js, then /theme-init.js, right after meta charset.
 */
const asExported = (html: string) =>
  hoistThemeInit(
    html.replace(
      '<head>',
      '<head><meta charSet="utf-8"/><link rel="stylesheet" href="/_next/static/chunks/a.css" data-precedence="next"/>' +
        '<script src="/_next/static/chunks/b.js" async=""></script>'
    )
  );

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

let root: Root | null = null;

beforeEach(() => {
  // The session request stays pending: the shell shows its loading state on
  // both the server render and the first client render.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {}))
  );
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('hub root layout', () => {
  it('loads /freshauth-callback.js, then /theme-init.js, synchronously as the first things in <head>', async () => {
    const { html, root: r } = await hydrateDocument(<RootLayout>page</RootLayout>, () => {});
    root = r;
    const head = new DOMParser().parseFromString(html, 'text/html').head;
    const first = head.firstElementChild;
    expect(first?.tagName).toBe('SCRIPT');
    expect(first?.getAttribute('src')).toBe('/freshauth-callback.js');
    expect(first?.hasAttribute('async')).toBe(false);
    expect(first?.hasAttribute('defer')).toBe(false);
    const second = first?.nextElementSibling;
    expect(second?.tagName).toBe('SCRIPT');
    expect(second?.getAttribute('src')).toBe('/theme-init.js');
    expect(second?.hasAttribute('async')).toBe(false);
    expect(second?.hasAttribute('defer')).toBe(false);
  });

  it('hydrates without a warning after theme-init set data-theme on <html> (script hoisted as exported)', async () => {
    const {
      errors,
      root: r,
      html,
    } = await hydrateDocument(
      <RootLayout>page</RootLayout>,
      () => {
        document.documentElement.dataset.theme = 'light';
      },
      asExported
    );
    expect(html).toContain(
      '<head><meta charSet="utf-8"/><meta name="referrer" content="no-referrer"/><script src="/freshauth-callback.js"></script><script src="/theme-init.js"></script><link rel="stylesheet"'
    );
    root = r;
    expect(errors).toEqual([]);
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});

const desktop = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const HUB_SESSION = makeSession({
  domain: 'example.org',
  hub_url: 'https://hub.example.org/',
  people_url: 'https://people.example.org/',
  roles: { admin: true, perms: [] },
});

/** HubShell on the desktop with the session and /api/runtime's answer (a Route, or none: never answers). */
function renderHub(session = HUB_SESSION, runtime?: () => Response | Promise<Response>) {
  desktop();
  const fetchMock = mockApi({
    'GET /api/session': () => json(session),
    'GET /api/updates': () => json({ instances: [], batch: null }),
    'GET /api/runtime': runtime ?? (() => new Promise<Response>(() => {})),
  });
  render(
    <HubShell>
      <p>page</p>
    </HubShell>
  );
  const calls = (path: string) => fetchMock.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === path);
  return { calls };
}

describe('hub header', () => {
  afterEach(() => cleanup());

  it('nav order', async () => {
    renderHub();
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const sections = within(sidebar)
      .getAllByRole('link')
      .filter((a) => !a.hasAttribute('data-site'));
    const names = ['apps', 'updates', 'backups', 'doctor', 'usage', 'live', 'access', 'settings', 'audit'];
    expect(sections.map((a) => a.id)).toEqual(names.map((n) => `${n}-tab`));
    expect(sections.map((a) => a.textContent?.replace(/\d.*$/, ''))).toEqual([
      'Apps',
      'Updates',
      'Backups',
      'Doctor',
      'Usage',
      'Live',
      'Access',
      'Settings',
      'Audit',
    ]);
    // No Marketplace or SSH sections (Marketplace is inside Apps, SSH inside Access).
    expect(within(sidebar).queryByRole('link', { name: /Marketplace|SSH/ })).toBeNull();
  });

  it('hub header: site links, user and Sign out', async () => {
    const posted: string[] = [];
    vi.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(function (this: HTMLFormElement) {
      posted.push(this.getAttribute('action') ?? '');
    });
    renderHub();
    const header = await screen.findByRole('banner');
    expect(header).toHaveTextContent('Hub · example.org');

    // The Sites group under the 9 sections: Portal, Hub (current), People, Sign-in.
    const siteNav = document.getElementById('site-nav')!;
    const sidebar = within(siteNav).getByRole('navigation', { name: 'Main' });
    const sites = within(sidebar).getByRole('navigation', { name: 'Portcullis sites' });
    expect(within(sites).getByText('Sites')).toBeInTheDocument();
    const links = siteNav.querySelectorAll<HTMLAnchorElement>('[data-site]');
    expect(
      [...links].map((a) => [a.dataset.site, a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])
    ).toEqual([
      ['portal', 'Portal', 'https://example.org/', null],
      ['hub', 'Hub', 'https://hub.example.org/', 'page'],
      ['people', 'People', 'https://people.example.org/', null],
      ['signin', 'Sign-in', 'https://people.example.org/signin/', null],
    ]);
    const last = within(sidebar).getByRole('link', { name: /Audit/ });
    expect(last.compareDocumentPosition(links[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The user menu: #who / #who-name, Your page and Your sign-in methods on people.<domain>, then Sign out.
    const who = within(header).getByRole('button', { name: /alice/ });
    expect(who).toHaveAttribute('id', 'who');
    expect(siteNav.contains(who)).toBe(true);
    expect(document.getElementById('who-name')).toHaveTextContent('alice');
    await userEvent.click(who);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Your page' })).toHaveAttribute(
      'href',
      'https://people.example.org/people/?name=alice'
    );
    expect(within(menu).getByRole('menuitem', { name: 'Your sign-in methods' })).toHaveAttribute(
      'href',
      'https://people.example.org/signin/'
    );
    const signOut = within(menu).getByRole('menuitem', { name: 'Sign out' });
    expect(signOut).toHaveAttribute('id', 'pn-sign-out');
    expect(signOut.tagName).toBe('BUTTON');
    const form = signOut.closest('form')!;
    expect(form).toHaveAttribute('data-pn-signout');
    expect(form).toHaveAttribute('method', 'post');
    expect(form).toHaveAttribute('action', 'https://auth.example.org/oauth2/sign_out');
    expect(form).toHaveAttribute('enctype', 'text/plain');
    expect(form.querySelector('input')).toBeNull();
    await userEvent.click(signOut);
    await waitFor(() => expect(posted).toEqual(['https://auth.example.org/oauth2/sign_out']));
  });

  it('hub header while impersonating: Stop and sign out opens the people Stop page', async () => {
    renderHub(
      makeSession({
        ...HUB_SESSION,
        user: 'bob',
        impersonation: {
          admin: 'alice',
          target: 'bob',
          started_at: '2030-01-01T12:00:00Z',
          expires_at: '2030-01-01T12:30:00Z',
          reason: 'x',
        },
      })
    );
    const who = await screen.findByRole('button', { name: /bob/ });
    expect(document.getElementById('who-name')).toHaveTextContent('bob');
    await userEvent.click(who);
    const item = await screen.findByRole('menuitem', { name: /Stop and sign out/ });
    expect(item).toHaveAttribute('id', 'pn-sign-out');
    expect(item).toHaveAttribute('href', 'https://people.example.org/impersonation/stop/');
    expect(item).toHaveTextContent('ends signing in as bob first');
    expect(item.closest('form')).toBeNull();
  });

  it.each(['', 'javascript:alert(1)'])(
    'hub header with an unusable people_url %j: the user menu has no links into the people app',
    async (people_url) => {
      renderHub(makeSession({ ...HUB_SESSION, people_url }));
      await userEvent.click(await screen.findByRole('button', { name: /alice/ }));
      const menu = await screen.findByRole('menu');
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((i) => i.textContent)
      ).toEqual(['Sign out']);
      expect(within(menu).queryByRole('link')).toBeNull();
    }
  );

  it('runtime badge', async () => {
    // Hidden (not drawn) until /api/runtime answers; read once.
    let answer!: (r: Response) => void;
    const { calls } = renderHub(HUB_SESSION, () => new Promise<Response>((r) => (answer = r)));
    await screen.findByRole('banner');
    await waitFor(() => expect(calls('/api/runtime')).toHaveLength(1));
    expect(document.getElementById('runtime-badge')).toBeNull();
    answer(json({ runtime: 'docker', verified: true, mismatch: '' }));
    const badge = await waitFor(() => {
      const b = document.getElementById('runtime-badge');
      if (!b) throw new Error('no badge');
      return b;
    });
    expect(badge).toHaveTextContent('Docker');
    expect(badge).toHaveAttribute('data-verified', 'true');
    expect(badge).not.toHaveAttribute('title');
    expect(badge.querySelector('svg')).toBeNull();
    await act(async () => {});
    expect(calls('/api/runtime')).toHaveLength(1);
    cleanup();

    // Podman and Kubernetes; not verified: amber with a warning icon and why.
    for (const [runtime, word] of [
      ['podman', 'Podman'],
      ['kubernetes', 'Kubernetes'],
    ] as const) {
      renderHub(HUB_SESSION, () =>
        json({ runtime, verified: false, mismatch: 'the Hub expected rootless Podman, the engine runs as root' })
      );
      const b = await waitFor(() => {
        const el = document.getElementById('runtime-badge');
        if (!el) throw new Error('no badge');
        return el;
      });
      expect(b).toHaveTextContent(word);
      expect(b).toHaveAttribute('data-verified', 'false');
      expect(b).toHaveAttribute('title', 'Not verified: the Hub expected rootless Podman, the engine runs as root');
      expect(b.querySelector('svg')).not.toBeNull();
      cleanup();
    }
    // Not checked yet: no mismatch text.
    renderHub(HUB_SESSION, () => json({ runtime: 'docker', verified: false, mismatch: '' }));
    await waitFor(() =>
      expect(document.getElementById('runtime-badge')).toHaveAttribute('title', 'Not verified: not checked yet')
    );
    cleanup();

    // A failed read or an unknown runtime: nothing drawn.
    for (const runtime of [() => json({ error: 'down' }, 500), () => json({ runtime: 'lxc', verified: true })]) {
      const { calls: c } = renderHub(HUB_SESSION, runtime);
      await waitFor(() => expect(c('/api/runtime')).toHaveLength(1));
      await act(async () => {});
      expect(document.getElementById('runtime-badge')).toBeNull();
      cleanup();
    }
  });
});

describe('hub shell nav', () => {
  afterEach(() => cleanup());

  it('nav: #apps-tab [data-badge=attention] reads 2 with its label', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json({ instances: [], batch: null }),
      'GET /api/instances': () => json(appsInstances),
      'GET /api/drift': () => json(appsDrift),
      'GET /api/instances/missing-groups': () => json(appsMissingGroups),
      'GET /api/instances/ops': () => json(appsOps),
    });
    render(
      <HubShell>
        <p>page</p>
      </HubShell>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const apps = within(sidebar).getByRole('link', { name: /Apps/ });
    expect(apps).toHaveAttribute('id', 'apps-tab');
    // gitea (drift) and homeassistant (drift, missing group, failed enable, error).
    const badge = await waitFor(() => {
      const b = apps.querySelector('[data-badge="attention"]');
      if (!b) throw new Error('no attention badge');
      return b;
    });
    expect(badge).toHaveTextContent('2');
    expect(badge).toHaveClass('bg-danger');
    expect(apps).toHaveTextContent('2 app instances need attention');
  });

  it('nav: #backups-tab [data-badge=backups] is amber with its label', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json({ instances: [], batch: null }),
      'GET /api/nav-counts': () =>
        json({
          backups: {
            core_stale: true,
            core_overdue: false,
            skipped_schedules: 1,
            items: [
              { key: 'core_backup', tone: 'warn', title: 'The last core backup is more than 26 hours old.', action: 'a', href: '', link: '', at: null },
              { key: 'schedule_skipped:nas', tone: 'warn', title: "NAS's scheduled instance backups are skipped.", action: 'a', href: '', link: '', at: null },
            ],
          },
          doctor: null,
        }),
    });
    render(
      <HubShell>
        <p>page</p>
      </HubShell>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const backups = within(sidebar).getByRole('link', { name: /Backups/ });
    expect(backups).toHaveAttribute('id', 'backups-tab');
    const badge = await waitFor(() => {
      const b = backups.querySelector('[data-badge="backups"]');
      if (!b) throw new Error('no backups badge');
      return b;
    });
    expect(badge).toHaveTextContent('2');
    expect(badge).toHaveClass('bg-warn');
    expect(badge).toHaveClass('text-warn-fg');
    expect(backups).toHaveTextContent("The last core backup is more than 26 hours old. NAS's scheduled instance backups are skipped.");
  });

  it('nav: Doctor shows grey warnings and red problems; Doctor, Usage and Live link to their pages', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json({ instances: [], batch: null }),
      'GET /api/nav-counts': () => json({ backups: null, doctor: { problems: 1, warnings: 3 } }),
    });
    render(
      <HubShell>
        <p>page</p>
      </HubShell>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const doctor = within(sidebar).getByRole('link', { name: /Doctor/ });
    expect(doctor).toHaveAttribute('id', 'doctor-tab');
    // next/link drops the trailing slash outside the build's trailingSlash config.
    expect(doctor.getAttribute('href')).toMatch(/^\/doctor\/?$/);
    const warning = await waitFor(() => {
      const b = doctor.querySelector('[data-badge="warning"]');
      if (!b) throw new Error('no warning badge');
      return b;
    });
    expect(warning).toHaveTextContent('3');
    expect(warning).toHaveClass('bg-surface-2');
    expect(warning).toHaveClass('text-text-muted');
    expect(warning).toHaveAttribute('title', '3 warnings');
    const problem = doctor.querySelector('[data-badge="problem"]');
    expect(problem).toHaveTextContent('1');
    expect(problem).toHaveClass('bg-danger');
    expect(problem).toHaveAttribute('title', '1 problem');
    // Warnings first, then problems (the Updates order: grey, then red).
    expect(warning.compareDocumentPosition(problem!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Usage sits under Doctor, then Live (TestUsageTabPlacement, TestLiveTabWired).
    const usage = within(sidebar).getByRole('link', { name: /Usage/ });
    const live = within(sidebar).getByRole('link', { name: /Live/ });
    expect(usage).toHaveAttribute('id', 'usage-tab');
    expect(usage.getAttribute('href')).toMatch(/^\/usage\/?$/);
    expect(live).toHaveAttribute('id', 'live-tab');
    expect(live.getAttribute('href')).toMatch(/^\/live\/?$/);
    const links = within(sidebar).getAllByRole('link');
    const at = (el: HTMLElement) => links.indexOf(el);
    expect(at(usage)).toBe(at(doctor) + 1);
    expect(at(live)).toBe(at(usage) + 1);
  });

  it('nav: no Doctor badge when the doctor counts failed', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const fetchMock = mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json({ instances: [], batch: null }),
      'GET /api/nav-counts': () =>
        json({ backups: null, doctor: { problems: 0, warnings: 0 }, doctor_error: 'the doctor could not run' }),
    });
    render(
      <HubShell>
        <p>page</p>
      </HubShell>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([r]) => new URL((r as Request).url).pathname === '/api/nav-counts')).toBe(true)
    );
    const doctor = within(sidebar).getByRole('link', { name: /Doctor/ });
    expect(doctor.querySelector('[data-badge]')).toBeNull();
  });

  const none = { count: 0, tone: '', reasons: [], items: [] };
  const settingsCounts = (tabs0: Record<string, { count: number; tone: string; reasons: string[] }>) => {
    // As the Hub sends them: one item per thing counted.
    const tabs = Object.fromEntries(
      Object.entries(tabs0).map(([id, t]) => [
        id,
        { ...t, items: Array.from({ length: t.count }, (_, i) => ({ key: `${id}:${i}`, tone: 'warn', title: 't', action: 'a', href: '', link: '', at: null })) },
      ])
    );
    const all = {
      signin: none,
      network: none,
      storage: none,
      mail: none,
      ai: none,
      servers: none,
      ssh: none,
      sources: none,
      ...tabs,
    };
    const list = Object.values(all);
    const count = list.reduce((s, t) => s + t.count, 0);
    return { tabs: all, count, tone: list.some((t) => t.tone === 'danger') ? 'danger' : count ? 'warn' : '' };
  };

  async function settingsLink(settings: unknown) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const fetchMock = mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json({ instances: [], batch: null }),
      'GET /api/nav-counts': () => json({ backups: null, doctor: null, settings }),
    });
    render(
      <HubShell>
        <p>page</p>
      </HubShell>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const link = within(sidebar).getByRole('link', { name: /Settings/ });
    expect(link).toHaveAttribute('id', 'settings-tab');
    return { link, fetchMock };
  }

  const settingsBadge = (link: HTMLElement) =>
    waitFor(() => {
      const b = link.querySelector('[data-badge="settings"]');
      if (!b) throw new Error('no settings badge');
      return b;
    });

  it('nav: #settings-tab [data-badge=settings] is amber with its label', async () => {
    const { link } = await settingsLink(
      settingsCounts({
        network: { count: 1, tone: 'warn', reasons: ['1 domain needs attention'] },
        mail: { count: 1, tone: 'warn', reasons: ['a void of the mail passwords is owed'] },
      })
    );
    const badge = await settingsBadge(link);
    expect(badge).toHaveTextContent('2');
    expect(badge).toHaveClass('bg-warn');
    expect(badge).toHaveClass('text-warn-fg');
    const label = '2 settings need attention: 1 domain needs attention, a void of the mail passwords is owed';
    expect(badge).toHaveAttribute('title', label);
    expect(link).toHaveTextContent(label);
  });

  it('nav: #settings-tab [data-badge=settings] is red with an offline server', async () => {
    const { link } = await settingsLink(
      settingsCounts({
        network: { count: 1, tone: 'warn', reasons: ['1 domain needs attention'] },
        servers: { count: 1, tone: 'danger', reasons: ['1 server offline'] },
      })
    );
    const badge = await settingsBadge(link);
    expect(badge).toHaveTextContent('2');
    expect(badge).toHaveClass('bg-danger');
    expect(link).toHaveTextContent('2 settings need attention: 1 domain needs attention, 1 server offline');
  });

  it('nav: no Settings badge when its counts are null or 0', async () => {
    for (const s of [null, settingsCounts({})]) {
      const { link, fetchMock } = await settingsLink(s);
      await waitFor(() =>
        expect(fetchMock.mock.calls.some(([r]) => new URL((r as Request).url).pathname === '/api/nav-counts')).toBe(
          true
        )
      );
      await act(async () => {});
      expect(link.querySelector('[data-badge]')).toBeNull();
      expect(link).not.toHaveTextContent(/\d/);
      cleanup();
    }
  });
});
