import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceView, VPNProviderView, VPNView } from '@portcullis/api';
import { VpnTab } from './vpn-tab';
import { AXE_RULES, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { pageInstances } from '../../test/fixtures/instance';
import { json, type Route } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const ID = 'netbird';
const netbird: InstanceView = { ...pageInstances[0]!, id: ID };
const BASE = `/api/instances/${ID}`;

/** instance-tabs.html's VPN frame: NetBird · Family, 14 (9 online), fresh, two left out, lea's NAS, two records to configure. */
function provider(o: Partial<VPNProviderView> = {}): VPNProviderView {
  return {
    id: ID,
    label: 'NetBird · Family',
    source: 'static',
    wired: true,
    stale: false,
    ranges: ['100.64.0.0/10'],
    devices: 14,
    online: 9,
    refreshed_at: '2026-12-22T08:01:00',
    last_error: '',
    compat: null,
    problems: [
      { id: 'pixel-old', reason: "its owner guest1 isn't in the VPN users group" },
      { id: 'laptop-x', reason: 'no person matches its NetBird user' },
    ],
    dns_manual: true,
    dns_acked: false,
    dns_error: '',
    dns_records: [
      { name: 'family.example.org', type: 'A', value: '100.64.0.1' },
      { name: 'photos.example.org', type: 'A', value: '100.64.0.1' },
    ],
    static: [{ ip: '100.64.0.20', user: 'lea', name: 'nas-lea' }],
    refresh: '60s',
    ...o,
  };
}

function vpnView(p: VPNProviderView = provider(), o: Partial<VPNView> = {}): VPNView {
  return {
    mode: 'apps',
    public_enrol: false,
    wg: { up: true, error: '' },
    builtin: { subnet: '10.8.0.0/24', port: 51820, devices: 6, online: 2 },
    providers: [p, { ...provider({ id: 'headscale', label: 'Headscale · Home' }) }],
    settings: { users_group: 'vpn_users', devices_per_person: 10, expiry: '90d' },
    failed_closed: [],
    reach: {
      photos: { mode: 'vpn', via: [ID], public_links: false },
      family: { mode: 'vpn', via: [ID], public_links: false },
      wiki: { mode: 'vpn', via: [ID, 'builtin'], public_links: false },
      chat: { mode: 'vpn', via: ['*'], public_links: false },
      blog: { mode: 'internet', via: [], public_links: false },
    },
    ...o,
  };
}

const noContent = () => new Response(null, { status: 204 });

function serve(o: { vpn?: VPNView; routes?: Record<string, Route> } = {}) {
  const view = o.vpn ?? vpnView();
  return servePage({ routes: { 'GET /api/vpn': () => json(view), ...o.routes } });
}

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 23, 9, 0, 0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');
async function ready() {
  return waitFor(() => {
    const el = q(`[data-vpn-provider="${ID}"]`);
    if (!el) throw new Error('no provider card');
    return el;
  });
}
const facts = () =>
  Array.from(q('[data-vpn-facts]')!.querySelectorAll('dt')).map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]);

describe('<VpnTab>', () => {
  it('vpn tab: facts, left out reasons, static rows, DNS', async () => {
    serve();
    const { container } = renderPage(<VpnTab inst={netbird} />);
    const card = await ready();

    // The provider card: its name, Use for Portcullis access (a static provider has no refresh) and Save….
    expect(within(card).getByRole('heading', { level: 2 })).toHaveTextContent('NetBird · Family');
    expect(screen.getByLabelText('Use for Portcullis access')).toBe(q('[data-vpn-wire]'));
    expect(q<HTMLInputElement>('[data-vpn-wire]')!.checked).toBe(true);
    expect(q('[data-vpn-refresh]')).toBeNull();
    expect(within(card).getByRole('button', { name: 'Save…' })).toHaveAttribute('data-vpn-act', 'wire');
    expect(card.querySelector('[data-vpn-result]')).toBeTruthy();

    // The facts, as drawn.
    expect(facts()).toEqual([
      ['Ranges', '100.64.0.0/10'],
      ['Devices', '14 (9 online)'],
      ['Map', 'fresh · refreshed 22 Dec 08:01'],
    ]);

    // Left out, with the Hub's reasons as words.
    const left = within(card).getByRole('table', { name: 'Left out of the map' });
    expect(within(left).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Device', 'Left out because']);
    expect(within(left).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([
      "pixel-oldits owner guest1 isn't in the VPN users group",
      'laptop-xno person matches its NetBird user',
    ]);

    // Static assignments: Address (mono, data-vpn-ip), Person, Device, Remove; then the Assign row.
    const stat = q('[data-vpn-static]')!;
    expect(within(stat).getByRole('heading', { level: 2 })).toHaveTextContent('Static assignments');
    const st = within(stat).getByRole('table', { name: 'Static assignments' });
    expect(within(st).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Address', 'Person', 'Device', 'Actions']);
    const ip = stat.querySelector('[data-vpn-ip]')!;
    expect(ip.tagName).toBe('CODE');
    expect(ip).toHaveTextContent('100.64.0.20');
    expect(within(st).getAllByRole('row')[1]).toHaveTextContent('100.64.0.20leanas-leaRemove');
    expect(within(st).getByRole('button', { name: 'Remove 100.64.0.20' })).toHaveAttribute('data-vpn-act', 'unassign');
    expect(q('[data-vpn-s-ip]')).toHaveAttribute('placeholder', 'address');
    expect(q('[data-vpn-s-user]')).toHaveAttribute('data-pick', 'person');
    expect(q('[data-vpn-s-user]')).toHaveAttribute('data-pick-population', '');
    expect(q('[data-vpn-s-name]')).toHaveAttribute('placeholder', 'device name');
    expect(within(stat).getByRole('button', { name: 'Assign…' })).toHaveAttribute('data-vpn-act', 'assign');

    // DNS: the sentence, Name / Type / Value, I configured them.
    const dns = q('[data-vpn-dns]')!;
    expect(within(dns).getByRole('heading', { level: 2 })).toHaveTextContent('DNS');
    expect(dns).toHaveTextContent('Configure these records in the app by hand, then acknowledge.');
    const rec = within(dns).getByRole('table', { name: 'DNS records' });
    expect(within(rec).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Name', 'Type', 'Value']);
    expect(within(rec).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([
      'family.example.orgA100.64.0.1',
      'photos.example.orgA100.64.0.1',
    ]);
    expect(within(dns).getByRole('button', { name: 'I configured them' })).toHaveAttribute('data-vpn-act', 'dns-ack');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a hook provider: the refresh, stale map, last error, the DNS hook failure, no static card', async () => {
    serve({
      vpn: vpnView(
        provider({
          source: 'hook',
          stale: true,
          refresh: '90s',
          refreshed_at: '2025-11-02T07:05:00',
          last_error: 'the map hook timed out',
          problems: [],
          dns_manual: false,
          dns_error: 'exit status 2',
          static: [],
        })
      ),
    });
    renderPage(<VpnTab inst={netbird} />);
    await ready();
    expect(screen.getByLabelText('refresh')).toBe(q('[data-vpn-refresh]'));
    expect(q<HTMLInputElement>('[data-vpn-refresh]')!.value).toBe('90s');
    expect(facts()).toEqual([
      ['Ranges', '100.64.0.0/10'],
      ['Devices', '14 (9 online)'],
      ['Map', 'stale · refreshed 2 Nov 2025 07:05'],
      ['Last error', 'the map hook timed out'],
    ]);
    expect(screen.queryByRole('table', { name: 'Left out of the map' })).toBeNull();
    expect(q('[data-vpn-static]')).toBeNull();
    expect(q('[data-vpn-dns]')).toHaveTextContent('The DNS hook failed: exit status 2');
    expect(q('[data-vpn-act="dns-ack"]')).toBeNull();
  });

  it('not wired, acknowledged DNS, and an app with no VPN', async () => {
    serve({ vpn: vpnView(provider({ wired: false, refreshed_at: null, dns_acked: true })) });
    renderPage(<VpnTab inst={netbird} />);
    await ready();
    expect(facts()[2]).toEqual(['Map', 'not wired']);
    expect(q('[data-vpn-dns]')).toHaveTextContent('Acknowledged.');
    expect(q('[data-vpn-act="dns-ack"]')).toBeNull();
    cleanup();

    serve();
    renderPage(<VpnTab inst={{ ...netbird, id: 'gitea' }} />);
    expect(await screen.findByText('This app has no VPN.')).toBeTruthy();
  });

  it('a read error shows inline', async () => {
    serve({ routes: { 'GET /api/vpn': () => json({ error: 'the VPN state is unreadable' }, 400) } });
    renderPage(<VpnTab inst={netbird} />);
    const err = await waitFor(() => {
      const el = q('[data-vpn-tab-error]');
      if (!el) throw new Error('no error');
      return el;
    });
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('the VPN state is unreadable');
  });

  it('wire on asks with the access sentence; wire off lists the apps that become unreachable', async () => {
    const user = userEvent.setup();
    const view = vpnView(provider({ source: 'hook', wired: false }));
    const sent = serve({
      vpn: view,
      // GET /api/vpn then answers what the PUT stored, as the Hub does.
      routes: {
        [`PUT ${BASE}/vpn-provider`]: async (req) => {
          const b = (await req.json()) as { wired: boolean; refresh: string };
          view.providers[0] = { ...view.providers[0]!, wired: b.wired, refresh: b.refresh };
          return json({ instance: ID, wired: b.wired });
        },
      },
    });
    renderPage(<VpnTab inst={netbird} />);
    await ready();
    const wire = () => q<HTMLInputElement>('[data-vpn-wire]')!;
    const save = () => screen.getByRole('button', { name: 'Save…' });
    expect(save()).toHaveAttribute('data-vpn-act', 'wire');
    expect(q<HTMLInputElement>('[data-vpn-refresh]')!.value).toBe('60s');

    // On: the access sentence; Cancel has the focus and sends nothing.
    await user.click(wire());
    await user.clear(q<HTMLInputElement>('[data-vpn-refresh]')!);
    await user.type(q<HTMLInputElement>('[data-vpn-refresh]')!, '2m');
    await user.click(save());
    let dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: `Use ${ID} for Portcullis access?` })).toBeTruthy();
    expect(dlg).toHaveTextContent(
      'Its devices become a way into VPN-only apps (still behind sign-in and bound to their owners).'
    );
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dlg).getByRole('button', { name: 'Confirm' }).className).not.toContain('bg-danger');
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    await user.click(save());
    dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]).toEqual({ method: 'PUT', path: `${BASE}/vpn-provider`, query: '', body: { wired: true, refresh: '2m' } });
    expect(await within(q('[data-vpn-result]')!).findByText('Saved.')).toBeTruthy();
    await waitFor(() => expect(q<HTMLInputElement>('[data-vpn-refresh]')!.value).toBe('2m'));
    expect(wire().checked).toBe(true);

    // Off: the apps that accept only this provider, sorted, and a red approve.
    await user.click(wire());
    await user.click(save());
    dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: `Stop using ${ID} for Portcullis access?` })).toBeTruthy();
    expect(dlg).toHaveTextContent(`These apps accept only ${ID} and become unreachable: family, photos.`);
    expect(Array.from(dlg.querySelectorAll('code')).map((c) => c.textContent)).toEqual(['family', 'photos']);
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(dlg).queryByRole('button', { name: 'Confirm' })).toBeNull();
    expect(within(dlg).getByRole('button', { name: 'Stop using it' }).className).toContain('bg-danger');
    await user.click(within(dlg).getByRole('button', { name: 'Stop using it' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    expect(writes(sent)[1]!.body).toEqual({ wired: false, refresh: '2m' });
  });

  it('wire off with no app depending on it has no list; a refusal shows in the result', async () => {
    const user = userEvent.setup();
    const sent = serve({
      vpn: vpnView(provider(), { reach: { chat: { mode: 'vpn', via: ['*'], public_links: false } } }),
      routes: { [`PUT ${BASE}/vpn-provider`]: () => json({ error: 'netbird is not a VPN provider' }, 400) },
    });
    renderPage(<VpnTab inst={netbird} />);
    await ready();
    await user.click(q('[data-vpn-wire]')!);
    await user.click(screen.getByRole('button', { name: 'Save…' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg).not.toHaveTextContent('become unreachable');
    await user.click(within(dlg).getByRole('button', { name: 'Stop using it' }));
    // A static provider sends no refresh.
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]!.body).toEqual({ wired: false, refresh: '' });
    const alert = await within(q('[data-vpn-result]')!).findByRole('alert');
    expect(alert).toHaveTextContent('netbird is not a VPN provider');
    expect(q<HTMLInputElement>('[data-vpn-wire]')!.checked).toBe(false);
  });

  it('assign asks, then PUT; refusal kept in the row', async () => {
    const user = userEvent.setup();
    let answer: () => Response = () =>
      json({ error: "100.65.0.9 is outside netbird's ranges (100.64.0.0/10)" }, 400);
    const sent = serve({ routes: { [`PUT ${BASE}/vpn-static/100.65.0.9`]: () => answer() } });
    renderPage(<VpnTab inst={netbird} />);
    await ready();
    const ipBox = () => q<HTMLInputElement>('[data-vpn-s-ip]')!;
    const userBox = () => q<HTMLInputElement>('[data-vpn-s-user]')!;
    const nameBox = () => q<HTMLInputElement>('[data-vpn-s-name]')!;
    const assign = () => screen.getByRole('button', { name: 'Assign…' });
    expect(assign()).toHaveAttribute('data-vpn-act', 'assign');
    expect(userBox()).toHaveAttribute('data-pick', 'person');

    // Nothing typed: said in the row, nothing asked or sent.
    await user.click(assign());
    expect(within(q('[data-vpn-assign]')!).getByRole('alert')).toHaveTextContent(
      'Type the address, the person and the device name.'
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.type(ipBox(), '100.65.0.9');
    await user.type(userBox(), 'tom');
    await user.keyboard('{Escape}');
    await user.type(nameBox(), 'pi-tom');
    expect(within(q('[data-vpn-assign]')!).queryByRole('alert')).toBeNull();

    // The confirm's words; Cancel sends nothing.
    await user.click(assign());
    let dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Assign 100.65.0.9?' })).toBeTruthy();
    expect(dlg).toHaveTextContent("Traffic from 100.65.0.9 counts as tom's device pi-tom.");
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    // Refused: the Hub's words in the row, and every typed value kept.
    await user.click(assign());
    dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]).toEqual({
      method: 'PUT',
      path: `${BASE}/vpn-static/100.65.0.9`,
      query: '',
      body: { user: 'tom', name: 'pi-tom' },
    });
    const alert = await within(q('[data-vpn-assign]')!).findByRole('alert');
    expect(alert).toHaveTextContent("100.65.0.9 is outside netbird's ranges (100.64.0.0/10)");
    expect(ipBox().value).toBe('100.65.0.9');
    expect(userBox().value).toBe('tom');
    expect(nameBox().value).toBe('pi-tom');
    for (const box of [ipBox(), userBox(), nameBox()]) {
      expect(box).toHaveAttribute('aria-describedby', alert.id);
      expect(box).toHaveAttribute('aria-invalid', 'true');
    }
    expect(q('[data-vpn-result]')!.textContent).toBe('');

    // Accepted: the row clears and the view is read again.
    answer = noContent;
    const reads = sent.filter((s) => s.path === '/api/vpn').length;
    await user.click(assign());
    dlg = await screen.findByRole('dialog');
    await user.click(within(dlg).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    await waitFor(() => expect(ipBox().value).toBe(''));
    expect(userBox().value).toBe('');
    expect(nameBox().value).toBe('');
    expect(within(q('[data-vpn-assign]')!).queryByRole('alert')).toBeNull();
    expect(ipBox()).not.toHaveAttribute('aria-invalid');
    await waitFor(() => expect(sent.filter((s) => s.path === '/api/vpn').length).toBeGreaterThan(reads));
  });

  it('assign encodes an IPv6 address once in the PUT path', async () => {
    const user = userEvent.setup();
    const v6 = 'fd00:abcd::30';
    const sent = serve({ routes: { [`PUT ${BASE}/vpn-static/fd00%3Aabcd%3A%3A30`]: noContent } });
    renderPage(<VpnTab inst={netbird} />);
    await ready();
    await user.type(q<HTMLInputElement>('[data-vpn-s-ip]')!, v6);
    await user.type(q<HTMLInputElement>('[data-vpn-s-user]')!, 'lea');
    await user.keyboard('{Escape}');
    await user.type(q<HTMLInputElement>('[data-vpn-s-name]')!, 'phone-lea');
    await user.click(screen.getByRole('button', { name: 'Assign…' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: `Assign ${v6}?` })).toBeTruthy();
    await user.click(within(dlg).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]).toEqual({
      method: 'PUT',
      path: `${BASE}/vpn-static/fd00%3Aabcd%3A%3A30`,
      query: '',
      body: { user: 'lea', name: 'phone-lea' },
    });
    expect(writes(sent)[0]!.path).toBe(`${BASE}/vpn-static/${encodeURIComponent(v6)}`);
  });

  it('remove encodes the IP', async () => {
    const user = userEvent.setup();
    const v6 = 'fd00:abcd::20';
    let answer: () => Response = () => json({ error: 'fd00:abcd::20 is not assigned' }, 404);
    const sent = serve({
      vpn: vpnView(provider({ static: [{ ip: v6, user: 'lea', name: 'nas-lea' }] })),
      // The route is the path as it goes on the wire: encoded exactly once.
      routes: { [`DELETE ${BASE}/vpn-static/fd00%3Aabcd%3A%3A20`]: () => answer() },
    });
    renderPage(<VpnTab inst={netbird} />);
    await ready();
    const remove = () => screen.getByRole('button', { name: 'Remove ' + v6 });
    expect(remove()).toHaveAttribute('data-vpn-act', 'unassign');
    expect(q('[data-vpn-ip]')).toHaveTextContent(v6);
    await user.click(remove());
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]).toEqual({
      method: 'DELETE',
      path: `${BASE}/vpn-static/${encodeURIComponent(v6)}`,
      query: '',
      body: undefined,
    });
    // A refusal shows in its row.
    const row = within(q('[data-vpn-static]')!).getAllByRole('row')[1]!;
    expect(await within(row).findByRole('alert')).toHaveTextContent('fd00:abcd::20 is not assigned');

    answer = noContent;
    await user.click(remove());
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    expect(writes(sent)[1]!.path).toBe(`${BASE}/vpn-static/fd00%3Aabcd%3A%3A20`);
    await waitFor(() => expect(within(row).queryByRole('alert')).toBeNull());
  });

  it('dns ack posts', async () => {
    const user = userEvent.setup();
    const view = vpnView();
    let answer = (): Response => json({ error: 'netbird has no records to acknowledge' }, 409);
    const sent = serve({
      vpn: view,
      routes: {
        [`POST ${BASE}/vpn-dns/ack`]: () => {
          const r = answer();
          if (r.status === 204) view.providers[0]!.dns_acked = true;
          return r;
        },
      },
    });
    renderPage(<VpnTab inst={netbird} />);
    await ready();
    const dns = q('[data-vpn-dns]')!;
    expect(within(dns).getByRole('button', { name: 'I configured them' })).toHaveAttribute('data-vpn-act', 'dns-ack');
    await user.click(within(dns).getByRole('button', { name: 'I configured them' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    expect(writes(sent)[0]).toEqual({ method: 'POST', path: `${BASE}/vpn-dns/ack`, query: '', body: undefined });
    expect(await within(dns).findByRole('alert')).toHaveTextContent('netbird has no records to acknowledge');

    answer = noContent;
    await user.click(within(dns).getByRole('button', { name: 'I configured them' }));
    await waitFor(() => expect(writes(sent)).toHaveLength(2));
    // Read again: acknowledged.
    expect(await within(dns).findByText('Acknowledged.')).toBeTruthy();
    expect(within(dns).queryByRole('button', { name: 'I configured them' })).toBeNull();
  });

  it('phone: the confirm and the tables stack', async () => {
    stubWide(false);
    const user = userEvent.setup();
    serve();
    const { container } = renderPage(<VpnTab inst={netbird} />);
    const card = await ready();

    // Left out and static assignments are stacked rows, not tables.
    expect(screen.queryByRole('table', { name: 'Left out of the map' })).toBeNull();
    expect(screen.queryByRole('table', { name: 'Static assignments' })).toBeNull();
    const left = within(card).getByRole('list', { name: 'Left out of the map' });
    expect(within(left).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      "pixel-oldits owner guest1 isn't in the VPN users group",
      'laptop-xno person matches its NetBird user',
    ]);
    const stat = q('[data-vpn-static]')!;
    const rows = within(within(stat).getByRole('list', { name: 'Static assignments' })).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('100.64.0.20lea · nas-leaRemove');
    expect(within(rows[0]!).getByRole('button', { name: 'Remove 100.64.0.20' })).toHaveAttribute('data-vpn-act', 'unassign');
    // The Assign row is one column on the phone (four only from md up).
    const grid = q('[data-vpn-s-ip]')!.parentElement!;
    expect(grid.className).toContain('grid-cols-1');
    expect(grid.className).toContain('md:grid-cols-[');
    // The cards stack (two columns only from lg up).
    expect(q('[data-vpn-tab]')!.className).toMatch(/(^| )grid( |$)/);
    expect(q('[data-vpn-tab]')!.className).toContain('lg:grid-cols-2');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The confirm's buttons stack on the phone (side by side only from sm up).
    await user.click(q('[data-vpn-wire]')!);
    await user.click(within(card).getByRole('button', { name: 'Save…' }));
    const dlg = await screen.findByRole('dialog');
    const footer = within(dlg).getByRole('button', { name: 'Cancel' }).parentElement!;
    expect(footer).toContainElement(within(dlg).getByRole('button', { name: 'Stop using it' }));
    expect(footer.className).toContain('flex-col-reverse');
    expect(footer.className).toContain('sm:flex-row');
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
  });

  it('passes axe (desktop, hook provider)', async () => {
    serve({ vpn: vpnView(provider({ source: 'hook', dns_manual: false, stale: true })) });
    const { container } = renderPage(<VpnTab inst={netbird} />);
    await ready();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
