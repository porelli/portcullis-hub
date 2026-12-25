// Hub time, never the browser's: the browser is put far from the Hub (Review Focus 4).
process.env.TZ = 'Pacific/Auckland';

/**
 * Plan 7f Task 5: <ServerSettingsSheet> (was web/servers.js detailHtml /
 * readDetail / save): a worker's name, Local networks, folder roots and
 * scheduled backups; the primary's schedule only; a cluster node's name
 * only; Save's old body, the refresh and the close; a refusal kept at its
 * field; closing with changes asks; read only while impersonating.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { ServerDetail } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { LeaveGuardProvider } from '../../instance/leave-guard';
import { NETS_HINT, ROOTS_NONE, SAVED, ServerSettingsSheet } from './server-settings-sheet';
import { renderServers, server, serveServers, writes, type Sent } from './test-helpers';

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

const HOSTILE_ROOT = '/srv/"; rm -rf /';
const ZONE_TEXT = 'The Hub’s time zone (Europe/Rome). Every instance on this server is backed up; the results are on the Backups page.';

function detail(id: string, name: string, o: Partial<ServerDetail> = {}): ServerDetail {
  return { ...server(id, name), local_networks: [], local_networks_default: true, ...o } as ServerDetail;
}

const NAS = detail('nas-garage', 'Garage NAS', {
  runtime: 'podman',
  rootless: true,
  instances: ['jellyfin', 'qbittorrent', 'immich-ml', 'paperless', 'syncthing'],
  bind_roots: ['/tank', HOSTILE_ROOT],
  local_networks: ['192.168.20.0/24', 'fd00:20::/64'],
  local_networks_default: false,
  backup_schedule: { mode: 'weekly', hour: 4, weekday: 0 },
});
const PRIMARY = detail('primary', 'This server', {
  instances: ['app-1', 'app-2'],
  backup_schedule: { mode: 'daily', hour: 3, weekday: 0 },
});
const NODE = detail('n2', 'NUC 2', {
  kind: 'cluster-node',
  runtime: 'kubernetes',
  role: 'server',
  class: 'home',
  site: 'main',
  mesh_ip: '10.42.0.2',
  instances: ['b-1'],
  backup_schedule: null as never,
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const saveBtn = () => q<HTMLButtonElement>('[data-srv-act="save"]')!;

function serveDetail(d: ServerDetail, routes: Parameters<typeof serveServers>[0] = {}, impersonating = false): Sent[] {
  return serveServers({ ['GET /api/servers/' + d.id]: () => json(d), ...routes }, { impersonating });
}

async function openSheet(id: string, onClose = vi.fn(), guard = false) {
  const ui = <ServerSettingsSheet id={id} onClose={onClose} />;
  const r = renderServers(guard ? <LeaveGuardProvider>{ui}</LeaveGuardProvider> : ui);
  const form = await waitFor(() => {
    const f = q('[data-srv-settings]');
    if (!f) throw new Error('not yet');
    return f;
  });
  const sheet = screen.getByRole('dialog');
  return { ...r, sheet, form, onClose };
}

describe('<ServerSettingsSheet>', () => {
  it('worker: name, networks, default, roots and schedule', async () => {
    serveDetail(NAS);
    const { sheet, form, baseElement } = await openSheet('nas-garage');
    expect(form.getAttribute('data-srv-settings')).toBe('nas-garage');
    expect(form.hasAttribute('data-srv-cluster')).toBe(false);
    expect(within(sheet).getByRole('heading', { name: 'Garage NAS' })).toBeTruthy();
    expect(sheet.textContent).toContain('nas-garage · worker · settings');

    // Name.
    const name = form.querySelector<HTMLInputElement>('input[data-srv-name]')!;
    expect(within(sheet).getByLabelText('Name')).toBe(name);
    expect(name.value).toBe('Garage NAS');
    expect(name.maxLength).toBe(64);

    // Local networks: one CIDR per line; off while the default list is ticked.
    const nets = form.querySelector<HTMLTextAreaElement>('textarea[data-srv-nets]')!;
    const def = form.querySelector<HTMLInputElement>('input[data-srv-nets-default]')!;
    expect(nets.value).toBe('192.168.20.0/24\nfd00:20::/64');
    expect(def.checked).toBe(false);
    expect(nets.disabled).toBe(false);
    expect(within(sheet).getByLabelText('Use the default list')).toBe(def);
    expect(sheet.textContent).toContain(NETS_HINT);
    expect(NETS_HINT).toBe('One CIDR per line. The doctor judges this server’s LAN-only ports against them.');
    await userEvent.click(def);
    expect(nets.disabled).toBe(true);
    await userEvent.click(def);
    expect(nets.disabled).toBe(false);

    // The folder roots, literal text in <code>.
    const roots = form.querySelector('[data-srv-roots]')!;
    expect(roots.textContent).toBe('Folder roots (set on the server: PORTCULLIS_WORKER_BIND_ROOTS): /tank, ' + HOSTILE_ROOT);
    expect([...roots.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['PORTCULLIS_WORKER_BIND_ROOTS', '/tank', HOSTILE_ROOT]);

    // The schedule, the Hub's hour and zone; the instances.
    expect(form.querySelector('[data-srv-mode] input[value="weekly"]')!).toHaveProperty('checked', true);
    expect(form.querySelector<HTMLSelectElement>('[data-srv-weekday]')!.value).toBe('0');
    expect(form.querySelector<HTMLSelectElement>('[data-srv-hour]')!.value).toBe('4');
    await waitFor(() => expect(form.querySelector('[data-srv-zone]')!.textContent).toBe(ZONE_TEXT));
    expect(form.querySelector('[data-srv-instances]')!.textContent).toBe(
      'Instances: jellyfin, qbittorrent, immich-ml, paperless, syncthing'
    );

    // The footer: No changes, Cancel and Save.
    expect(form.querySelector('[data-card-changes]')!.textContent).toBe('No changes');
    expect(saveBtn().disabled).toBe(true);
    expect(q('[data-srv-act="cancel"]')!.textContent).toBe('Cancel');
    await userEvent.type(name, ' 2');
    expect(form.querySelector('[data-card-changes]')!.textContent).toBe('1 change');
    expect(saveBtn().disabled).toBe(false);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // No roots reported yet, no instances.
    serveDetail(detail('lab', 'Lab box', { local_networks: ['10.0.0.0/8'], local_networks_default: true }));
    const lab = await openSheet('lab');
    expect(lab.form.querySelector('[data-srv-roots]')!.textContent).toBe(
      'Folder roots (set on the server: PORTCULLIS_WORKER_BIND_ROOTS): ' + ROOTS_NONE
    );
    expect(ROOTS_NONE).toBe('not reported yet');
    expect(lab.form.querySelector('[data-srv-instances]')).toBeNull();
    // The default list ticked: the box shows it, off.
    expect(lab.form.querySelector<HTMLInputElement>('[data-srv-nets-default]')!.checked).toBe(true);
    expect(lab.form.querySelector<HTMLTextAreaElement>('[data-srv-nets]')!.disabled).toBe(true);
    expect(lab.form.querySelector<HTMLTextAreaElement>('[data-srv-nets]')!.value).toBe('10.0.0.0/8');
    expect((await axe(lab.baseElement, AXE_RULES)).violations).toEqual([]);
  });

  it('primary: schedule only; node: name only', async () => {
    const sent = serveDetail(PRIMARY, { 'PUT /api/servers/primary/settings': () => json({}) });
    const p = await openSheet('primary');
    expect(within(p.sheet).getByRole('heading', { name: 'This server' })).toBeTruthy();
    expect(p.sheet.textContent).toContain('primary · scheduled backups');
    expect(p.form.querySelector('[data-srv-name]')).toBeNull();
    expect(p.form.querySelector('[data-srv-nets]')).toBeNull();
    expect(p.form.querySelector('[data-srv-nets-default]')).toBeNull();
    expect(p.form.querySelector('[data-srv-roots]')).toBeNull();
    expect(p.form.querySelector('[data-srv-mode] input[value="daily"]')).toHaveProperty('checked', true);
    expect(p.form.querySelector('[data-srv-weekday]')).toBeNull();
    expect(p.form.querySelector('[data-srv-instances]')!.textContent).toBe('Instances: app-1, app-2');
    expect((await axe(p.baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.selectOptions(p.form.querySelector<HTMLSelectElement>('[data-srv-hour]')!, '5');
    await userEvent.click(saveBtn());
    await waitFor(() => expect(p.onClose).toHaveBeenCalled());
    expect(writes(sent)).toEqual([
      { method: 'PUT', path: '/api/servers/primary/settings', body: { backup_schedule: { mode: 'daily', hour: 5, weekday: 0 } } },
    ]);
    cleanup();

    // A cluster node: its name only, and its placement line ("a cluster node's settings are its name only").
    const sentN = serveDetail(NODE, { 'PUT /api/servers/n2/settings': () => json({}) });
    const n = await openSheet('n2');
    expect(n.form.getAttribute('data-srv-settings')).toBe('n2');
    expect(n.form.hasAttribute('data-srv-cluster')).toBe(true);
    expect(n.sheet.textContent).toContain('n2 · cluster node · settings');
    expect(n.form.querySelector<HTMLInputElement>('[data-srv-name]')!.value).toBe('NUC 2');
    expect(n.form.textContent).toContain('server · home · site main · mesh 10.42.0.2');
    for (const sel of [
      '[data-srv-nets]',
      '[data-srv-nets-default]',
      '[data-srv-mode]',
      '[data-srv-hour]',
      '[data-srv-weekday]',
      '[data-srv-roots]',
    ]) {
      expect(n.form.querySelector(sel), sel).toBeNull();
    }
    expect((await axe(n.baseElement, AXE_RULES)).violations).toEqual([]);
    const nm = n.form.querySelector<HTMLInputElement>('[data-srv-name]')!;
    await userEvent.clear(nm);
    await userEvent.type(nm, 'NUC two');
    await userEvent.click(saveBtn());
    await waitFor(() => expect(n.onClose).toHaveBeenCalled());
    expect(writes(sentN)).toEqual([{ method: 'PUT', path: '/api/servers/n2/settings', body: { name: 'NUC two' } }]);
    cleanup();

    // A node without a mesh address: no "· mesh".
    serveDetail(detail('n4', 'Attic NUC', { kind: 'cluster-node', role: 'agent', class: 'home', site: '' }));
    const n4 = await openSheet('n4');
    expect(n4.form.querySelector('p')!.textContent).toBe('agent · home · site main');
  });

  it('save sends the old body and refreshes; a refusal stays at its field', async () => {
    // Weekly on Sunday at 04:00 in Rome, from a browser in Auckland: sent as given.
    let sent = serveDetail(NAS, { 'PUT /api/servers/nas-garage/settings': () => json({}) });
    let s = await openSheet('nas-garage');
    const name = s.form.querySelector<HTMLInputElement>('[data-srv-name]')!;
    await userEvent.clear(name);
    await userEvent.type(name, 'Garage NAS <b>');
    const reads = () => sent.filter((x) => x.method === 'GET' && x.path === '/api/servers/nas-garage').length;
    expect(reads()).toBe(1);
    await userEvent.click(saveBtn());
    await screen.findByText(SAVED);
    expect(SAVED).toBe('Saved.');
    expect(s.onClose).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([
      {
        method: 'PUT',
        path: '/api/servers/nas-garage/settings',
        body: {
          backup_schedule: { mode: 'weekly', hour: 4, weekday: 0 },
          name: 'Garage NAS <b>',
          local_networks: ['192.168.20.0/24', 'fd00:20::/64'],
        },
      },
    ]);
    // invalidateServers: the server is read again.
    await waitFor(() => expect(reads()).toBe(2));
    cleanup();

    // Daily sends weekday 0 whatever the weekday picker showed; the default list sends null;
    // the box's lines are trimmed, the empty ones dropped.
    sent = serveDetail(NAS, { 'PUT /api/servers/nas-garage/settings': () => json({}) });
    s = await openSheet('nas-garage');
    await userEvent.selectOptions(s.form.querySelector<HTMLSelectElement>('[data-srv-weekday]')!, '3');
    await userEvent.click(s.form.querySelector<HTMLInputElement>('[data-srv-mode] input[value="daily"]')!);
    await userEvent.click(s.form.querySelector<HTMLInputElement>('[data-srv-nets-default]')!);
    expect(s.form.querySelector('[data-card-changes]')!.textContent).toBe('2 changes');
    await userEvent.click(saveBtn());
    await waitFor(() => expect(s.onClose).toHaveBeenCalled());
    expect(writes(sent)[0]!.body).toEqual({
      backup_schedule: { mode: 'daily', hour: 4, weekday: 0 },
      name: 'Garage NAS',
      local_networks: null,
    });
    cleanup();

    sent = serveDetail(NAS, { 'PUT /api/servers/nas-garage/settings': () => json({}) });
    s = await openSheet('nas-garage');
    const box = s.form.querySelector<HTMLTextAreaElement>('[data-srv-nets]')!;
    await userEvent.clear(box);
    await userEvent.type(box, '  10.1.0.0/16 {enter}{enter}10.2.0.0/16');
    await userEvent.click(saveBtn());
    await waitFor(() => expect(s.onClose).toHaveBeenCalled());
    expect(writes(sent)[0]!.body).toMatchObject({ local_networks: ['10.1.0.0/16', '10.2.0.0/16'] });
    cleanup();

    // An hour outside 0–23 from the Hub can't be sent: Save stays off until one is picked.
    sent = serveDetail(
      { ...NAS, backup_schedule: { mode: 'daily', hour: 30, weekday: 0 } },
      { 'PUT /api/servers/nas-garage/settings': () => json({}) }
    );
    s = await openSheet('nas-garage');
    await userEvent.type(s.form.querySelector<HTMLInputElement>('[data-srv-name]')!, 'x');
    expect(saveBtn().disabled).toBe(true);
    await userEvent.click(saveBtn());
    expect(writes(sent)).toEqual([]);
    await userEvent.selectOptions(s.form.querySelector<HTMLSelectElement>('[data-srv-hour]')!, '2');
    expect(saveBtn().disabled).toBe(false);
    cleanup();

    // A refusal naming a field stays next to it; the sheet stays open with the draft.
    sent = serveDetail(NAS, {
      'PUT /api/servers/nas-garage/settings': () =>
        json({ error: 'local networks: invalid CIDR "10.0.0.300/24"', field: 'local_networks' }, 400),
    });
    s = await openSheet('nas-garage');
    // The earlier saves' toasts are still in sonner's store: count, don't look for none.
    const toasts = screen.queryAllByText(SAVED).length;
    const nets = s.form.querySelector<HTMLTextAreaElement>('[data-srv-nets]')!;
    await userEvent.type(nets, '{enter}10.0.0.300/24');
    await userEvent.click(saveBtn());
    const at = await waitFor(() => {
      const e = s.form.querySelector('[data-srv-err="nets"]');
      if (!e) throw new Error('not yet');
      return e;
    });
    expect(at.getAttribute('role')).toBe('alert');
    expect(at.textContent).toBe('local networks: invalid CIDR "10.0.0.300/24"');
    expect(nets.getAttribute('aria-invalid')).toBe('true');
    expect(nets.getAttribute('aria-describedby')).toContain(at.id);
    expect(nets.value).toBe('192.168.20.0/24\nfd00:20::/64\n10.0.0.300/24');
    expect(s.onClose).not.toHaveBeenCalled();
    expect(screen.queryAllByText(SAVED).length).toBe(toasts);
    expect((await axe(s.baseElement, AXE_RULES)).violations).toEqual([]);
    // Editing clears it.
    await userEvent.type(nets, 'x');
    expect(s.form.querySelector('[data-srv-err="nets"]')).toBeNull();
    cleanup();

    // A refusal naming no field (or one not shown here): under the footer.
    serveDetail(NAS, { 'PUT /api/servers/nas-garage/settings': () => json({ error: 'server nas-garage is revoked: remove it' }, 409) });
    s = await openSheet('nas-garage');
    await userEvent.type(s.form.querySelector<HTMLInputElement>('[data-srv-name]')!, 'x');
    await userEvent.click(saveBtn());
    const foot = await within(s.form).findByRole('alert');
    expect(foot.textContent).toBe('server nas-garage is revoked: remove it');
    expect(s.form.querySelector('[data-srv-err]')).toBeNull();
    // Under the footer's bar (CardFooter's error slot).
    const bar = s.form.querySelector('[data-card-changes]')!.parentElement!;
    expect(bar.parentElement!.contains(foot)).toBe(true);
    expect(bar.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(s.onClose).not.toHaveBeenCalled();
  });

  it('closing with changes asks; impersonating it is read only and sends nothing', async () => {
    serveDetail(NAS);
    const s = await openSheet('nas-garage', vi.fn(), true);
    // Clean: Esc closes at once.
    await userEvent.keyboard('{Escape}');
    expect(s.onClose).toHaveBeenCalledTimes(1);
    // Dirty: Cancel asks; Stay keeps it, Leave closes.
    await userEvent.type(s.form.querySelector<HTMLInputElement>('[data-srv-name]')!, 'x');
    await userEvent.click(q('[data-srv-act="cancel"]')!);
    const dlg = await screen.findByRole('dialog', { name: 'Leave Garage NAS’s settings?' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    expect(s.onClose).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Escape}');
    const again = await screen.findByRole('dialog', { name: 'Leave Garage NAS’s settings?' });
    await userEvent.click(within(again).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(s.onClose).toHaveBeenCalledTimes(2));
    cleanup();

    // Impersonating (R6): the sheet opens, the values show read only, Save is off with the reason.
    const sent = serveDetail(NAS, {}, true);
    const ro = await openSheet('nas-garage');
    const name = ro.form.querySelector<HTMLInputElement>('[data-srv-name]')!;
    expect(name.value).toBe('Garage NAS');
    expect(name.readOnly).toBe(true);
    expect(ro.form.querySelector<HTMLTextAreaElement>('[data-srv-nets]')!.readOnly).toBe(true);
    expect(ro.form.querySelector<HTMLInputElement>('[data-srv-nets-default]')!.disabled).toBe(true);
    expect(ro.form.querySelector<HTMLSelectElement>('[data-srv-hour]')!.disabled).toBe(true);
    expect(ro.form.querySelector<HTMLSelectElement>('[data-srv-hour]')!.value).toBe('4');
    expect(saveBtn().disabled).toBe(true);
    expect(saveBtn().getAttribute('title')).toBe(READ_ONLY_REASON);
    expect(ro.form.textContent!.split(READ_ONLY_REASON).length - 1).toBe(1);
    await userEvent.type(name, 'x');
    await userEvent.click(saveBtn());
    expect(writes(sent)).toEqual([]);
    expect((await axe(ro.baseElement, AXE_RULES)).violations).toEqual([]);
  });
});
