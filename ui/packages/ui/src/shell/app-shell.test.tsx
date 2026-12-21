import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Boxes, RefreshCw, Settings } from 'lucide-react';
import { AppShell, type NavItem } from './app-shell';
import { ThemeProvider } from './theme';
import { makeSession, mockApi, json, renderWithSession } from '../../test/session-fixture';

let pathname = '/apps/instance';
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
});
