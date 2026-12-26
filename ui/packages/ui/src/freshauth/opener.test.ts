import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  freshAuth as realFreshAuth,
  cancelFreshAuth,
  FreshAuthError,
  type FreshAuthInfo,
  type FreshAuthResult,
} from './opener';

const FA: FreshAuthInfo = {
  authorize_url: 'https://auth.example.test/realms/p/protocol/openid-connect/auth',
  client_id: 'portcullis-fresh',
  redirect_uri: 'https://hub.example.test/',
};
const UUID = '0b7c8a1e-2f3d-4c5b-9a6e-7d8f9a0b1c2d';

type FakePopup = { closed: boolean; close: ReturnType<typeof vi.fn>; location: { href: string } };

function fakePopup(): FakePopup {
  const p: FakePopup = {
    closed: false,
    close: vi.fn(() => {
      p.closed = true;
    }),
    location: { href: '' },
  };
  return p;
}

let popup: FakePopup;
let open: ReturnType<typeof vi.spyOn>;
// Every SHA-256 the code under test started (the PKCE challenge). Node runs
// crypto.subtle.digest on the libuv threadpool: it settles in a later
// event-loop turn, after however long the thread takes, which no fake-timer
// advance controls. Tests wait on these promises themselves.
let digests: Promise<ArrayBuffer>[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
  popup = fakePopup();
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  digests = [];
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'digest').mockImplementation((...args: Parameters<SubtleCrypto['digest']>) => {
    const p = digest(...args);
    digests.push(p);
    return p;
  });
});

/**
 * freshAuth, its promise already handled: a flow a test leaves running is
 * cancelled in afterEach, and that rejection must not surface as unhandled.
 * The same promise is returned, so tests still await or expect it.
 */
function freshAuth(...args: Parameters<typeof realFreshAuth>): ReturnType<typeof realFreshAuth> {
  const p = realFreshAuth(...args);
  p.catch(() => {});
  return p;
}

afterEach(() => {
  cancelFreshAuth();
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

/**
 * Wait until the popup was sent to Keycloak: on the PKCE digest itself (real
 * work, however slow the runner), then on the promise callbacks after it
 * (microtasks only: drained in full by one async advance).
 */
async function navigated(): Promise<URL> {
  expect(digests).toHaveLength(1);
  await Promise.allSettled(digests);
  await vi.advanceTimersByTimeAsync(0);
  expect(popup.location.href).not.toBe('');
  return new URL(popup.location.href);
}

function post(data: unknown, { origin = location.origin, source = popup as unknown }: { origin?: string; source?: unknown } = {}) {
  const ev = new MessageEvent('message', { data, origin });
  Object.defineProperty(ev, 'source', { value: source });
  window.dispatchEvent(ev);
}

const answer = (over: Record<string, unknown> = {}) => ({
  type: 'portcullis-fresh-auth',
  code: 'the-code',
  state: '',
  error: '',
  kc_action_status: '',
  ...over,
});

/** Settle state of a promise without awaiting it forever. */
function track<T>(p: Promise<T>) {
  const s: { done: boolean; value?: T; error?: unknown } = { done: false };
  p.then(
    (v) => Object.assign(s, { done: true, value: v }),
    (e) => Object.assign(s, { done: true, error: e })
  );
  return s;
}

describe('freshAuth (opener)', () => {
  it('opens the popup synchronously (from the click), then sends it to the authorize URL with PKCE', async () => {
    const onStatus = vi.fn();
    const p = freshAuth(FA, { onStatus });
    // Opened before any await: pop-up blockers allow it.
    expect(open).toHaveBeenCalledWith('', 'portcullis-fresh-auth', 'popup,width=520,height=720');
    expect(onStatus).toHaveBeenCalledWith('Sign in again in the sign-in window to continue…');
    const u = await navigated();
    expect(u.origin + u.pathname).toBe(FA.authorize_url);
    const q = u.searchParams;
    expect(q.get('response_type')).toBe('code');
    expect(q.get('client_id')).toBe(FA.client_id);
    expect(q.get('redirect_uri')).toBe(FA.redirect_uri);
    expect(q.get('scope')).toBe('openid');
    expect(q.get('prompt')).toBe('login');
    expect(q.get('max_age')).toBe('0');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get('nonce')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(q.has('kc_action')).toBe(false);
    expect(q.has('pc_method')).toBe(false);
    cancelFreshAuth();
    await expect(p).rejects.toMatchObject({ reason: 'cancelled' });
  });

  it('resolves the proof {code, code_verifier, nonce} for the matching state from its own popup', async () => {
    const p = freshAuth(FA);
    const q = (await navigated()).searchParams;
    post(answer({ state: q.get('state') }));
    const r = (await p) as Extract<FreshAuthResult, { kind: 'proof' }>;
    expect(r.kind).toBe('proof');
    expect(r.proof.code).toBe('the-code');
    expect(r.proof.nonce).toBe(q.get('nonce'));
    // The verifier is the S256 preimage of the challenge sent.
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(r.proof.code_verifier));
    const b64 = btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(b64).toBe(q.get('code_challenge'));
    expect(r.proof.code_verifier).toHaveLength(86);
  });

  it('ignores a message from another origin', async () => {
    const p = track(freshAuth(FA));
    const q = (await navigated()).searchParams;
    post(answer({ state: q.get('state') }), { origin: 'https://evil.example' });
    await vi.advanceTimersByTimeAsync(0);
    expect(p.done).toBe(false);
    // The real answer is still accepted afterwards.
    post(answer({ state: q.get('state') }));
    await vi.advanceTimersByTimeAsync(0);
    expect(p.done).toBe(true);
    expect((p.value as FreshAuthResult).kind).toBe('proof');
  });

  it('ignores a message from a window other than its popup (same origin)', async () => {
    const p = track(freshAuth(FA));
    const q = (await navigated()).searchParams;
    post(answer({ state: q.get('state') }), { source: window });
    post(answer({ state: q.get('state') }), { source: fakePopup() });
    post(answer({ state: q.get('state') }), { source: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(p.done).toBe(false);
  });

  it('ignores the wrong state, another type or a non-string state (the flow keeps waiting)', async () => {
    const p = track(freshAuth(FA));
    const q = (await navigated()).searchParams;
    post(answer({ state: 'not-the-state' }));
    post(answer({ state: '' }));
    post(answer({ state: q.get('state'), type: 'other' }));
    post({ ...answer(), state: undefined });
    post('portcullis-fresh-auth');
    await vi.advanceTimersByTimeAsync(0);
    expect(p.done).toBe(false);
  });

  it('a popup closed without an answer rejects after the 1 s grace, and the listener is gone', async () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const p = track(freshAuth(FA));
    const q = (await navigated()).searchParams;
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(400); // first sight of closed
    expect(p.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1200);
    expect(p.done).toBe(true);
    expect(p.error).toBeInstanceOf(FreshAuthError);
    expect(p.error).toMatchObject({ reason: 'closed', message: 'The sign-in window was closed: nothing changed.' });
    expect(remove).toHaveBeenCalledWith('message', expect.any(Function));
    expect(remove).toHaveBeenCalledWith('pagehide', expect.any(Function));
    // A late answer changes nothing.
    post(answer({ state: q.get('state') }));
  });

  it('an answer posted just before the popup closes still counts (the grace)', async () => {
    const p = track(freshAuth(FA));
    const q = (await navigated()).searchParams;
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(400);
    post(answer({ state: q.get('state') }));
    await vi.advanceTimersByTimeAsync(0);
    expect((p.value as FreshAuthResult).kind).toBe('proof');
  });

  it('a blocked popup rejects at once', async () => {
    open.mockImplementation(() => null);
    await expect(freshAuth(FA)).rejects.toMatchObject({
      reason: 'blocked',
      message: 'Allow pop-ups for this page: the fresh sign-in opens in a small window.',
    });
  });

  it('times out after 10 minutes and closes the popup', async () => {
    const p = track(freshAuth(FA));
    await navigated();
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 500);
    expect(p.error).toMatchObject({ reason: 'timeout', message: 'The sign-in took too long: nothing changed. Try again.' });
    expect(popup.close).toHaveBeenCalled();
  });

  it('an error answer rejects with the error (shortened to 100 characters)', async () => {
    const p = freshAuth(FA);
    const q = (await navigated()).searchParams;
    post(answer({ state: q.get('state'), code: '', error: 'access_denied' }));
    await expect(p).rejects.toMatchObject({
      reason: 'incomplete',
      message: "The sign-in didn't complete (access_denied): nothing changed.",
    });
  });

  it('an answer without a code rejects', async () => {
    const p = freshAuth(FA);
    const q = (await navigated()).searchParams;
    post(answer({ state: q.get('state'), code: '' }));
    await expect(p).rejects.toMatchObject({ message: "The sign-in didn't complete: nothing changed." });
  });

  it('refuses an unusable fresh_auth (none, or not https) without opening anything', async () => {
    const msg = "A fresh sign-in isn't available right now. Try again later.";
    await expect(freshAuth(null)).rejects.toMatchObject({ reason: 'unavailable', message: msg });
    await expect(freshAuth({ ...FA, authorize_url: 'javascript:alert(1)' })).rejects.toMatchObject({ message: msg });
    // (http:// is allowed only on a plain-http page, the local harness: jsdom's page is one.)
    expect(location.protocol).toBe('http:');
    await expect(freshAuth({ ...FA, authorize_url: '//auth.example.test/a' })).rejects.toMatchObject({ message: msg });
    await expect(freshAuth({ ...FA, client_id: '' })).rejects.toMatchObject({ message: msg });
    await expect(freshAuth({ ...FA, redirect_uri: '' })).rejects.toMatchObject({ message: msg });
    expect(open).not.toHaveBeenCalled();
  });

  it('a refusal opens nothing and says why; an action ignores it', async () => {
    await expect(freshAuth(FA, { refusal: 'Your keys can’t confirm this.' })).rejects.toMatchObject({
      reason: 'refused',
      message: 'Your keys can’t confirm this.',
    });
    expect(open).not.toHaveBeenCalled();
    const p = track(freshAuth(FA, { refusal: 'no', kcAction: 'CONFIGURE_TOTP' }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(p.done).toBe(false);
  });

  it('pc_method totp asks for a code (proof flows only)', async () => {
    const onStatus = vi.fn();
    void freshAuth({ ...FA, pc_method: 'totp' }, { onStatus }).catch(() => {});
    expect(onStatus).toHaveBeenCalledWith(
      'Sign in again in the sign-in window: your password (or key), then a code from your authenticator app…'
    );
    expect((await navigated()).searchParams.get('pc_method')).toBe('totp');
  });

  it('never sends any other pc_method', async () => {
    void freshAuth(FA, { pcMethod: 'password' }).catch(() => {});
    expect((await navigated()).searchParams.has('pc_method')).toBe(false);
  });

  describe('kcAction (application-initiated actions)', () => {
    it.each(['CONFIGURE_TOTP', `CONFIGURE_TOTP:${UUID}`, `delete_credential:${UUID}`])('sends %s', async (a) => {
      void freshAuth(FA, { kcAction: a, pcMethod: 'totp' }).catch(() => {});
      const q = (await navigated()).searchParams;
      expect(q.get('kc_action')).toBe(a);
      expect(q.has('pc_method')).toBe(false);
    });

    it.each(['UPDATE_PASSWORD', 'delete_credential:x', 'CONFIGURE_TOTP ', ''])('refuses %j without opening', async (a) => {
      await expect(freshAuth(FA, { kcAction: a })).rejects.toMatchObject({
        reason: 'refused',
        message: "That action isn't available here.",
      });
      expect(open).not.toHaveBeenCalled();
    });

    it('a kc_action_status-only answer (no state) from its own popup resolves the status', async () => {
      const p = freshAuth(FA, { kcAction: 'CONFIGURE_TOTP' });
      await navigated();
      post(answer({ code: '', state: '', kc_action_status: 'success' }));
      await expect(p).resolves.toEqual({ kind: 'action', status: 'success' });
    });

    it('a stateless answer from another window is ignored', async () => {
      const p = track(freshAuth(FA, { kcAction: 'CONFIGURE_TOTP' }));
      await navigated();
      post(answer({ code: '', state: '', kc_action_status: 'success' }), { source: window });
      await vi.advanceTimersByTimeAsync(0);
      expect(p.done).toBe(false);
    });

    it('a stateless answer carrying a code is ignored', async () => {
      const p = track(freshAuth(FA, { kcAction: 'CONFIGURE_TOTP' }));
      await navigated();
      post(answer({ code: 'c', state: '', kc_action_status: 'success' }));
      await vi.advanceTimersByTimeAsync(0);
      expect(p.done).toBe(false);
    });

    it('an error without a status resolves "error"; a code is never used', async () => {
      const p = freshAuth(FA, { kcAction: 'CONFIGURE_TOTP' });
      const q = (await navigated()).searchParams;
      post(answer({ state: q.get('state'), code: 'c', error: 'access_denied' }));
      await expect(p).resolves.toEqual({ kind: 'action', status: 'error' });
    });

    it('a stateless answer is not accepted on a proof flow', async () => {
      const p = track(freshAuth(FA));
      await navigated();
      post(answer({ code: '', state: '', kc_action_status: 'success' }));
      await vi.advanceTimersByTimeAsync(0);
      expect(p.done).toBe(false);
    });
  });

  it('a new flow cancels the previous one; its answers no longer count', async () => {
    const first = track(freshAuth(FA));
    const q1 = (await navigated()).searchParams;
    const firstPopup = popup;
    popup = fakePopup();
    const second = track(freshAuth(FA));
    await vi.advanceTimersByTimeAsync(0);
    expect(first.error).toMatchObject({ reason: 'cancelled' });
    expect(firstPopup.close).toHaveBeenCalled();
    post(answer({ state: q1.get('state') }), { source: firstPopup });
    post(answer({ state: q1.get('state') }));
    await vi.advanceTimersByTimeAsync(0);
    expect(second.done).toBe(false);
  });

  it('pagehide cancels the flow and closes the popup', async () => {
    const p = track(freshAuth(FA));
    await navigated();
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
    expect(p.error).toMatchObject({ reason: 'cancelled' });
    expect(popup.close).toHaveBeenCalled();
  });

  it('never logs the code nor puts anything in storage', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {})
    );
    const setS = vi.spyOn(Storage.prototype, 'setItem');
    const p = freshAuth(FA);
    const q = (await navigated()).searchParams;
    post(answer({ state: q.get('state'), code: 'secret-code-123' }));
    await p;
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    expect(setS).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
  });
});

describe('FreshAuthError', () => {
  it("carries the 'impersonating' reason (the people wrapper's refusal)", () => {
    const e = new FreshAuthError('impersonating', "A fresh sign-in can't be made while you're signed in as someone else.");
    expect(e).toBeInstanceOf(Error);
    expect(e.reason).toBe('impersonating');
    expect(e.name).toBe('FreshAuthError');
  });
});
