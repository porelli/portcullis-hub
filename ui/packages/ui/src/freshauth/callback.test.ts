import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  FRESH_AUTH_LANDING,
  SIGNED_IN_TEXT,
  handleFreshAuthCallback,
  runFreshAuthCallback,
  type FreshAuthMessage,
} from './callback';
import { freshAuth, cancelFreshAuth, type FreshAuthInfo } from './opener';

/** An opener whose location this page may read (same origin). */
function sameOriginOpener(onPost?: () => void) {
  return {
    location: { origin: location.origin },
    postMessage: vi.fn((..._args: unknown[]) => onPost?.()),
  };
}

/** A cross-origin opener: reading its location throws, as a browser's does. */
function crossOriginOpener() {
  return {
    get location(): never {
      throw new DOMException('Blocked a frame with origin', 'SecurityError');
    },
    postMessage: vi.fn(),
  };
}

function setOpener(value: unknown) {
  Object.defineProperty(window, 'opener', { configurable: true, get: () => value });
}

let close: ReturnType<typeof vi.spyOn>;
let stop: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  close = vi.spyOn(window, 'close').mockImplementation(() => {});
  stop = vi.spyOn(window, 'stop').mockImplementation(() => {});
  document.body.innerHTML = '<div id="app">app</div>';
});

afterEach(() => {
  setOpener(null);
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('handleFreshAuthCallback', () => {
  it('posts {type, code, state, error, kc_action_status} to a same-origin opener at exactly this origin, after scrubbing the URL', () => {
    history.replaceState(null, '', '/?code=c&state=s#frag');
    let searchAtPost = 'unset';
    const op = sameOriginOpener(() => {
      searchAtPost = location.search;
    });
    setOpener(op);

    expect(handleFreshAuthCallback()).toBe(true);

    expect(op.postMessage).toHaveBeenCalledTimes(1);
    expect(op.postMessage).toHaveBeenCalledWith(
      { type: 'portcullis-fresh-auth', code: 'c', state: 's', error: '', kc_action_status: '' },
      location.origin
    );
    // The query was gone before the message left (and the hash is kept).
    expect(searchAtPost).toBe('');
    expect(location.search).toBe('');
    expect(location.pathname + location.hash).toBe('/#frag');
    // The popup closes; the page stops loading (no app code runs) and shows only the message.
    expect(close).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toBe(SIGNED_IN_TEXT);
    expect(SIGNED_IN_TEXT).toBe('Signed in. You can close this window.');
  });

  it('a cross-origin opener (reading its location throws) receives nothing; the URL is still scrubbed and the page loads as usual', () => {
    history.replaceState(null, '', '/signin/?code=c&state=s');
    const op = crossOriginOpener();
    setOpener(op);

    expect(handleFreshAuthCallback()).toBe(false);

    expect(op.postMessage).not.toHaveBeenCalled();
    expect(location.search).toBe('');
    expect(location.pathname).toBe('/signin/');
    expect(close).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(document.getElementById('app')).not.toBeNull();
  });

  it('an opener of another origin (readable but different) receives nothing', () => {
    history.replaceState(null, '', '/?code=c&state=s');
    const op = { location: { origin: 'https://evil.example' }, postMessage: vi.fn() };
    setOpener(op);

    expect(handleFreshAuthCallback()).toBe(false);
    expect(op.postMessage).not.toHaveBeenCalled();
    expect(location.search).toBe('');
  });

  it('no opener: scrubs the URL, posts nothing, the page loads as usual', () => {
    history.replaceState(null, '', '/?code=c&state=s');
    setOpener(null);

    expect(handleFreshAuthCallback()).toBe(false);
    expect(location.search).toBe('');
    expect(close).not.toHaveBeenCalled();
    expect(document.getElementById('app')).not.toBeNull();
  });

  it('the opener being this window itself does not count', () => {
    history.replaceState(null, '', '/?code=c&state=s');
    setOpener(window);
    const post = vi.spyOn(window, 'postMessage');

    expect(handleFreshAuthCallback()).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it('no callback parameter: returns false and does nothing', () => {
    history.replaceState(null, '', '/?tab=apps#settings');
    const op = sameOriginOpener();
    setOpener(op);
    const replace = vi.spyOn(history, 'replaceState');

    expect(handleFreshAuthCallback()).toBe(false);

    expect(replace).not.toHaveBeenCalled();
    expect(op.postMessage).not.toHaveBeenCalled();
    expect(location.search).toBe('?tab=apps');
    expect(close).not.toHaveBeenCalled();
  });

  it('a callback carrying only kc_action_status is handled (forwarded, code and state empty)', () => {
    history.replaceState(null, '', '/?kc_action_status=success');
    const op = sameOriginOpener();
    setOpener(op);

    expect(handleFreshAuthCallback()).toBe(true);
    expect(op.postMessage).toHaveBeenCalledWith(
      { type: 'portcullis-fresh-auth', code: '', state: '', error: '', kc_action_status: 'success' },
      location.origin
    );
    expect(location.search).toBe('');
  });

  it('forwards an error', () => {
    history.replaceState(null, '', '/?error=access_denied&state=s');
    const op = sameOriginOpener();
    setOpener(op);

    expect(handleFreshAuthCallback()).toBe(true);
    expect(op.postMessage).toHaveBeenCalledWith(
      { type: 'portcullis-fresh-auth', code: '', state: 's', error: 'access_denied', kc_action_status: '' },
      location.origin
    );
  });

  it('the URL is scrubbed even when posting throws', () => {
    history.replaceState(null, '', '/?code=c&state=s');
    const op = {
      location: { origin: location.origin },
      postMessage: vi.fn(() => {
        throw new Error('DataCloneError');
      }),
    };
    setOpener(op);

    expect(() => handleFreshAuthCallback()).toThrow('DataCloneError');
    expect(location.search).toBe('');
  });

  it('replaces the history entry with a null state (nothing of the callback is kept)', () => {
    history.replaceState({ keep: 'me' }, '', '/?code=c&state=s');
    setOpener(null);
    handleFreshAuthCallback();
    expect(history.state).toBeNull();
  });
});

describe('runFreshAuthCallback (the /freshauth-callback.js entry)', () => {
  it('runs only on the listener’s landing pages', () => {
    const op = sameOriginOpener();
    setOpener(op);

    history.replaceState(null, '', '/apps/?code=c&state=s');
    expect(runFreshAuthCallback(window, FRESH_AUTH_LANDING.hub)).toBe(false);
    expect(location.search).toBe('?code=c&state=s');
    expect(op.postMessage).not.toHaveBeenCalled();

    history.replaceState(null, '', '/?code=c&state=s');
    expect(runFreshAuthCallback(window, FRESH_AUTH_LANDING.hub)).toBe(true);
    expect(op.postMessage).toHaveBeenCalledTimes(1);
  });

  it('the landing pages: the Hub’s /, people’s / and /signin (its redirect URI), the VPN page’s /vpn/', () => {
    expect(FRESH_AUTH_LANDING).toEqual({
      hub: ['/'],
      people: ['/', '/signin', '/signin/'],
      vpn: ['/vpn/', '/vpn'],
    });
  });

  it('the VPN page’s callback runs on /vpn/ only, never on a root landing page', () => {
    const op = sameOriginOpener();
    setOpener(op);
    history.replaceState(null, '', '/?code=c&state=s');
    expect(runFreshAuthCallback(window, FRESH_AUTH_LANDING.vpn)).toBe(false);
    expect(op.postMessage).not.toHaveBeenCalled();
    history.replaceState(null, '', '/vpn/?code=c&state=s');
    expect(runFreshAuthCallback(window, FRESH_AUTH_LANDING.vpn)).toBe(true);
    expect(op.postMessage).toHaveBeenCalledTimes(1);
  });
});

/**
 * The callback and the opener end to end (TestFreshAuthStatelessRefusals,
 * TestCallbackForwardsKcActionStatus): the popup's callback runs on this
 * page with a capturing opener, and what it posted is delivered to the
 * opener's flow from a chosen source and origin.
 */
describe('the callback and the opener together', () => {
  const FA: FreshAuthInfo = {
    authorize_url: 'https://auth.example.org/realms/p/protocol/openid-connect/auth',
    client_id: 'portcullis-fresh-people',
    redirect_uri: 'https://people.example.org/signin',
  };
  let popup: { closed: boolean; close: () => void; location: { href: string } };

  beforeEach(() => {
    popup = {
      closed: false,
      close: () => {
        popup.closed = true;
      },
      location: { href: '' },
    };
    vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  });
  afterEach(() => {
    cancelFreshAuth();
  });

  /** What the callback posts for this query (null: it posted nothing). */
  function callbackMessage(search: string): FreshAuthMessage | null {
    history.replaceState(null, '', '/signin' + search);
    const op = sameOriginOpener();
    setOpener(op);
    const handled = handleFreshAuthCallback();
    setOpener(null);
    history.replaceState(null, '', '/');
    if (!handled) return null;
    expect(op.postMessage).toHaveBeenCalledTimes(1);
    expect(op.postMessage.mock.calls[0]![1]).toBe(location.origin);
    return op.postMessage.mock.calls[0]![0] as FreshAuthMessage;
  }

  function deliver(data: unknown, { origin = location.origin, source = popup as unknown } = {}) {
    const ev = new MessageEvent('message', { data, origin });
    Object.defineProperty(ev, 'source', { value: source });
    window.dispatchEvent(ev);
  }

  /** The flow's state, once the popup was sent to Keycloak. */
  async function flowState(): Promise<string> {
    await vi.waitFor(() => expect(popup.location.href).not.toBe(''));
    return new URL(popup.location.href).searchParams.get('state')!;
  }

  function track<T>(p: Promise<T>) {
    const s: { done: boolean; value?: T; error?: unknown } = { done: false };
    p.then(
      (v) => Object.assign(s, { done: true, value: v }),
      (e) => Object.assign(s, { done: true, error: e })
    );
    return s;
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('stateless callbacks: refused from another source or origin, and on a proof flow', async () => {
    const stateless = callbackMessage('?kc_action_status=success')!;
    expect(stateless).toEqual({
      type: 'portcullis-fresh-auth',
      code: '',
      state: '',
      error: '',
      kc_action_status: 'success',
    });

    // An action flow: another source, another origin are ignored; the flow keeps waiting.
    const action = track(freshAuth(FA, { kcAction: 'CONFIGURE_TOTP' }));
    await flowState();
    deliver(stateless, { source: {} });
    deliver(stateless, { source: window });
    deliver(stateless, { origin: 'https://evil.example.org' });
    await tick();
    expect(action.done).toBe(false);
    // Its own popup, this origin: the status.
    deliver(stateless);
    await vi.waitFor(() => expect(action.done).toBe(true));
    expect(action.value).toEqual({ kind: 'action', status: 'success' });

    // A proof flow never takes a stateless answer…
    popup.location.href = '';
    const proof = track(freshAuth(FA));
    const state = await flowState();
    deliver(stateless);
    await tick();
    expect(proof.done).toBe(false);
    // …and still takes its own afterwards.
    deliver(callbackMessage(`?code=c1&state=${state}`));
    await vi.waitFor(() => expect(proof.done).toBe(true));
    expect(proof.value).toMatchObject({ kind: 'proof', proof: { code: 'c1' } });
  });

  it('kc_action_status is forwarded', async () => {
    // Forwarded beside a code and state, alone, and "" when absent.
    expect(callbackMessage('?code=c&state=s&kc_action_status=cancelled')).toEqual({
      type: 'portcullis-fresh-auth',
      code: 'c',
      state: 's',
      error: '',
      kc_action_status: 'cancelled',
    });
    expect(callbackMessage('?kc_action_status=success')).toMatchObject({
      code: '',
      state: '',
      kc_action_status: 'success',
    });
    expect(callbackMessage('?code=c&state=s')).toMatchObject({ code: 'c', kc_action_status: '' });
    expect(callbackMessage('')).toBeNull();

    // The opener's action flow answers with the forwarded status (never a proof).
    const rm = track(freshAuth(FA, { kcAction: 'delete_credential:0b7c8a1e-2f3d-4c5b-9a6e-7d8f9a0b1c2d' }));
    const state = await flowState();
    deliver(callbackMessage(`?code=x&state=${state}&kc_action_status=cancelled`));
    await vi.waitFor(() => expect(rm.done).toBe(true));
    expect(rm.value).toEqual({ kind: 'action', status: 'cancelled' });
  });
});
