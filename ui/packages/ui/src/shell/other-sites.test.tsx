import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, within, cleanup } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { OtherSites } from './other-sites';
import { makeSession, mockApi, json, renderWithSession } from '../../test/session-fixture';

let pathname = '/';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));

afterEach(() => {
  cleanup();
  pathname = '/';
  vi.unstubAllGlobals();
});

const URLS = { hub_url: 'https://hub.example.org/', people_url: 'https://people.example.org/' };

function renderSites(over: Parameters<typeof makeSession>[0], current: 'hub' | 'people' = 'people') {
  mockApi({ 'GET /api/session': () => json(makeSession({ listener: current, domain: 'example.org', ...over })) });
  return renderWithSession(
    <nav aria-label="Main">
      <OtherSites current={current} />
    </nav>
  );
}

const rows = (list: HTMLElement) =>
  within(list)
    .getAllByRole('link')
    .map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current'), a.getAttribute('rel')]);

describe('OtherSites', () => {
  it('Sites: Portal, Hub for admins, People (current) and Sign-in; the others without opener or referrer', async () => {
    const { baseElement } = renderSites({ ...URLS, roles: { admin: true, perms: [] } });
    const nav = await screen.findByRole('navigation', { name: 'Portcullis sites' });
    expect(within(nav).getByText('Sites')).toBeInTheDocument();
    expect(rows(nav)).toEqual([
      ['Portal', 'https://example.org/', null, 'noopener noreferrer'],
      ['Hub', 'https://hub.example.org/', null, 'noopener noreferrer'],
      ['People', 'https://people.example.org/', 'page', null],
      ['Sign-in', 'https://people.example.org/signin/', null, 'noopener noreferrer'],
    ]);
    for (const a of within(nav).getAllByRole('link')) {
      expect(a.style.minHeight).toBe('var(--pc-touch)');
      expect(a).toHaveAttribute('data-site');
    }
    expect((await axe(baseElement, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('people.<domain>: no Hub for a non-admin; Sign-in is current on /signin/', async () => {
    pathname = '/signin/';
    renderSites({ ...URLS, roles: { admin: false, perms: [] } });
    const nav = await screen.findByRole('navigation', { name: 'Portcullis sites' });
    expect(rows(nav).map(([l, , cur]) => [l, cur])).toEqual([
      ['Portal', null],
      ['People', null],
      ['Sign-in', 'page'],
    ]);
  });

  it('the Hub: Hub is the current site', async () => {
    renderSites({ ...URLS, roles: null }, 'hub');
    const nav = await screen.findByRole('navigation', { name: 'Portcullis sites' });
    expect(rows(nav).map(([l, , cur]) => [l, cur])).toEqual([
      ['Portal', null],
      ['Hub', 'page'],
      ['People', null],
      ['Sign-in', null],
    ]);
  });

  it('draws nothing when no site is usable', async () => {
    const { container } = renderSites({
      domain: 'EVIL<x>',
      hub_url: 'https://hub.example.org/',
      people_url: '',
      roles: null,
    });
    await vi.waitFor(() => expect(container.querySelector('nav')).not.toBeNull());
    expect(container.querySelector('nav')!.childElementCount).toBe(0);
  });
});
