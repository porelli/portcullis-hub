import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Boxes, RefreshCw, Settings } from 'lucide-react';
import { AppShell, BARE_PATHS, FOCUSED_PATHS, isBarePath, type NavItem } from './app-shell';
import { ThemeProvider } from './theme';
import { makeSession, mockApi, json, renderWithSession } from '../../test/session-fixture';

let pathname = '/apps/instance';
// The real next/link, marked so a test can tell it from a plain <a>.
vi.mock('next/link', async (importOriginal) => {
  const { default: Link } = await importOriginal<typeof import('next/link')>();
  const React = await import('react');
  return {
    default: React.forwardRef<HTMLAnchorElement, React.ComponentProps<typeof Link>>(function MarkedLink(props, ref) {
      return React.createElement(Link, { ...props, ref, 'data-next-link': '' } as React.ComponentProps<typeof Link>);
    }),
  };
});
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const NAV: NavItem[] = [
  { href: '/apps/', label: 'Apps', icon: Boxes },
  { href: '/updates/', label: 'Updates', icon: RefreshCw, badge: () => 3 },
  { href: '/settings/', label: 'Settings', icon: Settings, badge: () => undefined },
];

/** Stub window.matchMedia so `(min-width: 768px)` reports `wide`. */
function stubViewport(wide: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === '(min-width: 768px)' ? wide : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );
}

function renderShell(session = makeSession()) {
  mockApi({ 'GET /api/session': () => json(session) });
  return renderWithSession(
    <ThemeProvider>
      <AppShell nav={NAV}>
        <p>page body</p>
      </AppShell>
    </ThemeProvider>
  );
}

// next.config.ts's trailingSlash: true, as the build sets it for next/link.
beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  pathname = '/apps/instance';
});

describe('AppShell', () => {
  it('from md up: the sidebar is visible and there is no hamburger', async () => {
    stubViewport(true);
    renderShell();
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    expect(sidebar).not.toHaveClass('hidden');
    expect(within(sidebar).getByRole('link', { name: /Apps/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Open navigation' })).toBeNull();
    expect(screen.getByText('page body')).toBeInTheDocument();
  });

  it('below md: the sidebar is hidden by CSS, the nav opens in a drawer from the hamburger', async () => {
    stubViewport(false);
    renderShell();
    const hamburger = await screen.findByRole('button', { name: 'Open navigation' });
    expect(hamburger).toHaveClass('md:hidden');
    expect(hamburger.style.minHeight).toBe('var(--pc-touch)');
    // The sidebar is CSS-hidden below md (class `hidden md:flex`), so no flash either way.
    const sidebar = document.getElementById('pc-sidebar');
    expect(sidebar).toHaveClass('hidden', 'md:flex');
    expect(screen.queryByRole('dialog')).toBeNull();

    // jsdom can't navigate: cancel the link's default before Next's Link sees it.
    const cancel = (e: Event) => e.preventDefault();
    document.addEventListener('click', cancel, true);
    await userEvent.click(hamburger);
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' });
    const link = within(drawer).getByRole('link', { name: /Updates/ });
    expect(link).toBeVisible();
    // Choosing an item closes the drawer.
    await userEvent.click(link);
    document.removeEventListener('click', cancel, true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('marks the current item with aria-current="page" (prefix match, trailing slash ignored)', async () => {
    stubViewport(true);
    renderShell();
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(sidebar).getByRole('link', { name: /Apps/ })).toHaveAttribute('aria-current', 'page');
    expect(within(sidebar).getByRole('link', { name: /Updates/ })).not.toHaveAttribute('aria-current');
  });

  it('shows count badges when badge() returns a number', async () => {
    stubViewport(true);
    renderShell();
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(sidebar).getByRole('link', { name: /Updates/ })).toHaveTextContent('3');
    expect(within(sidebar).getByRole('link', { name: 'Settings' })).toBeInTheDocument();
  });

  it('renders two badges with labels', async () => {
    const NAV_WITH_BADGES: NavItem[] = [
      { href: '/apps/', label: 'Apps', icon: Boxes },
      {
        href: '/updates/',
        label: 'Updates',
        icon: RefreshCw,
        id: 'updates-tab',
        badges: () => [
          { key: 'minor', tone: 'neutral', count: 4, label: '4 patch or minor updates pending', hook: 'upd-badge' },
          { key: 'major', tone: 'danger', count: 2, label: '2 major updates pending', hook: 'upd-badge' },
        ],
      },
      { href: '/settings/', label: 'Settings', icon: Settings },
    ];
    stubViewport(true);
    mockApi({ 'GET /api/session': () => json(makeSession()) });
    renderWithSession(
      <ThemeProvider>
        <AppShell nav={NAV_WITH_BADGES}>
          <p>page body</p>
        </AppShell>
      </ThemeProvider>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const link = within(sidebar).getByRole('link', { name: /Updates/ });
    expect(link).toHaveAttribute('id', 'updates-tab');

    const minorBadge = link.querySelector('[data-badge="minor"]');
    expect(minorBadge).toBeInTheDocument();
    expect(minorBadge).toHaveTextContent('4');
    expect(minorBadge).toHaveAttribute('title', '4 patch or minor updates pending');
    expect(minorBadge).toHaveClass('bg-surface-2', 'text-text-muted');

    const majorBadge = link.querySelector('[data-badge="major"]');
    expect(majorBadge).toBeInTheDocument();
    expect(majorBadge).toHaveTextContent('2');
    expect(majorBadge).toHaveAttribute('title', '2 major updates pending');
    expect(majorBadge).toHaveClass('bg-danger', 'text-danger-fg');
    // The old tab's hook, when the badge names one.
    expect(minorBadge).toHaveAttribute('data-upd-badge', 'minor');
    expect(majorBadge).toHaveAttribute('data-upd-badge', 'major');

    // Link's accessible name contains both labels.
    const name = link.getAttribute('aria-label') || link.textContent || '';
    expect(name).toMatch(/4 patch or minor updates pending/);
    expect(name).toMatch(/2 major updates pending/);
  });

  it('renders zero-count badges as nothing', async () => {
    const NAV_WITH_ZERO: NavItem[] = [
      {
        href: '/updates/',
        label: 'Updates',
        icon: RefreshCw,
        badges: () => [
          { key: 'minor', tone: 'neutral', count: 0, label: '' },
          { key: 'major', tone: 'danger', count: 2, label: '2 major updates pending' },
        ],
      },
    ];
    stubViewport(true);
    mockApi({ 'GET /api/session': () => json(makeSession()) });
    renderWithSession(
      <ThemeProvider>
        <AppShell nav={NAV_WITH_ZERO}>
          <p>page body</p>
        </AppShell>
      </ThemeProvider>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const link = within(sidebar).getByRole('link', { name: /Updates/ });
    expect(link.querySelector('[data-badge="minor"]')).toBeNull();
    expect(link.querySelector('[data-badge="major"]')).toBeInTheDocument();
  });

  it('/confirm/ has no sidebar or drawer', async () => {
    for (const wide of [true, false]) {
      for (const p of ['/confirm/', '/confirm']) {
        pathname = p;
        stubViewport(wide);
        const { unmount, container } = renderShell(makeSession({ portal_name: 'Portcullis', user: 'someone-long' }));
        expect(await screen.findByText('page body')).toBeInTheDocument();
        // The small header only: the logo, the portal name, the user (truncated, with a title), the theme toggle.
        expect(screen.getByText('Portcullis')).toHaveAttribute('title', 'Portcullis');
        const user = screen.getByText('someone-long');
        expect(user).toHaveClass('truncate');
        expect(user).toHaveAttribute('title', 'someone-long');
        expect(screen.getByRole('button', { name: /Switch to (light|dark) theme/ })).toBeInTheDocument();
        // No sidebar, no nav, no hamburger, no drawer.
        expect(document.getElementById('pc-sidebar')).toBeNull();
        expect(document.getElementById('pc-nav-drawer')).toBeNull();
        expect(screen.queryByRole('navigation')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Open navigation' })).toBeNull();
        expect(screen.queryByRole('link', { name: /Apps/ })).toBeNull();
        const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } });
        expect(results.violations).toEqual([]);
        unmount();
      }
    }
    // A path below another (/confirmations/) is not focused.
    pathname = '/confirmations/';
    stubViewport(true);
    renderShell();
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
  });

  it('header: portal name and user, truncated with a title, plus the theme toggle', async () => {
    stubViewport(false);
    renderShell(makeSession({ portal_name: 'A very long portal name indeed', user: 'someone-with-a-long-name' }));
    const portal = await screen.findByText('A very long portal name indeed');
    expect(portal).toHaveClass('truncate');
    expect(portal).toHaveAttribute('title', 'A very long portal name indeed');
    const user = screen.getByText('someone-with-a-long-name');
    expect(user).toHaveClass('truncate');
    expect(user).toHaveAttribute('title', 'someone-with-a-long-name');
    expect(screen.getByRole('button', { name: /Switch to (light|dark) theme/ })).toBeInTheDocument();
  });

  it('nav links are at least 44px touch targets', async () => {
    stubViewport(true);
    renderShell();
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    for (const link of within(sidebar).getAllByRole('link')) {
      expect(link.style.minHeight).toBe('var(--pc-touch)');
    }
  });

  it.each([
    ['desktop', true],
    ['phone', false],
  ])('has no axe violations (%s)', async (_name, wide) => {
    stubViewport(wide);
    const { baseElement } = renderShell();
    await screen.findByText('page body');
    const results = await axe(baseElement, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it('bare paths have no chrome; Hub props unchanged', async () => {
    // A bare path: the children alone (no header, nav, drawer or theme toggle).
    for (const wide of [true, false]) {
      for (const p of ['/impersonation/stop/', '/impersonation/stop']) {
        pathname = p;
        stubViewport(wide);
        const { unmount, container } = renderShell(makeSession({ portal_name: 'Portcullis', user: 'alice' }));
        expect(await screen.findByText('page body')).toBeInTheDocument();
        expect(screen.queryByRole('banner')).toBeNull();
        expect(screen.queryByRole('navigation')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Open navigation' })).toBeNull();
        expect(screen.queryByRole('button', { name: /Switch to (light|dark) theme/ })).toBeNull();
        expect(screen.queryByText('Portcullis')).toBeNull();
        expect(document.getElementById('pc-sidebar')).toBeNull();
        const results = await axe(container, {
          rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
        });
        expect(results.violations).toEqual([]);
        unmount();
      }
    }
    expect(isBarePath('/impersonation/stop/')).toBe(true);
    expect(isBarePath('/impersonation/')).toBe(false);
    expect(BARE_PATHS).toEqual(['/impersonation/stop/']);
    expect(FOCUSED_PATHS).toEqual(['/confirm/']);

    // The Hub passes none of the new props: the header, sidebar and main are as before.
    pathname = '/apps/instance';
    stubViewport(true);
    renderShell(makeSession({ portal_name: 'Portcullis', user: 'alice' }));
    expect(await screen.findByText('Portcullis')).toHaveAttribute('title', 'Portcullis');
    expect(screen.getByText('alice')).toHaveAttribute('title', 'alice');
    expect(document.getElementById('who')).toBeNull();
    expect(document.querySelector('main')).not.toHaveAttribute('id');
    const sidebar = screen.getByRole('navigation', { name: 'Main' });
    expect(
      within(sidebar)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href'))
    ).toEqual(['/apps/', '/updates/', '/settings/']);
    expect(within(sidebar).queryByText('footer')).toBeNull();
  });

  it('the optional props: title, user menu, nav and drawer footers, main id, native links', async () => {
    const nav: NavItem[] = [
      { href: '/', label: 'Home', icon: Boxes },
      { href: '/vpn/', label: 'VPN', icon: Settings, native: true },
    ];
    const render = () =>
      renderWithSession(
        <ThemeProvider>
          <AppShell
            nav={nav}
            title={<span>People · example.org</span>}
            userMenu={<button type="button">the menu</button>}
            navFooter={<p>nav footer</p>}
            drawerFooter={<p>drawer footer</p>}
            mainId="people"
          >
            <p>page body</p>
          </AppShell>
        </ThemeProvider>
      );
    mockApi({ 'GET /api/session': () => json(makeSession({ portal_name: 'Portcullis', user: 'alice' })) });
    pathname = '/vpn/';
    stubViewport(true);
    const { unmount } = render();
    const header = await screen.findByRole('banner');
    expect(header).toHaveTextContent('People · example.org');
    expect(within(header).queryByText('Portcullis')).toBeNull();
    expect(within(header).queryByText('alice')).toBeNull();
    expect(within(header).getByRole('button', { name: 'the menu' })).toBeInTheDocument();
    const sidebar = screen.getByRole('navigation', { name: 'Main' });
    expect(within(sidebar).getByText('nav footer')).toBeInTheDocument();
    expect(screen.queryByText('drawer footer')).toBeNull();
    expect(document.querySelector('main')).toHaveAttribute('id', 'people');

    // A native item is a plain link (the browser loads it), the others Next.js Links.
    const vpn = within(sidebar).getByRole('link', { name: 'VPN' });
    expect(vpn).toHaveAttribute('href', '/vpn/');
    expect(vpn).toHaveAttribute('aria-current', 'page');
    expect(vpn).not.toHaveAttribute('data-next-link');
    expect(within(sidebar).getByRole('link', { name: 'Home' })).toHaveAttribute('data-next-link');
    unmount();

    // Phone: the drawer has the nav footer, then the drawer footer at its end.
    stubViewport(false);
    render();
    await userEvent.click(await screen.findByRole('button', { name: 'Open navigation' }));
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' });
    expect(within(drawer).getByText('nav footer')).toBeInTheDocument();
    const end = within(drawer).getByText('drawer footer');
    expect(
      end.compareDocumentPosition(within(drawer).getByText('nav footer')) & Node.DOCUMENT_POSITION_PRECEDING
    ).toBeTruthy();
  });
});
