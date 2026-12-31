/**
 * Plan 9a Task 3: <PeopleTable> (web/directory.js renderPeopleTable):
 * the data-act / data-user hooks, a row or name click opens the person,
 * server names are text, marks are an icon plus a word with a legend, and
 * the email badges in words (TestPeoplePageBadges' badge half).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { PeopleTable } from './people-table';
import { FIELDS, USERS } from '../../test/people-data';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => {
  stubWide(true);
  serve('alice');
  // Now is in 2026: the "until" dates in 2027 show their year.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  push.mockReset();
  vi.unstubAllGlobals();
});

const row = (u: string) => document.querySelector(`tr[data-user="${CSS.escape(u)}"]`) as HTMLElement;
// The table renders once the session has loaded.
const rows = () => waitFor(() => expect(row('alice')).not.toBeNull());

describe('<PeopleTable>', () => {
  it('rows open the person; data-act and data-user hooks', async () => {
    const evil = { ...USERS[1]!, username: '<b>x', display_name: '<i>X</i>' };
    const { container } = renderPeople(<PeopleTable users={[...USERS, evil]} fields={FIELDS} admin me="alice" />);
    await rows();
    const name = await within(row('bob')).findByRole('link', { name: 'bob' });
    expect(name).toHaveAttribute('data-act', 'open-user');
    expect(name).toHaveAttribute('data-user', 'bob');
    await userEvent.click(within(row('bob')).getByText('Bob Rossi'));
    expect(push).toHaveBeenCalledWith('/people/?name=bob');
    // A name with markup is text, its hooks hold it verbatim.
    expect(row('<b>x')).not.toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText('<i>X</i>')).toBeInTheDocument();
    // you and admin are words
    expect(within(row('alice')).getByText('you')).toBeInTheDocument();
    expect(within(row('alice')).getByText('admin')).toBeInTheDocument();
    // a manager links to that person
    expect(within(row('bob')).getByRole('link', { name: 'alice' }).getAttribute('href')).toMatch(
      /^\/people\/?\?name=alice$/
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('marks are icon plus word, with a legend', async () => {
    renderPeople(<PeopleTable users={USERS} fields={FIELDS} admin me="alice" />);
    await rows();
    const bob = row('bob');
    await within(bob).findByText('users_nextcloud-family');
    const rule = bob.querySelector('[data-mark="rule"]') as HTMLElement;
    expect(rule).toHaveTextContent('users_nextcloud-family (through the rule)');
    expect(rule.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(rule.getAttribute('href')).toMatch(/^\/groups\/?\?name=users_nextcloud-family$/);
    // No mark relies on a title or colour: each non-plain mark carries its words.
    for (const m of document.querySelectorAll('[data-mark]')) {
      expect(m.getAttribute('title')).toBeNull();
      if (m.getAttribute('data-mark') !== 'plain') expect(m.querySelector('.sr-only')?.textContent).toMatch(/\(.+\)/);
    }
    expect(row('carol').querySelector('[data-mark="hand"]')).toHaveTextContent(
      '(added by hand: helps with the photos · until 31 Jan 2027)'
    );
    expect(row('erin').querySelector('[data-mark="ends"]')).toHaveTextContent('(until 6 Jan 2027)');
    // The Sign-in column in words.
    expect(within(row('gina')).getByText('pending: webauthn-register-passwordless')).toBeInTheDocument();
    expect(within(row('frank')).getByText('disabled in Keycloak')).toBeInTheDocument();
  });

  it('email badges', async () => {
    renderPeople(<PeopleTable users={USERS} fields={FIELDS} admin={false} me="bob" />);
    await rows();
    const v = await within(row('alice')).findByText('Verified');
    expect(v.closest('[data-email-state]')).toHaveAttribute('data-email-state', 'verified');
    const nv = within(row('bob')).getByText('Not verified');
    expect(nv.closest('[data-email-state]')).toHaveAttribute('data-email-state', 'unverified');
    expect(row('frank').querySelector('[data-email-state]')).toBeNull();
    expect(within(row('frank')).getByText('no email')).toBeInTheDocument();
    // No Sign-in column for a non-administrator.
    expect(screen.queryByRole('columnheader', { name: 'Sign-in' })).toBeNull();
  });

  it('no match names the query as text', async () => {
    renderPeople(<PeopleTable users={[]} fields={FIELDS} admin me="alice" q="<b>zoe" />);
    expect(await screen.findByText('Nobody matches “<b>zoe”.')).toBeInTheDocument();
  });
});
