import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceView } from '@portcullis/api';
import { InstanceActions, opCardText } from './instance-actions';
import { AXE_RULES, linkHref, panelWith, portDef, recordFor, renderApps, serveApps, stubWide, type Sent } from '../../test/test-render';
import { appsOps, fixtureInstance } from '../../test/fixtures/apps';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const find = <T extends Element = HTMLElement>(sel: string) =>
  waitFor(() => {
    const el = q<T>(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });
const toggle = () =>q<HTMLButtonElement>('[data-inst-toggle]')!;
const posts = (sent: Sent[]) => sent.filter((s) => s.method === 'POST');
const sheetRead = (sent: Sent[], id: string, opId: string) =>
  sent.some((s) => s.method === 'GET' && s.path === `/api/instances/${id}/op` && s.query.includes('op_id=' + opId));

const vault = fixtureInstance('vaultwarden'); // created: Enable
const immich = fixtureInstance('immich'); // enabled: Disable

const smb = panelWith([portDef('SMB_PORT', { label: 'SMB', default: 445 })]);
const two = panelWith([portDef('SMB_PORT', { label: 'SMB', default: 445 }), portDef('NB', { label: 'NetBIOS', default: 139 })]);

function enableRoutes(id: string, panel: unknown, opId = 'op-new') {
  return {
    [`GET /api/instances/${id}/settings`]: () => (panel === 'error' ? json({ error: 'boom' }, 500) : json(panel)),
    'POST /api/templates/enable': () => json({ op_id: opId, op: 'enable', instance: id, poll: '' }, 202),
    [`GET /api/instances/${id}/op`]: () => json(recordFor(id, opId)),
  };
}

describe('<InstanceActions>', () => {
  it('Enable asks LAN-only with a required tick', async () => {
    const sent = serveApps(enableRoutes('vaultwarden', smb));
    renderApps(<InstanceActions inst={vault} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Enable vaultwarden?' })).toBeTruthy();
    expect(dlg).toHaveTextContent(
      "SMB will listen on every interface of this server. Make sure your firewall or router blocks port 445 from the internet; Docker-published ports bypass ufw."
    );
    expect(dlg).toHaveTextContent(
      "To listen on one LAN address instead, set the port's bind address under Settings → Host Ports (or use the doctor's Rebind… after enabling)."
    );
    expect(dlg).toHaveTextContent('I have checked that this port is blocked from the internet.');
    const go = q<HTMLButtonElement>('[data-lan-go]')!;
    const cancel = q<HTMLButtonElement>('[data-lan-cancel]')!;
    expect(go).toHaveTextContent('Enable');
    expect(go).toBeDisabled();
    await waitFor(() => expect(cancel).toHaveFocus());

    // Cancel sends no POST.
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(sent)).toEqual([]);

    // Again: tick, then approve: POST {id}, then the sheet on its op.
    await userEvent.click(toggle());
    await screen.findByRole('dialog');
    expect(q('[data-lan-go]')).toBeDisabled();
    await userEvent.click(q('[data-lan-ack]')!);
    expect(q('[data-lan-go]')).toBeEnabled();
    await userEvent.click(q('[data-lan-go]')!);
    await waitFor(() => expect(posts(sent)).toHaveLength(1));
    expect(posts(sent)[0]).toMatchObject({ path: '/api/templates/enable', body: { id: 'vaultwarden' } });
    await waitFor(() => expect(sheetRead(sent, 'vaultwarden', 'op-new')).toBe(true));
  });

  it('says "these ports are" for two ports, one line each', async () => {
    serveApps(enableRoutes('vaultwarden', two));
    renderApps(<InstanceActions inst={vault} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('I have checked that these ports are blocked from the internet.');
    expect(dlg).toHaveTextContent('NetBIOS will listen on every interface of this server.');
    expect(dlg).toHaveTextContent('blocks port 139 from the internet');
  });

  it('Enable without LAN-only ports posts at once', async () => {
    const sent = serveApps(enableRoutes('vaultwarden', panelWith([portDef('WEB', { lan_only: false, default: 80 })])));
    renderApps(<InstanceActions inst={vault} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    await waitFor(() => expect(posts(sent)).toHaveLength(1));
    expect(screen.queryByRole('dialog', { name: 'Enable vaultwarden?' })).toBeNull();
    expect(posts(sent)[0]!.body).toEqual({ id: 'vaultwarden' });
    await waitFor(() => expect(sheetRead(sent, 'vaultwarden', 'op-new')).toBe(true));
  });

  it("an unreadable settings panel doesn't block", async () => {
    const sent = serveApps(enableRoutes('vaultwarden', 'error'));
    renderApps(<InstanceActions inst={vault} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    await waitFor(() => expect(posts(sent)).toHaveLength(1));
    expect(posts(sent)[0]!.path).toBe('/api/templates/enable');
  });

  it('a refused Enable shows under the button when no dialog was open', async () => {
    serveApps({
      ...enableRoutes('vaultwarden', panelWith([])),
      'POST /api/templates/enable': () => json({ error: 'vaultwarden: port 8080 is taken' }, 409),
    });
    renderApps(<InstanceActions inst={vault} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('port 8080 is taken');
    expect(q('[data-inst-act="vaultwarden"]')!.contains(alert)).toBe(true);
    expect(toggle()).toBeEnabled();
  });

  it('a refused LAN-only approve stays in the dialog', async () => {
    serveApps({
      ...enableRoutes('vaultwarden', smb),
      'POST /api/templates/enable': () => json({ error: 'port 445 is taken' }, 409),
    });
    renderApps(<InstanceActions inst={vault} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    await userEvent.click(await find('[data-lan-ack]'));
    await userEvent.click(q('[data-lan-go]')!);
    const dlg = screen.getByRole('dialog');
    await waitFor(() => expect(within(dlg).getByRole('alert')).toHaveTextContent('port 445 is taken'));
  });

  it("Disable asks with the mockup's words; Cancel is focused", async () => {
    const sent = serveApps({
      'POST /api/templates/disable': () => json({ op_id: 'op-off', op: 'disable', instance: 'immich', poll: '' }, 202),
      'GET /api/instances/immich/op': () => json(recordFor('immich', 'op-off', 'disable')),
    });
    renderApps(<InstanceActions inst={immich} />);
    const btn = await screen.findByRole('button', { name: 'Disable' });
    expect(btn).toHaveAttribute('data-inst-toggle', 'immich');
    expect(btn).toHaveAttribute('data-enable', '0');
    await userEvent.click(btn);
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Disable immich?' })).toBeTruthy();
    expect(dlg).toHaveTextContent(
      'Disable immich and remove its containers? Its data, settings and backups are kept; Enable starts it again.'
    );
    await waitFor(() => expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    const approve = within(dlg).getByRole('button', { name: 'Disable' });
    expect(approve.className).toMatch(/bg-danger/);

    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(posts(sent)).toEqual([]);

    await userEvent.click(btn);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(posts(sent)).toHaveLength(1));
    expect(posts(sent)[0]).toMatchObject({ path: '/api/templates/disable', body: { id: 'immich' } });
    await waitFor(() => expect(sheetRead(sent, 'immich', 'op-off')).toBe(true));
  });

  it('while an op runs: "<short>… show progress" opens the sheet', async () => {
    const sent = serveApps();
    renderApps(<InstanceActions inst={fixtureInstance('jellyfin')} op={appsOps.jellyfin} />);
    const show = await find<HTMLButtonElement>('[data-op-show="jellyfin"]');
    expect(show).toHaveTextContent('Enabling… show progress');
    expect(q('[data-inst-toggle]')).toBeNull();
    await userEvent.click(show);
    await waitFor(() => expect(sheetRead(sent, 'jellyfin', 'op-jf')).toBe(true));
    expect(opCardText({ op: 'db_upgrade', stopping: false })).toBe('Upgrading the database… show progress');
    expect(opCardText({ op: 'enable', stopping: true })).toBe('Stopping… show progress');
  });

  it('restoring: Open Backups; deleting: nothing', async () => {
    serveApps();
    const deleting: InstanceView = { ...fixtureInstance('gitea'), state: 'deleting' };
    renderApps(
      <div>
        <InstanceActions inst={fixtureInstance('paperless')} />
        <InstanceActions inst={deleting} />
      </div>
    );
    const link = await screen.findByRole('link', { name: 'Open Backups' });
    expect(linkHref(link)).toBe('/apps/instance/?id=paperless&tab=backups');
    expect(q('[data-inst-act="paperless"]')!.contains(link)).toBe(true);
    expect((await find('[data-inst-act="gitea"]')).querySelector('button, a')).toBeNull();
  });

  it('is read-only while impersonating', async () => {
    serveApps({}, makeSession({ impersonation: IMPERSONATING }));
    renderApps(<InstanceActions inst={vault} />);
    const btn = await screen.findByRole('button', { name: 'Enable' });
    expect(btn).toBeDisabled();
    expect(q('[data-inst-act="vaultwarden"]')).toHaveTextContent('Read-only while impersonating');
  });

  it('passes axe', async () => {
    serveApps();
    const { container } = renderApps(
      <div>
        <InstanceActions inst={vault} />
        <InstanceActions inst={immich} />
        <InstanceActions inst={fixtureInstance('jellyfin')} op={appsOps.jellyfin} />
        <InstanceActions inst={fixtureInstance('paperless')} />
      </div>
    );
    await screen.findByRole('link', { name: 'Open Backups' });
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
