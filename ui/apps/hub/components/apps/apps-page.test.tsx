import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import AppsRoute from '../../app/apps/page';
import { AppsFilterLink } from './apps-page';
import { AXE_RULES, recordFor, renderApps, serveApps, stubWide } from '../../test/test-render';
import {
  appsDrift,
  appsInstances,
  appsMissingGroups,
  appsOps,
  appsUserSweep,
} from '../../test/fixtures/apps';
import { json, makeSession } from '../../../../packages/ui/test/session-fixture';

/** next/navigation with a URL the page's router.replace changes. */
const nav = vi.hoisted(() => {
  let search = '';
  const subs = new Set<() => void>();
  return {
    get: () => search,
    set(s: string) {
      search = s;
      subs.forEach((f) => f());
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => void subs.delete(f);
    },
    replaced: [] as string[],
  };
});

vi.mock('next/navigation', async () => {
  const React = await import('react');
  return {
    usePathname: () => '/apps/',
    useSearchParams: () => new URLSearchParams(React.useSyncExternalStore(nav.subscribe, nav.get, nav.get)),
    useRouter: () => ({
      replace: (url: string) => {
        nav.replaced.push(url);
        nav.set(new URL(url, 'http://hub.test').search);
      },
      push: () => {},
    }),
  };
});

beforeEach(() => {
  stubWide(true);
  nav.set('');
  nav.replaced.length = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const find = (sel: string) =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });

function serve(o: { instances?: unknown; session?: ReturnType<typeof makeSession> } = {}) {
  return serveApps(
    {
      'GET /api/instances': () => json(o.instances ?? appsInstances),
      'GET /api/instances/ops': () => json(appsOps),
      'GET /api/drift': () => json(appsDrift),
      'GET /api/instances/missing-groups': () => json(appsMissingGroups),
      'GET /api/keycloak/user-sweep': () => json({ ...appsUserSweep, paused: true, reason: 'LLDAP lost users' }),
      'GET /api/instances/homeassistant/op': () => json(recordFor('homeassistant', 'op-ha')),
    },
    o.session
  );
}

const page = () => renderApps(<AppsRoute />);

/**
 * A next/link's href: the export's trailingSlash keeps the slash, the
 * tests' Link (no next.config) drops it.
 */
const href = (el: Element) => (el.getAttribute('href') || '').replace(/^\/apps(?=\?|$)/, '/apps/').replace(/^\/apps\/marketplace$/, '/apps/marketplace/');

describe('<AppsPage>', () => {
  it('renders in #tab-apps and #apps-root', async () => {
    serve({ session: makeSession({ bootstrap_admin: true }) });
    const { container } = page();
    const root = await find('#apps-root');
    const tab = document.querySelector('#tab-apps')!;
    expect(tab).toContainElement(root);
    await waitFor(() => expect(root.querySelectorAll('[data-inst-line]')).toHaveLength(11));
    // The alerts come first, in this order, then the table.
    await find('#missing-groups');
    await find('#user-sweep');
    const order = [...tab.querySelectorAll('#admin-hint, #user-sweep, #drift, #missing-groups, #apps-root')].map(
      (e) => e.id
    );
    expect(order).toEqual(['admin-hint', 'user-sweep', 'drift', 'missing-groups', 'apps-root']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('header line and Add app link', async () => {
    serve();
    page();
    const h1 = await screen.findByRole('heading', { level: 1, name: 'Apps' });
    const header = h1.closest('header')!;
    await waitFor(() =>
      expect(header).toHaveTextContent('11 instances of 10 apps · 6 running · 2 need attention · 1 operation running')
    );
    const add = header.querySelector('[data-add-app]')!;
    expect(add).toHaveTextContent('Add app');
    expect(add.tagName).toBe('A');
    expect(href(add)).toBe('/apps/marketplace/');
  });

  it('the phone header is the short line', async () => {
    stubWide(false);
    serve();
    page();
    const h1 = await screen.findByRole('heading', { level: 1, name: 'Apps' });
    await waitFor(() => expect(h1.closest('header')).toHaveTextContent('11 instances · 6 running · 2 need attention'));
  });

  it('filter chip, unknown filter note, Show every app', async () => {
    const user = userEvent.setup();
    // Marketplace → Show in Apps: a data-apps-filter link to ?filter=<template>.
    render(<AppsFilterLink template="nextcloud">Show in Apps</AppsFilterLink>);
    const link = screen.getByRole('link', { name: 'Show in Apps' });
    expect(link).toHaveAttribute('data-apps-filter', 'nextcloud');
    expect(href(link)).toBe('/apps/?filter=nextcloud');
    cleanup();

    serve();
    nav.set(new URL(href(link), 'http://hub.test').search);
    page();
    const chip = await find('[data-apps-chip]');
    expect(chip).toHaveTextContent('Showing Nextcloud only');
    const root = await find('#apps-root');
    await waitFor(() => expect(root.querySelectorAll('[data-inst-line]')).toHaveLength(2));
    expect(screen.getByRole('heading', { level: 1 }).closest('header')).toHaveTextContent('Showing 2 of 11 instances');

    const clear = chip.querySelector<HTMLButtonElement>('[data-apps-filter-clear]')!;
    expect(clear).toHaveAttribute('aria-label', 'Show every app');
    await user.click(clear);
    expect(nav.replaced).toEqual(['/apps/']);
    await waitFor(() => expect(root.querySelectorAll('[data-inst-line]')).toHaveLength(11));
    expect(document.querySelector('[data-apps-chip]')).toBeNull();

    // A template with no instances (gone from the catalog too): the note, never a toast.
    nav.set('?filter=photoprism');
    const chip2 = await find('[data-apps-chip]');
    expect(chip2).toHaveTextContent('Showing photoprism only');
    const header = screen.getByRole('heading', { level: 1 }).closest('header')!;
    expect(header).toHaveTextContent('Showing photoprism only');
    // As drawn: no Add app in this header.
    expect(header.querySelector('[data-add-app]')).toBeNull();
    const note = await screen.findByRole('heading', { name: 'photoprism has no instances any more.' });
    expect(document.querySelector('[data-sonner-toast]')).toBeNull();
    await user.click(within(note.parentElement!).getByRole('button', { name: 'Show every app' }));
    await waitFor(() => expect(document.querySelectorAll('[data-inst-line]')).toHaveLength(11));
  });

  it('empty: No apps installed yet', async () => {
    serve({ instances: [] });
    const { container } = page();
    const empty = await screen.findByRole('heading', { name: 'No apps installed yet' });
    const box = empty.parentElement!;
    expect(box).toHaveTextContent('“Add app” opens the Marketplace.');
    expect(href(within(box).getByRole('link', { name: 'Add app' }))).toBe('/apps/marketplace/');
    expect(screen.getByRole('heading', { level: 1 }).closest('header')).toHaveTextContent('No apps installed');
    expect((await axe(container, { ...AXE_RULES, rules: { ...AXE_RULES.rules, 'heading-order': { enabled: false } } })).violations).toEqual([]);
  });

  it('a read error shows inline', async () => {
    serveApps({
      'GET /api/instances': () => json({ error: 'the Hub is starting' }, 503),
      'GET /api/instances/ops': () => json({}),
      'GET /api/drift': () => json({ checked_at: appsDrift.checked_at, items: [] }),
      'GET /api/instances/missing-groups': () => json({ instances: [] }),
      'GET /api/keycloak/user-sweep': () => json(appsUserSweep),
    });
    page();
    const root = await find('#apps-root');
    expect(await within(root).findByRole('alert')).toHaveTextContent('the Hub is starting');
  });
});
