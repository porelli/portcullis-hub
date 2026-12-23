import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { VPNView } from '@portcullis/api';
import { VpnSettingsCard, vpnSettingsField } from './vpn-settings-card';
import { AXE_RULES, stubWide, type Sent } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../packages/ui/test/session-fixture';
import { READ_ONLY_REASON } from '@portcullis/ui';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings/network',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

/** settings-network.html's VPN card: vpn_users, 10 devices, 90 days. */
function vpnView(settings: VPNView['settings'] = { users_group: 'vpn_users', devices_per_person: 10, expiry: '90d' }): VPNView {
  return {
    mode: 'apps',
    public_enrol: false,
    wg: { up: true, error: '' },
    builtin: { subnet: '10.8.0.0/24', port: 51820, devices: 6, online: 2 },
    providers: [],
    settings,
    failed_closed: [],
    reach: {},
  };
}

const SETTINGS = 'PUT /api/vpn/settings';

function serve(o: { vpn?: VPNView; put?: Route } = {}) {
  const view = o.vpn ?? vpnView();
  return servePage({
    routes: {
      'GET /api/vpn': () => json(view),
      [SETTINGS]:
        o.put ??
        (async (req) => {
          view.settings = (await req.json()) as VPNView['settings'];
          return json(view.settings);
        }),
    },
  });
}

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const puts = (sent: Sent[]) => sent.filter((s) => s.method === 'PUT');
const group = () => q<HTMLInputElement>('#vpn-users-group')!;
const dpp = () => q<HTMLInputElement>('#vpn-dpp')!;
const expiry = () => q<HTMLSelectElement>('#vpn-expiry')!;
const save = () => screen.getByRole('button', { name: 'Save' });
async function ready() {
  return waitFor(() => {
    const el = q('[data-vpn-settings]');
    if (!el) throw new Error('no form');
    return el;
  });
}

describe('<VpnSettingsCard>', () => {
  it('vpn settings card saves and shows refusals at the field', async () => {
    const user = userEvent.setup();
    let refuse: string | null = 'unknown group vpn_userz';
    const view = vpnView();
    const sent = serve({
      vpn: view,
      put: async (req) => {
        if (refuse) return json({ error: refuse }, 400);
        view.settings = (await req.json()) as VPNView['settings'];
        return json(view.settings);
      },
    });
    const { container } = renderPage(<VpnSettingsCard />);
    const form = await ready();

    // The fields, their ids and hooks, the stored values.
    expect(screen.getByLabelText('VPN users group')).toBe(group());
    expect(group()).toHaveAttribute('data-vpn-users-group');
    expect(group().value).toBe('vpn_users');
    expect(form).toHaveTextContent('Empty: every person.');
    expect(screen.getByLabelText('Devices per person')).toBe(dpp());
    expect(dpp()).toHaveAttribute('data-vpn-dpp');
    expect(dpp().value).toBe('10');
    expect(form).toHaveTextContent('built-in devices (1–100)');
    expect(screen.getByLabelText('Device expiry')).toBe(expiry());
    expect(expiry()).toHaveAttribute('data-vpn-expiry');
    expect(Array.from(expiry().options).map((o) => [o.value, o.textContent])).toEqual([
      ['30d', '30 days'],
      ['90d', '90 days'],
      ['1y', '1 year'],
      ['never', 'never'],
    ]);
    expect(expiry().value).toBe('90d');
    expect(save()).toHaveAttribute('data-vpn-settings-save');
    expect(form.querySelector('[data-vpn-settings-result]')).toBeTruthy();

    // An unknown group: at the group field, with what was typed kept.
    await user.clear(group());
    await user.type(group(), 'vpn_userz');
    await user.click(save());
    await waitFor(() => expect(puts(sent)).toHaveLength(1));
    expect(puts(sent)[0]).toEqual({
      method: 'PUT',
      path: '/api/vpn/settings',
      query: '',
      body: { users_group: 'vpn_userz', devices_per_person: 10, expiry: '90d' },
    });
    let alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('unknown group vpn_userz');
    expect(alert).toHaveAttribute('data-vpn-settings-err', 'users_group');
    expect(group()).toHaveAttribute('aria-describedby', alert.id);
    expect(group()).toHaveAttribute('aria-invalid', 'true');
    expect(group().value).toBe('vpn_userz');
    expect(q('[data-vpn-settings-result]')!.textContent).toBe('');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Editing clears it; an expiry refusal lands at the expiry.
    await user.clear(group());
    await user.type(group(), 'vpn_users');
    expect(screen.queryByRole('alert')).toBeNull();
    refuse = 'expiry: 30d, 90d, 1y, never or a duration of at least 30 days';
    await user.selectOptions(expiry(), '1y');
    await user.click(save());
    alert = await screen.findByRole('alert');
    expect(alert).toHaveAttribute('data-vpn-settings-err', 'expiry');
    expect(expiry()).toHaveAttribute('aria-describedby', alert.id);

    // Devices per person out of range: said at the field, nothing sent.
    await user.clear(dpp());
    await user.type(dpp(), '101');
    await user.click(save());
    alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('devices_per_person: 1–100');
    expect(dpp()).toHaveAttribute('aria-describedby', alert.id);
    expect(puts(sent)).toHaveLength(2);
    await user.clear(dpp());
    await user.type(dpp(), 'x');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveAttribute('data-vpn-settings-err', 'devices_per_person');
    expect(puts(sent)).toHaveLength(2);

    // A refusal naming no field goes in the result.
    refuse = 'the directory is unavailable: try again later';
    await user.clear(dpp());
    await user.type(dpp(), '12');
    await user.click(save());
    await waitFor(() => expect(puts(sent)).toHaveLength(3));
    alert = await within(q('[data-vpn-settings-result]')!).findByRole('alert');
    expect(alert).toHaveTextContent('the directory is unavailable: try again later');

    // Saved: every field sent, the result says so, the stored values shown.
    refuse = null;
    await user.click(save());
    await waitFor(() => expect(puts(sent)).toHaveLength(4));
    expect(puts(sent)[3]!.body).toEqual({ users_group: 'vpn_users', devices_per_person: 12, expiry: '1y' });
    expect(await within(q('[data-vpn-settings-result]')!).findByRole('status')).toHaveTextContent('Saved.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(dpp().value).toBe('12');
    expect(expiry().value).toBe('1y');
  });

  it('an empty group is sent as every person; a longer stored expiry stays choosable', async () => {
    const user = userEvent.setup();
    const sent = serve({ vpn: vpnView({ users_group: '', devices_per_person: 3, expiry: '2160h' }) });
    renderPage(<VpnSettingsCard />);
    await ready();
    expect(group().value).toBe('');
    expect(expiry().value).toBe('2160h');
    expect(Array.from(expiry().options).map((o) => o.value)).toEqual(['30d', '90d', '1y', 'never', '2160h']);
    await user.click(save());
    await waitFor(() => expect(puts(sent)).toHaveLength(1));
    expect(puts(sent)[0]!.body).toEqual({ users_group: '', devices_per_person: 3, expiry: '2160h' });
  });

  it('impersonating: Save disabled with READ_ONLY_REASON', async () => {
    servePage({
      session: makeSession({ impersonation: IMPERSONATING }),
      routes: { 'GET /api/vpn': () => json(vpnView()) },
    });
    renderPage(<VpnSettingsCard />);
    await ready();
    const btn = q<HTMLButtonElement>('[data-vpn-settings-save]')!;
    await waitFor(() => expect(btn).toBeDisabled());
    expect(btn.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
  });

  it('a read error shows inline', async () => {
    servePage({ routes: { 'GET /api/vpn': () => json({ error: 'the VPN state is unreadable' }, 400) } });
    renderPage(<VpnSettingsCard />);
    expect(await screen.findByRole('alert')).toHaveTextContent('the VPN state is unreadable');
    expect(q('[data-vpn-settings]')).toBeNull();
  });

  it('maps the Hub refusals to their fields', () => {
    expect(vpnSettingsField('devices_per_person: 1–100')).toBe('devices_per_person');
    expect(vpnSettingsField('expiry: 30d, 90d, 1y, never or a duration of at least 30 days')).toBe('expiry');
    expect(vpnSettingsField('unknown group admins')).toBe('users_group');
    expect(vpnSettingsField('the directory is unavailable: try again later')).toBeNull();
  });
});
