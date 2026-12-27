// The browser is in Auckland, the Hub in Rome: every time reads in Rome.
process.env.TZ = 'Pacific/Auckland';

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ChromeContext, type Chrome } from '@portcullis/ui';
import { DeviceList, type DeviceActions } from './device-list';
import { AXE, makeDevices } from '../test/fixtures';
import type { VPNDeviceView } from '../lib/queries';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const CHROME: Chrome = {
  user: 'bob',
  peopleURL: 'https://people.example.org/',
  timeZone: 'Europe/Rome',
  impersonation: null,
};

function mount(devices: VPNDeviceView[], actions: Partial<DeviceActions> = {}) {
  const a: DeviceActions = { onRename: vi.fn(), onRenew: vi.fn(), onRemove: vi.fn(), ...actions };
  const r = render(
    <ChromeContext.Provider value={CHROME}>
      <DeviceList devices={devices} {...a} />
    </ChromeContext.Provider>
  );
  return { ...r, a };
}

describe('<DeviceList>', () => {
  it('rows with their words; managed rows have the actions; others say where', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-24T12:00:00Z'));
    const devices = makeDevices();
    // 12:30 UTC: 3 Mar in Rome (13:30), 4 Mar in Auckland (01:30).
    devices[0]!.expires = '2027-03-03T12:30:00Z';
    devices[1]!.name = 'Laptop <b>';
    const { container, a } = mount(devices);

    const list = container.querySelector('#vpn-list')!;
    expect(list).toHaveTextContent('Your devices');
    const rows = list.querySelectorAll('[data-vpn-id]');
    expect([...rows].map((r) => r.getAttribute('data-vpn-id'))).toEqual(['d1', 'd2', 'd3']);
    expect(rows[1]).toHaveAttribute('data-vpn-name', 'Laptop <b>');
    // A name is text, never markup.
    expect(within(rows[1] as HTMLElement).getByText('Laptop <b>')).toBeInTheDocument();
    expect(list.querySelector('b b')).toBeNull();

    const r0 = rows[0] as HTMLElement;
    expect(r0).toHaveTextContent('bob-phone');
    expect(r0).toHaveTextContent('Built-in (WireGuard)');
    expect(r0).toHaveTextContent('10.66.0.12');
    expect(r0).toHaveTextContent('14 minutes ago');
    expect(r0).toHaveTextContent('online');
    expect(r0).toHaveTextContent('3 Mar 2027');
    expect(rows[1]).toHaveTextContent('offline');

    // Managed rows: Rename, Renew, Remove…; the NetBird row says where it is managed.
    for (const r of [rows[0], rows[1]] as HTMLElement[]) {
      expect([...r.querySelectorAll('[data-vpn-act]')].map((b) => b.getAttribute('data-vpn-act'))).toEqual([
        'rename',
        'renew',
        'remove',
      ]);
    }
    const r2 = rows[2] as HTMLElement;
    expect(r2.querySelector('[data-vpn-act]')).toBeNull();
    expect(r2).toHaveTextContent('managed in NetBird');
    expect(r2).toHaveTextContent('never');

    fireEvent.click(within(r0).getByRole('button', { name: 'Rename bob-phone' }));
    fireEvent.click(within(r0).getByRole('button', { name: 'Renew bob-phone' }));
    fireEvent.click(within(r0).getByRole('button', { name: 'Remove bob-phone…' }));
    expect(a.onRename).toHaveBeenCalledWith(devices[0]);
    expect(a.onRenew).toHaveBeenCalledWith(devices[0]);
    expect(a.onRemove).toHaveBeenCalledWith(devices[0]);
    vi.useRealTimers();
    expect((await axe(container, AXE)).violations).toEqual([]);
  });

  it('empty: No VPN devices yet.', () => {
    const { container } = mount([]);
    expect(container.querySelector('#vpn-list')).toHaveTextContent('No VPN devices yet.');
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('below md: stacked cards with every action visible', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (q: string) =>
        ({
          matches: false,
          media: q,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          onchange: null,
          dispatchEvent: () => false,
        }) as unknown as MediaQueryList
    );
    const { container } = mount(makeDevices());
    expect(screen.queryByRole('table')).toBeNull();
    const cards = container.querySelectorAll('[data-vpn-id]');
    expect(cards).toHaveLength(3);
    expect(cards[0]!.querySelectorAll('[data-vpn-act]')).toHaveLength(3);
    expect(cards[2]).toHaveTextContent('managed in NetBird');
  });
});
