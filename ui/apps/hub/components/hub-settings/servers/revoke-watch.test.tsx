/**
 * Plan 7f Task 7: a revoke whose answer was lost (Review Focus 2; was
 * web/servers.js runListAction's catch and revokeOutcome): no HTTP status
 * (a broken connection) or any 5xx closes the dialog and starts
 * <RevokeWatch> above the card in #servers-root: the drawn warn note,
 * then the outcome's text in its tone (role="status"). It only GETs
 * /api/servers, never sends the revoke again, and ends on unmount. A 4xx
 * is a refusal: in the dialog, with the typed id kept, and no watch.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { ServerView } from '@portcullis/api';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { fakePopup } from '../../ssh/test-helpers';
import { SectionStatusProvider } from '../section-status';
import { ServersSection } from '../sections/servers';
import { mockServers, page, renderServers, serveServers, writes, type Sent } from './test-helpers';
import { RevokeWatch, lostText } from './revoke-watch';

beforeEach(() => stubWide(true));
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const LOST = 'The answer to the revoke of Attic Pi was lost (the Hub restarted?): checking its outcome every 3 s… up to 30 min';
const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
/** The watch's note, once the session has rendered. */
const noteIn = (c: Element) =>
  waitFor(() => {
    const n = c.querySelector<HTMLElement>('[data-srv-lost]');
    if (!n) throw new Error('no note yet');
    return n;
  });
const reads = (sent: Sent[]) => sent.filter((s) => s.method === 'GET' && s.path === '/api/servers').length;

/** Attic Pi with o, the rest of the mockup's list as drawn. */
const withAttic = (o: Partial<ServerView> | null) =>
  page(mockServers().flatMap((s) => (s.id !== 'attic-pi' ? [s] : o === null ? [] : [{ ...s, ...o }])));

function deferred() {
  let release!: () => void;
  const p = new Promise<void>((r) => (release = r));
  return { p, release };
}

function openSection() {
  window.history.replaceState(null, '', '/settings/?section=servers');
  return renderServers(
    <SectionStatusProvider>
      <main>
        <ServersSection query={new URLSearchParams('section=servers')} />
      </main>
    </SectionStatusProvider>
  );
}

/** The ⋯ menu's Revoke… on attic-pi, the id typed, the approve clicked and the sign-in answered. */
async function revokeAttic(answer: (c?: string) => Promise<void>, open: { mock: { calls: unknown[] } }) {
  await userEvent.click(await screen.findByRole('button', { name: 'More actions for attic-pi' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Revoke… (lost or stolen)' }));
  const dialog = await screen.findByRole('dialog', { name: 'Revoke Attic Pi (attic-pi)?' });
  await userEvent.type(within(dialog).getByLabelText('Type attic-pi to confirm'), 'attic-pi');
  const before = open.mock.calls.length;
  fireEvent.click(dialog.querySelector('[data-srv-go]')!);
  expect(open.mock.calls.length).toBe(before + 1);
  await answer('proof');
  return dialog;
}

describe('<RevokeWatch>', () => {
  it('a 502 or a broken connection starts the watch; outcomes shown; only GETs', async () => {
    // A 502: the dialog closes and the drawn note shows above the card, in #servers-root.
    const { open, answer } = fakePopup();
    let revoked = false;
    const gate = deferred();
    const sent = serveServers(
      {
        'POST /api/servers/attic-pi/revoke': () => {
          revoked = true;
          return new Response('Bad Gateway\n', { status: 502, headers: { 'Content-Type': 'text/plain' } });
        },
        // After the revoke, the Hub answers once the test lets it: revoked and confirmed.
        'GET /api/servers': async () => {
          if (!revoked) return json(page(mockServers()));
          await gate.p;
          return json(withAttic({ state: 'revoked', revoke_confirmed: true, problem: null }));
        },
      },
      { fresh: true }
    );
    const { container } = openSection();
    await screen.findByText('Attic Pi');
    await revokeAttic(answer, open);
    await waitFor(() => expect(q('[data-srv-confirm]')).toBeNull());
    const note = await waitFor(() => {
      const n = container.querySelector<HTMLElement>('#servers-root > [data-srv-lost]');
      if (!n) throw new Error('no note yet');
      return n;
    });
    expect(note.getAttribute('data-srv-lost')).toBe('attic-pi');
    expect(note.textContent).toBe(LOST);
    expect(note.getAttribute('role')).toBe('status');
    expect(note.className).toContain('text-warn-text');
    // Above the card.
    expect(note.nextElementSibling?.matches('section#servers')).toBe(true);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    gate.release();
    await waitFor(() => expect(note.textContent).toBe('Revoked.'));
    expect(note.className).toContain('text-success-text');
    expect(note.getAttribute('role')).toBe('status');
    // The revoke went out once; everything after it is a GET.
    expect(writes(sent).map((s) => [s.method, s.path])).toEqual([['POST', '/api/servers/attic-pi/revoke']]);
    cleanup();

    // A broken connection (no status): the same watch; then gone from the list.
    const p2 = fakePopup();
    let revoked2 = false;
    const sent2 = serveServers(
      {
        'POST /api/servers/attic-pi/revoke': () => {
          revoked2 = true;
          throw new TypeError('Failed to fetch');
        },
        'GET /api/servers': () => json(revoked2 ? withAttic(null) : page(mockServers())),
      },
      { fresh: true }
    );
    const s2 = openSection();
    await screen.findByText('Attic Pi');
    await revokeAttic(p2.answer, p2.open);
    await waitFor(() =>
      expect(s2.container.querySelector('[data-srv-lost="attic-pi"]')?.textContent).toBe('Revoked: Attic Pi is no longer listed.')
    );
    expect(q('[data-srv-confirm]')).toBeNull();
    expect(writes(sent2)).toHaveLength(1);
    cleanup();

    // A 4xx is a refusal: in the dialog, the typed id kept, no watch.
    const p3 = fakePopup();
    const sent3 = serveServers(
      { 'POST /api/servers/attic-pi/revoke': () => json({ error: 'a fresh sign-in is required' }, 403) },
      { fresh: true }
    );
    const s3 = openSection();
    await screen.findByText('Attic Pi');
    const dialog = await revokeAttic(p3.answer, p3.open);
    expect((await within(dialog).findByRole('alert')).textContent).toContain('a fresh sign-in is required');
    expect(within(dialog).getByLabelText<HTMLInputElement>('Type attic-pi to confirm').value).toBe('attic-pi');
    expect(s3.container.querySelector('[data-srv-lost]')).toBeNull();
    expect(writes(sent3)).toHaveLength(1);
  });

  it('the outcomes in their tones, polled every 3 s, only GETs, ended on unmount', async () => {
    // Not answering, then removing, then parked: warn, with the Hub's line shown as given.
    const first = deferred();
    const answers: Array<() => Response | Promise<Response>> = [
      async () => {
        await first.p;
        throw new TypeError('Failed to fetch');
      },
      () => json(withAttic({ state: 'removing' })),
      () =>
        json(
          withAttic({
            state: 'revoked',
            revoke_confirmed: true,
            problem: { code: 'revoke_parked', since: '2026-12-22T11:03:00Z' },
            error: 'revoked; waiting for quorum to remove its etcd member <b>',
          })
        ),
    ];
    let i = 0;
    const sent = serveServers({ 'GET /api/servers': () => answers[Math.min(i++, answers.length - 1)]!() });
    const slept: number[] = [];
    const sleep = async (ms: number) => void slept.push(ms);
    const onEnd = vi.fn();
    const { container } = renderServers(<RevokeWatch id="attic-pi" name="Attic Pi" listed sleep={sleep} onEnd={onEnd} />);
    const note = await noteIn(container);
    expect(note.textContent).toBe(lostText('Attic Pi'));
    first.release();
    await waitFor(() => expect(note.textContent).toBe('Revoked (parked): revoked; waiting for quorum to remove its etcd member <b>'));
    expect(note.querySelector('b')).toBeNull();
    expect(note.className).toContain('text-warn-text');
    expect(slept).toEqual([3000, 3000]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd.mock.calls[0]![0]).toMatchObject({ state: 'parked', tone: 'warn' });
    expect(reads(sent)).toBe(3);
    expect(writes(sent)).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Listed as ready for 2 min: the revoke wasn't recorded (danger).
    let t = 0;
    const sent2 = serveServers({ 'GET /api/servers': () => json(withAttic({ state: 'ready' })) });
    const r2 = renderServers(<RevokeWatch id="attic-pi" name="Attic Pi" listed now={() => t} sleep={async (ms) => void (t += ms)} />);
    const note2 = await noteIn(r2.container);
    await waitFor(() =>
      expect(note2.textContent).toBe(
        "The Hub lists Attic Pi as ready: its revoke wasn't recorded. Revoke it again (a finished revoke answers at once)."
      )
    );
    expect(note2.className).toContain('text-danger-text');
    expect(reads(sent2)).toBe(41);
    expect(writes(sent2)).toEqual([]);
    cleanup();

    // Unmounted while it waits: no more reads.
    const gate = deferred();
    const sent3 = serveServers({ 'GET /api/servers': () => json(withAttic({ state: 'removing' })) });
    const r3 = renderServers(<RevokeWatch id="attic-pi" name="Attic Pi" listed sleep={() => gate.p} />);
    await waitFor(() => expect(reads(sent3)).toBe(1));
    r3.unmount();
    gate.release();
    await new Promise((r) => setTimeout(r, 20));
    expect(reads(sent3)).toBe(1);
    expect(writes(sent3)).toEqual([]);
  });
});
