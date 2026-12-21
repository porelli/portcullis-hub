import { describe, it, expect, afterEach, vi } from 'vitest';
import { resolveTheme, initTheme, THEME_KEY } from './theme-init';

/** A matchMedia stub where only `(prefers-color-scheme: <scheme>)` matches. */
function prefer(scheme: 'dark' | 'light') {
  return vi.fn((query: string) => ({
    matches: query === `(prefers-color-scheme: ${scheme})`,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

describe('resolveTheme (pure)', () => {
  it('a stored light beats a dark preference', () => {
    expect(resolveTheme('light', false)).toBe('light');
  });

  it('a stored dark beats a light preference', () => {
    expect(resolveTheme('dark', true)).toBe('dark');
  });

  it.each([null, undefined, '', 'Light', 'blue', 'system', 1, {}])(
    'ignores a stored %j and follows the preference',
    (stored) => {
      expect(resolveTheme(stored, true)).toBe('light');
      expect(resolveTheme(stored, false)).toBe('dark');
    }
  );
});

describe('initTheme (DOM)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it('a stored light beats a dark prefers-color-scheme', () => {
    vi.stubGlobal('matchMedia', prefer('dark'));
    localStorage.setItem(THEME_KEY, 'light');
    initTheme(window);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('with nothing stored, follows prefers-color-scheme: light', () => {
    vi.stubGlobal('matchMedia', prefer('light'));
    initTheme(window);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('with nothing stored and a dark preference, is dark', () => {
    vi.stubGlobal('matchMedia', prefer('dark'));
    initTheme(window);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('never throws when localStorage is blocked (falls back to the preference)', () => {
    vi.stubGlobal('matchMedia', prefer('light'));
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    expect(() => initTheme(window)).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('never throws when the localStorage getter itself throws, or matchMedia is missing', () => {
    const win = {
      get localStorage(): Storage {
        throw new DOMException('blocked', 'SecurityError');
      },
      document,
    } as unknown as Window;
    expect(() => initTheme(win)).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
