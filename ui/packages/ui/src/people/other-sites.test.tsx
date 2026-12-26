import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, within, cleanup } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { OtherSites } from './other-sites';
import { makeSession, mockApi, json, renderWithSession } from '../../test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSites(over: Parameters<typeof makeSession>[0]) {
  mockApi({ 'GET /api/session': () => json(makeSession({ listener: 'people', domain: 'example.org', ...over })) });
  return renderWithSession(
    <nav aria-label="Main">
      <OtherSites />
    </nav>
  );
}

describe('OtherSites', () => {
  it('the Portal for everyone, the Hub for admins, external links without opener or referrer', async () => {
    const { baseElement } = renderSites({ hub_url: 'https://hub.example.org/', roles: { admin: true, perms: [] } });
    const list = await screen.findByRole('list', { name: 'Portcullis sites' });
    expect(screen.getByText('Other sites')).toBeInTheDocument();
    const links = within(list).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('rel')])).toEqual([
      ['Portal', 'https://example.org/', 'noopener noreferrer'],
      ['Hub', 'https://hub.example.org/', 'noopener noreferrer'],
    ]);
    for (const a of links) expect(a.style.minHeight).toBe('var(--pc-touch)');
    expect((await axe(baseElement, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it('draws nothing when no site is usable', async () => {
    const { container } = renderSites({ domain: 'EVIL<x>', hub_url: 'https://hub.example.org/', roles: null });
    await vi.waitFor(() => expect(container.querySelector('nav')).not.toBeNull());
    expect(container.querySelector('nav')!.childElementCount).toBe(0);
  });
});
