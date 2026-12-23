import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceView, OpRecord } from '@portcullis/api';
import { useDeleteLauncher } from '../apps/launchers';
import { InstancePage } from '../instance/instance-page';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY, pageInstances } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: nav.push, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  nav.push.mockReset();
});

const OP = 'feedc0de00000001';
const ARCHIVE = 'nextcloud-family/2026-12-22T0812.tar.zst';
const WARNING = 'admin_nextcloud-family kept: it is used by the policy of paperless.';

function deleteRecord(o: Partial<OpRecord>): OpRecord {
  return {
    op: 'delete',
    op_id: OP,
    at: '2026-12-22T08:12:00Z',
    ok: true,
    running: false,
    steps: [
      { key: 'backup', label: 'Backing up', state: 'done' },
      { key: 'remove', label: 'Removing', state: 'done' },
    ],
    ...o,
  };
}

function Opener({ id = FAMILY }: { id?: string }) {
  const del = useDeleteLauncher();
  return (
    <button type="button" onClick={() => del.open(id)}>
      Open delete
    </button>
  );
}

/**
 * The instance page with the real delete launcher. The DELETE answers 202;
 * the op record is `record` once it was sent; GET /api/instances drops
 * the instance after an ok delete (`gone`), else shows it `deleting`.
 */
function serveDelete(o: { record?: OpRecord; refuse?: string; instances?: InstanceView[] } = {}) {
  let deleted = false;
  const record = o.record ?? deleteRecord({ result: { backup: ARCHIVE }, warnings: [WARNING] });
  const base = o.instances ?? pageInstances;
  const sent = servePage({
    instances: () =>
      !deleted
        ? base
        : record.ok
          ? base.filter((i) => i.id !== FAMILY)
          : base.map((i) => (i.id === FAMILY ? { ...i, state: 'deleting' as const } : i)),
    routes: {
      [`DELETE /api/instances/${FAMILY}`]: () => {
        if (o.refuse) return json({ error: o.refuse }, 409);
        deleted = true;
        return json({ op_id: OP, op: 'delete', instance: FAMILY, poll: `/api/instances/${FAMILY}/op?op_id=${OP}` }, 202);
      },
      [`GET /api/instances/${FAMILY}/op`]: () => json(record),
    },
  });
  return sent;
}

function renderFlow() {
  stubWide(true);
  return renderPage(
    <>
      <Opener />
      <InstancePage id={FAMILY} tab={null} />
    </>
  );
}

const approve = () => document.getElementById('cf-approve') as HTMLButtonElement;
const typed = () => document.getElementById('cf-typed') as HTMLInputElement;
const deletes = (sent: ReturnType<typeof servePage>) => sent.filter((s) => s.method === 'DELETE');

async function openDialog() {
  await screen.findByRole('heading', { level: 1, name: /Nextcloud · Family/ });
  await userEvent.click(screen.getByRole('button', { name: 'Open delete' }));
  return screen.findByRole('dialog');
}

describe('useDeleteFlow', () => {
  it('delete with backup sends {confirm} only', async () => {
    const sent = serveDelete();
    renderFlow();
    const dlg = await openDialog();
    expect(within(dlg).getByRole('heading', { name: 'Delete Nextcloud · Family?' })).toBeTruthy();
    expect(dlg).toHaveTextContent(
      'Deleting nextcloud-family is permanent. The Hub first takes a backup (kept under Backups, restorable into a new instance), unless you choose below to delete without one, then removes:'
    );
    const items = within(dlg)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(items).toEqual([
      'its containers and volumes (all its data)',
      'its Keycloak clients and access role',
      'its generated secrets, settings, policies and share links',
      'its groups users_nextcloud-family admin_nextcloud-family (kept, with a warning, if anything else uses them)',
    ]);
    const box = within(dlg).getByRole('checkbox', { name: /Delete without a backup/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box).toHaveAccessibleDescription(
      'Off by default. Only administrators can choose it, and it is audited. An AI assistant can never skip the backup.'
    );
    expect(approve()).toHaveTextContent('Back up and delete nextcloud-family');
    expect(approve().className).toMatch(/bg-danger/);
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);

    await userEvent.type(typed(), FAMILY);
    await userEvent.click(approve());
    await waitFor(() => expect(deletes(sent)).toHaveLength(1));
    expect(deletes(sent)[0]).toMatchObject({ path: `/api/instances/${FAMILY}`, query: '' });
    // Exactly {confirm}: no backup key at all (the server decodes strictly).
    expect(JSON.stringify(deletes(sent)[0]!.body)).toBe(JSON.stringify({ confirm: FAMILY }));

    // The op's sheet opens; once it ends ok, the page shows the result.
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/apps/instance/?id=${FAMILY}`));
    const result = await waitFor(() => {
      const el = document.getElementById('inst-del-result');
      if (!el) throw new Error('no result');
      return el;
    });
    expect(result).toHaveTextContent('Deleted Nextcloud · Family (nextcloud-family).');
    expect(result).toHaveTextContent(`Automatic backup: ${ARCHIVE} — listed on the Backups page`);
    expect(result).toHaveTextContent(WARNING);
    expect(result).not.toHaveTextContent('No backup was taken');
    expect(sent.some((s) => s.method === 'GET' && s.path === `/api/instances/${FAMILY}/op` && s.query === `?op_id=${OP}`)).toBe(true);
  });

  it('delete without backup sends backup:false and says gone for good', async () => {
    const sent = serveDelete({ record: deleteRecord({ result: { no_backup: 'true' } }) });
    renderFlow();
    const dlg = await openDialog();
    await userEvent.type(typed(), FAMILY);
    expect(document.querySelector('[data-inst-del-nobackup-warn]')).toBeNull();
    await userEvent.click(within(dlg).getByRole('checkbox', { name: /Delete without a backup/ }));
    expect(document.querySelector('[data-inst-del-nobackup-warn]')).toHaveTextContent(
      "No backup will be taken: the data of nextcloud-family is gone for good and can't be restored."
    );
    expect(approve()).toHaveTextContent('Delete nextcloud-family without a backup');
    await userEvent.click(approve());
    await waitFor(() => expect(deletes(sent)).toHaveLength(1));
    expect(JSON.stringify(deletes(sent)[0]!.body)).toBe(JSON.stringify({ confirm: FAMILY, backup: false }));
    const result = await waitFor(() => {
      const el = document.getElementById('inst-del-result');
      if (!el) throw new Error('no result');
      return el;
    });
    expect(result).toHaveTextContent('No backup was taken (as you chose): its data is gone for good.');
    expect(result).not.toHaveTextContent('Automatic backup');
  });

  it('typed id must match exactly; #cf-typed and #cf-approve[data-inst-delete]', async () => {
    const sent = serveDelete({ refuse: 'instance nextcloud-family is busy: an update runs' });
    renderFlow();
    await openDialog();
    expect(typed()).toHaveAttribute('data-inst-del-confirm');
    expect(approve().getAttribute('data-inst-delete')).toBe('1');
    expect(approve()).toBeDisabled();
    for (const wrong of ['nextcloud-famil', ' nextcloud-family', 'nextcloud-family ', 'Nextcloud-family']) {
      await userEvent.clear(typed());
      await userEvent.type(typed(), wrong);
      expect(approve()).toBeDisabled();
    }
    await userEvent.clear(typed());
    await userEvent.type(typed(), FAMILY);
    expect(approve()).toBeEnabled();
    expect(deletes(sent)).toHaveLength(0);
    // A refusal stays in the dialog, inline.
    await userEvent.click(approve());
    const alert = await within(screen.getByRole('dialog')).findByRole('alert');
    expect(alert).toHaveTextContent('instance nextcloud-family is busy: an update runs');
    expect(deletes(sent)).toHaveLength(1);
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('retry wording for a deleting instance', async () => {
    serveDelete({ instances: pageInstances.map((i) => (i.id === FAMILY ? { ...i, state: 'deleting' as const } : i)) });
    renderFlow();
    const dlg = await openDialog();
    expect(dlg).toHaveTextContent(
      'A previous delete stopped part-way: deleting again continues where it stopped (its first backup, if it took one, is kept).'
    );
    const box = within(dlg).getByRole('checkbox', { name: /Continue without a backup/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(box).toHaveAccessibleDescription(
      'Tick it only to finish a delete an administrator started without a backup: the Hub refuses that retry otherwise. A delete that took a backup continues with it.'
    );
    expect(within(dlg).queryByRole('checkbox', { name: /Delete without a backup/ })).toBeNull();
    expect(approve()).toHaveTextContent('Back up and delete nextcloud-family');
  });

  it('a failed backup step keeps the instance and the notice', async () => {
    const failed = deleteRecord({
      ok: false,
      error: 'the backup failed: no space left on device',
      steps: [
        { key: 'backup', label: 'Backing up', state: 'failed' },
        { key: 'remove', label: 'Removing', state: 'waiting' },
      ],
    });
    const sent = serveDelete({ record: failed });
    renderFlow();
    await openDialog();
    await userEvent.type(typed(), FAMILY);
    await userEvent.click(approve());
    await waitFor(() => expect(deletes(sent)).toHaveLength(1));
    // The page reads the list again: the instance stays, "delete not finished".
    const notice = await waitFor(() => {
      const el = document.querySelector('[data-inst-notice="deleting"]');
      if (!el) throw new Error('no notice');
      return el;
    });
    expect(notice).toHaveTextContent('A delete stopped part-way');
    expect(document.getElementById('inst-del-result')).toBeNull();
    expect(nav.push).not.toHaveBeenCalled();
    // The sheet shows the failure; Close it.
    const sheet = document.querySelector<HTMLElement>('[data-opp-body]')!.closest('[role="dialog"]') as HTMLElement;
    expect(sheet).toHaveTextContent('the backup failed: no space left on device');
    await userEvent.click(sheet.querySelector<HTMLElement>('[data-opp-close]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The next Delete… offers "Continue without a backup", only opt-in.
    await userEvent.click(screen.getByRole('button', { name: 'Open delete' }));
    const dlg = await screen.findByRole('dialog', { name: /Delete Nextcloud · Family\?/ });
    const box = within(dlg).getByRole('checkbox', { name: /Continue without a backup/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(dlg).toHaveTextContent('A previous delete stopped part-way');
  });

  it('existing groups are never deleted; a default instance stays in the Marketplace', async () => {
    serveDelete({
      instances: pageInstances.map((i) =>
        i.id === FAMILY ? { ...i, groups_mode: 'existing', access_group: 'family', admin_group: 'parents', default: true } : i
      ),
    });
    renderFlow();
    const dlg = await openDialog();
    expect(dlg).toHaveTextContent('not its groups family parents: existing groups are never deleted');
    expect(dlg).not.toHaveTextContent('kept, with a warning');
    expect(dlg).toHaveTextContent('Its app stays in the Marketplace; installing it again starts a fresh instance.');
  });
});

describe('useDeleteFlow while the DELETE is in flight', () => {
  it('Cancel, Esc and × do nothing until the Hub answers, then the sheet follows the op', async () => {
    let answer: (r: Response) => void = () => {};
    servePage({
      instances: () => pageInstances,
      routes: {
        [`DELETE /api/instances/${FAMILY}`]: () => new Promise<Response>((r) => (answer = r)),
        [`GET /api/instances/${FAMILY}/op`]: () => json(deleteRecord({ running: true, ok: false })),
      },
    });
    renderFlow();
    const dlg = await openDialog();
    await userEvent.type(typed(), FAMILY);
    await userEvent.click(approve());
    await waitFor(() => expect(within(dlg).getByRole('button', { name: 'Cancel' })).toBeDisabled());
    expect(within(dlg).getByRole('button', { name: 'Close' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Delete Nextcloud · Family?' })).toBeInTheDocument();
    answer(json({ op_id: OP, op: 'delete', instance: FAMILY, poll: '' }, 202));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Delete Nextcloud · Family?' })).toBeNull());
    expect(await screen.findByText(/Deleting/)).toBeTruthy();
  });
});

describe('the delete watcher', () => {
  it('ends without moving an admin who left (sheet closed, another page): the toast, the result kept', async () => {
    let ended = false;
    let reads = 0;
    servePage({
      instances: () => pageInstances,
      routes: {
        [`DELETE /api/instances/${FAMILY}`]: () =>
          json({ op_id: OP, op: 'delete', instance: FAMILY, poll: '' }, 202),
        [`GET /api/instances/${FAMILY}/op`]: () => {
          reads++;
          return json(ended ? deleteRecord({ result: { no_backup: 'true' } }) : deleteRecord({ running: true, ok: false }));
        },
      },
    });
    renderFlow();
    await openDialog();
    await userEvent.type(typed(), FAMILY);
    await userEvent.click(approve());
    const close = await waitFor(() => {
      const el = document.querySelector<HTMLButtonElement>('[data-opp-close]');
      if (!el) throw new Error('no sheet');
      return el;
    });
    await userEvent.click(close);
    await waitFor(() => expect(document.querySelector('#op-panel')).toBeNull());
    // jsdom's page is "/", not the instance's: the admin moved on.
    ended = true;
    const before = reads;
    await waitFor(() => expect(reads).toBeGreaterThan(before), { timeout: 3000 });
    await waitFor(() => expect(screen.getByText(`${FAMILY} deleted`)).toBeTruthy(), { timeout: 3000 });
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('a record gone (404) ends it: no polling for ever', async () => {
    let reads = 0;
    servePage({
      instances: () => pageInstances,
      routes: {
        [`DELETE /api/instances/${FAMILY}`]: () =>
          json({ op_id: OP, op: 'delete', instance: FAMILY, poll: '' }, 202),
        [`GET /api/instances/${FAMILY}/op`]: () => {
          reads++;
          return json({ error: 'no such operation' }, 404);
        },
      },
    });
    renderFlow();
    await openDialog();
    await userEvent.type(typed(), FAMILY);
    await userEvent.click(approve());
    await waitFor(() => expect(reads).toBeGreaterThan(0));
    // Close the sheet: only the watcher would still poll.
    const close = await waitFor(() => {
      const el = document.querySelector<HTMLButtonElement>('[data-opp-close]');
      if (!el) throw new Error('no sheet');
      return el;
    });
    await userEvent.click(close);
    const settled = reads;
    await new Promise((r) => setTimeout(r, 2500));
    expect(reads).toBeLessThanOrEqual(settled + 1);
    expect(nav.push).not.toHaveBeenCalled();
  });
});
