import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { VPNShell, signOutURL, vpnNav } from '../app/vpn-shell';
import { AXE, IMPERSONATED, json, makeVPNSession, mockApi, renderVPN } from './fixtures';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => {
  // Desktop: the sidebar is drawn.
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({ matches: true, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const sidebar = async () => within(await screen.findByRole('navigation', { name: 'Main' }));

describe('VPNShell', () => {
  it('every nav link is native and absolute to people_url', async () => {
    mockApi({ 'GET /vpn/api/session': () => json(makeVPNSession()) });
    const { container } = renderVPN(<VPNShell>page</VPNShell>);
    const nav = await sidebar();
    expect(nav.getByRole('link', { name: 'People' })).toHaveAttribute('href', 'https://people.example.org/');
    expect(nav.getByRole('link', { name: 'Groups' })).toHaveAttribute('href', 'https://people.example.org/groups/');
    const vpn = nav.getByRole('link', { name: 'VPN devices' });
    expect(vpn).toHaveAttribute('href', 'https://people.example.org/vpn/');
    expect(vpn).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: 'People' })).not.toHaveAttribute('aria-current');
    expect(container.querySelector('main#people')).toHaveTextContent('page');
    expect((await axe(container, AXE)).violations).toEqual([]);
  });

  it('only the everyone items; no Other sites, no domain', async () => {
    // Even a session that may add: the reduced body has no roles.
    mockApi({
      'GET /vpn/api/session': () => json(makeVPNSession({ vpn: { can_add: true, why: null, max_devices: 3 } })),
    });
    renderVPN(<VPNShell>page</VPNShell>);
    const nav = await sidebar();
    const labels = nav.getAllByRole('link').map((a) => a.textContent);
    expect(labels).toEqual(['People', 'Groups', 'Org chart', 'My apps', 'Sign-in', 'VPN devices']);
    for (const absent of ['SSH access', 'Setup', 'Portal', 'Hub']) {
      expect(screen.queryByRole('link', { name: absent })).toBeNull();
    }
    expect(screen.queryByText('Other sites')).toBeNull();
    expect(document.body.textContent).not.toContain('example.org ·');
    expect(document.body.textContent).not.toContain('People · ');
    // An unusable people_url: only VPN devices, no links out.
    expect(vpnNav('javascript:alert(1)').map((i) => [i.label, i.href])).toEqual([['VPN devices', '/vpn/']]);
  });

  it('impersonating: Stop and "Stop and sign out" are links to the people Stop page, no POST', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApi({ 'GET /vpn/api/session': () => json(makeVPNSession({ impersonation: IMPERSONATED })) });
    const { container } = renderVPN(<VPNShell>page</VPNShell>);
    const stop = await screen.findByRole('link', { name: 'Stop' });
    expect(stop).toHaveAttribute('id', 'pc-imp-stop');
    expect(stop).toHaveAttribute('href', 'https://people.example.org/impersonation/stop/');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'You are signed in as bob (by alice) · reason “checking his calendar sync”'
    );
    await user.click(screen.getByRole('button', { name: /bob/ }));
    const item = await screen.findByRole('menuitem', { name: 'Stop and sign out' });
    expect(item).toHaveAttribute('href', 'https://people.example.org/impersonation/stop/');
    expect(document.querySelector('form[data-pn-signout]')).toBeNull();
    // The menu's people links are absolute too.
    expect(screen.getByRole('menuitem', { name: 'Your page' })).toHaveAttribute(
      'href',
      'https://people.example.org/people/?name=bob'
    );
    const paths = fetchMock.mock.calls.map(([r]) => new URL((r as Request).url).pathname);
    expect(paths).toEqual(['/vpn/api/session']);
    expect(container).toBeTruthy();
  });

  it('Sign out posts to auth.<domain> from people_url', async () => {
    const user = userEvent.setup();
    mockApi({ 'GET /vpn/api/session': () => json(makeVPNSession()) });
    renderVPN(<VPNShell>page</VPNShell>);
    await user.click(await screen.findByRole('button', { name: /bob/ }));
    const item = await screen.findByRole('menuitem', { name: 'Sign out' });
    const form = item.closest('form');
    expect(form).toHaveAttribute('action', 'https://auth.example.org/oauth2/sign_out');
    expect(form).toHaveAttribute('method', 'post');
    expect(form).toHaveAttribute('enctype', 'text/plain');
    expect(signOutURL('https://people.example.org/')).toBe('https://auth.example.org/oauth2/sign_out');
    expect(signOutURL('https://example.org/')).toBe('');
    expect(signOutURL('http://127.0.0.1:8080/')).toBe('');
    expect(signOutURL('https://people.ex"ample.org/')).toBe('');
  });
});
