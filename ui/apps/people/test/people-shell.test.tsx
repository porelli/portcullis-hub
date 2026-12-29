import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import * as React from 'react';
import { render, screen, within, cleanup } from '@testing-library/react';
import { resolveLegacyHash } from '@portcullis/routes';
import { PeopleShell } from '../app/people-shell';
import HomePage from '../app/page';
import GroupsPage from '../app/groups/page';
import OrgPage from '../app/org/page';
import SetupPage from '../app/setup/page';
import PeopleRoute from '../app/people/page';
import { makeSession, mockApi, json } from '../../../packages/ui/test/session-fixture';

let pathname = '/';
let search = '';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('../app/navigate', () => ({ replaceLocation: vi.fn() }));

// next.config.ts's trailingSlash: true, as the build sets it for next/link.
beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});

afterEach(() => {
  cleanup();
  pathname = '/';
  search = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ALICE = makeSession({
  listener: 'people',
  domain: 'example.org',
  user: 'alice',
  roles: { admin: true, perms: ['edit_details', 'invite', 'remove', 'sign_in_help', 'ssh_access'] },
});

/**
 * The old in-page tabs (people.html's #pd-tab-<x> / data-pdtab="<x>" buttons
 * and their #pd-panel-<x> / data-panel="<x>" panels) are routes now: each
 * tab is a nav link, each panel the root of its route's page.
 */
const TABS: { tab: string; label: string; href: string; page: React.ComponentType }[] = [
  { tab: 'people', label: 'People', href: '/', page: HomePage },
  { tab: 'groups', label: 'Groups', href: '/groups/', page: GroupsPage },
  { tab: 'org', label: 'Org chart', href: '/org/', page: OrgPage },
  { tab: 'setup', label: 'Setup', href: '/setup/', page: SetupPage },
];

function stubDesktop() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === '(min-width: 768px)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
}

describe('the people app shell', () => {
  it('the old tabs are routes', async () => {
    for (const { tab, label, href, page: Page } of TABS) {
      // The old tab's hash lands on the route.
      expect(resolveLegacyHash(tab, 'people'), tab).toEqual({ app: 'people', path: href });

      pathname = href;
      stubDesktop();
      mockApi({ 'GET /api/session': () => json(ALICE) });
      const { unmount } = render(
        <PeopleShell>
          <Page />
        </PeopleShell>
      );
      const sidebar = await screen.findByRole('navigation', { name: 'Main' });
      // The sections (the Sites group under them has its own People and Sign-in links).
      const link = within(within(sidebar).getAllByRole('list')[0]!).getByRole('link', { name: label });
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAttribute('aria-current', 'page');

      // The panel is the page's root, in main#people, with its data-panel value.
      const main = document.querySelector('#site-nav main#people')!;
      const panel = await vi.waitFor(() => {
        const el = main.querySelector(`[data-panel="${tab}"]`);
        expect(el).not.toBeNull();
        return el!;
      });
      expect(main.firstElementChild).toBe(panel);
      expect(within(panel as HTMLElement).getByRole('heading', { level: 1 })).toBeInTheDocument();
      unmount();
    }

    // /people/ (the person page and the invite entry) belongs to the People tab too: People is current there.
    for (const [q, heading] of [
      ['name=bob&action=password', 'bob'],
      ['action=new&username=bob', 'People'],
    ] as const) {
      pathname = '/people/';
      search = q;
      stubDesktop();
      mockApi({
        'GET /api/session': () => json(ALICE),
        // 9b's person page reads the directory (bob, no display name).
        'GET /api/directory': () =>
          json({
            me: 'alice',
            users: [
              {
                username: 'bob',
                email: '',
                email_verified: false,
                display_name: '',
                created: '',
                groups: [],
                memberships: [],
                attrs: {},
                can: {},
              },
            ],
            groups: [],
            fields: [],
            permissions: {},
          }),
      });
      const { unmount } = render(
        <PeopleShell>
          <PeopleRoute />
        </PeopleShell>
      );
      const sidebar = await screen.findByRole('navigation', { name: 'Main' });
      const sections = within(sidebar).getAllByRole('list')[0]!;
      expect(within(sections).getByRole('link', { name: 'People' })).toHaveAttribute('aria-current', 'page');
      for (const a of within(sidebar).getAllByRole('link')) {
        if (a.textContent !== 'People') expect(a, q).not.toHaveAttribute('aria-current');
      }
      const panel = await vi.waitFor(() => {
        const el = document.querySelector('main#people > [data-panel="people"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(await within(panel).findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
      unmount();
    }
  });
});
