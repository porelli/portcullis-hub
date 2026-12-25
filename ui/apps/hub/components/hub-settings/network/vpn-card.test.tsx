/**
 * Plan 7b Task 9: Settings → Network → VPN (was web/index.html 5604–5640,
 * loadVPNSettings): the facts, Plan 3f's settings form on the card footer
 * and the VPN providers, mounted in #vpn-settings-root.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { LocalNetworksView, VPNProviderView, VPNView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, linkHref, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { NAV_COUNTS_KEY } from '../../../lib/nav/queries';
import { NetworkSection } from '../sections/network';
import { NetworkVpnCard } from './vpn-card';
import { renderNetwork, serveNetwork, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const NETS: LocalNetworksView = { networks: ['192.168.0.0/16'], default: false, notes: [] };

function provider(o: Partial<VPNProviderView> & { id: string; label: string }): VPNProviderView {
  return {
    source: 'app',
    wired: true,
    stale: false,
    ranges: [],
    devices: 0,
    online: 0,
    refreshed_at: null,
    last_error: '',
    compat: null,
    problems: [],
    dns_manual: false,
    dns_acked: false,
    dns_error: '',
    dns_records: [],
    static: [],
    refresh: '',
    ...o,
  };
}

/** The mockup's three providers. */
const PROVIDERS: VPNProviderView[] = [
  provider({ id: 'builtin', label: 'Portcullis VPN (built-in)', source: 'built-in', ranges: ['10.8.0.0/24'], devices: 6 }),
  provider({ id: 'headscale', label: 'Headscale · Home', ranges: ['100.64.0.0/10'], devices: 4, stale: true }),
  provider({ id: 'netbird', label: 'NetBird · Family', wired: false }),
];

/** settings-network.html's VPN card. */
function vpnView(o: Partial<VPNView> = {}): VPNView {
  return {
    mode: 'apps',
    public_enrol: false,
    wg: { up: true, error: '' },
    builtin: { subnet: '10.8.0.0/24', port: 51820, devices: 6, online: 2 },
    providers: PROVIDERS,
    settings: { users_group: 'vpn_users', devices_per_person: 10, expiry: '90d' },
    failed_closed: [],
    reach: {},
    ...o,
  };
}

const facts = () => document.querySelector<HTMLElement>('[data-vpn-facts]')!;
const fact = (term: string) => {
  const dt = [...facts().querySelectorAll('dt')].find((d) => d.textContent === term);
  return dt ? (dt.nextElementSibling as HTMLElement) : null;
};
const save = () => document.querySelector<HTMLButtonElement>('button[data-vpn-settings-save]')!;
const discard = () => within(document.querySelector<HTMLElement>('#vpn')!).getByRole('button', { name: 'Discard' }) as HTMLButtonElement;
/** The section's #vpn-settings-root, once the section has drawn it. */
const vpnRoot = (container: HTMLElement) =>
  waitFor(() => {
    const el = container.querySelector<HTMLElement>('#vpn-settings-root');
    if (!el) throw new Error('no #vpn-settings-root');
    return el;
  });
const words = (root: HTMLElement) => root.querySelector('[data-card-changes]')!.textContent;

describe('NetworkVpnCard', () => {
  it('facts, form and providers in #vpn-settings-root', async () => {
    serveNetwork({ 'GET /api/settings/local-networks': () => json(NETS), 'GET /api/vpn': () => json(vpnView()) });
    const { container } = renderNetwork(<NetworkSection query={new URLSearchParams('section=network')} />);
    const root = await vpnRoot(container);
    const card = await within(root).findByRole('region', { name: 'VPN' });
    expect(card.id).toBe('vpn');
    await within(card).findByText('Mode');
    expect(card).toHaveTextContent(
      'Who may use Portcullis VPNs, how many built-in devices each person may have and for how long, and the VPN providers.'
    );

    // The facts, as drawn.
    expect(fact('Mode')!.textContent).toBe(
      'apps · public enrolment off (set on the server: ./portcullis vpn mode apps|admin|server)'
    );
    expect(fact('VPN service')!.textContent).toBe('up');
    expect(fact('Built-in VPN')!.textContent).toBe('10.8.0.0/24, UDP port 51820, 6 devices');
    expect(fact('Stopped (fail closed)')).toBeNull();

    // Plan 3f's form, inside the card, on the card footer.
    const form = root.querySelector<HTMLElement>('[data-vpn-settings]')!;
    expect(card.contains(form)).toBe(true);
    expect(within(form).getByLabelText('VPN users group')).toHaveValue('vpn_users');
    expect(form).toHaveTextContent('Empty: every person.');
    const exp = within(form).getByRole('radiogroup', { name: 'Device expiry' });
    expect(exp.id).toBe('vpn-expiry');
    expect(within(exp).getByRole('radio', { name: '90 days' })).toBeChecked();
    expect(words(card)).toBe('No changes');
    expect(save()).toBeDisabled();
    expect(discard()).toBeDisabled();

    // The providers: names open their VPN tab, ids in mono.
    expect(within(card).getByText('VPN providers')).toBeTruthy();
    const table = within(card).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Provider',
      'Source',
      'Wired',
      'Ranges',
      'Devices',
      'Map',
    ]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent))).toEqual([
      ['Portcullis VPN (built-in) builtin', 'built-in', 'yes', '10.8.0.0/24', '6', 'fresh'],
      ['Headscale · Home headscale', 'app', 'yes', '100.64.0.0/10', '4', 'stale'],
      ['NetBird · Family netbird', 'app', 'no', '—', '0', ''],
    ]);
    expect(linkHref(within(card).getByRole('link', { name: 'Portcullis VPN (built-in)' }))).toBe(
      '/apps/instance/?id=builtin&tab=vpn'
    );
    expect(linkHref(within(card).getByRole('link', { name: 'Headscale · Home' }))).toBe(
      '/apps/instance/?id=headscale&tab=vpn'
    );
    expect(card).toHaveTextContent(
      'A provider’s name opens its VPN tab (wire it, the map, static assignments). Everyone’s devices: Access → VPN devices.'
    );
    expect(linkHref(within(card).getByRole('link', { name: 'Access → VPN devices' }))).toBe('/access/?section=vpn');
    expect((await axe(card, AXE_RULES)).violations).toEqual([]);
  });

  it('service down and an app stopped fail closed', async () => {
    stubWide(false);
    const hostile = '<img src=x onerror=alert(1)>';
    serveNetwork({
      'GET /api/vpn': () =>
        json(
          vpnView({
            wg: { up: false, error: 'wg0: no such device' },
            builtin: null,
            failed_closed: ['oxicloud'],
            providers: [...PROVIDERS, provider({ id: 'odd', label: hostile, wired: false })],
          })
        ),
    });
    const { container } = renderNetwork(<NetworkVpnCard />);
    await screen.findByText('Mode');
    expect(fact('VPN service')!.textContent).toBe('down wg0: no such device (on the server: ./portcullis vpn init)');
    expect(fact('Built-in VPN')!.textContent).toBe('off');
    const stopped = fact('Stopped (fail closed)')!;
    expect(stopped.textContent).toBe('oxicloud unreachable VPN-only apps stop when their VPN is down.');

    // Below md: stacked cards, the same links.
    expect(screen.queryByRole('table')).toBeNull();
    const cards = [...container.querySelectorAll<HTMLElement>('[data-vpn-provider]')];
    expect(cards.map((c) => c.getAttribute('data-vpn-provider'))).toEqual(['builtin', 'headscale', 'netbird', 'odd']);
    expect(cards[0]).toHaveTextContent('wired');
    expect(cards[0]).toHaveTextContent('builtin · built-in');
    expect(cards[0]).toHaveTextContent('10.8.0.0/24 · 6 devices · map fresh');
    expect(cards[1]).toHaveTextContent('map stale');
    expect(cards[2]).toHaveTextContent('not wired');
    expect(cards[2]).not.toHaveTextContent('map');
    expect(linkHref(within(cards[1]!).getByRole('link', { name: 'Headscale · Home' }))).toBe(
      '/apps/instance/?id=headscale&tab=vpn'
    );
    // Server text is text.
    expect(within(cards[3]!).getByRole('link', { name: hostile })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a read error: Try again; the rest of the section still works', async () => {
    let fail = true;
    serveNetwork({
      'GET /api/settings/local-networks': () => json(NETS),
      'GET /api/vpn': () => (fail ? json({ error: 'the VPN state is unreadable' }, 500) : json(vpnView())),
    });
    const { container } = renderNetwork(<NetworkSection query={new URLSearchParams('section=network')} />);
    const root = await vpnRoot(container);
    const alert = await within(root).findByRole('alert', {}, { timeout: 4000 });
    expect(alert).toHaveTextContent("The VPN settings couldn't be loaded: 500 the VPN state is unreadable.");
    expect(root.querySelector('[data-vpn-settings]')).toBeNull();
    // The other cards still work.
    expect(await screen.findByRole('textbox', { name: 'Local networks' })).toBeTruthy();
    expect(await screen.findByText('team-b.example.org')).toBeTruthy();
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await within(root).findByText('Mode');
    expect(root.querySelector('[data-vpn-settings]')).not.toBeNull();
  });

  it('a save invalidates the VPN view and the Settings counts', async () => {
    const user = userEvent.setup();
    const view = vpnView();
    const sent = serveNetwork({
      'GET /api/vpn': () => json(view),
      'PUT /api/vpn/settings': async (req) => {
        view.settings = (await req.json()) as VPNView['settings'];
        return json(view.settings);
      },
    });
    const { client } = renderNetwork(<NetworkVpnCard />);
    const inv = vi.spyOn(client, 'invalidateQueries');
    await screen.findByText('Mode');
    await user.click(screen.getByRole('radio', { name: '1 year' }));
    expect(words(document.body)).toBe('1 change');
    await user.click(save());
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]!.body).toEqual({ users_group: 'vpn_users', devices_per_person: 10, expiry: '1y' });
    await waitFor(() => expect(words(document.body)).toBe('No changes'));
    const keys = () => inv.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    await waitFor(() =>
      expect(keys()).toEqual(expect.arrayContaining([JSON.stringify(['vpn']), JSON.stringify(NAV_COUNTS_KEY)]))
    );
  });

  it('impersonating: Save and Discard off, the provider links still work', async () => {
    const user = userEvent.setup();
    const sent = serveNetwork({ 'GET /api/vpn': () => json(vpnView()) }, { impersonating: true });
    const { container } = renderNetwork(<NetworkVpnCard />);
    await screen.findByText('Mode');
    await user.click(screen.getByRole('radio', { name: '30 days' }));
    await waitFor(() => expect(save()).toBeDisabled());
    expect(discard()).toBeDisabled();
    expect(save().closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
    expect(discard().closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
    await user.click(save());
    expect(writes(sent)).toHaveLength(0);
    expect(linkHref(screen.getByRole('link', { name: 'NetBird · Family' }))).toBe('/apps/instance/?id=netbird&tab=vpn');
    expect(linkHref(screen.getByRole('link', { name: 'Access → VPN devices' }))).toBe('/access/?section=vpn');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
