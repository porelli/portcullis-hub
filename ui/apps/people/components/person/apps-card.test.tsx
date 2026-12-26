import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { PersonAppsView } from '@portcullis/api';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { AppsCard } from './apps-card';
import { SESSIONS, withTrailingSlash } from '../../test/person-fixtures';

withTrailingSlash();

vi.mock('next/navigation', () => ({ usePathname: () => '/people/', useRouter: () => ({ push: vi.fn() }) }));

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const VIEW: PersonAppsView = {
  apps: [
    {
      instance: 'nextcloud-family',
      name: 'Nextcloud · Family',
      via: [{ group: 'users_nextcloud-family', until: null }],
      until: null,
    },
    {
      instance: 'jellyfin',
      name: 'Jellyfin',
      via: [
        { group: 'family', until: null },
        { group: 'kids', until: '2027-01-06T00:00:00Z' },
      ],
      until: null,
    },
    { instance: 'portal', name: '<b>Portal</b>', via: [], until: null },
  ],
  values: [
    {
      instance: 'nextcloud-family',
      app: 'Nextcloud · Family',
      key: 'quota',
      label: 'Quota',
      value: '50 GB',
      from: 'family',
      from_groups: ['family'],
    },
    {
      instance: 'jellyfin',
      app: 'Jellyfin',
      key: 'rating',
      label: 'Max parental rating',
      value: 'PG-13',
      from: 'default',
      from_groups: [],
      from_note: 'default',
    },
  ],
};

function serve(answer: () => Response) {
  mockApi({ 'GET /api/session': () => json(SESSIONS.alice), 'GET /api/directory/users/bob/apps': answer });
}

describe('<AppsCard>', () => {
  it('apps via groups, values with from, empty and error', async () => {
    stubWide(true);
    serve(() => json(VIEW));
    let r = renderWithSession(<AppsCard user="bob" />);
    expect(await screen.findByRole('heading', { name: 'Apps' })).toHaveAttribute('id', 'pd-pp-apps-h');
    expect(screen.getByRole('heading', { name: 'Values' })).toHaveAttribute('id', 'pd-pp-values-h');
    const items = await vi.waitFor(() => {
      const li = r.container.querySelectorAll('.pd-pp-apps li');
      expect(li.length).toBe(3);
      return [...li];
    });
    expect(items.map((li) => li.textContent)).toEqual([
      'Nextcloud · Family(opens the Hub in a new tab)via users_nextcloud-family',
      'Jellyfin(opens the Hub in a new tab)via family, kids (until 6 Jan 2027)',
      '<b>Portal</b>(opens the Hub in a new tab)everyone signed in',
    ]);
    const hub = items[0]!.querySelector('a')!;
    expect(hub).toHaveAttribute('href', 'https://hub.example.test/apps/instance/?id=nextcloud-family');
    expect(hub).toHaveAttribute('target', '_blank');
    expect(hub).toHaveAttribute('rel', 'noopener noreferrer');
    expect(items[1]!.querySelectorAll('a')[2]).toHaveAttribute('href', '/groups/?name=kids');
    expect(r.container.querySelector('b')).toBeNull();
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((tr) => tr.textContent)).toEqual([
      'Nextcloud · Family · Quota50 GB(opens the Hub in a new tab)from family',
      'Jellyfin · Max parental ratingPG-13(opens the Hub in a new tab)default',
    ]);
    expect(rows[0]!.querySelector('a')).toHaveAttribute(
      'href',
      'https://hub.example.test/apps/instance/?id=nextcloud-family&tab=settings&opt=quota'
    );
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Phone: values as stacked cards.
    stubWide(false);
    serve(() => json(VIEW));
    r = renderWithSession(<AppsCard user="bob" />);
    await screen.findByText('Nextcloud · Family · Quota');
    expect(r.container.querySelector('table')).toBeNull();
    cleanup();

    // Empty.
    serve(() => json({ apps: [], values: [] }));
    renderWithSession(<AppsCard user="bob" />);
    expect(await screen.findByText('No apps.')).toBeInTheDocument();
    expect(screen.getByText('No per-person values.')).toBeInTheDocument();
    cleanup();

    // An error, inline.
    serve(() => new Response('directory unavailable', { status: 503, headers: { 'Content-Type': 'text/plain' } }));
    renderWithSession(<AppsCard user="bob" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Can’t load the apps: directory unavailable.');
  });
});
