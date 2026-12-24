/**
 * Plan 6 Task 6: <AccessPage> at /access/ (web/access.js render(); the
 * #tab-access / #access-root ids of web/index.html): three section tabs,
 * SSH access first, a pick replacing the URL (never a push), the header's
 * status line and its primary action following the sub-section.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import AccessRoute from '../../app/access/page';
import { AXE_RULES, stubWide } from '../../test/test-render';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  renderWithSession,
  type Route,
} from '../../../../packages/ui/test/session-fixture';
import { AccessPage } from './access-page';
import type { AccessSlots, ActionSlotProps } from './slots';
import { hostGroup, sshGrant, sshHost, sshSettings, vpnDevice } from './test-fixtures';

vi.mock('next/navigation', () => ({
  // As Next does: history.replaceState updates useSearchParams.
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const until = (sel: string) =>
  waitFor(() => {
    const el = q(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });

const SIX = [
  sshHost({ id: 'web-1' }),
  sshHost({ id: 'web-2', state: 'stale' }),
  sshHost({ id: 'db-1' }),
  sshHost({ id: 'build-1', state: 'waiting for enrolment' }),
  sshHost({ id: 'nas', state: 'unmanaged', managed: false }),
  sshHost({ id: 'lab-1' }),
];

function serve(routes: Record<string, Route> = {}, session = makeSession()) {
  return mockApi({
    'GET /api/session': () => json(session),
    'GET /api/ssh/settings': () => json(sshSettings()),
    'GET /api/ssh/hosts': () => json({ hosts: SIX }),
    'GET /api/ssh/hostgroups': () => json({ host_groups: [hostGroup()] }),
    'GET /api/ssh/grants': () => json({ grants: [sshGrant()] }),
    'GET /api/vpn/devices': () =>
      json([vpnDevice(), vpnDevice({ id: 'd2', online: true }), vpnDevice({ id: 'd3', provider: 'netbird-1' })]),
    ...routes,
  });
}

const status = () => q('[data-access-status]')?.textContent;
const tab = (id: string) => q<HTMLButtonElement>(`[data-access-section="${id}"]`)!;
const actions = () => q('[data-access-actions]')!;

describe('<AccessPage>', () => {
  it('three tabs, ssh first; picking one replaces the URL', async () => {
    window.history.replaceState(null, '', '/access/?sub=grants&user=bob&kind=hosts&name=web-1');
    serve();
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');
    const { container } = renderWithSession(<AccessRoute />);

    const root = await until('#tab-access > #access-root');
    expect(within(root).getByRole('heading', { level: 1, name: 'Access' })).toBeTruthy();
    const list = within(root).getByRole('tablist', { name: 'Access sections' });
    expect(within(list).getAllByRole('tab').map((t) => [t.getAttribute('data-access-section'), t.textContent])).toEqual([
      ['ssh', 'SSH access'],
      ['vpn', 'VPN devices'],
      ['signins', 'Sign-in history'],
    ]);
    // No ?section=: SSH access, with the sub-section the URL names.
    expect(tab('ssh').getAttribute('aria-selected')).toBe('true');
    expect(tab('vpn').getAttribute('aria-selected')).toBe('false');
    expect(q('[data-access-body]')!.getAttribute('data-access-body')).toBe('ssh');
    await waitFor(() => expect(q('[data-ssh-body]')?.getAttribute('data-ssh-body')).toBe('grants'));
    await waitFor(() =>
      expect(status()).toBe('SSH access is on · 6 hosts, 2 need attention · certificates last 8 h by default')
    );

    await userEvent.click(tab('vpn'));
    expect(replace).toHaveBeenLastCalledWith(null, '', '/access/?section=vpn');
    expect(window.location.search).toBe('?section=vpn');
    expect(tab('vpn').getAttribute('aria-selected')).toBe('true');
    expect(tab('ssh').getAttribute('aria-selected')).toBe('false');
    expect(q('[data-access-body]')!.getAttribute('data-access-body')).toBe('vpn');
    expect(q('[data-ssh-body]')).toBeNull();
    await waitFor(() => expect(status()).toBe('3 devices on 2 providers · 1 online now'));
    expect(actions().querySelector('button')).toBeNull();

    await userEvent.click(tab('signins'));
    expect(replace).toHaveBeenLastCalledWith(null, '', '/access/?section=signins');
    expect(q('[data-access-body]')!.getAttribute('data-access-body')).toBe('signins');
    expect(status()).toBe('One person’s sign-ins, failed sign-ins, apps opened, certificates and help');

    // Back to SSH: the other parameters are gone, so Hosts.
    await userEvent.click(tab('ssh'));
    expect(window.location.search).toBe('?section=ssh');
    await waitFor(() => expect(q('[data-ssh-body]')?.getAttribute('data-ssh-body')).toBe('hosts'));

    expect(push).not.toHaveBeenCalled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('?section= opens its tab; an unknown one is SSH access', async () => {
    window.history.replaceState(null, '', '/access/?section=signins&user=bob');
    serve();
    renderWithSession(<AccessRoute />);
    await waitFor(() => expect(q('[data-access-body]')?.getAttribute('data-access-body')).toBe('signins'));
    cleanup();
    window.history.replaceState(null, '', '/access/?section=nope');
    renderWithSession(<AccessRoute />);
    await waitFor(() => expect(q('[data-access-body]')?.getAttribute('data-access-body')).toBe('ssh'));
  });

  it('header action follows the sub-section', async () => {
    window.history.replaceState(null, '', '/access/?section=ssh&sub=hosts');
    serve();
    const push = vi.spyOn(window.history, 'pushState');
    const opened: string[] = [];
    const slot = (name: string) =>
      function Slot({ open, onOpenChange }: ActionSlotProps) {
        React.useEffect(() => {
          if (open) opened.push(name);
        }, [open]);
        return open ? (
          <div role="dialog" aria-label={name}>
            <button type="button" onClick={() => onOpenChange(false)}>
              Close {name}
            </button>
          </div>
        ) : null;
      };
    const slots: AccessSlots = {
      actions: { hosts: slot('add-host'), hostgroups: slot('new-hg'), grants: slot('new-grant'), certs: slot('sign-key') },
      ssh: {},
      sections: {},
    };
    const { container } = renderWithSession(<AccessPage slots={slots} />);
    const btn = () => within(actions()).queryByRole('button');
    await waitFor(() => expect(btn()?.textContent).toBe('Add a host…'));

    // The button opens its slot; the slot closes itself.
    await userEvent.click(btn()!);
    const dlg = await waitFor(() => within(container).getByRole('dialog', { name: 'add-host' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Close add-host' }));
    expect(within(container).queryByRole('dialog')).toBeNull();

    const pick = async (id: string) => {
      await userEvent.click(q<HTMLButtonElement>(`[data-ssh-section="${id}"]`)!);
      expect(window.location.pathname + window.location.search).toBe(`/access/?section=ssh&sub=${id}`);
    };
    await pick('hostgroups');
    expect(btn()?.textContent).toBe('New host group…');
    await userEvent.click(btn()!);
    await waitFor(() => within(container).getByRole('dialog', { name: 'new-hg' }));
    await userEvent.click(within(container).getByRole('button', { name: 'Close new-hg' }));
    await pick('grants');
    expect(btn()?.textContent).toBe('New grant…');
    await pick('access');
    expect(btn()).toBeNull();
    await pick('certs');
    expect(btn()?.textContent).toBe('Sign a host key…');
    await userEvent.click(btn()!);
    await waitFor(() => within(container).getByRole('dialog', { name: 'sign-key' }));
    expect(opened).toEqual(['add-host', 'new-hg', 'sign-key']);
    expect(push).not.toHaveBeenCalled();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no action while SSH is off; read-only while impersonating', async () => {
    window.history.replaceState(null, '', '/access/?section=ssh&sub=hosts');
    serve({ 'GET /api/ssh/settings': () => json(sshSettings({ enabled: false })) });
    renderWithSession(<AccessRoute />);
    await waitFor(() => expect(status()).toBe('SSH access is off'));
    await until('[data-ssh-off]');
    expect(actions().querySelector('button')).toBeNull();
    cleanup();

    serve({}, makeSession({ impersonation: IMPERSONATING }));
    renderWithSession(<AccessRoute />);
    const b = await waitFor(() => within(actions()).getByRole('button', { name: /Add a host…/ }));
    expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(actions().textContent).toContain('Read-only while impersonating');
  });
});
