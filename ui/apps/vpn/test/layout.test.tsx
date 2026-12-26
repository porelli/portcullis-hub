import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import RootLayout, { metadata } from '../app/layout';
import { hydrateDocument } from '../../../packages/ui/test/hydrate';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

let root: Root | null = null;

beforeEach(() => {
  // The session request stays pending: the loading state on both renders.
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

describe('VPN root layout', () => {
  it('callback script first, then theme-init, both under /vpn/', async () => {
    const { html, root: r } = await hydrateDocument(<RootLayout>page</RootLayout>, () => {});
    root = r;
    const head = new DOMParser().parseFromString(html, 'text/html').head;
    const first = head.firstElementChild;
    expect(first?.tagName).toBe('SCRIPT');
    expect(first?.getAttribute('src')).toBe('/vpn/freshauth-callback.js');
    expect(first?.hasAttribute('async')).toBe(false);
    expect(first?.hasAttribute('defer')).toBe(false);
    const second = first?.nextElementSibling;
    expect(second?.getAttribute('src')).toBe('/vpn/theme-init.js');
    expect(second?.hasAttribute('async')).toBe(false);
    expect(metadata.title).toBe('VPN devices');
    expect(metadata.icons).toBe('/vpn/favicon.svg');
    // The page's only read is the reduced session.
    const urls = (fetch as unknown as { mock: { calls: [Request][] } }).mock.calls.map(
      ([r]) => new URL(r.url).pathname
    );
    expect(urls).toEqual(['/vpn/api/session']);
  });
});
