import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider } from '@portcullis/ui';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { VPNCard } from './vpn-card';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const DEVICES = [
  {
    id: 'd1',
    provider: 'builtin',
    provider_label: 'Built-in VPN',
    name: 'bob-phone',
    address: '10.8.0.2',
    online: true,
    managed: true,
  },
  {
    id: 'n1',
    provider: 'netbird',
    provider_label: 'NetBird',
    name: '<b>laptop</b>',
    address: '100.64.0.3',
    online: false,
    managed: false,
    manage: { route: '/apps/instance/', params: { id: 'netbird', tab: 'vpn' }, label: 'Manage' },
  },
];

describe('<VPNCard>', () => {
  it('rows with id and name, Remove asks, provider links https only', async () => {
    const deletes: string[] = [];
    let list = DEVICES;
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'GET /api/people/bob/vpn-devices': () => json(list),
      'DELETE /api/people/bob/vpn-devices/d1': () => {
        deletes.push('d1');
        list = DEVICES.slice(1);
        return json({});
      },
    });
    const user = userEvent.setup();
    const src = { list: '/api/people/bob/vpn-devices', remove: (id: string) => `/api/people/bob/vpn-devices/${id}` };
    const { container } = renderWithSession(
      <ConfirmProvider>
        <VPNCard source={src} />
      </ConfirmProvider>
    );
    const ul = await findEl(container, '[data-msi-vpn]');
    const rows = [...ul.querySelectorAll('li')];
    expect(rows.map((r) => [r.dataset.vpnId, r.dataset.vpnName])).toEqual([
      ['d1', 'bob-phone'],
      ['n1', '<b>laptop</b>'],
    ]);
    expect(rows[0]).toHaveTextContent('bob-phonebuilt-in VPN · 10.8.0.2 · online');
    expect(container.querySelector('b')).toBeNull();
    const manage = rows[1]!.querySelector('a')!;
    expect(manage).toHaveAttribute('href', 'https://hub.example.test/apps/instance/?id=netbird&tab=vpn');
    expect(manage).toHaveAttribute('rel', 'noopener noreferrer');
    expect(manage).toHaveTextContent('Manage in NetBird');
    expect(rows[1]!.querySelector('[data-msi-act="vpn-remove"]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    const rm = rows[0]!.querySelector<HTMLElement>('[data-msi-act="vpn-remove"]')!;
    expect(rm.dataset.vpnId).toBe('d1');
    await waitFor(() => expect(rm).not.toBeDisabled());
    await user.click(rm);
    const dlg = await screen.findByRole('dialog', { name: 'Remove bob-phone?' });
    expect(dlg).toHaveTextContent('It can’t connect any more.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(deletes).toEqual([]);
    await user.click(rm);
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(container.querySelectorAll('[data-msi-vpn] li')).toHaveLength(1));
    expect(deletes).toEqual(['d1']);
    cleanup();

    // No remove: no button; an unsafe Hub URL: no link, the words instead.
    mockApi({
      'GET /api/session': () => json(makeSession({ ...SESSIONS.bob, hub_url: 'javascript:alert(1)' })),
      'GET /api/people/bob/vpn-devices': () => json(DEVICES),
    });
    const r = renderWithSession(<VPNCard source={{ list: '/api/people/bob/vpn-devices' }} />);
    await findEl(r.container, '[data-msi-vpn] li');
    expect(r.container.querySelector('[data-msi-act="vpn-remove"]')).toBeNull();
    expect(r.container.querySelector('a')).toBeNull();
    expect(r.container).toHaveTextContent('managed in NetBird');
  });
});
