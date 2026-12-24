import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import RootLayout from '../app/layout';
import { HubShell } from '../app/hub-shell';
import { appsDrift, appsInstances, appsMissingGroups, appsOps } from './fixtures/apps';
import { json, makeSession, mockApi } from '../../../packages/ui/test/session-fixture';
import { hydrateDocument } from '../../../packages/ui/test/hydrate';
import { hoistThemeInit } from '../../../scripts/hoist-theme-init.mjs';

/**
 * The export as the build ships it: Next puts meta charset, its stylesheet
 * and its async chunks ahead of the layout's <head> children, then
 * scripts/hoist-theme-init.mjs moves /freshauth-callback.js, then
 * /theme-init.js, right after meta charset.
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
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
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

describe('hub root layout', () => {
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
    const { errors, root: r, html } = await hydrateDocument(
      <RootLayout>page</RootLayout>,
      () => {
        document.documentElement.dataset.theme = 'light';
      },
      asExported
    );
    expect(html).toContain(
      '<head><meta charSet="utf-8"/><script src="/freshauth-callback.js"></script><script src="/theme-init.js"></script><link rel="stylesheet"'
    );
    root = r;
    expect(errors).toEqual([]);
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});

describe('hub shell nav', () => {
  afterEach(() => cleanup());

  it('nav: #apps-tab [data-badge=attention] reads 2 with its label', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json({ instances: [], batch: null }),
      'GET /api/instances': () => json(appsInstances),
      'GET /api/drift': () => json(appsDrift),
      'GET /api/instances/missing-groups': () => json(appsMissingGroups),
      'GET /api/instances/ops': () => json(appsOps),
    });
    render(
      <HubShell>
        <p>page</p>
      </HubShell>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const apps = within(sidebar).getByRole('link', { name: /Apps/ });
    expect(apps).toHaveAttribute('id', 'apps-tab');
    // gitea (drift) and homeassistant (drift, missing group, failed enable, error).
    const badge = await waitFor(() => {
      const b = apps.querySelector('[data-badge="attention"]');
      if (!b) throw new Error('no attention badge');
      return b;
    });
    expect(badge).toHaveTextContent('2');
    expect(badge).toHaveClass('bg-danger');
    expect(apps).toHaveTextContent('2 app instances need attention');
  });

  it('nav: #backups-tab [data-badge=backups] is amber with its label', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json({ instances: [], batch: null }),
      'GET /api/nav-counts': () =>
        json({
          backups: {
            core_stale: true,
            core_overdue: false,
            skipped_schedules: 1,
          },
          doctor: null,
        }),
    });
    render(
      <HubShell>
        <p>page</p>
      </HubShell>
    );
    const sidebar = await screen.findByRole('navigation', { name: 'Main' });
    const backups = within(sidebar).getByRole('link', { name: /Backups/ });
    expect(backups).toHaveAttribute('id', 'backups-tab');
    const badge = await waitFor(() => {
      const b = backups.querySelector('[data-badge="backups"]');
      if (!b) throw new Error('no backups badge');
      return b;
    });
    expect(badge).toHaveTextContent('2');
    expect(badge).toHaveClass('bg-warn');
    expect(badge).toHaveClass('text-warn-fg');
    expect(backups).toHaveTextContent('the core backup is stale; 1 scheduled run skipped');
  });
});
