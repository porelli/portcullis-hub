import { describe, it, expect } from 'vitest';
import { runInNewContext } from 'node:vm';
import { buildThemeInitScript } from './theme-init.mjs';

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
