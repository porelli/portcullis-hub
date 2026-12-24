/**
 * Plan 6 Task 10: <VPNDevices> (was access.js renderVPN()), the port of
 * TestAccessVPNRemoveConfirms: every device as text, Remove only on a
 * built-in device, the remove dialog (was confirm()), the manage link and
 * a refusal under its row.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { json, makeSession } from '../../../../packages/ui/test/session-fixture';
import { freezeDate, renderSSH, serveSSH, writes } from '../ssh/test-helpers';
import { EMPTY_PARAMS } from './slots';
import { vpnDevice } from './test-fixtures';
import { VPNDevices } from './vpn-devices';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  freezeDate();
  stubWide(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const SESSION = { 'GET /api/session': () => json(makeSession({ people_url: 'https://people.example.org/' })) };

/** The old test's two devices, plus a provider device with a known and an unknown route. */
function devices() {
  return [
    vpnDevice({
      id: 'd1',
      user: 'alice',
      name: 'Laptop <b>',
      provider_label: 'Built-in',
      address: '10.8.0.2',
      last_seen: '2026-11-20T10:00:00Z',
      online: true,
      managed: true,
    }),
    vpnDevice({
      id: 'd2',
      user: 'bob',
      name: 'Phone',
      provider: 'netbird',
      provider_label: 'NetBird',
      address: '100.64.0.3',
      managed: false,
      manage: { route: '/apps/instance/', params: { id: 'netbird', tab: 'vpn' }, label: 'Manage in NetBird' },
    }),
    vpnDevice({
      id: 'd3',
      user: 'carla',
      name: 'Tablet',
      provider: 'tailnet',
      provider_label: 'Tailnet',
      address: '',
      expires: '2027-03-20T10:00:00Z',
      managed: false,
      manage: { route: '/no-such-page/', params: {}, label: 'Manage in Tailnet' },
    }),
  ];
}

async function mount(list = devices(), routes = {}) {
  const sent = serveSSH({ ...SESSION, 'GET /api/vpn/devices': () => json(list), ...routes });
  const r = renderSSH(<VPNDevices params={EMPTY_PARAMS} go={vi.fn()} />);
  await waitFor(() => expect(document.querySelectorAll('[data-vpn-device]').length).toBe(list.length));
  return { ...r, sent };
}

const row = (id: string) => document.querySelector<HTMLElement>(`[data-vpn-device="${id}"]`)!;
const cells = (id: string) => Array.from(row(id).querySelectorAll('td')).map((td) => td.textContent!.trim());

describe('<VPNDevices>', () => {
  it('lists every device as text; Remove only on built-in', async () => {
    const { container } = await mount();
    expect(screen.getByText("Every person's VPN devices on every provider.")).toBeTruthy();
    expect(
      screen.getByText("Built-in devices can be removed here. A provider app's devices are managed in that app.")
    ).toBeTruthy();
    // The hostile name is a text node, never markup.
    expect(screen.getByText('Laptop <b>')).toBeTruthy();
    expect(container.querySelector('b')).toBeNull();
    expect(cells('d1')).toEqual(['alice', 'Laptop <b>', 'Built-in', '10.8.0.2', '20 Nov, 10:00', 'never', 'online', 'Remove…']);
    expect(cells('d3')).toEqual(['carla', 'Tablet', 'Tailnet', '—', 'never', '20 Mar 2027', 'offline', 'in Tailnet']);
    const alice = within(row('d1')).getByRole('link', { name: 'alice' });
    expect(alice.getAttribute('href')).toBe('https://people.example.org/people/?name=alice');
    expect(within(row('d2')).getByRole('link', { name: 'bob' }).getAttribute('href')).toBe(
      'https://people.example.org/people/?name=bob'
    );
    const removes = Array.from(document.querySelectorAll('[data-vpn-remove]')).map((n) => n.getAttribute('data-vpn-remove'));
    expect(removes).toEqual(['d1']);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Person',
      'Device',
      'Provider',
      'Address',
      'Last seen',
      'Expires',
      'Status',
      'Actions',
    ]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('remove asks with the names and sends nothing on Cancel', async () => {
    let list = devices();
    const { sent } = await mount(list, {
      'GET /api/vpn/devices': () => json(list),
      'DELETE /api/vpn/devices/d1': () => {
        list = list.filter((d) => d.id !== 'd1');
        return new Response(null, { status: 204 });
      },
    });
    fireEvent.click(document.querySelector('[data-vpn-remove="d1"]')!);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(`Remove alice's VPN device "Laptop <b>"?`)).toBeTruthy();
    expect(within(dialog).getByText("It can't connect any more. alice can add a new device on their VPN page.")).toBeTruthy();
    expect((await axe(dialog, AXE_RULES)).violations).toEqual([]);
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    fireEvent.click(document.querySelector('[data-vpn-remove="d1"]')!);
    const again = await screen.findByRole('dialog');
    const approve = within(again).getByRole('button', { name: 'Remove the device' });
    expect(approve.className).toMatch(/danger/);
    fireEvent.click(approve);
    await waitFor(() => expect(writes(sent).map((s) => `${s.method} ${s.path}`)).toEqual(['DELETE /api/vpn/devices/d1']));
    // Success reads the list again.
    await waitFor(() => expect(document.querySelector('[data-vpn-device="d1"]')).toBeNull());
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('manage link only for a known route; refusal under the row', async () => {
    const { container } = await mount(devices(), {
      'DELETE /api/vpn/devices/d1': () =>
        new Response("the VPN provider didn't answer", { status: 503, headers: { 'Content-Type': 'text/plain' } }),
    });
    const manage = within(row('d2')).getByRole('link', { name: 'Manage in NetBird' });
    expect(linkHref(manage)).toBe('/apps/instance/?id=netbird&tab=vpn');
    expect(within(row('d3')).queryByRole('link', { name: /Manage/ })).toBeNull();
    expect(within(row('d3')).getByText('in Tailnet')).toBeTruthy();

    fireEvent.click(document.querySelector('[data-vpn-remove="d1"]')!);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove the device' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe("Couldn't remove it: 503 the VPN provider didn't answer. Nothing changed.");
    // In its own row, right under d1's.
    const under = row('d1').nextElementSibling!;
    expect(under.getAttribute('data-vpn-refused')).toBe('d1');
    expect(under.contains(alert)).toBe(true);
    expect(document.querySelector('[data-vpn-device="d1"]')).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('phone cards and the empty state', async () => {
    stubWide(false);
    await mount(devices().slice(0, 2));
    const card = row('d1');
    expect(card.textContent).toContain('Laptop <b> of alice');
    expect(card.textContent).toContain('online');
    expect(card.textContent).toContain('Built-in · 10.8.0.2');
    expect(card.textContent).toContain('last seen 20 Nov, 10:00 · expires never');
    expect(within(card).getByRole('button', { name: /Remove alice's VPN device/ })).toBeTruthy();
    cleanup();

    stubWide(true);
    serveSSH({ ...SESSION, 'GET /api/vpn/devices': () => json([]) });
    const { container } = renderSSH(<VPNDevices params={EMPTY_PARAMS} go={vi.fn()} />);
    expect(await screen.findByText('No VPN devices')).toBeTruthy();
    expect(
      screen.getByText("People add devices on their VPN page (people.example.org/vpn). Provider apps' devices show here too.")
    ).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a failed read says so; Try again reads again', async () => {
    let fail = true;
    serveSSH({
      ...SESSION,
      'GET /api/vpn/devices': () =>
        fail ? new Response('Bad Gateway', { status: 502, headers: { 'Content-Type': 'text/plain' } }) : json(devices()),
    });
    renderSSH(<VPNDevices params={EMPTY_PARAMS} go={vi.fn()} />);
    const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(alert.textContent).toContain("The VPN devices couldn't be loaded: 502 Bad Gateway.");
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(document.querySelectorAll('[data-vpn-device]').length).toBe(3));
  });
});
