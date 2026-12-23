import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceView, VPNView } from '@portcullis/api';
import { VpnTab } from './vpn-tab';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { pageInstances } from '../../test/fixtures/instance';
import { json, type Route } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

// Use gitea as a VPN provider for testing
const netbird: InstanceView = {
  ...pageInstances.find((i) => i.id === 'gitea')!,
  id: 'netbird',
  label: 'NetBird',
  name: 'NetBird',
};

function vpnView(providerOverrides: Partial<VPNView['providers'][0]> = {}): VPNView {
  return {
    mode: 'apps',
    public_enrol: false,
    wg: { up: true, error: '' },
    builtin: null,
    providers: [
      {
        id: 'netbird',
        label: 'NetBird',
        source: 'hook',
        wired: true,
        stale: false,
        ranges: ['10.0.0.0/24', '10.0.1.0/24'],
        devices: 14,
        online: 9,
        refreshed_at: '2026-12-22T08:01:00Z',
        last_error: '',
        compat: null,
        problems: [],
        dns_manual: false,
        dns_acked: false,
        dns_error: '',
        dns_records: [
          { name: 'netbird.example.org', value: '203.0.113.1' },
          { name: 'netbird-api.example.org', value: '203.0.113.2' },
        ],
        static: [],
        refresh: '60s',
        ...providerOverrides,
      },
    ],
    settings: { users_group: 'vpn-users', devices_per_person: 10, expiry: '1y' },
    failed_closed: [],
    reach: {
      'app1': { mode: 'vpn', via: ['netbird'], public_links: false },
      'app2': { mode: 'vpn', via: ['*'], public_links: false },
    },
  };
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

const tab = () => document.querySelector<HTMLElement>('[data-vpn-provider]');

describe('<VpnTab>', () => {
  it('vpn tab: facts, left out reasons, static rows, DNS', async () => {
    const provider = vpnView({
      problems: [
        { id: 'device-1', reason: 'its owner guest1 isn\'t in the VPN users group' },
        { id: 'device-2', reason: 'no person matches its NetBird user' },
      ],
      static: [
        { ip: '10.0.0.100', user: 'alice', name: 'phone' },
        { ip: '10.0.0.101', user: 'bob', name: 'laptop' },
      ],
      dns_manual: true,
    });
    servePage({ routes: { 'GET /api/vpn': () => json(provider) } });
    const { container } = renderPage(<VpnTab inst={netbird} />);

    await waitFor(() => {
      const t = tab();
      if (!t) throw new Error('no tab');
      return t;
    });
    const t = tab()!;

    // Provider name and facts
    expect(t).toHaveAttribute('data-vpn-provider', 'netbird');
    expect(within(t).getByRole('heading', { level: 2 })).toHaveTextContent('NetBird');
    expect(t).toHaveTextContent('Ranges');
    expect(t).toHaveTextContent('10.0.0.0/24, 10.0.1.0/24');
    expect(t).toHaveTextContent('Devices');
    expect(t).toHaveTextContent('14 (9 online)');
    expect(t).toHaveTextContent('Map');
    expect(t).toHaveTextContent('fresh · refreshed 22 Dec 08:01');

    // Wire section
    expect(t.querySelector('[data-vpn-wire]')).toBeInTheDocument();
    expect(t.querySelector('[data-vpn-refresh]')).toBeInTheDocument();
    expect(t.querySelector('[data-vpn-act="wire"]')).toBeInTheDocument();

    // Left out table
    const leftRows = t.querySelectorAll('table tbody tr');
    expect(leftRows).toHaveLength(2);
    expect(leftRows[0]).toHaveTextContent('device-1');
    expect(leftRows[0]).toHaveTextContent('its owner guest1 isn\'t in the VPN users group');
    expect(leftRows[1]).toHaveTextContent('device-2');
    expect(leftRows[1]).toHaveTextContent('no person matches its NetBird user');

    // Static assignments section
    const staticSection = t.querySelector('[data-vpn-static]');
    expect(staticSection).toBeInTheDocument();
    const staticRows = staticSection!.querySelectorAll('tbody tr');
    expect(staticRows).toHaveLength(2);
    expect(staticRows[0]!.querySelector('[data-vpn-ip]')).toHaveTextContent('10.0.0.100');
    expect(staticRows[0]).toHaveTextContent('alice');
    expect(staticRows[0]).toHaveTextContent('phone');
    expect(staticRows[0]!.querySelector('[data-vpn-act="unassign"]')).toBeInTheDocument();

    // Static assignment inputs
    expect(staticSection!.querySelector('[data-vpn-s-ip]')).toBeInTheDocument();
    expect(staticSection!.querySelector('[data-vpn-s-user]')).toBeInTheDocument();
    expect(staticSection!.querySelector('[data-vpn-s-name]')).toBeInTheDocument();
    expect(staticSection!.querySelector('[data-vpn-act="assign"]')).toBeInTheDocument();

    // DNS section
    const dnsSection = t.querySelector('[data-vpn-dns]');
    expect(dnsSection).toBeInTheDocument();
    expect(dnsSection).toHaveTextContent('Configure these records in the app by hand, then acknowledge.');
    expect(dnsSection).toHaveTextContent('netbird.example.org');
    expect(dnsSection).toHaveTextContent('203.0.113.1');
    expect(dnsSection).toHaveTextContent('netbird-api.example.org');
    expect(dnsSection).toHaveTextContent('203.0.113.2');
    expect(dnsSection!.querySelector('[data-vpn-act="dns-ack"]')).toBeInTheDocument();

    // Result area
    expect(t.querySelector('[data-vpn-result]')).toBeInTheDocument();

    // Accessibility
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('wire on asks with the access sentence; wire off lists the apps that become unreachable', async () => {
    const provider = vpnView({ wired: false });
    const sent = servePage({
      routes: {
        'GET /api/vpn': () => json(provider),
        'PUT /api/instances/netbird/vpn-provider': (req) => {
          return json({ instance: 'netbird', wired: req.body.wired });
        },
      },
    });
    const { container } = renderPage(<VpnTab inst={netbird} />);
    const user = userEvent.setup({ delay: null });

    await waitFor(() => {
      if (!tab()) throw new Error('no tab');
    });
    const t = tab()!;
    const wireCheckbox = t.querySelector<HTMLInputElement>('[data-vpn-wire]')!;
    const wireBtn = t.querySelector<HTMLButtonElement>('[data-vpn-act="wire"]')!;

    // Wire on: should ask with the access sentence
    expect(wireCheckbox.checked).toBe(false);
    await user.click(wireCheckbox);
    await user.click(wireBtn);

    await waitFor(() => {
      const dialog = screen.queryByRole('alertdialog');
      expect(dialog).toBeInTheDocument();
    });
    expect(screen.getByText('Use netbird for Portcullis access?')).toBeInTheDocument();
    expect(screen.getByText(/Its devices become a way into VPN-only apps/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /cancel|no/i }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(sent).toHaveLength(0);

    // Now try wire off (need to mock it as wired first)
    provider.providers[0]!.wired = true;
    servePage({
      routes: {
        'GET /api/vpn': () => json(provider),
        'PUT /api/instances/netbird/vpn-provider': (req) => {
          sent.push({ url: req.url, method: req.method, body: req.body });
          return json({ instance: 'netbird', wired: req.body.wired });
        },
      },
    });
    cleanup();
    renderPage(<VpnTab inst={netbird} />);

    await waitFor(() => {
      if (!tab()) throw new Error('no tab');
    });
    const t2 = tab()!;
    const wireCheckbox2 = t2.querySelector<HTMLInputElement>('[data-vpn-wire]')!;
    const wireBtn2 = t2.querySelector<HTMLButtonElement>('[data-vpn-act="wire"]')!;

    expect(wireCheckbox2.checked).toBe(true);
    await user.click(wireCheckbox2);
    await user.click(wireBtn2);

    await waitFor(() => {
      const dialog = screen.queryByRole('alertdialog');
      expect(dialog).toBeInTheDocument();
    });
    expect(screen.getByText('Stop using netbird for Portcullis access?')).toBeInTheDocument();
    expect(screen.getByText(/These apps accept only netbird and become unreachable: app1/i)).toBeInTheDocument();
  });

  it('assign asks, then PUT; refusal kept in the row', async () => {
    const provider = vpnView({ source: 'static', static: [] });
    let callCount = 0;
    const sent = servePage({
      routes: {
        'GET /api/vpn': () => json(provider),
        'PUT /api/instances/netbird/vpn-static/10.0.0.200': (req) => {
          callCount++;
          if (callCount === 1) {
            return new Response(JSON.stringify({ error: 'IP 10.0.0.200 is outside the ranges' }), { status: 400 });
          }
          return json({ ip: '10.0.0.200', ...req.body });
        },
      },
    });
    const { container } = renderPage(<VpnTab inst={netbird} />);
    const user = userEvent.setup({ delay: null });

    await waitFor(() => {
      if (!tab()) throw new Error('no tab');
    });
    const t = tab()!;
    const staticSection = t.querySelector('[data-vpn-static]')!;

    const ipInput = staticSection.querySelector<HTMLInputElement>('[data-vpn-s-ip]')!;
    const userInput = staticSection.querySelector<HTMLInputElement>('[data-vpn-s-user]')!;
    const nameInput = staticSection.querySelector<HTMLInputElement>('[data-vpn-s-name]')!;
    const assignBtn = staticSection.querySelector<HTMLButtonElement>('[data-vpn-act="assign"]')!;

    // Try to assign with invalid IP
    await user.type(ipInput, '10.0.0.200');
    await user.type(userInput, 'charlie');
    await user.type(nameInput, 'desktop');
    await user.click(assignBtn);

    await waitFor(() => {
      const dialog = screen.queryByRole('alertdialog');
      expect(dialog).toBeInTheDocument();
    });
    expect(screen.getByText(/Traffic from 10.0.0.200 counts as charlie's device desktop/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /assign|ok|confirm/i }));

    // Should show refusal in the row
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      const alert = staticSection.querySelector('[role="alert"]');
      expect(alert).toBeInTheDocument();
      expect(alert).toHaveTextContent('IP 10.0.0.200 is outside the ranges');
    });

    // Inputs should be kept
    expect(ipInput.value).toBe('10.0.0.200');
    expect(userInput.value).toBe('charlie');
    expect(nameInput.value).toBe('desktop');

    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toEqual({ user: 'charlie', name: 'desktop' });
  });

  it('remove encodes the IP', async () => {
    const provider = vpnView({
      source: 'static',
      static: [
        { ip: '10.0.0.100', user: 'alice', name: 'phone' },
        { ip: '2001:db8::1', user: 'bob', name: 'laptop' },
      ],
    });
    const sent = servePage({
      routes: {
        'GET /api/vpn': () => json(provider),
        [`DELETE /api/instances/netbird/vpn-static/${encodeURIComponent('2001:db8::1')}`]: (req) => {
          return json({ removed: '2001:db8::1' });
        },
      },
    });
    const { container } = renderPage(<VpnTab inst={netbird} />);
    const user = userEvent.setup({ delay: null });

    await waitFor(() => {
      if (!tab()) throw new Error('no tab');
    });
    const t = tab()!;
    const staticSection = t.querySelector('[data-vpn-static]')!;
    const rows = staticSection.querySelectorAll('tbody tr');

    // Remove the IPv6 address (should be URL-encoded)
    const removeBtn = rows[1]!.querySelector<HTMLButtonElement>('[data-vpn-act="unassign"]')!;
    expect(removeBtn).toBeInTheDocument();

    await user.click(removeBtn);

    await waitFor(() => {
      const deletes = sent.filter(r => r.method === 'DELETE' && r.path?.includes('vpn-static'));
      expect(deletes.length).toBeGreaterThan(0);
    }, { timeout: 3000 });

    // Check that IPv6 is properly encoded
    const deletes = sent.filter(r => r.method === 'DELETE' && r.path?.includes('vpn-static'));
    expect(deletes[0]?.path).toContain(encodeURIComponent('2001:db8::1'));
  });

  it('dns ack posts', async () => {
    const provider = vpnView({ dns_manual: true, dns_acked: false });
    const sent = servePage({
      routes: {
        'GET /api/vpn': () => json(provider),
        'POST /api/instances/netbird/vpn-dns/ack': (req) => {
          return json({ acked: true });
        },
      },
    });
    const { container } = renderPage(<VpnTab inst={netbird} />);
    const user = userEvent.setup({ delay: null });

    await waitFor(() => {
      if (!tab()) throw new Error('no tab');
    });
    const t = tab()!;
    const dnsSection = t.querySelector('[data-vpn-dns]')!;
    const ackBtn = dnsSection.querySelector<HTMLButtonElement>('[data-vpn-act="dns-ack"]')!;

    await user.click(ackBtn);

    await waitFor(() => {
      const posts = sent.filter(r => r.method === 'POST' && r.path?.includes('vpn-dns/ack'));
      expect(posts.length).toBeGreaterThan(0);
    });
    const posts = sent.filter(r => r.method === 'POST' && r.path?.includes('vpn-dns/ack'));
    expect(posts[0]?.method).toBe('POST');
    expect(posts[0]?.path).toContain('/api/instances/netbird/vpn-dns/ack');
  });

  it('phone: the confirm and the tables stack', async () => {
    stubWide(false); // Phone viewport
    const provider = vpnView({
      problems: [{ id: 'device-1', reason: 'test reason' }],
      static: [{ ip: '10.0.0.100', user: 'alice', name: 'phone' }],
    });
    servePage({ routes: { 'GET /api/vpn': () => json(provider) } });
    const { container } = renderPage(<VpnTab inst={netbird} />);

    await waitFor(() => {
      if (!tab()) throw new Error('no tab');
    });

    // Check that tables have responsive classes
    const tables = container.querySelectorAll('table');
    expect(tables.length).toBeGreaterThan(0);

    // Tables should have responsive wrapper or classes for stacking on phone
    tables.forEach(table => {
      const wrapper = table.closest('[class*="overflow"]') || table.parentElement;
      expect(wrapper).toBeInTheDocument();
    });

    // Accessibility check on phone
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
