import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { screen, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { Session } from '@portcullis/api';
import { PeopleShell } from './people-shell';
import { ThemeProvider } from '../shell/theme';
import { makeSession, mockApi, json, renderWithSession, IMPERSONATING } from '../../test/session-fixture';

let pathname = '/groups/';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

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

const base = {
  listener: 'people' as const,
  domain: 'example.org',
  hub_url: 'https://hub.example.org/',
  people_url: 'https://people.example.org/',
};
const BOB = makeSession({ ...base, user: 'bob', is_admin: false, roles: { admin: false, perms: [] } });
const DANA = makeSession({
  ...base,
  user: 'dana',
  is_admin: false,
  roles: { admin: false, perms: ['edit_details', 'invite', 'ssh_access'] },
});
const ALICE = makeSession({
  ...base,
  user: 'alice',
  roles: { admin: true, perms: ['edit_details', 'invite', 'remove', 'sign_in_help', 'ssh_access'] },
});

function renderPeople(session: Session) {
  const fetchMock = mockApi({ 'GET /api/session': () => json(session) });
  const r = renderWithSession(
    <ThemeProvider>
      <PeopleShell>
        <p>page body</p>
      </PeopleShell>
    </ThemeProvider>
  );
  return { ...r, fetchMock };
}

const EVERYONE: [string, string][] = [
  ['People', '/'],
  ['Groups', '/groups/'],
  ['Org chart', '/org/'],
  ['My apps', '/my-apps/'],
  ['Sign-in', '/signin/'],
  ['VPN devices', '/vpn/'],
];

// next.config.ts's trailingSlash: true, as the build sets it for next/link.
beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  pathname = '/groups/';
});

const AXE = { rules: { 'color-contrast': { enabled: false } } };

describe('PeopleShell', () => {
  it('nav by role, Sites, header', async () => {
    const people: [string, string][] = [
      ['People', 'https://people.example.org/'],
      ['Sign-in', 'https://people.example.org/signin/'],
    ];
    const cases: [Session, [string, string][], [string, string][]][] = [
      [BOB, EVERYONE, [['Portal', 'https://example.org/'], ...people]],
      [DANA, [...EVERYONE, ['SSH access', '/ssh/']], [['Portal', 'https://example.org/'], ...people]],
      [
        ALICE,
        [...EVERYONE, ['SSH access', '/ssh/'], ['Setup', '/setup/']],
        [['Portal', 'https://example.org/'], ['Hub', 'https://hub.example.org/'], ...people],
      ],
    ];
    for (const [session, items, sites] of cases) {
      stubViewport(true);
      const { unmount, baseElement, fetchMock } = renderPeople(session);
      const header = await screen.findByRole('banner');
      expect(header).toHaveTextContent('People · example.org');
      expect(within(header).queryByText('Portcullis')).toBeNull();
      expect(header.querySelector('svg[aria-hidden="true"]')).not.toBeNull(); // the mark

      // The old bar's root id, and main#people.
      const siteNav = document.getElementById('site-nav')!;
      expect(siteNav).not.toBeNull();
      expect(siteNav.querySelector('main#people')).toHaveTextContent('page body');

      const sidebar = screen.getByRole('navigation', { name: 'Main' });
      const main = within(sidebar).getAllByRole('list')[0]!;
      expect(
        within(main)
          .getAllByRole('link')
          .map((a) => [a.textContent, a.getAttribute('href')])
      ).toEqual(items);
      expect(within(main).getByRole('link', { name: 'Groups' })).toHaveAttribute('aria-current', 'page');
      for (const a of within(main).getAllByRole('link')) {
        if (a.textContent !== 'Groups') expect(a).not.toHaveAttribute('aria-current');
      }

      // Sites: the Portal, the Hub for admins, People (current) and Sign-in; the
      // others external, without opener or referrer.
      expect(within(sidebar).getByText('Sites')).toBeInTheDocument();
      const others = within(sidebar).getByRole('navigation', { name: 'Portcullis sites' });
      const links = within(others).getAllByRole('link');
      expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual(sites);
      for (const a of links) {
        const current = a.textContent === 'People';
        expect(a.getAttribute('aria-current')).toBe(current ? 'page' : null);
        expect(a.getAttribute('rel')).toBe(current ? null : 'noopener noreferrer');
        expect(a.querySelectorAll('svg')).toHaveLength(current ? 1 : 2); // its icon, and ExternalLink on the others
      }
      expect(links.map((a) => a.getAttribute('data-site'))).toEqual(
        sites.map(([l]) => l.toLowerCase().replace('-', ''))
      );

      // The user menu's trigger.
      const who = document.getElementById('who')!;
      expect(who).toHaveAttribute('aria-haspopup', 'menu');
      expect(who).toHaveAttribute('title', `Signed in as ${session.user}`);
      expect(document.getElementById('who-name')).toHaveTextContent(session.user);

      // The chrome asks nothing but the session.
      expect(fetchMock.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`)).toEqual(['GET /api/session']);
      expect((await axe(baseElement, AXE)).violations).toEqual([]);
      unmount();
    }
  });

  it('a session without usable roles shows the everyone items only', async () => {
    for (const roles of [null, { admin: 'yes', perms: 'ssh_access' }, { admin: false, perms: ['ssh_root'] }]) {
      stubViewport(true);
      const { unmount } = renderPeople(makeSession({ ...base, user: 'bob', is_admin: true, roles: roles as never }));
      const sidebar = await screen.findByRole('navigation', { name: 'Main' });
      expect(within(sidebar).queryByRole('link', { name: 'SSH access' })).toBeNull();
      expect(within(sidebar).queryByRole('link', { name: 'Setup' })).toBeNull();
      expect(within(sidebar).queryByRole('link', { name: 'Hub' })).toBeNull();
      expect(within(sidebar).getByRole('link', { name: 'VPN devices' })).toBeInTheDocument();
      unmount();
    }
  });

  it('the phone drawer ends with who is signed in and Sign out', async () => {
    for (const [session, label] of [
      [BOB, 'Sign out'],
      [makeSession({ ...BOB, impersonation: IMPERSONATING }), 'Stop and sign out'],
    ] as const) {
      stubViewport(false);
      const { unmount, baseElement } = renderPeople(session);
      await userEvent.click(await screen.findByRole('button', { name: 'Open navigation' }));
      const drawer = await screen.findByRole('dialog', { name: 'Navigation' });
      expect(within(drawer).getAllByRole('link', { name: 'People' })[0]).toHaveAttribute('href', '/');
      expect(within(drawer).getByRole('navigation', { name: 'Portcullis sites' })).toBeInTheDocument();
      const signedIn = within(drawer).getByText(/Signed in as/);
      expect(signedIn).toHaveTextContent('Signed in as bob');
      expect(signedIn.querySelector('strong')).toHaveTextContent('bob');
      const button = within(drawer).getByRole('button', { name: label });
      expect(button).toHaveAttribute('id', 'pn-sign-out');
      expect(button.closest('form')).toHaveAttribute('data-pn-signout');
      expect(
        button.compareDocumentPosition(within(drawer).getByRole('link', { name: 'Portal' })) &
          Node.DOCUMENT_POSITION_PRECEDING
      ).toBeTruthy();
      expect((await axe(baseElement, AXE)).violations).toEqual([]);
      unmount();
    }
  });

  it('hostile names are text', async () => {
    const hostile = makeSession({
      ...ALICE,
      user: 'a<b',
      portal_name: '<b id="pn">portal</b>',
      impersonation: { ...IMPERSONATING, target: '<img src=x>', reason: '“</span><script>alert(1)</script>' },
    });
    stubViewport(false);
    renderPeople(hostile);
    expect(await screen.findByRole('banner')).toHaveTextContent('People · example.org');
    expect(document.getElementById('who-name')!.textContent).toBe('a<b');
    expect(document.getElementById('who')).toHaveAttribute('title', 'Signed in as a<b');
    await userEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = await screen.findByRole('dialog', { name: 'Navigation' });
    expect(within(drawer).getByText(/Signed in as/)).toHaveTextContent('Signed in as a<b');
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.querySelector('script')).toBeNull();
    expect(document.getElementById('pn')).toBeNull();
    cleanup();

    // A domain with markup is text in the header; no sign-out form or Portal link is drawn from it,
    // and a hub_url that isn't https gives no Hub link.
    stubViewport(true);
    renderPeople(makeSession({ ...ALICE, domain: '<i id="d">x</i>', hub_url: 'javascript:alert(1)' }));
    expect(await screen.findByRole('banner')).toHaveTextContent('People · <i id="d">x</i>');
    expect(document.getElementById('d')).toBeNull();
    expect(document.querySelector('[data-site="portal"], [data-site="hub"]')).toBeNull();
    expect(document.querySelector('form[data-pn-signout]')).toBeNull();
    cleanup();

    // No usable domain, hub_url or people_url: no Sites group at all.
    stubViewport(true);
    renderPeople(makeSession({ ...ALICE, domain: '<i id="d">x</i>', hub_url: 'javascript:alert(1)', people_url: '' }));
    await screen.findByRole('banner');
    expect(screen.queryByRole('navigation', { name: 'Portcullis sites' })).toBeNull();
    expect(screen.queryByText('Sites')).toBeNull();
  });
});
