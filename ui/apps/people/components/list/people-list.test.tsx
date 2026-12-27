/**
 * Plan 9a Task 3: the People list by role (mockups people-list.html):
 * bob sees no actions, no Sign-in column and no stale card; dana Invite and
 * Import CSV; alice all of it with the status line in the mockup's words.
 * Search filters and counts; while impersonating the writes are disabled
 * with the reason and the list still reads.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { onSessionLost } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { PeopleList } from './people-list';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  push.mockReset();
  vi.unstubAllGlobals();
});

describe('<PeopleList>', () => {
  it('what each role sees', async () => {
    serve('bob');
    const bob = renderPeople(<PeopleList />);
    await screen.findByRole('heading', { name: 'People', level: 1 });
    await screen.findByText('7 people in example.org’s directory');
    expect(document.querySelector('[data-act="invite-open"]')).toBeNull();
    expect(document.querySelector('[data-act="import-pick"]')).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Sign-in' })).toBeNull();
    expect(screen.queryByText('Stale Keycloak records')).toBeNull();
    expect((await axe(bob.container, AXE_RULES)).violations).toEqual([]);
    cleanup();
    vi.unstubAllGlobals();
    stubWide(true);

    serve('dana');
    renderPeople(<PeopleList />);
    await screen.findByText(
      '7 people · you can invite people, edit their details, remove people and help them sign in'
    );
    expect(document.querySelector('[data-act="invite-open"]')).toHaveTextContent('Invite');
    expect(document.querySelector('[data-act="import-pick"]')).toHaveTextContent('Import CSV');
    expect(screen.queryByRole('columnheader', { name: 'Sign-in' })).toBeNull();
    expect(screen.queryByText('Stale Keycloak records')).toBeNull();
    cleanup();
    vi.unstubAllGlobals();
    stubWide(true);

    serve('alice');
    const alice = renderPeople(<PeopleList />);
    await screen.findByText('7 people · 1 not signed in yet · 1 without a passkey · 1 stale Keycloak record');
    expect(document.querySelector('[data-act="invite-open"]')).not.toBeNull();
    expect(document.querySelector('[data-act="import-pick"]')).not.toBeNull();
    for (const h of ['Person', 'Manager', 'City', 'Team', 'Groups', 'Sign-in']) {
      expect(screen.getByRole('columnheader', { name: h })).toBeInTheDocument();
    }
    expect(screen.getByText('Stale Keycloak records')).toBeInTheDocument();
    expect(document.querySelector('input.pd-import-file')).toHaveAttribute('accept', '.csv,text/csv');
    expect((await axe(alice.container, AXE_RULES)).violations).toEqual([]);
  });

  it('search filters and counts', async () => {
    serve('alice');
    renderPeople(<PeopleList />);
    const search = await screen.findByLabelText('Search people');
    expect(search).toHaveAttribute('id', 'pd-search');
    expect(document.querySelector('.pd-people-count')).toHaveTextContent('7 people');
    await userEvent.type(search, 'zoe');
    expect(screen.getByText('Nobody matches “zoe”.')).toBeInTheDocument();
    expect(document.querySelector('.pd-people-count')).toHaveTextContent('0 of 7');
    // The stale card is for an unfiltered list only.
    expect(screen.queryByText('Stale Keycloak records')).toBeNull();
    await userEvent.clear(search);
    await userEvent.type(search, 'lyon');
    expect(document.querySelector('.pd-people-count')).toHaveTextContent('2 of 7');
    expect([...document.querySelectorAll('tr[data-user]')].map((r) => r.getAttribute('data-user'))).toEqual([
      'carol',
      'gina',
    ]);
  });

  it('while impersonating: the writes are disabled with the reason, the list reads', async () => {
    serve('imp');
    renderPeople(<PeopleList />);
    await screen.findByText(/7 people · /);
    for (const act of ['invite-open', 'import-pick', 'remove-stale']) {
      const b = document.querySelector(`[data-act="${act}"]`) as HTMLButtonElement;
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    expect(screen.getAllByText(READ_ONLY_REASON).length).toBeGreaterThan(0);
    expect(document.querySelectorAll('tr[data-user]')).toHaveLength(7);
  });

  it('a lost session is not a directory outage: the loading rows, and no retry', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      onSessionLost(() => {});
      const { sent } = serve('alice', {
        'GET /api/directory': () => new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
      });
      renderPeople(<PeopleList />);
      await vi.waitFor(() => expect(sent.filter((s) => s.path === '/api/directory')).toHaveLength(1));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(screen.queryByText('The directory is temporarily unavailable')).toBeNull();
      expect(screen.getByLabelText('Loading people')).toBeInTheDocument();
      expect(sent.filter((s) => s.path === '/api/directory')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a phone gets one card per person; the row and the name open the person', async () => {
    stubWide(false);
    serve('alice');
    renderPeople(<PeopleList />);
    const card = await screen.findByText('Bob Rossi');
    const box = card.closest('[data-user]') as HTMLElement;
    expect(box).toHaveAttribute('data-user', 'bob');
    expect(within(box).getByText('Manager: alice · City: Milan · Team: family')).toBeInTheDocument();
    expect(within(box).getByText('1 passkey')).toBeInTheDocument();
    // next/link drops the trailing slash without the app's trailingSlash config.
    expect(within(box).getByRole('link', { name: 'bob' }).getAttribute('href')).toMatch(/^\/people\/?\?name=bob$/);
    await userEvent.click(within(box).getByText('1 passkey'));
    expect(push).toHaveBeenCalledWith('/people/?name=bob');
  });
});
