import { describe, it, expect } from 'vitest';
import { runInNewContext } from 'node:vm';
import { buildThemeInitScript, buildFreshAuthCallbackScript } from './theme-init.mjs';

/** Run the shipped script in a bare context: only what a browser window gives it. */
function runIn({ stored, prefersLight, storageThrows = false }) {
  const dataset = {};
  const win = {
    document: { documentElement: { dataset } },
    matchMedia: (q) => ({ matches: prefersLight && q === '(prefers-color-scheme: light)' }),
  };
  Object.defineProperty(win, 'localStorage', {
    get() {
      if (storageThrows) throw new Error('SecurityError');
      return { getItem: (k) => (k === 'pc-theme' ? stored : null) };
    },
  });
  win.window = win;
  runInNewContext(buildThemeInitScript(), win);
  return dataset.theme;
}

describe('the built /theme-init.js', () => {
  it('is a self-contained classic script (no import/export/require left)', () => {
    const js = buildThemeInitScript();
    expect(js).not.toMatch(/\bimport\b|\bexport\b|\brequire\(/);
    expect(js.length).toBeLessThan(4096);
  });

  it('a stored light beats a dark preference', () => {
    expect(runIn({ stored: 'light', prefersLight: false })).toBe('light');
  });

  it('nothing stored: follows prefers-color-scheme', () => {
    expect(runIn({ stored: null, prefersLight: true })).toBe('light');
    expect(runIn({ stored: null, prefersLight: false })).toBe('dark');
  });

  it('ignores a stored value other than dark|light', () => {
    expect(runIn({ stored: 'purple', prefersLight: true })).toBe('light');
  });

  it('never throws when localStorage is blocked', () => {
    expect(runIn({ stored: 'light', prefersLight: true, storageThrows: true })).toBe('light');
  });

  it('is deterministic (same bytes every build)', () => {
    expect(buildThemeInitScript()).toBe(buildThemeInitScript());
  });
});

/** Run the shipped /freshauth-callback.js in a bare context, as a page at `url` with `opener`. */
function runCallback(app, url, opener) {
  const u = new URL(url);
  const loc = { origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash };
  const calls = [];
  const body = { textContent: 'app' };
  const win = {
    location: loc,
    history: {
      replaceState: (_s, _t, to) => {
        calls.push(['replaceState', to]);
        const n = new URL(to, u.origin);
        loc.pathname = n.pathname;
        loc.search = n.search;
        loc.hash = n.hash;
      },
    },
    opener,
    close: () => calls.push(['close']),
    stop: () => calls.push(['stop']),
    document: { body },
    URLSearchParams,
  };
  win.window = win;
  runInNewContext(buildFreshAuthCallbackScript(app), win);
  return { calls, loc, body, win };
}

describe('the built /freshauth-callback.js', () => {
  const origin = 'https://hub.example.test';
  const opener = (posts) => ({ location: { origin }, postMessage: (m, to) => posts.push([m, to]) });

  it('is a self-contained classic script (no import/export/require left)', () => {
    for (const app of ['hub', 'people']) {
      const js = buildFreshAuthCallbackScript(app);
      expect(js).not.toMatch(/\bimport\b|\bexport\b|\brequire\(/);
      expect(js.length).toBeLessThan(4096);
    }
  });

  it('on the Hub’s /: scrubs, then posts to the same-origin opener at exactly this origin, closes and stops', () => {
    const posts = [];
    const { calls, loc, body, win } = runCallback('hub', `${origin}/?code=c&state=s`, opener(posts));
    expect(posts).toEqual([
      [{ type: 'portcullis-fresh-auth', code: 'c', state: 's', error: '', kc_action_status: '' }, origin],
    ]);
    expect(calls).toEqual([['replaceState', '/'], ['close'], ['stop']]);
    expect(loc.search).toBe('');
    expect(body.textContent).toBe('Signed in. You can close this window.');
    expect(win.portcullisFreshAuthCallback).toBe(true);
  });

  it('on people’s /signin/ (its redirect URI) too; not on another page', () => {
    const posts = [];
    runCallback('people', 'https://people.example.test/signin/?code=c&state=s', {
      location: { origin: 'https://people.example.test' },
      postMessage: (m, to) => posts.push([m, to]),
    });
    expect(posts).toHaveLength(1);
    const other = runCallback('hub', `${origin}/apps/?code=c&state=s`, opener(posts));
    expect(other.calls).toEqual([]);
    expect(other.loc.search).toBe('?code=c&state=s');
    expect(posts).toHaveLength(1);
    expect(other.win.portcullisFreshAuthCallback).toBe(false);
  });

  it('a cross-origin opener gets nothing; the URL is scrubbed all the same', () => {
    const { calls, loc } = runCallback('hub', `${origin}/?code=c&state=s`, {
      get location() {
        throw new Error('SecurityError');
      },
      postMessage: () => {
        throw new Error('must not post');
      },
    });
    expect(calls).toEqual([['replaceState', '/']]);
    expect(loc.search).toBe('');
  });

  it('is deterministic, and differs per app only in its landing pages', () => {
    expect(buildFreshAuthCallbackScript('hub')).toBe(buildFreshAuthCallbackScript('hub'));
    expect(buildFreshAuthCallbackScript('hub')).toContain('FRESH_AUTH_LANDING.hub');
    expect(buildFreshAuthCallbackScript('people')).toContain('FRESH_AUTH_LANDING.people');
    expect(() => buildFreshAuthCallbackScript('other')).toThrow();
  });
});
