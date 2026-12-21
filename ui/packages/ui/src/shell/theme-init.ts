/**
 * The theme before paint (contract: spec "Design system" → Themes).
 *
 * This file is the source of `/theme-init.js`: scripts/theme-init.mjs
 * transpiles it at build time into each app's public/ folder, and both root
 * layouts load it with a synchronous `<script src="/theme-init.js">` at the
 * top of <head>, so it runs before the first paint. It is a file, not an
 * inline script, so `script-src 'self'` covers it and the CSP needs no hash.
 *
 * Keep it self-contained: no imports, browser APIs only.
 */

export const THEME_KEY = 'pc-theme';

export type Theme = 'dark' | 'light';

/** A stored value counts only when it is exactly `dark` or `light`. */
export function parseTheme(value: unknown): Theme | null {
  return value === 'dark' || value === 'light' ? value : null;
}

/** The stored choice wins; else the OS preference; dark by default. */
export function resolveTheme(stored: unknown, prefersLight: boolean): Theme {
  return parseTheme(stored) ?? (prefersLight ? 'light' : 'dark');
}

/** localStorage `pc-theme`, or null when unset, unreadable or blocked. */
export function readStoredTheme(win: Window): Theme | null {
  try {
    return parseTheme(win.localStorage.getItem(THEME_KEY));
  } catch {
    return null;
  }
}

/** prefers-color-scheme: light (false when matchMedia is missing or fails). */
export function prefersLight(win: Window): boolean {
  try {
    return typeof win.matchMedia === 'function' && win.matchMedia('(prefers-color-scheme: light)').matches;
  } catch {
    return false;
  }
}

/** Set `<html data-theme>`. Never throws. */
export function initTheme(win: Window): void {
  try {
    win.document.documentElement.dataset.theme = resolveTheme(readStoredTheme(win), prefersLight(win));
  } catch {
    // Nothing to do: the CSS falls back to prefers-color-scheme.
  }
}
