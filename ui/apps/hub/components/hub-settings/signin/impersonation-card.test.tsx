// Hub time, never the browser's: the browser is put far from the Hub.
process.env.TZ = 'Pacific/Auckland';

/**
 * Plan 7a Task 6: "Signing in as someone else" (the old impersonationHtml,
 * toggleImpersonation, stopImpersonation): the switch (on at once, off
 * after a confirm naming the running ones), the running rows in the Hub's
 * time zone with the minutes left counting down, Stop… (a 404 counts as
 * done), nobody running, and the card's own load error.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { ImpersonationView, ImpersonationsView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { ImpersonationCard } from './impersonation-card';
import { useNow } from '../../../lib/time/hub-time';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { countsInvalidated, refusal, seedCounts, type Call } from '../../../test/signin-cards';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// 13:02Z–13:32Z is 14:02–14:32 in Rome (CET) and 02:02–02:32 in Auckland.
const ALICE: ImpersonationView = {
  id: 'imp-1',
  admin: 'root',
  person: 'alice',
  reason: 'checking her quota',
  started: '2026-12-24T13:02:00Z',
  until: '2026-12-24T13:32:00Z',
  ended: null,
  how: '',
};
const BOB: ImpersonationView = {
  ...ALICE,
  id: 'imp-2',
  admin: 'carol',
  person: 'bob',
  reason: 'a <b>broken</b> calendar',
  started: '2026-12-24T13:00:00Z',
  until: '2026-12-24T13:20:00Z',
};
// 26 minutes before ALICE ends.
const NOW = new Date('2026-12-24T13:06:00Z');

const view = (over: Partial<ImpersonationsView> = {}): ImpersonationsView => ({
  allowed: true,
  max_minutes: 30,
  running: [ALICE],
  recent: [],
  ...over,
});

/** The card under one minute ticker, as the section passes its own. */
function Ticking() {
  const now = useNow(60_000);
  return <ImpersonationCard now={now} />;
}

function mount(reads: Route[], routes: Record<string, Route> = {}) {
  stubWide(true);
  const calls: Call[] = [];
  let n = 0;
  const all: Record<string, Route> = {
    'GET /api/session': () => json(makeSession({ time_zone: 'Europe/Rome' })),
    'GET /api/impersonations': (req) => reads[Math.min(n++, reads.length - 1)]!(req),
    'GET /api/nav-counts': () => json({}),
    ...routes,
  };
  const logged: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    logged[k] = async (req) => {
      const text = req.method === 'GET' ? '' : await req.clone().text();
      calls.push({ method: req.method, path: new URL(req.url).pathname, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(logged);
  const out = renderWithSession(
    <ConfirmProvider>
      <Ticking />
      <Toaster />
    </ConfirmProvider>
  );
  seedCounts(out.client);
  return { ...out, calls, reads: () => n };
}

const writes = (calls: Call[]) => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);
const sw = () => screen.getByRole('switch', { name: 'Let administrators sign in as another person' });
const rowOf = (id: string) => document.querySelector(`[data-signin-imp-row="${id}"]`) as HTMLElement;
const dialog = () => screen.findByRole('dialog');

describe('<ImpersonationCard>', () => {
  it('running rows in Hub time with Stop', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    const { container } = mount([() => json(view({ running: [ALICE, BOB] }))]);
    const card = await screen.findByRole('region', { name: 'Signing in as someone else' });
    expect(card.id).toBe('impersonation');
    expect(card.hasAttribute('data-signin-imp')).toBe(true);
    await waitFor(() => expect(rowOf('imp-1')).not.toBeNull());
    expect(card.textContent).toContain(
      'For at most 30 minutes, after a typed reason and a fresh YubiKey touch; never as an administrator. The person is told at their next sign-in. Off: nobody can start one, and every running one ends.'
    );
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(sw().getAttribute('data-signin-action')).toBe('impersonation');
    expect(within(card).getByText('Running now')).toBeTruthy();

    const row = rowOf('imp-1');
    expect(row.querySelector('svg.lucide-eye')).not.toBeNull();
    expect(within(row).getByText('root is signed in as alice')).toBeTruthy();
    expect(within(row).getByText('26 min left')).toBeTruthy();
    // The Hub's zone (Rome), not the browser's (Auckland: 02:02) nor UTC (13:02).
    // The browser's zone really is Auckland here (so 14:02 can't be it by chance).
    expect(new Date(ALICE.started).getHours()).toBe(2);
    expect(within(row).getByText('since 14:02 · reason “checking her quota” · until 14:32 (the Hub\'s time zone)')).toBeTruthy();
    expect(row.textContent).not.toContain('UTC');
    const stop = row.querySelector('[data-signin-action="imp-stop"]') as HTMLElement;
    expect(stop.textContent).toBe('Stop…');
    expect(stop.getAttribute('data-user')).toBe('alice');
    expect(stop.getAttribute('data-admin')).toBe('root');

    // A reason is text, never markup.
    const bob = rowOf('imp-2');
    expect(bob.querySelector('b')).toBeNull();
    expect(bob.textContent).toContain('reason “a <b>broken</b> calendar”');
    expect(within(bob).getByText('14 min left')).toBeTruthy();
    expect(document.querySelector('[data-signin-imp-none]')).toBeNull();

    // The minutes left count down once a minute.
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(within(rowOf('imp-1')).getByText('25 min left')).toBeTruthy();
    expect(within(rowOf('imp-2')).getByText('13 min left')).toBeTruthy();

    vi.useRealTimers();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('the visible words name the switch; clicking them switches it on at once', async () => {
    const off = view({ allowed: false, running: [] });
    const { calls, client } = mount([() => json(off)], {
      'PUT /api/signin/impersonation': () => json(view({ allowed: true, running: [] })),
    });
    await waitFor(() => expect(sw().getAttribute('aria-checked')).toBe('false'));
    const label = screen.getByText('Let administrators sign in as another person');
    expect(label.tagName).toBe('LABEL');
    expect(label.getAttribute('for')).toBe(sw().id);
    fireEvent.click(label);
    await waitFor(() => expect(sw().getAttribute('aria-checked')).toBe('true'));
    // On never asks.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ allowed: true });
    expect(writes(calls)).toEqual(['PUT /api/signin/impersonation']);
    expect(await screen.findByText('Signing in as someone else is switched on.')).toBeTruthy();
    expect(countsInvalidated(client)).toBe(true);
  });

  it('switching off names the running ones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    const { calls, client } = mount([() => json(view())], {
      'PUT /api/signin/impersonation': () => json(view({ allowed: false, running: [] })),
    });
    await waitFor(() => expect(rowOf('imp-1')).not.toBeNull());

    // Cancel: it stays on and nothing is sent.
    fireEvent.click(sw());
    let dlg = await dialog();
    expect(within(dlg).getByRole('heading', { name: 'Stop letting administrators sign in as others?' })).toBeTruthy();
    expect(dlg.textContent).toContain('Nobody can start one any more, and the one running now ends:');
    expect([...dlg.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['root as alice, 26 min left, “checking her quota”']);
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dlg).getByRole('button', { name: 'Switch off and end it' })).toBeTruthy();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(writes(calls)).toEqual([]);

    // Approved: PUT {allowed:false}, the answer shown.
    fireEvent.click(sw());
    dlg = await dialog();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Switch off and end it' }));
    await waitFor(() => expect(sw().getAttribute('aria-checked')).toBe('false'));
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ allowed: false });
    expect(document.querySelector('[data-signin-imp-row]')).toBeNull();
    expect(document.querySelector('[data-signin-imp-none]')).not.toBeNull();
    expect(countsInvalidated(client)).toBe(true);
  });

  it('switching off with none running, or with two; a refusal goes back to what the Hub holds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    let put = 0;
    const { calls, client } = mount([() => json(view({ running: [ALICE, BOB] })), () => json(view({ running: [] }))], {
      'PUT /api/signin/impersonation': () => (put++ === 0 ? refusal(500, 'keycloak is not answering') : json(view({ allowed: false, running: [] }))),
    });
    await waitFor(() => expect(rowOf('imp-2')).not.toBeNull());
    fireEvent.click(sw());
    let dlg = await dialog();
    expect(dlg.textContent).toContain('Nobody can start one any more, and the 2 running now end:');
    expect([...dlg.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'root as alice, 26 min left, “checking her quota”',
      'carol as bob, 14 min left, “a <b>broken</b> calendar”',
    ]);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Switch off and end them' }));
    const err = await waitFor(() => {
      const el = document.querySelector('[data-signin-err="impersonation"]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(err.getAttribute('role')).toBe('alert');
    expect(err.textContent).toBe('keycloak is not answering');
    // Read again: the switch shows the Hub's value (still on).
    await waitFor(() => expect(document.querySelector('[data-signin-imp-none]')).not.toBeNull());
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(countsInvalidated(client)).toBe(true);

    // None running: the shorter words.
    fireEvent.click(sw());
    dlg = await dialog();
    expect(dlg.querySelector('li')).toBeNull();
    expect(dlg.textContent).toContain('Nobody can start one any more.');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Switch off' }));
    await waitFor(() => expect(sw().getAttribute('aria-checked')).toBe('false'));
    expect(document.querySelector('[data-signin-err="impersonation"]')).toBeNull();
    expect(writes(calls)).toEqual(['PUT /api/signin/impersonation', 'PUT /api/signin/impersonation']);
  });

  it('Stop asks, a 404 counts as done', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    let stops = 0;
    const { calls, client, reads } = mount(
      [() => json(view({ running: [ALICE, BOB] })), () => json(view({ running: [BOB] })), () => json(view({ running: [BOB] })), () => json(view({ running: [] }))],
      {
        'POST /api/directory/users/alice/impersonation/stop': () => new Response(null, { status: 204 }),
        'POST /api/directory/users/bob/impersonation/stop': () =>
          stops++ === 0 ? refusal(403, 'only administrators can stop it') : refusal(404, 'no impersonation running'),
      }
    );
    await waitFor(() => expect(rowOf('imp-1')).not.toBeNull());
    const stopOf = (id: string) => rowOf(id).querySelector('[data-signin-action="imp-stop"]') as HTMLElement;

    // Cancel sends nothing.
    fireEvent.click(stopOf('imp-1'));
    let dlg = await dialog();
    expect(within(dlg).getByRole('heading', { name: 'Stop root signing in as alice?' })).toBeTruthy();
    expect(dlg.textContent).toContain(
      'Their session as alice ends now; root is signed back in as themselves. alice is told at their next sign-in, as for every impersonation.'
    );
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(calls)).toEqual([]);

    // Stop: the POST {}, then the list read again.
    fireEvent.click(stopOf('imp-1'));
    dlg = await dialog();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(rowOf('imp-1')).toBeNull());
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({});
    expect(reads()).toBe(2);
    expect(countsInvalidated(client)).toBe(true);

    // Another refusal shows in the card.
    fireEvent.click(stopOf('imp-2'));
    dlg = await dialog();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Stop' }));
    const err = await waitFor(() => {
      const el = document.querySelector('[data-signin-err="impersonation"]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(err.textContent).toBe('only administrators can stop it');
    expect(err.getAttribute('role')).toBe('alert');

    // A 404 (it already ended) counts as done: no error, read again.
    await waitFor(() => expect(rowOf('imp-2')).not.toBeNull());
    fireEvent.click(stopOf('imp-2'));
    dlg = await dialog();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(document.querySelector('[data-signin-imp-none]')).not.toBeNull());
    expect(document.querySelector('[data-signin-err="impersonation"]')).toBeNull();
    expect(writes(calls)).toEqual([
      'POST /api/directory/users/alice/impersonation/stop',
      'POST /api/directory/users/bob/impersonation/stop',
      'POST /api/directory/users/bob/impersonation/stop',
    ]);
  });

  it('every Stop is off while one runs', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    mount([() => json(view({ running: [ALICE, BOB] })), () => json(view({ running: [BOB] }))], {
      'POST /api/directory/users/alice/impersonation/stop': async () => {
        await held;
        return new Response(null, { status: 204 });
      },
    });
    await waitFor(() => expect(rowOf('imp-1')).not.toBeNull());
    const stopOf = (id: string) => rowOf(id).querySelector('[data-signin-action="imp-stop"]') as HTMLButtonElement;
    fireEvent.click(stopOf('imp-1'));
    const dlg = await dialog();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(stopOf('imp-1')).toBeDisabled());
    expect(stopOf('imp-2')).toBeDisabled();
    release();
    await waitFor(() => expect(rowOf('imp-1')).toBeNull());
    expect(stopOf('imp-2')).not.toBeDisabled();
  });

  it('nobody running, and a load error in place', async () => {
    let fail = true;
    const { container } = mount([() => (fail ? json({ error: 'bad gateway' }, 502) : json(view({ running: [] })))]);
    const card = await screen.findByRole('region', { name: 'Signing in as someone else' });
    const alert = await within(card).findByRole('alert');
    expect(alert.textContent).toBe("Couldn't load it: 502 bad gateway. The switch stays as it was.Try again");
    expect(within(card).queryByRole('switch')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    const none = await waitFor(() => {
      const el = document.querySelector('[data-signin-imp-none]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(none.textContent).toBe(
      "Nobody is signed in as someone else right now. Start one from a person's page on people.example.test."
    );
    expect(within(card).queryByRole('alert')).toBeNull();
    expect(within(card).queryByText('Running now')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
