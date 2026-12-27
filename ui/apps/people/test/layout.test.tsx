import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import RootLayout from '../app/layout';
import { hydrateDocument } from '../../../packages/ui/test/hydrate';
import { hoistThemeInit } from '../../../scripts/hoist-theme-init.mjs';

/**
 * The export as the build ships it: Next puts meta charset, its stylesheet
 * and its async chunks ahead of the layout's <head> children, then
 * scripts/hoist-theme-init.mjs puts the no-referrer meta, then moves
 * /freshauth-callback.js, then /theme-init.js, right after meta charset.
 */
const asExported = (html: string) =>
  hoistThemeInit(
    html.replace(
      '<head>',
      '<head><meta charSet="utf-8"/><link rel="stylesheet" href="/_next/static/chunks/a.css" data-precedence="next"/>' +
        '<script src="/_next/static/chunks/b.js" async=""></script>'
    )
  );

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

let root: Root | null = null;

beforeEach(() => {
  // The session request stays pending: the shell shows its loading state on
  // both the server render and the first client render.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {}))
  );
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('people root layout', () => {
  it('loads /freshauth-callback.js, then /theme-init.js, synchronously as the first things in <head>', async () => {
    const { html, root: r } = await hydrateDocument(<RootLayout>page</RootLayout>, () => {});
    root = r;
    const head = new DOMParser().parseFromString(html, 'text/html').head;
    const first = head.firstElementChild;
    expect(first?.tagName).toBe('SCRIPT');
    expect(first?.getAttribute('src')).toBe('/freshauth-callback.js');
    expect(first?.hasAttribute('async')).toBe(false);
    expect(first?.hasAttribute('defer')).toBe(false);
    const second = first?.nextElementSibling;
    expect(second?.tagName).toBe('SCRIPT');
    expect(second?.getAttribute('src')).toBe('/theme-init.js');
    expect(second?.hasAttribute('async')).toBe(false);
    expect(second?.hasAttribute('defer')).toBe(false);
  });

  it('hydrates without a warning after theme-init set data-theme on <html> (script hoisted as exported)', async () => {
    const {
      errors,
      root: r,
      html,
    } = await hydrateDocument(
      <RootLayout>page</RootLayout>,
      () => {
        document.documentElement.dataset.theme = 'light';
      },
      asExported
    );
    expect(html).toContain(
      '<head><meta charSet="utf-8"/><meta name="referrer" content="no-referrer"/><script src="/freshauth-callback.js"></script><script src="/theme-init.js"></script><link rel="stylesheet"'
    );
    root = r;
    expect(errors).toEqual([]);
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
