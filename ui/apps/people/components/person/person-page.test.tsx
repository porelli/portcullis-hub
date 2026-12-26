/**
 * Plan 9b Task 4: the person page's frame (web/directory.js
 * personPageHtml): crumb, header, jump links, not found, a name change,
 * the handed-over setup link.
 */
import { describe, it, expect, vi, afterEach, beforeAll, afterAll, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { resolveLegacyHash } from '../../../../packages/routes/legacy';
import { QueryClientProvider } from '@tanstack/react-query';
import { SessionProvider, putShownOnce } from '@portcullis/ui';
import {
  json,
  mockApi,
  newQueryClient,
  renderWithSession,
  type Route,
} from '../../../../packages/ui/test/session-fixture';
import { PersonPage } from './person-page';
import { ALICE, ALL, BOB, CAROL, NONE, SESSIONS, directory, findEl } from '../../test/person-fixtures';

vi.mock('next/navigation', () => ({
  usePathname: () => '/people/',
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The person page's reads; the routes not listed answer 404. */
function serve(session: keyof typeof SESSIONS, dir: unknown, extra: Record<string, Route> = {}) {
  const fetchMock = mockApi({
    'GET /api/session': () => json(SESSIONS[session]),
    'GET /api/directory': () => json(dir),
    ...extra,
  });
  return () => fetchMock.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`);
}

describe('<PersonPage>', () => {
  it('not found; name change never shows the old person; the old hash lands', async () => {
    // The old #people/<name> lands on this page.
    expect(resolveLegacyHash('people/bob', 'people')).toEqual({ app: 'people', path: '/people/?name=bob' });

    const calls = serve('alice', directory('alice', [BOB(ALL), ALICE(NONE, true)]));
    const qc = newQueryClient();
    const r = renderWithSession(<PersonPage name="nobody" action={null} />, qc);
    const p = await screen.findByText(/No such person:/);
    expect(p).toHaveTextContent('No such person: nobody.');
    const back = screen.getByRole('link', { name: 'Back to People' });
    expect(back).toHaveAttribute('data-act', 'people-list');
    // The People list is the root (/people/ without a name is the invite entry).
    expect(back).toHaveAttribute('href', '/');
    // No read beyond the session and the directory.
    expect(new Set(calls())).toEqual(new Set(['GET /api/session', 'GET /api/directory']));
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);

    // bob, then carol: carol's page never shows bob.
    const wrap = (name: string) => (
      <QueryClientProvider client={qc}>
        <SessionProvider>
          <PersonPage name={name} action={null} />
        </SessionProvider>
      </QueryClientProvider>
    );
    r.rerender(wrap('bob'));
    await screen.findByRole('heading', { level: 1, name: /Bob Rossi/ });
    expect(r.container.querySelector('[data-person="bob"]')).not.toBeNull();
    r.rerender(wrap('carol'));
    expect(await screen.findByText(/No such person:/)).toHaveTextContent('No such person: carol.');
    expect(screen.queryByText('Bob Rossi')).toBeNull();
    expect(r.container.querySelector('[data-person]')).toBeNull();
    // A case-different name finds the person.
    r.rerender(wrap('BOB'));
    await screen.findByRole('heading', { level: 1, name: /Bob Rossi/ });
  });

  it('header, crumb and jump links by viewer', async () => {
    serve('alice', directory('alice', [BOB(ALL)]));
    let r = renderWithSession(<PersonPage name="bob" action={null} />);
    await screen.findByRole('heading', { level: 1, name: /Bob Rossi/ });
    const crumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(crumb).toHaveTextContent('People › bob');
    expect(crumb.querySelector('a[data-act="people-list"]')).toHaveAttribute('href', '/');
    expect(screen.getByText(/since/).parentElement!.textContent).toBe('bob· since 2 Mar· account created by you');
    expect(r.container.querySelector('[data-act="edit-details"]')).not.toBeNull();
    const jump = screen.getByRole('navigation', { name: 'On this page' });
    expect([...jump.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Details',
      'Groups and apps',
      'Sign-in',
      'Mail',
      'VPN and SSH',
      'History',
    ]);
    for (const a of jump.querySelectorAll('a')) expect(a.getAttribute('href')).toMatch(/^#pp-/);
    // The details: a person field links to that person only when listed.
    const dl = r.container.querySelector('#pp-details')!;
    expect(dl).toHaveTextContent('ManageraliceCityMilanTeamfamily');
    expect(dl.querySelector('a')).toBeNull(); // alice isn't in this directory
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // bob on alice: no Edit; details and groups only.
    serve('bob', directory('bob', [ALICE(), BOB(NONE, true)]));
    r = renderWithSession(<PersonPage name="alice" action={null} />);
    await screen.findByRole('heading', { level: 1, name: /Alice Martin/ });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Alice Martinadministrator');
    expect(r.container.querySelector('[data-act="edit-details"]')).toBeNull();
    expect(
      [...screen.getByRole('navigation', { name: 'On this page' }).querySelectorAll('a')].map((a) => a.textContent)
    ).toEqual(['Details', 'Groups']);
    expect(r.container.querySelector('.locked9')).toBeNull();
    cleanup();

    // bob on himself: you, the lock line, and the Sign-in link card.
    serve('bob', directory('bob', [BOB(NONE, true)]));
    r = renderWithSession(<PersonPage name="bob" action={null} />);
    await screen.findByRole('heading', { level: 1, name: /Bob Rossi/ });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Bob Rossiyou');
    expect(r.container.querySelector('.locked9')).toHaveTextContent(
      'Your details are changed by an admin or a delegate with Edit details.'
    );
    expect(screen.getByRole('link', { name: 'Open Sign-in' })).toHaveAttribute('href', '/signin/');
    expect(r.container.querySelector('[data-act="email-verify-send"]')).not.toBeNull();
    cleanup();

    // dana on alice: the reason in words, no write.
    serve('dana', directory('dana', [ALICE()]));
    r = renderWithSession(<PersonPage name="alice" action={null} />);
    await screen.findByRole('heading', { level: 1, name: /Alice Martin/ });
    expect(r.container.querySelector('.locked9')).toHaveTextContent(
      'Only an admin can change alice: delegates never act on administrators or members of a permission group.'
    );
    expect(r.container.querySelectorAll('button:not([disabled])')).toHaveLength(0);

    // dana on carol: Edit (a forged can draws it; the server still decides).
    cleanup();
    serve('dana', directory('dana', [CAROL({ ...NONE, edit: true })]));
    r = renderWithSession(<PersonPage name="carol" action={null} />);
    await findEl(r.container, '[data-act="edit-details"]');
    expect(screen.getByText(/account created by/)).toHaveTextContent('· account created by you');
  });

  it('a box from 9a’s create is shown once with its notes', async () => {
    serve('alice', directory('alice', [BOB(ALL)]));
    putShownOnce('bob', {
      title: 'Setup link for bob',
      value: 'https://auth.example.org/setup?token=SECRET-1',
      meta: 'Valid for 7 days.',
      notes: ['Saved, not applied yet: bob joins the groups once the directory syncs.'],
    });
    const qc = newQueryClient();
    let r = renderWithSession(<PersonPage name="bob" action={null} />, qc);
    const v = await findEl<HTMLInputElement>(document.body, '#pd-secret-value');
    expect(v.value).toBe('https://auth.example.org/setup?token=SECRET-1');
    expect(screen.getByRole('note')).toHaveTextContent('Saved, not applied yet');
    cleanup();
    await act(async () => {
      await new Promise((res) => setTimeout(res, 5));
    });
    // A second mount (Back, a reload) shows nothing.
    r = renderWithSession(<PersonPage name="bob" action={null} />, qc);
    await screen.findByRole('heading', { level: 1, name: /Bob Rossi/ });
    expect(document.querySelector('#pd-secret-value')).toBeNull();
    expect(r.container.innerHTML).not.toContain('SECRET-1');
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
    await waitFor(() => expect(r.container.querySelector('[data-person="bob"]')).not.toBeNull());
  });
});
