import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OpRecord, UpdatePreview, UpdatesList } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { InstanceUpdatesCard } from './instance-updates-card';
import { OpProgressProvider } from '../op/op-progress-context';
import { linkHref } from '../../test/test-render';
import { OP_ID, running } from '../op/test-fixtures';
import { FAILED_OP_ID, PLAN_HASH, heldMajor, listOf, paused } from './test-fixtures';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  renderWithSession,
} from '../../../../packages/ui/test/session-fixture';

function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => stubWide(true));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Opts = {
  previews?: UpdatePreview[];
  list?: UpdatesList | (() => UpdatesList);
  start?: () => Response;
  records?: OpRecord[];
  impersonating?: boolean;
};

/**
 * Serves the session, the instance's preview (each GET answers the next of
 * `previews`, the last one repeats), the list, the start, the op record,
 * the mode and Resume. Returns the request log.
 */
function serve(id: string, opts: Opts = {}) {
  const previews = opts.previews ?? [heldMajor()];
  const records = opts.records ?? [running()];
  let p = 0;
  let r = 0;
  const log = { previews: 0, starts: [] as unknown[], modes: [] as unknown[], resumes: [] as unknown[], ops: [] as string[] };
  const fetchMock = mockApi({
    'GET /api/session': () => json(makeSession(opts.impersonating ? { impersonation: IMPERSONATING } : {})),
    'GET /api/updates': () =>
      json(typeof opts.list === 'function' ? opts.list() : (opts.list ?? listOf({ instance: id }))),
    [`GET /api/instances/${id}/update`]: () => {
      log.previews++;
      return json(previews[Math.min(p++, previews.length - 1)]);
    },
    [`POST /api/instances/${id}/update`]: async (req) => {
      log.starts.push(await req.json());
      return opts.start ? opts.start() : json({ op_id: OP_ID, op: 'update', instance: id, poll: `/api/instances/${id}/op?op_id=${OP_ID}` }, 202);
    },
    [`GET /api/instances/${id}/op`]: (req) => {
      log.ops.push(new URL(req.url).searchParams.get('op_id') ?? '');
      return json(records[Math.min(r++, records.length - 1)]);
    },
    [`PUT /api/instances/${id}/update-mode`]: async (req) => {
      log.modes.push(await req.json());
      return json({});
    },
    [`POST /api/instances/${id}/update/resume`]: async (req) => {
      log.resumes.push(await req.json());
      return json({});
    },
  });
  return { fetchMock, log };
}

function renderCard(id: string) {
  return renderWithSession(
    <ConfirmProvider>
      <OpProgressProvider>
        <InstanceUpdatesCard id={id} />
      </OpProgressProvider>
      <Toaster />
    </ConfirmProvider>
  );
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const goButton = () => q<HTMLButtonElement>('[data-upd-go]')!;

async function loaded() {
  await waitFor(() => expect(q('[data-upd-box] [data-upd-mode]')).toBeTruthy());
}

describe('<InstanceUpdatesCard>', () => {
  it('shows the held-major note and the changes table', async () => {
    serve('nextcloud');
    renderCard('nextcloud');
    await loaded();
    const section = q('[data-upd-section]')!;
    expect(section.querySelector('[data-upd-box]')).toBeTruthy();

    // The card keeps the pills.
    expect(within(section as HTMLElement).getByText('update available')).toBeTruthy();
    expect(within(section as HTMLElement).getByText('major update').className).toMatch(/bg-danger/);

    expect(q('[data-upd-reason]')).toHaveTextContent(
      "Held for you. nextcloud's mode applies patch and minor updates only, so the maintenance window leaves this major one alone."
    );

    // Revisions shortened to 12, monospace.
    const runs = screen.getByText('e01b7a9c44d2');
    expect(runs.tagName).toBe('CODE');
    expect(screen.getByText('5c2f0e8a1b39').tagName).toBe('CODE');

    const table = q('[data-upd-changes]')!;
    const heads = [...table.querySelectorAll('th')].map((th) => th.textContent);
    expect(heads).toEqual(['Service', 'Change', 'From', 'To']);
    const rows = [...table.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(2);
    const cells = [...rows[0]!.querySelectorAll('td')];
    expect(cells[0]).toHaveTextContent('app');
    expect(within(cells[1]!).getByText('major').className).toMatch(/bg-danger/);
    // The tag without its digest; the full ref as the title.
    const from = within(cells[2]!).getByText('docker.io/library/nextcloud:32.0.4-apache');
    expect(from).toHaveAttribute('title', 'docker.io/library/nextcloud:32.0.4-apache@sha256:9c1e');
    expect(from.className).toMatch(/truncate/);

    expect(screen.getByText("The template's own major moves 2 → 3.")).toBeTruthy();

    // The mode select with the three old labels, the current one selected.
    const select = q<HTMLSelectElement>('#upd-mode')!;
    expect(select).toHaveAttribute('data-upd-mode');
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Automatic: patch and minor updates (the default)',
      'Automatic: majors too',
      'Manual: only when I click Update',
    ]);
    expect(select.value).toBe('auto_minor');
    expect(screen.getByLabelText('Update mode')).toBe(select);

    expect(
      screen.getByText(
        "Updating stops the app and backs it up first (always); if the new version doesn't come up healthy, the backup is put back and the previous version starts again."
      )
    ).toBeTruthy();
    expect(goButton()).toHaveTextContent('Update now…');
    expect(q('[data-upd-result]')).toBeTruthy();
  });

  it('stacks the changes on the phone', async () => {
    stubWide(false);
    serve('nextcloud');
    renderCard('nextcloud');
    await loaded();
    const changes = q('[data-upd-changes]')!;
    expect(changes.querySelector('table')).toBeNull();
    expect(changes.querySelectorAll('dl')).toHaveLength(2);
  });

  it('security, database majors and shared files', async () => {
    serve('nextcloud', {
      previews: [
        heldMajor({
          kind: 'minor',
          automatic: true,
          security: { advisories: ['CVE-2026-1', 'GHSA-x'], overdue: true, since: '2026-12-01T00:00:00Z' },
          databases: [{ service: 'db', from: '16', to: '18' }],
          shared_files_mixed: true,
          template_major: undefined,
        }),
      ],
    });
    renderCard('nextcloud');
    await loaded();
    expect(q('[data-upd-security]')).toHaveTextContent('Fixes CVE-2026-1, GHSA-x: held longer than the security delay.');
    expect(q('[data-upd-security]')!.className).toMatch(/text-danger/);
    expect(screen.getByText('the maintenance window would apply it')).toBeTruthy();
    expect(screen.getByText(/Database majors \(the database upgrade handles them\):/)).toHaveTextContent(
      'Database majors (the database upgrade handles them): db 16 → 18.'
    );
    expect(
      screen.getByText(
        "Another instance of this app runs another revision and they share the template's support files: update them together."
      )
    ).toBeTruthy();
    // Not held: no held note, the reason line instead.
    expect(screen.queryByText(/Held for you/)).toBeNull();
    expect(q('[data-upd-reason]')).toHaveTextContent('its mode applies patch and minor updates only');
    expect(goButton()).toHaveTextContent(/^Update now$/);
  });

  it('a refusal shows inline and opens no dialog', async () => {
    const refusal = 'the database db (PostgreSQL 16 → 18) must be upgraded first';
    const refused = heldMajor({ refusals: [refusal], databases: [{ service: 'db', from: '16', to: '18' }] });
    const { log } = serve('nextcloud', { previews: [heldMajor(), refused] });
    renderCard('nextcloud');
    await loaded();
    await userEvent.click(goButton());
    const alert = await waitFor(() => {
      const a = q('[data-upd-result] [role=alert]');
      expect(a).toBeTruthy();
      return a!;
    });
    expect(alert).toHaveTextContent(refusal);
    expect(alert).toHaveTextContent(`Can't update nextcloud now: ${refusal} Open the Database tab`);
    // A database upgrade is pending (the preview's databases): the drawn link.
    expect(linkHref(within(alert as HTMLElement).getByRole('link', { name: 'Open the Database tab' }))).toBe(
      '/apps/instance/?id=nextcloud&tab=database'
    );
    // Disabled, as drawn, while the preview refuses.
    expect(goButton()).toBeDisabled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // A fresh preview was read for the click.
    expect(log.previews).toBe(2);
    expect(log.starts).toEqual([]);
  });

  it('a transient refusal keeps the button enabled; the next click re-reads, confirms and clears it', async () => {
    const transient = heldMajor({ refusals: ['nextcloud is being backed up'] });
    const { log } = serve('nextcloud', { previews: [heldMajor(), transient, heldMajor()] });
    renderCard('nextcloud');
    await loaded();
    await userEvent.click(goButton());
    const alert = await waitFor(() => {
      const a = q('[data-upd-result] [role=alert]');
      expect(a).toBeTruthy();
      return a!;
    });
    expect(alert).toHaveTextContent("Can't update nextcloud now: nextcloud is being backed up");
    expect(within(alert as HTMLElement).queryByRole('link')).toBeNull();
    expect(goButton()).toBeEnabled();
    expect(screen.queryByRole('dialog')).toBeNull();

    // The second click reads a clean preview: the confirm opens, the alert goes.
    await userEvent.click(goButton());
    expect(await screen.findByRole('dialog', { name: 'Major update of nextcloud' })).toBeTruthy();
    expect(q('[data-upd-result] [role=alert]')).toBeNull();
    expect(log.previews).toBe(3);
    expect(log.starts).toEqual([]);
  });

  it('a database refusal clears when a fresh preview no longer refuses', async () => {
    const refused = heldMajor({ refusals: ['the database db must be upgraded first'], databases: [{ service: 'db', from: '16', to: '18' }] });
    const { log } = serve('nextcloud', { previews: [heldMajor(), refused, heldMajor()] });
    const { client } = renderCard('nextcloud');
    await loaded();
    await userEvent.click(goButton());
    await waitFor(() => expect(q('[data-upd-result] [role=alert]')).toBeTruthy());
    expect(goButton()).toBeDisabled();
    // Something reads the preview again (here an invalidation): no refusals now.
    await client.invalidateQueries({ queryKey: ['update', 'nextcloud'] });
    await waitFor(() => expect(q('[data-upd-result] [role=alert]')).toBeNull());
    expect(goButton()).toBeEnabled();
    expect(log.previews).toBe(3);
  });

  it('while the preview loads, the card draws from the /api/updates row with Update now in Checking…', async () => {
    let release!: () => void;
    const starts: unknown[] = [];
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json(listOf({ instance: 'nextcloud' })),
      'GET /api/instances/nextcloud/update': async () => {
        await new Promise<void>((r) => (release = r));
        return json(heldMajor({ plan_hash: 'fresh-hash' }));
      },
      'POST /api/instances/nextcloud/update': async (req) => {
        starts.push(await req.json());
        return json({ error: 'stop here' }, 409);
      },
    });
    renderCard('nextcloud');
    // The row's facts, before the preview: the pills, the changes, the mode.
    await waitFor(() => expect(q('[data-upd-box] [data-upd-mode]')).toBeTruthy());
    expect(within(q('[data-upd-section]') as HTMLElement).getByText('update available')).toBeTruthy();
    expect(q('[data-upd-changes]')).toBeTruthy();
    expect(goButton()).toHaveTextContent('Checking…');
    expect(goButton()).toBeDisabled();
    expect(goButton()).toHaveAttribute('aria-busy', 'true');

    release();
    await waitFor(() => expect(goButton()).toHaveTextContent('Update now…'));
    expect(goButton()).toBeEnabled();
    expect(goButton()).not.toHaveAttribute('aria-busy');
  });

  it('a click says Checking… until the fresh preview is in; only then the confirm, with its plan_hash', async () => {
    let gate: Promise<void> = Promise.resolve();
    let release!: () => void;
    let previews = 0;
    const starts: unknown[] = [];
    mockApi({
      'GET /api/session': () => json(makeSession()),
      'GET /api/updates': () => json(listOf({ instance: 'nextcloud' })),
      'GET /api/instances/nextcloud/update': async () => {
        previews += 1;
        await gate;
        return json(heldMajor({ plan_hash: previews > 1 ? 'fresh-hash' : PLAN_HASH }));
      },
      'POST /api/instances/nextcloud/update': async (req) => {
        starts.push(await req.json());
        return json({ op_id: OP_ID, op: 'update', instance: 'nextcloud', poll: `/api/instances/nextcloud/op?op_id=${OP_ID}` }, 202);
      },
      'GET /api/instances/nextcloud/op': () => json(running()),
    });
    renderCard('nextcloud');
    await waitFor(() => expect(goButton()).toHaveTextContent('Update now…'));
    gate = new Promise<void>((r) => (release = r));
    await userEvent.click(goButton());
    await waitFor(() => expect(goButton()).toHaveTextContent('Checking…'));
    expect(goButton()).toBeDisabled();
    expect(goButton()).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
    release();
    const dialog = await screen.findByRole('dialog', { name: 'Major update of nextcloud' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update nextcloud' }));
    await waitFor(() => expect(starts).toEqual([{ plan_hash: 'fresh-hash' }]));
  });

  it('major confirm lists the changes, Cancel focused, teal button', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const { log } = serve('nextcloud');
    renderCard('nextcloud');
    await loaded();
    await userEvent.click(goButton());
    const dialog = await screen.findByRole('dialog', { name: 'Major update of nextcloud' });
    expect(dialog).toHaveTextContent('This is a major update of nextcloud: it may change how the app behaves.');
    const items = within(dialog).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'app 32.0.4-apache → 33.0.1-apache major',
      'redis 7.4.2-alpine → 8.0.3-alpine major',
    ]);
    expect(within(items[0]!).getByText('major').className).toMatch(/bg-danger/);
    expect(dialog).toHaveTextContent('nextcloud stops while it is backed up and updated, and is rolled back on failure.');

    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    const approve = within(dialog).getByRole('button', { name: 'Update nextcloud' });
    expect(approve.className).not.toMatch(/danger/);
    expect(approve.className).toMatch(/bg-accent/);

    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(log.starts).toEqual([]);
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('a status it does not know is a muted "Unknown status: <raw>" pill, never a crash', async () => {
    serve('nextcloud', { previews: [{ ...heldMajor(), status: 'exploded' } as unknown as ReturnType<typeof heldMajor>] });
    renderCard('nextcloud');
    await loaded();
    const pill = q('[data-upd-status="unknown"]')!;
    expect(pill).toHaveTextContent('Unknown status: exploded');
    expect(pill).toHaveClass('text-text-muted');
    expect(q('[data-upd-section]')).not.toHaveTextContent('up to date');
  });

  it('a patch or minor update asks "Update <id>?" with its kind', async () => {
    serve('nextcloud', { previews: [heldMajor({ kind: 'minor', changes: [{ service: 'app', change: 'minor', from: 'nextcloud:32.0.4', to: 'nextcloud:32.1.0' }] })] });
    renderCard('nextcloud');
    await loaded();
    await userEvent.click(goButton());
    const dialog = await screen.findByRole('dialog', { name: 'Update nextcloud?' });
    expect(dialog).toHaveTextContent('Update nextcloud (minor)?');
    expect(within(within(dialog).getByRole('listitem')).getByText('minor').className).toMatch(/bg-info/);
  });

  it('a 409 on POST shows in the dialog and opens no sheet', async () => {
    const { log } = serve('nextcloud', {
      start: () => json({ error: 'the update plan changed: review it again' }, 409),
    });
    renderCard('nextcloud');
    await loaded();
    await userEvent.click(goButton());
    const dialog = await screen.findByRole('dialog', { name: 'Major update of nextcloud' });
    const before = log.previews;
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update nextcloud' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('the update plan changed: review it again');
    expect(screen.getByRole('dialog', { name: 'Major update of nextcloud' })).toBeTruthy();
    expect(log.starts).toEqual([{ plan_hash: PLAN_HASH }]);
    // The stale preview is read again; no sheet, no op record.
    await waitFor(() => expect(log.previews).toBeGreaterThan(before));
    expect(screen.queryByRole('dialog', { name: /^Updating/ })).toBeNull();
    expect(log.ops).toEqual([]);
  });

  it('a 202 opens the sheet with the op id', async () => {
    const done: OpRecord = { ...running(), running: false, ok: true, stoppable: false, result: { archive: 'nextcloud-20261222-update.tar.zst' } };
    const { log } = serve('nextcloud', { records: [running(), done] });
    renderCard('nextcloud');
    await loaded();
    await userEvent.click(goButton());
    const dialog = await screen.findByRole('dialog', { name: 'Major update of nextcloud' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Update nextcloud' }));
    expect(await screen.findByRole('dialog', { name: 'Updating nextcloud' })).toBeTruthy();
    expect(log.starts).toEqual([{ plan_hash: PLAN_HASH }]);
    expect(log.ops.length).toBeGreaterThan(0);
    expect(new Set(log.ops)).toEqual(new Set([OP_ID]));
    // The op the flow started ends ok: the toast names the backup.
    expect(await screen.findByText('nextcloud updated (backup nextcloud-20261222-update.tar.zst)', {}, { timeout: 3000 })).toBeTruthy();
  });

  it('with the sheet closed, the list poll ending the update still brings the toast', async () => {
    const done: OpRecord = { ...running(), running: false, ok: true, stoppable: false, result: { archive: 'nc.tar.zst' } };
    const updating = { op_id: OP_ID, step: 'pull', index: 2, total: 8, started_at: '2026-12-22T14:21:00Z', steps: [], stoppable: true };
    let started = false;
    let polls = 0;
    const { log } = serve('nextcloud', {
      // Before the start: idle; then one read says it runs, the next that it ended.
      list: () => listOf(started && polls++ < 1 ? { instance: 'nextcloud', updating } : { instance: 'nextcloud' }),
      start: () => {
        started = true;
        return json({ op_id: OP_ID, op: 'update', instance: 'nextcloud', poll: '' }, 202);
      },
      records: [running(), done],
    });
    renderCard('nextcloud');
    await loaded();
    await userEvent.click(goButton());
    await userEvent.click(await screen.findByRole('button', { name: 'Update nextcloud' }));
    await screen.findByRole('dialog', { name: 'Updating nextcloud' });
    await userEvent.click(q<HTMLButtonElement>('[data-opp-close]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('nextcloud updated (backup nc.tar.zst)', {}, { timeout: 6000 })).toBeTruthy();
    expect(log.ops.every((o) => o === OP_ID)).toBe(true);
  }, 10000);

  it('auto_all asks; Keep the current mode restores the select and sends no PUT', async () => {
    const { log } = serve('nextcloud');
    renderCard('nextcloud');
    await loaded();
    const select = q<HTMLSelectElement>('#upd-mode')!;
    await userEvent.selectOptions(select, 'auto_all');
    const dialog = await screen.findByRole('dialog', { name: 'Apply majors automatically?' });
    expect(dialog).toHaveTextContent(
      'Let the maintenance window apply major updates to nextcloud without asking? Each is still backed up first and rolled back on failure.'
    );
    const keep = within(dialog).getByRole('button', { name: 'Keep the current mode' });
    await waitFor(() => expect(keep).toHaveFocus());
    expect(within(dialog).getByRole('button', { name: 'Allow majors' })).toBeTruthy();
    await userEvent.click(keep);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(select.value).toBe('auto_minor');
    expect(log.modes).toEqual([]);

    // Allow majors saves it.
    await userEvent.selectOptions(select, 'auto_all');
    await userEvent.click(await screen.findByRole('button', { name: 'Allow majors' }));
    await waitFor(() => expect(log.modes).toEqual([{ mode: 'auto_all' }]));
    expect(await screen.findByText('Update mode of nextcloud saved')).toBeTruthy();
  });

  it('manual saves without asking', async () => {
    const { log } = serve('nextcloud');
    renderCard('nextcloud');
    await loaded();
    await userEvent.selectOptions(q<HTMLSelectElement>('#upd-mode')!, 'manual');
    await waitFor(() => expect(log.modes).toEqual([{ mode: 'manual' }]));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText('Update mode of nextcloud saved')).toBeTruthy();
  });

  it('Resume posts {} and toasts', async () => {
    const { log } = serve('gitea', { previews: [paused()], list: listOf({ instance: 'gitea' }) });
    renderCard('gitea');
    await loaded();
    expect(screen.getByText('update failed: paused').className).toMatch(/bg-danger/);
    const failed = q('[data-upd-failed]')!;
    expect(failed).toHaveTextContent(
      'Last update failed and was rolled back (21 Dec 2026, 03:12): '
    );
    expect(failed).toHaveTextContent('gitea: not healthy within 10 min — backup gitea-20261221-030212-update.tar.zst.');
    expect(within(failed as HTMLElement).getByText('gitea-20261221-030212-update.tar.zst').tagName).toBe('CODE');
    const resume = q<HTMLButtonElement>('[data-upd-resume]')!;
    expect(resume).toHaveTextContent('Resume automatic updates');
    await userEvent.click(resume);
    await waitFor(() => expect(log.resumes).toEqual([{}]));
    expect(await screen.findByText('Automatic updates of gitea resumed')).toBeTruthy();
    // A failed update can still be started by hand.
    expect(goButton()).toHaveTextContent(/^Update now$/);
  });

  it('Show what happened opens the failed op record', async () => {
    const { log } = serve('gitea', { previews: [paused()], list: listOf({ instance: 'gitea' }), records: [{ ...running(), op_id: FAILED_OP_ID, running: false, ok: false, error: 'gitea: not healthy within 10 min' }] });
    renderCard('gitea');
    await loaded();
    await userEvent.click(screen.getByRole('button', { name: 'Show what happened' }));
    expect(await screen.findByRole('dialog', { name: /gitea/ })).toBeTruthy();
    expect(log.ops).toEqual([FAILED_OP_ID]);
  });

  it('while an update runs: the note, Show progress, Update now disabled', async () => {
    const updating = { op_id: OP_ID, step: 'pull', index: 2, total: 8, started_at: '2026-12-22T14:21:00Z', steps: [], stoppable: true };
    const { log } = serve('nextcloud', { list: listOf({ instance: 'nextcloud', updating }) });
    renderCard('nextcloud');
    await loaded();
    expect(await screen.findByText('An update of nextcloud is running.')).toBeTruthy();
    await waitFor(() => expect(goButton()).toBeDisabled());
    await userEvent.click(screen.getByRole('button', { name: 'Show progress' }));
    expect(await screen.findByRole('dialog', { name: 'Updating nextcloud' })).toBeTruthy();
    expect(log.ops[0]).toBe(OP_ID);
  });

  it('while impersonating: Update now, Resume and the select are disabled', async () => {
    serve('gitea', { previews: [paused()], list: listOf({ instance: 'gitea' }), impersonating: true });
    renderCard('gitea');
    await loaded();
    expect(goButton()).toBeDisabled();
    expect(goButton()).toHaveAttribute('title', 'Read-only while impersonating');
    expect(q('[data-upd-resume]')).toBeDisabled();
    const select = q<HTMLSelectElement>('#upd-mode')!;
    expect(select).toBeDisabled();
    expect(select).toHaveAccessibleDescription('Read-only while impersonating');
    // Reads still work.
    expect(screen.getByRole('button', { name: 'Show what happened' })).toBeEnabled();
  });
});
