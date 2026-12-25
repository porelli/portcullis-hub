// The browser's zone for this file: Auckland, far from the Hub's Rome (as
// confirm-page.test.tsx), so the final words' times can't pass by accident.
process.env.TZ = 'Pacific/Auckland';

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { ConfirmationView } from '@portcullis/api';
import { ConfirmPage } from './confirm-page';
import * as opener from '../freshauth/opener';
import { IMPERSONATING, makeSession, mockApi, json, renderWithSession } from '../../test/session-fixture';

// The real opener by default (the popup, its PKCE and its callback check);
// a test may put its own flow in (a proof that arrives after Decline).
let override: typeof opener.freshAuth | null = null;
vi.mock('../freshauth/opener', async (importOriginal) => {
  const real = await importOriginal<typeof import('../freshauth/opener')>();
  return {
    ...real,
    freshAuth: vi.fn((...a: Parameters<typeof real.freshAuth>) => (override ?? real.freshAuth)(...a)),
    cancelFreshAuth: vi.fn(() => real.cancelFreshAuth()),
  };
});

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/confirm/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const ID = '7Q2M-KDWX';
const PATH = `/api/me/confirmations/${ID}`;
const ZONE = { time_zone: 'Europe/Rome' };
const FA = {
  authorize_url: 'https://auth.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'portcullis-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};

function view(over: Partial<ConfirmationView> = {}): ConfirmationView {
  return {
    id: ID,
    state: 'pending',
    tool: 'portcullis__app_create',
    target: 'AI App',
    resource: 'https://hub.example.test/mcp',
    client: 'claude-desktop',
    consequences: [],
    arguments: '{"name":"AI App"}',
    typed: 'AI App',
    created: '2026-12-22T10:43:10Z',
    expires: '2026-12-22T10:53:10Z',
    fresh_auth: { ...FA },
    ...over,
  };
}

type FakePopup = { closed: boolean; close: ReturnType<typeof vi.fn>; location: { href: string } };
let popup: FakePopup;
let open: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  override = null;
  popup = {
    closed: false,
    close: vi.fn(() => {
      popup.closed = true;
    }),
    location: { href: '' },
  };
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
});

afterEach(() => {
  opener.cancelFreshAuth();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(opener.freshAuth).mockClear();
  vi.mocked(opener.cancelFreshAuth).mockClear();
  search = '';
});

type Body = Record<string, unknown>;

/** Serve the session, the confirmation and its decision POSTs (answer() per POST); returns the POST bodies. */
function serve(v: ConfirmationView, answer: (body: Body) => Response | Promise<Response>, session = makeSession(ZONE)) {
  search = `?id=${ID}`;
  const posts: Body[] = [];
  const fetchMock = mockApi({
    'GET /api/session': () => json(session),
    [`GET ${PATH}`]: () => json(v),
    [`POST ${PATH}`]: async (req) => {
      expect(req.headers.get('content-type')).toContain('application/json');
      const body = (await req.json()) as Body;
      posts.push(body);
      return answer(body);
    },
  });
  return { posts, fetchMock };
}

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const typed = () => el<HTMLInputElement>('cf-typed');
const approve = () => el<HTMLButtonElement>('cf-approve');
const decline = () => el<HTMLButtonElement>('cf-decline');
const status = () => el('cf-status');
const state = () => el('confirm').dataset.state;

async function mounted() {
  await waitFor(() => expect(typed()).not.toBeNull());
}

function type(text: string) {
  fireEvent.change(typed(), { target: { value: text } });
}

/**
 * The popup's authorize URL, once the opener sent it there (after the PKCE
 * digest). prev: the URL before this flow's click (the popup is shared by
 * the test's flows), so a second flow waits for its own URL, not the last.
 */
async function navigated(prev = ''): Promise<URLSearchParams> {
  await waitFor(() => {
    expect(popup.location.href).not.toBe('');
    expect(popup.location.href).not.toBe(prev);
  });
  return new URL(popup.location.href).searchParams;
}

/** The callback page's message, from the popup, on this origin. */
function post(data: unknown) {
  const ev = new MessageEvent('message', { data, origin: location.origin });
  Object.defineProperty(ev, 'source', { value: popup });
  act(() => {
    window.dispatchEvent(ev);
  });
}

const callback = (over: Record<string, unknown>) => ({
  type: 'portcullis-fresh-auth',
  code: 'the-code',
  state: '',
  error: '',
  kc_action_status: '',
  ...over,
});

/** Approve through the popup: the code comes back for this flow's state. */
async function approveWithProof() {
  const prev = popup.location.href;
  fireEvent.click(approve());
  const q = await navigated(prev);
  post(callback({ state: q.get('state') }));
  return q;
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function text(body: string, status: number, kind?: string): Response {
  const headers: Record<string, string> = { 'Content-Type': 'text/plain; charset=utf-8' };
  if (kind) headers['X-Portcullis-Error-Kind'] = kind;
  return new Response(body, { status, headers });
}

async function a11y(container: Element) {
  const results = await axe(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(results.violations).toEqual([]);
}

describe('DecideCard', () => {
  it('approve is off until the typed check matches', async () => {
    serve(view(), () => json({ state: 'approved' }));
    const { container } = renderWithSession(<ConfirmPage />);
    await mounted();

    const decide = el('cf-decide');
    for (const id of ['cf-typed', 'cf-approve', 'cf-decline', 'cf-status']) {
      expect(decide.contains(el(id))).toBe(true);
    }
    // The label names the phrase, and labels the field.
    expect(screen.getByLabelText('Type AI App to confirm, then approve by signing in again.')).toBe(typed());
    expect(typed().closest('label') ?? document.querySelector('label[for="cf-typed"]')).not.toBeNull();
    expect(document.querySelector('label strong')).toHaveTextContent('AI App');
    expect(typed()).toHaveAttribute('autocomplete', 'off');
    expect(typed()).toHaveAttribute('spellcheck', 'false');
    expect(approve()).toHaveTextContent('Approve and sign in again');
    expect(decline()).toHaveTextContent('Decline');
    expect(decline()).toBeEnabled();

    expect(approve()).toBeDisabled();
    for (const wrong of ['', 'ai app', 'AI', 'AI App!']) {
      type(wrong);
      expect(approve()).toBeDisabled();
    }
    type('  AI App ');
    expect(approve()).toBeEnabled();
    type('AI Ap');
    expect(approve()).toBeDisabled();
    // Enter in a field that doesn't match starts nothing.
    fireEvent.keyDown(typed(), { key: 'Enter' });
    expect(open).not.toHaveBeenCalled();
    type('AI App');
    expect(approve()).toBeEnabled();
    // Enter that ends an IME composition (it picks the candidate) starts nothing.
    fireEvent.keyDown(typed(), { key: 'Enter', isComposing: true });
    expect(open).not.toHaveBeenCalled();
    await a11y(container);
  });

  it('approve opens the popup inside the click and posts the proof with the typed text', async () => {
    const answer = deferred<Response>();
    const { posts } = serve(view({ fresh_auth: { ...FA, pc_method: 'totp' } }), () => answer.promise);
    const { container } = renderWithSession(<ConfirmPage />);
    await mounted();
    type(' AI App ');

    fireEvent.click(approve());
    // Opened inside the click, before the handler returned (no await before it).
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('', 'portcullis-fresh-auth', 'popup,width=520,height=720');
    expect(opener.freshAuth).toHaveBeenCalledWith(
      expect.objectContaining(FA),
      expect.objectContaining({ pcMethod: 'totp', refusal: '' })
    );
    // While it runs: the field and Approve are off, Decline cancels it; the TOTP waiting text.
    expect(typed()).toBeDisabled();
    expect(approve()).toBeDisabled();
    expect(decline()).toBeEnabled();
    expect(decline()).toHaveTextContent('Decline (cancels the sign-in)');
    expect(status()).toHaveTextContent(
      'Sign in again in the sign-in window: your password (or key), then a code from your authenticator app…'
    );
    await a11y(container);

    const q = await navigated();
    expect(q.get('pc_method')).toBe('totp');
    post(callback({ state: q.get('state') }));

    await waitFor(() => expect(posts).toHaveLength(1));
    expect(status()).toHaveTextContent('Recording your approval…');
    const body = posts[0]!;
    expect(Object.keys(body).sort()).toEqual(['code', 'code_verifier', 'decision', 'nonce', 'typed']);
    expect(body).toMatchObject({ decision: 'approve', typed: 'AI App', code: 'the-code', nonce: q.get('nonce') });
    expect(body.code_verifier).toMatch(/^[A-Za-z0-9_-]{86}$/);
    // Not approved until the Hub said so.
    expect(state()).toBe('pending');
    expect(el('cf-state-text')).toBeNull();

    answer.resolve(json({ state: 'approved' }));
    await waitFor(() => expect(state()).toBe('approved'));
    expect(el('cf-state-text')).toHaveTextContent(
      'Approved. Go back to your AI client and ask it to try again.This approval works once, for exactly these arguments, until 11:53.'
    );
    expect(typed()).toBeNull();
    expect(approve()).toBeNull();
    expect(decline()).toBeNull();
    expect(document.querySelectorAll('#cf-status')).toHaveLength(1);
    expect(el('cf-decide').contains(status())).toBe(true);
    expect(status().textContent).toBe('');
    await a11y(container);
  });

  it('the plain flow says the old waiting text; a blocked popup and a failed sign-in keep the form', async () => {
    const { posts } = serve(view(), () => json({ state: 'approved' }));
    renderWithSession(<ConfirmPage />);
    await mounted();
    type('AI App');

    fireEvent.click(approve());
    expect(status()).toHaveTextContent('Sign in again in the sign-in window to continue…');
    const q = await navigated();
    expect(q.has('pc_method')).toBe(false);
    post(callback({ state: q.get('state'), code: '', error: 'access_denied' }));
    await waitFor(() => expect(status()).toHaveTextContent("The sign-in didn't complete (access_denied): nothing changed."));
    expect(typed()).toBeEnabled();
    expect(approve()).toBeEnabled();
    expect(decline()).toHaveTextContent(/^Decline$/);

    // Pop-ups blocked.
    open.mockImplementation(() => null);
    fireEvent.click(approve());
    await waitFor(() =>
      expect(status()).toHaveTextContent('Allow pop-ups for this page: the fresh sign-in opens in a small window.')
    );
    expect(approve()).toBeEnabled();
    expect(posts).toHaveLength(0);
    expect(state()).toBe('pending');
  });

  it('decline during the flow cancels it and never posts the proof', async () => {
    // The real opener: Decline closes the popup and ends the flow.
    let r = serve(view(), () => json({ state: 'declined' }));
    let page = renderWithSession(<ConfirmPage />);
    await mounted();
    type('AI App');
    fireEvent.click(approve());
    const q = await navigated();
    fireEvent.click(decline());
    expect(opener.cancelFreshAuth).toHaveBeenCalled();
    expect(popup.close).toHaveBeenCalled();
    expect(status()).toHaveTextContent('Recording your decision…');
    // The code arriving now is no one's.
    post(callback({ state: q.get('state') }));
    await waitFor(() => expect(state()).toBe('declined'));
    expect(r.posts).toEqual([{ decision: 'decline' }]);
    expect(el('cf-state-text')).toHaveTextContent('Declined. Nothing was done.');
    await a11y(page.container);
    page.unmount();

    // A flow whose proof still arrives after Decline: it is dropped.
    const late = deferred<opener.FreshAuthResult>();
    override = () => late.promise;
    r = serve(view(), () => json({ state: 'declined' }));
    page = renderWithSession(<ConfirmPage />);
    await mounted();
    type('AI App');
    fireEvent.click(approve());
    expect(decline()).toHaveTextContent('Decline (cancels the sign-in)');
    fireEvent.click(decline());
    expect(opener.cancelFreshAuth).toHaveBeenCalled();
    await act(async () => {
      late.resolve({ kind: 'proof', proof: { code: 'late', code_verifier: 'v'.repeat(43), nonce: 'n' } });
      await late.promise;
    });
    await waitFor(() => expect(state()).toBe('declined'));
    expect(r.posts).toEqual([{ decision: 'decline' }]);

    // Decline without a flow: no popup at all.
    page.unmount();
    open.mockClear();
    r = serve(view(), () => json({ state: 'declined' }));
    renderWithSession(<ConfirmPage />);
    await mounted();
    fireEvent.click(decline());
    expect(decline()).toBeDisabled();
    await waitFor(() => expect(state()).toBe('declined'));
    expect(open).not.toHaveBeenCalled();
    expect(r.posts).toEqual([{ decision: 'decline' }]);
  });

  it('a 409 with a state lands on that state; other failures keep the form', async () => {
    const answers: (() => Response | Promise<Response>)[] = [
      // Approve: the typed check refused (text, with its kind).
      () => text('type AI App to confirm', 409, 'typed_mismatch'),
      // Approve: the fresh sign-in refused.
      () => text('a fresh sign-in is required', 403, 'fresh_auth_required'),
      // Decline: the network fails.
      () => Promise.reject(new TypeError('Failed to fetch')),
      // Decline: a proxy's HTML 502.
      () => new Response('<html><body>Bad gateway</body></html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
      // Decline: no longer pending (another tab, or the deadline).
      () => json({ state: 'expired' }, 409),
    ];
    const { posts } = serve(view(), () => answers.shift()!());
    const { container } = renderWithSession(<ConfirmPage />);
    await mounted();
    type('AI App');

    const kept = async (message: string) => {
      await waitFor(() => expect(status()).toHaveTextContent(message));
      expect(state()).toBe('pending');
      expect(el('cf-state-text')).toBeNull();
      expect(typed()).toBeEnabled();
      expect(typed()).toHaveValue('AI App');
      expect(approve()).toBeEnabled();
      expect(decline()).toBeEnabled();
      expect(decline()).toHaveTextContent(/^Decline$/);
      expect(status().dataset.tone).toBe('warn');
    };

    await approveWithProof();
    await kept('type AI App to confirm');
    await a11y(container);

    await approveWithProof();
    await kept('a fresh sign-in is required');

    fireEvent.click(decline());
    await kept('Failed to fetch');

    fireEvent.click(decline());
    await kept("The Hub isn't answering right now (HTTP 502). Try again in a moment.");
    expect(status()).not.toHaveTextContent('Bad gateway');

    fireEvent.click(decline());
    await waitFor(() => expect(state()).toBe('expired'));
    expect(el('cf-state-text')).toHaveTextContent(
      'This confirmation expired at 11:53. Nothing was done.Ask your AI client to try again: it gets a new link.'
    );
    expect(posts.map((b) => b.decision)).toEqual(['approve', 'approve', 'decline', 'decline', 'decline']);
    expect(typed()).toBeNull();
  });

  it('a long refusal text is capped at 300 characters', async () => {
    serve(view(), () => json({ error: 'x'.repeat(500) }, 400));
    renderWithSession(<ConfirmPage />);
    await mounted();
    fireEvent.click(decline());
    await waitFor(() => expect(status().textContent).toBe('x'.repeat(300)));
  });

  it('refusal shown before any click', async () => {
    const refusal =
      'This needs a stronger sign-in: you don’t have a method it accepts yet. Add a security key on your Sign-in page, then reload this page.';
    const { posts } = serve(view({ fresh_auth: { ...FA, refusal } }), () => json({ state: 'declined' }));
    const { container } = renderWithSession(<ConfirmPage />);
    await mounted();

    // At once, before any click: a warn note in the card, Approve off.
    const note = screen.getByText(refusal);
    expect(el('cf-decide').contains(note)).toBe(true);
    expect(note.closest('[data-tone="warn"]')).not.toBeNull();
    expect(approve()).toBeDisabled();
    type('AI App');
    expect(approve()).toBeDisabled();
    fireEvent.click(approve());
    fireEvent.keyDown(typed(), { key: 'Enter' });
    expect(open).not.toHaveBeenCalled();
    expect(opener.freshAuth).not.toHaveBeenCalled();
    await a11y(container);

    // Decline still works.
    expect(decline()).toBeEnabled();
    fireEvent.click(decline());
    await waitFor(() => expect(state()).toBe('declined'));
    expect(posts).toEqual([{ decision: 'decline' }]);
  });

  it('impersonating disables both buttons with the reason', async () => {
    const { fetchMock } = serve(view(), () => json({ state: 'approved' }), makeSession({
      ...ZONE,
      listener: 'people',
      user: 'bob',
      impersonation: IMPERSONATING,
    }));
    const { container } = renderWithSession(<ConfirmPage />);
    await mounted();

    const reason =
      'You’re signed in as bob. Confirmations can’t be approved or declined while you’re signed in as someone else: Stop first.';
    const note = screen.getByText(reason);
    expect(el('cf-decide').contains(note)).toBe(true);
    expect(typed()).toBeDisabled();
    expect(approve()).toBeDisabled();
    expect(decline()).toBeDisabled();
    // The buttons point at the reason.
    for (const b of [approve(), decline()]) {
      expect(b.getAttribute('aria-describedby')?.split(' ')).toContain(note.id);
    }

    type('AI App');
    fireEvent.click(approve());
    fireEvent.click(decline());
    fireEvent.keyDown(typed(), { key: 'Enter' });
    await new Promise((r) => setTimeout(r, 20));
    expect(open).not.toHaveBeenCalled();
    expect(opener.freshAuth).not.toHaveBeenCalled();
    const methods = fetchMock.mock.calls.map(([r]) => (r as Request).method);
    expect(methods).not.toContain('POST');
    expect(state()).toBe('pending');
    await a11y(container);
  });

  it('typed phrase with an escape', async () => {
    // The Hub's VisibleText: the hidden ZWJ is written as its six-character escape.
    const phrase = 'graf\\u200Dana';
    expect(phrase).toHaveLength(13);
    serve(view({ typed: phrase }), () => json({ state: 'approved' }));
    renderWithSession(<ConfirmPage />);
    await mounted();

    // The label shows the escape as text: no raw U+200D anywhere.
    expect(document.querySelector('label strong')).toHaveTextContent(phrase);
    expect(document.body.textContent).not.toContain('\u200D');

    type('grafana');
    expect(approve()).toBeDisabled();
    type('graf\u200Dana');
    expect(approve()).toBeDisabled();
    type(phrase);
    expect(approve()).toBeEnabled();
  });
});
