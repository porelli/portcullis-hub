/**
 * Plan 7b Task 6: <NetworkSection> (was the old #settings-network): the
 * three old roots in order after the jump links, the status line, and the
 * Portcullis MCP's deep links ?add=&provider= and ?token= (read once, then
 * the URL is /settings/?section=network; Review Focus 3).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { LocalNetworksView, VPNView } from '@portcullis/api';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { credInputs, renderNetwork, serveNetwork } from '../network/test-helpers';
import { NetworkSection } from './network';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const NETS: LocalNetworksView = { networks: ['192.168.0.0/16', '10.0.0.0/8', 'fd00::/8'], default: false, notes: [] };
const VPN = { mode: 'apps', wg: { up: true, error: '' }, builtin: { subnet: '10.99.0.0/24' } } as unknown as VPNView;

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function serve() {
  return serveNetwork({
    'GET /api/settings/local-networks': () => json(NETS),
    'GET /api/vpn': () => json(VPN),
  });
}

/** The section mounted at url, as the page mounts it (its query is the URL's). */
function renderAt(url: string) {
  window.history.replaceState(null, '', url);
  const query = new URLSearchParams(window.location.search);
  return renderNetwork(
    <SectionStatusProvider>
      <SectionStatusLine />
      <NetworkSection query={query} />
    </SectionStatusProvider>
  );
}

const here = () => window.location.pathname + window.location.search;

describe('<NetworkSection>', () => {
  it('roots in order and the jump links', async () => {
    serve();
    const { container } = renderAt('/settings/?section=network');
    await screen.findByText('team-b.example.org');
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual([
      'domains-root',
      'localnets-root',
      'vpn-settings-root',
    ]);
    const nav = screen.getByRole('navigation', { name: 'On this page' });
    expect(within(nav).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Domains', '#domains'],
      ['Local networks', '#localnets'],
      ['VPN', '#vpn'],
    ]);
    // Each jump target is its card, inside its root.
    expect(container.querySelector('#domains-root #domains')).not.toBeNull();
    expect(container.querySelector('#localnets-root #localnets')).not.toBeNull();
    expect(container.querySelector('#vpn-settings-root #vpn')).not.toBeNull();
    // The jump links come first.
    expect(nav.compareDocumentPosition(container.querySelector('#domains-root')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() =>
      expect(container.querySelector('[data-settings-status]')?.textContent).toBe(
        'example.org and 2 added domains, 1 needs attention · 3 local networks · VPN: apps mode, built-in VPN up'
      )
    );
    expect(here()).toBe('/settings/?section=network');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('deep links open the sheets once, then the URL is clean', async () => {
    // ?add=&provider=: the Add sheet filled in, the first credential field focused.
    serve();
    renderAt('/settings/?section=network&add=example.org&provider=hetzner');
    let sheet = await screen.findByRole('dialog', { name: 'Add a domain' });
    await waitFor(() => expect(credInputs().length).toBeGreaterThan(0));
    expect(here()).toBe('/settings/?section=network');
    expect((within(sheet).getByLabelText('Domain or subdomain') as HTMLInputElement).value).toBe('example.org');
    expect((within(sheet).getByLabelText('DNS provider') as HTMLSelectElement).value).toBe('hetzner');
    expect(sheet.textContent).toContain("Opened from your AI assistant's link");
    await waitFor(() => expect(document.activeElement).toBe(credInputs()[0]));
    // Once: closed, it stays closed.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    // ?token=: the Replace sheet for that domain, its row flashed for 2 s.
    serve();
    const r2 = renderAt('/settings/?section=network&token=team-b.example.org');
    sheet = await screen.findByRole('dialog', { name: 'Replace the DNS provider token' });
    expect(sheet.querySelector('[data-token-row="team-b.example.org"]')).not.toBeNull();
    expect(here()).toBe('/settings/?section=network');
    const row = r2.container.querySelector('[data-domain-row="team-b.example.org"]')!;
    expect(row.hasAttribute('data-flash')).toBe(true);
    expect(r2.container.querySelectorAll('[data-flash]')).toHaveLength(1);
    await waitFor(() => expect(row.hasAttribute('data-flash')).toBe(false), { timeout: 3000 });
    cleanup();

    // Unmatched: an unknown provider → the first, with the note.
    serve();
    renderAt('/settings/?section=network&add=team-c.example.org&provider=bogus');
    sheet = await screen.findByRole('dialog', { name: 'Add a domain' });
    await waitFor(() => expect(credInputs().length).toBeGreaterThan(0));
    expect((within(sheet).getByLabelText('Domain or subdomain') as HTMLInputElement).value).toBe('team-c.example.org');
    expect((within(sheet).getByLabelText('DNS provider') as HTMLSelectElement).value).toBe('cloudflare');
    expect(sheet.textContent).toContain('No DNS provider bogus: pick one.');
    expect(here()).toBe('/settings/?section=network');
    cleanup();

    // An unknown domain: the card says so (not a toast) and nothing opens.
    serve();
    const r4 = renderAt('/settings/?section=network&token=nope.example.org');
    await screen.findByText('No added domain nope.example.org.');
    expect(r4.container.querySelector('#domains')!.textContent).toContain('No added domain nope.example.org.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(here()).toBe('/settings/?section=network');
  });
});
