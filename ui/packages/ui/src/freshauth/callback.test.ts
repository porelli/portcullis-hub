import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import {
  FRESH_AUTH_LANDING,
  SIGNED_IN_TEXT,
  handleFreshAuthCallback,
  runFreshAuthCallback,
} from './callback';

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

  it('the landing pages: the Hub’s / and people’s / and /signin (its redirect URI)', () => {
    expect(FRESH_AUTH_LANDING).toEqual({ hub: ['/'], people: ['/', '/signin', '/signin/'] });
  });
});
