import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@portcullis/api';
import { cancelFreshAuth, FreshAuthError } from '@portcullis/ui';
import { useFreshRetry, useFreshThen, type FreshRetryResult, type Proof } from '../lib/access/fresh';
import { json, makeSession, mockApi, renderWithSession } from '../../../packages/ui/test/session-fixture';

const FA = {
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'hub-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};

type FakePopup = { closed: boolean; close: () => void; location: { href: string } };
let popup: FakePopup;
let open: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  popup = {
    closed: false,
    close: () => {
      popup.closed = true;
    },
    location: { href: '' },
  };
  open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  mockApi({ 'GET /api/session': () => json(makeSession({ fresh_auth: FA })) });
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The popup was sent to Keycloak: answer it as the callback does, with this flow's state. */
async function answer(code = 'the-code'): Promise<void> {
  await waitFor(() => expect(popup.location.href).not.toBe(''));
  const state = new URL(popup.location.href).searchParams.get('state');
  const ev = new MessageEvent('message', {
    data: { type: 'portcullis-fresh-auth', code, state, error: '', kc_action_status: '' },
    origin: location.origin,
  });
  Object.defineProperty(ev, 'source', { value: popup });
  window.dispatchEvent(ev);
  popup.location.href = '';
}

/** A button whose click runs fn with the hooks (from the click itself). */
function Harness({ onClick }: { onClick: (h: { then: ReturnType<typeof useFreshThen>; retry: ReturnType<typeof useFreshRetry> }) => void }) {
  const then = useFreshThen();
  const retry = useFreshRetry();
  return React.createElement('button', { type: 'button', onClick: () => onClick({ then, retry }) }, 'Go');
}

async function mount(onClick: Parameters<typeof Harness>[0]['onClick']) {
  renderWithSession(React.createElement(Harness, { onClick }));
  return screen.findByRole('button', { name: 'Go' });
}

describe('lib/access/fresh', () => {
  it('always fresh opens the popup inside the click', async () => {
    const sent: Proof[] = [];
    let result: Promise<string> | undefined;
    const btn = await mount(({ then }) => {
      result = then(async (p) => {
        sent.push(p);
        return 'done';
      });
    });
    fireEvent.click(btn);
    // Read synchronously, right after the click handler returned.
    const openedInClick = open.mock.calls.length;
    expect(openedInClick).toBe(1);
    expect(sent).toEqual([]);
    await answer();
    await expect(result).resolves.toBe('done');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.code).toBe('the-code');
    expect(sent[0]?.code_verifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(sent[0]?.nonce).toBeTruthy();
  });

  it('always fresh: a cancelled sign-in rejects with an empty message and sends nothing', async () => {
    const send = vi.fn(async () => 'x');
    let result: Promise<string> | undefined;
    const btn = await mount(({ then }) => {
      result = then(send);
      result.catch(() => {});
    });
    fireEvent.click(btn);
    cancelFreshAuth();
    const err = await result!.then(
      () => null,
      (e: unknown) => e
    );
    expect(err).toBeInstanceOf(FreshAuthError);
    expect((err as Error).message).toBe('');
    expect(send).not.toHaveBeenCalled();
  });

  it('on demand: sent without a proof first; fresh_auth_required offers retry', async () => {
    const bodies: Record<string, unknown>[] = [];
    const send = async (p?: Proof) => {
      bodies.push({ name: 'ops', ...(p ?? {}) });
      if (!p) throw new ApiError('A fresh sign-in is required.', 403, 'fresh_auth_required');
      return 'saved';
    };
    let first: Promise<FreshRetryResult<string>> | undefined;
    const btn = await mount(({ retry }) => {
      first = retry(send);
    });
    fireEvent.click(btn);
    const r = await first!;
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toHaveProperty('code');
    expect(open).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.needsFresh).toBe(true);

    // retry() from a click: the popup opens synchronously.
    let second: Promise<string> | undefined;
    const again = document.createElement('button');
    again.addEventListener('click', () => {
      second = r.retry();
    });
    document.body.appendChild(again);
    fireEvent.click(again);
    expect(open).toHaveBeenCalledTimes(1);
    await answer('code-1');
    await expect(second).resolves.toBe('saved');
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toMatchObject({ code: 'code-1' });
    expect(bodies[1]).toHaveProperty('code_verifier');
    expect(bodies[1]).toHaveProperty('nonce');

    // A proof is never reused: another retry asks for a new one.
    fireEvent.click(again);
    expect(open).toHaveBeenCalledTimes(2);
    await answer('code-2');
    await expect(second).resolves.toBe('saved');
    expect(bodies[2]).toMatchObject({ code: 'code-2' });
    expect(bodies[2]?.code_verifier).not.toBe(bodies[1]?.code_verifier);
    again.remove();
  });

  it("another 403 isn't a fresh sign-in", async () => {
    const send = vi.fn(async () => {
      throw new ApiError('Read-only while impersonating.', 403, 'impersonating');
    });
    let first: Promise<FreshRetryResult<never>> | undefined;
    const btn = await mount(({ retry }) => {
      first = retry(send);
      first.catch(() => {});
    });
    fireEvent.click(btn);
    await expect(first).rejects.toThrow('Read-only while impersonating.');
    expect(send).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it('a body that reads like a fresh sign-in, without the kind, is just a refusal', async () => {
    const send = vi.fn(async () => {
      throw new ApiError('a fresh sign-in is required', 403);
    });
    let first: Promise<FreshRetryResult<never>> | undefined;
    const btn = await mount(({ retry }) => {
      first = retry(send);
      first.catch(() => {});
    });
    fireEvent.click(btn);
    await expect(first).rejects.toThrow('a fresh sign-in is required');
    expect(open).not.toHaveBeenCalled();
  });
});
