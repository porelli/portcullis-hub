import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceView } from '@portcullis/api';
import { AppsTable } from './apps-table';
import { resetBypassOpen } from './bypass-button';
import { AXE_RULES, recordFor, renderApps, serveApps, stubWide } from '../../test/test-render';
import { groupRows } from '../../lib/apps/model';
import { appsCatalog, appsInstances, appsOps, fixtureInstance } from '../../test/fixtures/apps';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  resetBypassOpen();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const find = <T extends Element = HTMLElement>(sel: string) =>
  waitFor(() => {
    const el = q<T>(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });
const line = (id: string) => q(`[data-inst-line="${id}"]`)!;
const attention = new Set(['gitea', 'homeassistant']);

function table(instances: InstanceView[] = appsInstances, spies = {}) {
  return renderApps(<AppsTable groups={groupRows(instances, appsCatalog)} attention={attention} ops={appsOps} />, spies);
}

/** The directory and catalog have loaded (counts and the mail provider show). */
async function loaded() {
  await waitFor(() => expect(line('immich')).toHaveTextContent('(5)'));
  await waitFor(() => expect(q('[data-managed-by-portcullis]')).toBeTruthy());
}

describe('<AppsTable>', () => {
  it('rows match the mockup', async () => {
    const sent = serveApps({ 'GET /api/instances/homeassistant/op': () => json(recordFor('homeassistant', 'op-ha')) });
    table();
    await loaded();
    // R6: 11 instance rows under 10 groups (9 apps + ghost).
    expect(document.querySelectorAll('[data-inst-line]')).toHaveLength(11);
    const blocks = [...document.querySelectorAll<HTMLElement>('[data-app-block]')];
    expect(blocks.map((b) => b.dataset.appBlock)).toEqual([
      'ghost', 'gitea', 'homeassistant', 'immich', 'jellyfin', 'nextcloud', 'paperless', 'samba', 'stalwart', 'vaultwarden',
    ]);
    expect([...document.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Instance', 'Address', 'Users group', 'Status', 'Actions',
    ]);

    // Group rows: logo initials as drawn, name, count; Add instance for multi apps.
    const nc = q('[data-app-block="nextcloud"]')!;
    expect(nc).toHaveTextContent('Nextcloud');
    expect(nc).toHaveTextContent('2 instances');
    expect(q('[data-add-instance="nextcloud"]', nc)).toHaveTextContent('Add instance');
    expect(q('[data-app-block="gitea"]')).toHaveTextContent('1 instance');
    expect(q('[data-add-instance]', q('[data-app-block="gitea"]')!)).toBeNull();
    expect(q('[data-app-logo="gitea"]')).toHaveTextContent(/^G$/);
    expect(q('[data-app-logo="stalwart"]')).toHaveTextContent(/^St$/);

    // nextcloud-family: the name links to its page, the mono id after it; running · 4 of 5.
    const fam = line('nextcloud-family');
    expect(within(fam).getByRole('link', { name: 'Nextcloud · Family' })).toHaveAttribute(
      'href',
      '/apps/instance/?id=nextcloud-family'
    );
    expect(q('code', fam)).toHaveTextContent('nextcloud-family');
    expect(fam).toHaveTextContent('running · 4 of 5');
    const host = within(fam).getByRole('link', { name: 'family.example.org' });
    expect(host).toHaveAttribute('href', 'https://family.example.org');
    expect(host).toHaveAttribute('target', '_blank');
    expect(host).toHaveAttribute('rel', 'noopener');
    expect(fam).toHaveTextContent('users_nextcloud-family(4)');
    // Its main action and its ⋯ menu.
    expect(q('[data-inst-act="nextcloud-family"] [data-inst-toggle="nextcloud-family"]')).toHaveAttribute('data-enable', '0');
    await userEvent.click(within(fam).getByRole('button', { name: 'More actions for Nextcloud · Family' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'Open page', 'Open app ↗', 'Back up now', 'Logs', 'Delete…',
    ]);
    expect(within(menu).getByRole('menuitem', { name: 'Open page' })).toHaveAttribute('href', '/apps/instance/?id=nextcloud-family');
    expect(within(menu).getByRole('menuitem', { name: 'Open app ↗' })).toHaveAttribute('href', 'https://family.example.org');
    expect(within(menu).getByRole('menuitem', { name: 'Logs' })).toHaveAttribute(
      'href',
      '/apps/instance/?id=nextcloud-family&tab=logs'
    );
    await userEvent.keyboard('{Escape}');

    // nextcloud: the first host +1, setup job done.
    expect(line('nextcloud')).toHaveTextContent('cloud.example.org +1');
    expect(line('nextcloud')).toHaveTextContent('running · 5 of 5 · setup job done');

    // paperless: Open Backups.
    expect(within(line('paperless')).getByRole('link', { name: 'Open Backups' })).toHaveAttribute(
      'href',
      '/apps/instance/?id=paperless&tab=backups'
    );
    expect(line('paperless')).toHaveTextContent('restore not finished');

    // jellyfin: Enabling · step 2 of 4, and Show progress.
    await waitFor(() => expect(line('jellyfin')).toHaveTextContent('Enabling · step 2 of 4'));
    expect(q('[data-op-show="jellyfin"]', line('jellyfin'))).toHaveTextContent('Enabling… show progress');

    // samba: no web page; stalwart: managed by Portcullis, the mail badge, no users group.
    expect(q('[data-no-web-page]', line('samba'))).toHaveTextContent('no web page');
    expect(q('[data-managed-by-portcullis]', line('stalwart'))).toHaveTextContent('managed by Portcullis');
    expect(q('[data-mail-badge]', line('stalwart'))).toHaveTextContent('mail server');
    expect(line('stalwart')).toHaveTextContent('—');

    // vaultwarden: not started yet with its bypass button.
    expect(line('vaultwarden')).toHaveTextContent('not started yet');
    expect(within(line('vaultwarden')).getByRole('button', { name: 'No certificate asked: public TLS' })).toHaveAttribute(
      'data-bypass-kind',
      'weak_tls'
    );

    // gitea: stopped, Enable; homeassistant: missing group, last enable failed · show steps.
    expect(line('gitea')).toHaveTextContent('stopped');
    expect(q('[data-inst-toggle="gitea"]')).toHaveAttribute('data-enable', '1');
    expect(q('[data-inst-toggle="gitea"]')).toHaveTextContent('Enable');
    expect(line('homeassistant')).toHaveTextContent('missing');
    expect(line('homeassistant')).toHaveTextContent('last enable failed');
    expect(line('homeassistant')).toHaveAttribute('data-attention');
    expect(line('immich')).not.toHaveAttribute('data-attention');
    await userEvent.click(within(line('homeassistant')).getByRole('button', { name: 'show steps' }));
    await waitFor(() =>
      expect(sent.some((s) => s.path === '/api/instances/homeassistant/op' && s.query.includes('op_id=op-ha'))).toBe(true)
    );

  });

  it('compat badge and refused Enable', async () => {
    serveApps();
    const refused: InstanceView = {
      ...fixtureInstance('homeassistant'),
      state: 'disabled',
      compat: { runtime: 'podman', status: 'refused', reasons: ['It needs host networking (network_mode: host) for mDNS discovery.'] },
    };
    const running: InstanceView = {
      ...fixtureInstance('immich'),
      compat: { runtime: 'podman', status: 'refused', reasons: ['service ml needs a GPU'] },
    };
    table([refused, running, fixtureInstance('gitea')]);
    await waitFor(() => expect(line('homeassistant')).toBeTruthy());
    const row = line('homeassistant');
    expect(q('[data-compat-badge]', row)).toHaveTextContent("can't run here");
    expect(q('[data-compat-badge]', row)).toHaveAttribute('data-compat-badge', 'refused');
    const enable = q<HTMLButtonElement>('[data-inst-toggle="homeassistant"]')!;
    expect(enable).toBeDisabled();
    // The reasons are on the page, next to the disabled Enable, not in a title.
    expect(row).toHaveTextContent('It needs host networking (network_mode: host) for mDNS discovery.');
    expect(enable.getAttribute('title')).toBeNull();
    const reason = document.getElementById(enable.getAttribute('aria-describedby')!)!;
    expect(reason).toHaveTextContent('mDNS discovery');
    // An enabled refused instance keeps Disable; its reasons show in the status cell.
    expect(q('[data-inst-toggle="immich"]')).toBeEnabled();
    expect(q('[data-compat-reasons]', line('immich'))).toHaveTextContent('service ml needs a GPU');
    // No verdict (Docker): no badge, Enable works.
    expect(q('[data-compat-badge]', line('gitea'))).toBeNull();
    expect(q('[data-inst-toggle="gitea"]')).toBeEnabled();
  });

  it('bypass details open below the row and survive a poll', async () => {
    serveApps();
    const { rerender } = table();
    await loaded();
    const btn = within(line('immich')).getByRole('button', { name: 'Public paths: /share/… +1' });
    await userEvent.click(btn);
    const box = document.getElementById('bypass-line-immich-0')!;
    expect(box.hidden).toBe(false);
    // Below the row: the next table row, outside the instance row.
    expect(line('immich').contains(box)).toBe(false);
    expect(line('immich').nextElementSibling!.contains(box)).toBe(true);
    rerender(<div />);
    table(appsInstances.map((i) => ({ ...i })));
    await waitFor(() => expect(document.getElementById('bypass-line-immich-0')!.hidden).toBe(false));
  });

  it('Add instance opens the setup launcher with another:true', async () => {
    serveApps();
    const setup = { open: vi.fn() };
    table(appsInstances, { setup });
    await userEvent.click(await find('[data-add-instance="nextcloud"]'));
    expect(setup.open).toHaveBeenCalledWith('nextcloud', { another: true });
    await userEvent.click(q('[data-add-instance="samba"]')!);
    expect(setup.open).toHaveBeenLastCalledWith('samba', { another: true });
  });

  it('Delete… opens the delete launcher', async () => {
    serveApps();
    const del = { open: vi.fn() };
    table(appsInstances, { del });
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Gitea' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    expect(del.open).toHaveBeenCalledWith('gitea');
  });

  it('Back up now posts and opens the sheet; a refusal shows by the row', async () => {
    const sent = serveApps({
      'POST /api/instances/immich/backups': () => json({ op_id: 'op-bk', op: 'backup', instance: 'immich', poll: '' }, 202),
      'GET /api/instances/immich/op': () => json(recordFor('immich', 'op-bk', 'backup')),
      'POST /api/instances/gitea/backups': () => json({ error: 'gitea is busy' }, 409),
    });
    table();
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Immich' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Back up now' }));
    await waitFor(() => expect(sent.some((s) => s.method === 'POST' && s.path === '/api/instances/immich/backups')).toBe(true));
    await waitFor(() => expect(sent.some((s) => s.path === '/api/instances/immich/op' && s.query.includes('op_id=op-bk'))).toBe(true));
    cleanup();
    serveApps({ 'POST /api/instances/gitea/backups': () => json({ error: 'gitea is busy' }, 409) });
    table();
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Gitea' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Back up now' }));
    await waitFor(() => expect(within(line('gitea')).getByRole('alert')).toHaveTextContent('gitea is busy'));
  });

  it('impersonating: Add instance, Back up now and Delete… are read-only, with the reason', async () => {
    const setup = { open: vi.fn() };
    const del = { open: vi.fn() };
    const sent = serveApps({}, makeSession({ impersonation: IMPERSONATING }));
    table(appsInstances, { setup, del });
    const add = await find<HTMLButtonElement>('[data-add-instance="nextcloud"]');
    await waitFor(() => expect(add).toBeDisabled());
    expect(add.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);

    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Gitea' }));
    const backup = await find('[data-inst-backup="gitea"]');
    const remove = q('[data-inst-delete="gitea"]')!;
    for (const item of [backup, remove]) {
      expect(item).toHaveAttribute('aria-disabled', 'true');
      expect(item).toHaveTextContent(READ_ONLY_REASON);
    }
    await userEvent.click(backup);
    await userEvent.click(remove);
    expect(del.open).not.toHaveBeenCalled();
    expect(setup.open).not.toHaveBeenCalled();
    expect(sent.some((s) => s.method !== 'GET')).toBe(false);
  });

  it('unknown template keeps its row', async () => {
    serveApps();
    table();
    await loaded();
    const block = q('[data-app-block="ghost"]')!;
    expect(block).toHaveTextContent('ghost');
    expect(q('[data-app-logo="ghost"]')).toHaveTextContent(/^Gh$/);
    expect(q('img', block)).toBeNull();
    const row = line('ghost');
    expect(within(row).getByRole('link', { name: 'ghost' })).toHaveAttribute('href', '/apps/instance/?id=ghost');
    expect(q('[data-inst-toggle="ghost"]')).toHaveTextContent('Disable');
    expect(within(row).getByRole('button', { name: 'More actions for ghost' })).toBeTruthy();
  });

  it('status unknown row', async () => {
    serveApps();
    table();
    await loaded();
    const row = line('ghost');
    expect(row).toHaveTextContent("status unknown: server worker-1 can't be reached: dial tcp 10.0.0.2:2376: i/o timeout");
    expect(q('[data-status-tone]', row)).toHaveAttribute('data-status-tone', 'muted');
    // The other rows still show their counts.
    expect(line('immich')).toHaveTextContent('running · 4 of 4');
  });

  it('phone: rows stack as cards', async () => {
    stubWide(false);
    serveApps();
    table();
    await loaded();
    expect(document.querySelector('table')).toBeNull();
    expect(document.querySelectorAll('[data-inst-line]')).toHaveLength(11);
    const nc = q('section[data-app-block="nextcloud"]')!;
    expect(nc).toHaveTextContent('Nextcloud· 2');
    expect(nc.querySelectorAll('[data-inst-line]')).toHaveLength(2);
    // The main action full width, plus ⋯.
    const card = line('gitea');
    expect(q('[data-inst-toggle="gitea"]', card)).toHaveClass('w-full');
    expect(within(card).getByRole('button', { name: 'More actions for Gitea' })).toBeTruthy();
    expect(card).toHaveTextContent('git.example.org');
    expect(card).toHaveTextContent('users_gitea(6)');
  });

  it('long names truncate with a title', async () => {
    stubWide(false);
    serveApps();
    const label = 'Nextcloud of the Very Long Named Family Archive for Overflow';
    const host = 'very-long-subdomain-name-for-the-overflow-checks.example.org';
    table(
      appsInstances.map((i) =>
        i.id === 'nextcloud-family' ? { ...i, name: '', label, hosts: { nextcloud: host } } : i
      )
    );
    await loaded();
    const card = line('nextcloud-family');
    const name = within(card).getByRole('link', { name: 'Nextcloud · ' + label });
    expect(name).toHaveAttribute('title', 'Nextcloud · ' + label);
    expect(name).toHaveClass('truncate');
    const addr = within(card).getByRole('link', { name: host });
    expect(addr).toHaveAttribute('title', host);
    expect(addr).toHaveClass('truncate');
  });

  it('passes axe (desktop with details open, and phone)', async () => {
    serveApps();
    const { container } = table();
    await loaded();
    await userEvent.click(within(line('immich')).getByRole('button', { name: 'Public paths: /share/… +1' }));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();
    stubWide(false);
    serveApps();
    const phone = table();
    await loaded();
    expect((await axe(phone.container, AXE_RULES)).violations).toEqual([]);
  });
});
