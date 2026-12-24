/**
 * Plan 6 Task 10: <SignInHistory> (was access.js renderSignins() /
 * loadHistory()), the port of TestAccessSignInHistoryNode: a name outside
 * USER_RE is refused before any request, a valid one loads the person's
 * history as text, and Older passes the cursor back as it came.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { json, makeSession } from '../../../../packages/ui/test/session-fixture';
import { freezeDate, renderSSH, serveSSH } from '../ssh/test-helpers';
import { BAD_USERNAME, SignInHistory } from './signin-history';
import { EMPTY_PARAMS } from './slots';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  freezeDate();
  stubWide(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const entry = (over: Record<string, unknown>) => ({
  time: '2026-11-20T10:00:00Z',
  kind: 'sign_in',
  methods: [],
  score: null,
  app: '',
  ip: '',
  browser: '',
  by: '',
  reason: '',
  detail: '',
  ...over,
});

/** The old test's two pages: the newest with a cursor and an unreadable source, then the older one. */
const FIRST = {
  entries: [entry({ kind: 'sign_in', methods: ['security_key'], ip: '10.0.0.1', browser: 'Firefox <i>' })],
  next: 'c/1+2',
  unknown: ['keycloak'],
};
const OLDER = {
  entries: [
    entry({ time: '2026-11-01T10:00:00Z', kind: 'failed', methods: ['password'], reason: 'bad', ip: '10.0.0.9', browser: 'Safari' }),
    entry({ time: '2026-10-30T08:15:00Z', kind: 'help', by: 'admin', detail: 'setup link sent' }),
  ],
  next: '',
  unknown: [],
};

const HISTORY = '/api/directory/users/alice/signin/history';

function serve(routes = {}) {
  return serveSSH({
    'GET /api/session': () => json(makeSession({ people_url: 'https://people.example.org/' })),
    'GET /api/directory': () => json({ users: [{ username: 'alice' }, { username: 'bob' }] }),
    [`GET ${HISTORY}`]: (req: Request) => json(new URL(req.url).searchParams.get('before') ? OLDER : FIRST),
    ...routes,
  });
}

const histReads = (sent: { method: string; path: string; query: string }[]) =>
  sent.filter((s) => s.path.endsWith('/signin/history')).map((s) => s.path + s.query);

async function mount(user = '', go = vi.fn()) {
  const r = renderSSH(<SignInHistory params={{ ...EMPTY_PARAMS, user }} go={go} />);
  await screen.findByLabelText('Person');
  return { ...r, go };
}

const field = () => screen.getByLabelText('Person') as HTMLInputElement;

describe('<SignInHistory>', () => {
  it('refused before any request; valid name loads; Older passes the cursor', async () => {
    const sent = serve();
    const { go } = await mount();
    fireEvent.change(field(), { target: { value: 'Alice!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    const bad = await screen.findByRole('alert');
    expect(bad.textContent).toBe(BAD_USERNAME);
    expect(BAD_USERNAME).toBe('A username is 1 to 64 characters: a-z, 0-9, ".", "_" or "-".');
    expect(histReads(sent)).toEqual([]);
    expect(go).not.toHaveBeenCalled();
    expect(document.querySelector('[data-hist-out]')!.contains(bad)).toBe(true);
    cleanup();

    const sent2 = serve();
    const r = await mount('alice');
    await waitFor(() => expect(document.querySelectorAll('[data-hist-kind]').length).toBe(1));
    const out = document.querySelector<HTMLElement>('[data-hist-out]')!;
    expect(out.textContent).toContain('Sign-in history of alice, newest first.');
    expect(within(out).getByRole('link', { name: "Open alice's page" }).getAttribute('href')).toBe(
      'https://people.example.org/people/?name=alice'
    );
    expect(out.textContent).toContain(
      "Some of the history couldn't be read right now (sign-ins and failed sign-ins): what's shown may be incomplete."
    );
    expect(screen.getByText('Signed in · security key')).toBeTruthy();
    expect(screen.getByText('Firefox <i> · 10.0.0.1')).toBeTruthy();
    expect(r.container.querySelector('i')).toBeNull();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['When', 'What', 'From']);
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);

    fireEvent.click(document.querySelector('[data-hist-older]')!);
    await waitFor(() => expect(document.querySelectorAll('[data-hist-kind]').length).toBe(3));
    expect(Array.from(document.querySelectorAll('[data-hist-kind]')).map((n) => n.getAttribute('data-hist-kind'))).toEqual([
      'sign_in',
      'failed',
      'help',
    ]);
    const failed = document.querySelectorAll<HTMLElement>('[data-hist-kind]')[1]!;
    expect(within(failed).getByText('Sign-in failed · password: bad')).toBeTruthy();
    expect(within(failed).getByText('failed')).toBeTruthy();
    expect(Array.from(document.querySelectorAll('[data-hist-kind]')[2]!.querySelectorAll('td')).map((t) => t.textContent)).toEqual([
      '30 Oct, 08:15',
      'Help from admin · setup link sent',
      '—',
    ]);
    expect(document.querySelector('[data-hist-older]')).toBeNull();
    expect(histReads(sent2)).toEqual([`${HISTORY}?limit=20`, `${HISTORY}?limit=20&before=c%2F1%2B2`]);
  });

  it('Show replaces the URL\'s user', async () => {
    serve();
    const { go } = await mount();
    // The datalist lists the directory's people.
    await waitFor(() => expect(document.querySelectorAll('datalist option').length).toBe(2));
    expect(field().getAttribute('list')).toBe(document.querySelector('datalist')!.id);
    expect(screen.getByText('Pick from the list or type a username.')).toBeTruthy();
    fireEvent.change(field(), { target: { value: '  Bob ' } });
    // Enter submits the form.
    fireEvent.submit(field().form!);
    expect(go).toHaveBeenCalledWith({ section: 'signins', params: { user: 'bob' } });
    expect(field().value).toBe('bob');
  });

  it('empty states and Try again', async () => {
    serve();
    const pick = await mount();
    expect(screen.getByText('Pick a person')).toBeTruthy();
    expect(
      screen.getByText(
        "There's no server-wide feed: the history is per person. The Live page has the last hour's sign-ins for everyone."
      )
    ).toBeTruthy();
    expect(linkHref(screen.getByRole('link', { name: 'Open the Live page' }))).toBe('/live/');
    expect((await axe(pick.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    serve({ [`GET ${HISTORY}`]: () => json({ entries: [], next: '', unknown: [] }) });
    await mount('alice');
    expect(await screen.findByText('Nothing yet.')).toBeTruthy();
    expect(document.querySelector('[data-hist-older]')).toBeNull();
    expect(screen.queryByText(/couldn't be read right now/)).toBeNull();
    cleanup();

    let fail = true;
    serve({
      'GET /api/directory/users/bob/signin/history': () =>
        fail
          ? new Response('Bad Gateway', { status: 502, headers: { 'Content-Type': 'text/plain' } })
          : json({ entries: [entry({ kind: 'opened', app: 'Nextcloud' })], next: '', unknown: [] }),
    });
    const r = await mount('bob');
    const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(alert.textContent).toBe("Couldn't load bob's history: 502 Bad Gateway.Try again");
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Opened Nextcloud')).toBeTruthy();
  });
});
