import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OpRecord, UpdatesList } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import UpdatesRoute from '../../app/updates/page';
import { OpProgressProvider } from '../op/op-progress-context';
import { linkHref } from '../../test/test-render';
import { failedAfterSwitch, running } from '../op/test-fixtures';
import { BATCH_OPS, BATCH_OP_ID, batchEndedList, batchRunningList, childRecord } from './test-fixtures';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** batch.html's clock: 14:22 today, 22 minutes into the batch. */
function at1422(): Date {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 14, 22);
}

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'], now: at1422() });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** gitea's own failed update (rolled back), with its archive and output. */
const giteaRecord = (): OpRecord => ({
  ...failedAfterSwitch(),
  op_id: BATCH_OPS.gitea,
  actor: 'admin@example.org',
  result: { archive: 'gitea-20261222-140400-update.tar.zst' },
});

/** The apps' own records by op id; a function answers instead (a 404, another op). */
type Records = Record<string, OpRecord | (() => Response)>;

function defaultRecords(): Records {
  return {
    immich: childRecord('immich'),
    gitea: giteaRecord(),
    jellyfin: childRecord('jellyfin'),
    'firefly-iii': running({ op_id: BATCH_OPS['firefly-iii'] }),
  };
}

function serve(list: () => UpdatesList, records: Records = defaultRecords()) {
  const log = { stops: [] as unknown[], listReads: 0, opReads: [] as string[] };
  const routes: Parameters<typeof mockApi>[0] = {
    'GET /api/session': () => json(makeSession()),
    'GET /api/updates': () => {
      log.listReads++;
      return json(list());
    },
    'GET /api/settings/updates': () => json({ window_start: '03:00', window_end: '05:00', security_days: 7 }),
    'POST /api/updates/stop': async (req) => {
      log.stops.push(await req.json());
      return json({ ok: true });
    },
  };
  for (const [id, rec] of Object.entries(records)) {
    routes[`GET /api/instances/${id}/op`] = (req) => {
      log.opReads.push(`${id}?${new URL(req.url).searchParams.get('op_id')}`);
      return typeof rec === 'function' ? rec() : json(rec);
    };
  }
  mockApi(routes);
  return log;
}

function renderPage() {
  return renderWithSession(
    <ConfirmProvider>
      <OpProgressProvider>
        <UpdatesRoute />
      </OpProgressProvider>
      <Toaster />
    </ConfirmProvider>
  );
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const batchRows = () => [...document.querySelectorAll<HTMLElement>('[data-upd-batch-row]')];
const rowOf = (key: string) => q(`[data-upd-batch-row="${key}"]`)!;
const detOf = (key: string) => q(`[data-upd-det="${key}"]`)!;
const detRowOf = (key: string) => q(`[data-upd-det-row="${key}"]`)!;
const toggleOf = (key: string) => q<HTMLButtonElement>(`[data-upd-det-toggle="${key}"]`)!;

async function loaded() {
  await waitFor(() => expect(batchRows()).toHaveLength(7));
}

describe('<BatchPanel>', () => {
  it('running batch: summary, counts, ordered list', async () => {
    serve(() => batchRunningList());
    renderPage();
    await loaded();

    expect(q('[data-upd-batch]')).toHaveTextContent(
      'Update all started by admin@example.org at 14:00 · running 22 min · 3 of 7 apps done'
    );
    // The panel comes before the fleet.
    const panel = screen.getByRole('region', { name: 'Running batch' });
    expect(panel.compareDocumentPosition(q('[data-upd-fleet]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The counts, as buttons, in order.
    expect([...document.querySelectorAll('[data-upd-count]')].map((b) => b.textContent)).toEqual([
      '2 updated', '1 failed', '1 updating', '2 queued', '1 skipped',
    ]);
    expect(q('[data-upd-count="failed"]')!.tagName).toBe('BUTTON');

    // The ordered list: #, Instance, Outcome, Change, Took, Details.
    expect([...panel.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      '#', 'Instance', 'Outcome', 'Change', 'Took', 'Details',
    ]);
    expect(batchRows().map((r) => r.dataset.updBatchRow)).toEqual([
      'instance:immich', 'instance:gitea', 'instance:jellyfin', 'instance:firefly-iii',
      'instance:vaultwarden', 'instance:wikijs', 'instance:mealie',
    ]);
    expect(batchRows().map((r) => r.querySelector('[data-upd-batch-state]')!.getAttribute('data-upd-batch-state'))).toEqual([
      'updated', 'failed', 'updated', 'running', 'queued', 'skipped', 'queued',
    ]);
    const states = batchRows().map((r) => r.querySelector('[data-upd-batch-state]')!);
    expect(states[0]).toHaveClass('bg-success');
    expect(states[1]).toHaveClass('bg-danger');
    expect(states[3]).toHaveClass('bg-accent');
    expect(states[4]).toHaveClass('bg-surface-2');
    expect(states[5]).toHaveClass('bg-warn');

    // vaultwarden: queued · 1 app before it; mealie: 2 apps before it.
    const vw = rowOf('instance:vaultwarden');
    expect(within(vw).getByText('queued')).toBeTruthy();
    expect(vw).toHaveTextContent('1 app before it');
    expect(rowOf('instance:mealie')).toHaveTextContent('2 apps before it');
    expect(vw).toHaveTextContent('server 1.34.1 → 1.34.3');

    // gitea's took, its note; wikijs's note and its Database… link.
    expect(rowOf('instance:gitea')).toHaveTextContent('10m 02s');
    expect(rowOf('instance:gitea')).toHaveTextContent('rolled back; automatic updates paused');
    expect(rowOf('instance:wikijs')).toHaveTextContent('its database upgrade comes first');
    expect(linkHref(within(rowOf('instance:wikijs')).getByRole('link', { name: 'Database…' }))).toBe('/apps/instance/?id=wikijs&tab=database');

    // firefly-iii: its running step on the row (the page's one data-upd-now).
    expect(rowOf('instance:firefly-iii')).toHaveTextContent('Downloading the new images (2 of 8) · 1m 12s');
    expect(document.querySelectorAll('[data-upd-now]')).toHaveLength(1);
    expect(rowOf('instance:firefly-iii').querySelector('[data-upd-now="firefly-iii"]')).toBeTruthy();

    // The running and failed rows are open; the others closed (their panel there, hidden).
    for (const [key, open] of [
      ['instance:immich', false],
      ['instance:gitea', true],
      ['instance:firefly-iii', true],
      ['instance:vaultwarden', false],
    ] as const) {
      expect(toggleOf(key)).toHaveAttribute('aria-expanded', String(open));
      expect(toggleOf(key)).toHaveAttribute('aria-controls', detOf(key).id);
      expect(detRowOf(key).hidden).toBe(!open);
    }

    // The running row's Details: the steps from UpdateView.updating, Open progress panel.
    const fire = detOf('instance:firefly-iii');
    expect(within(fire).getByText('Updating firefly-iii')).toBeTruthy();
    expect(fire.querySelector('[data-opp-step="pull"]')).toBeTruthy();
    expect(fire.querySelector('[data-upd-now]')).toBeNull();
    expect(fire.querySelector('[data-upd-open-panel="firefly-iii"]')).toHaveTextContent('Open progress panel');

    // A queued row's Details: its turn.
    await userEvent.click(toggleOf('instance:vaultwarden'));
    expect(detOf('instance:vaultwarden')).toHaveTextContent('Waiting for its turn (1 app before it).');
  });

  it('data-upd-now stays on the row alone when the sheet is open', async () => {
    serve(() => batchRunningList());
    renderPage();
    await loaded();
    await userEvent.click(q('[data-upd-open-panel="firefly-iii"]')!);
    const sheet = await screen.findByRole('dialog', { name: 'Updating firefly-iii' });
    await waitFor(() => expect(sheet.querySelector('[data-opp-step="pull"]')).toBeTruthy());
    // Only the row's line: never the sheet's step, never the inline Details.
    expect(sheet.querySelector('[data-upd-now]')).toBeNull();
    expect(detOf('instance:firefly-iii').querySelector('[data-upd-now]')).toBeNull();
    expect(document.querySelectorAll('[data-upd-now]')).toHaveLength(1);
    expect(rowOf('instance:firefly-iii').querySelector('[data-upd-now="firefly-iii"]')).toBeTruthy();
  });

  it('count button opens the failed rows and focuses the first', async () => {
    serve(() => batchRunningList());
    renderPage();
    await loaded();
    // The admin closes gitea (that choice is kept)…
    await userEvent.click(toggleOf('instance:gitea'));
    expect(detRowOf('instance:gitea').hidden).toBe(true);
    // …and the failed count opens it again, focused.
    await userEvent.click(q('[data-upd-count="failed"]')!);
    await waitFor(() => expect(toggleOf('instance:gitea')).toHaveFocus());
    expect(toggleOf('instance:gitea')).toHaveAttribute('aria-expanded', 'true');
    expect(detRowOf('instance:gitea').hidden).toBe(false);
    // The updated count opens both updated rows, focusing immich.
    await userEvent.click(q('[data-upd-count="updated"]')!);
    await waitFor(() => expect(toggleOf('instance:immich')).toHaveFocus());
    expect(detRowOf('instance:jellyfin').hidden).toBe(false);
  });

  it('Stop after the current app posts op_id', async () => {
    const log = serve(() => batchRunningList());
    renderPage();
    await loaded();
    const stop = q<HTMLButtonElement>('[data-upd-batch-stop]')!;
    expect(stop).toHaveTextContent('Stop after the current app');
    expect(stop).toHaveAttribute('data-op', BATCH_OP_ID);
    await userEvent.click(stop);
    await waitFor(() => expect(log.stops).toEqual([{ op_id: BATCH_OP_ID }]));
    expect(await screen.findByText('The batch stops after the current app')).toBeTruthy();
    // No window.confirm on the way.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('an updated app stays in the batch list', async () => {
    serve(() => batchRunningList());
    renderPage();
    await loaded();
    // immich is up to date now: still in the batch list (no loose list), not in Other apps.
    expect(within(rowOf('instance:immich')).getByText('updated')).toBeTruthy();
    expect(q('[data-upd-rest]')).toBeNull();
    expect(q('[data-upd-row="immich"]')).toBeNull();
    // Its change, from the step (R30; its UpdateView has none any more), as batch.html draws it.
    expect(rowOf('instance:immich').querySelectorAll('td')[3]).toHaveTextContent('server v2.3.1 → v2.4.0 +1');
    expect(rowOf('instance:jellyfin').querySelectorAll('td')[3]).toHaveTextContent('jellyfin 10.11.2 → 10.11.4');
    // Its Details: its own record.
    await userEvent.click(toggleOf('instance:immich'));
    const det = detOf('instance:immich');
    await waitFor(() => expect(within(det).getByText('immich is updated')).toBeTruthy());
    expect(det).toHaveTextContent('started by admin@example.org at');
  });

  it('a step without an UpdateView keeps its row', async () => {
    const list = () => {
      const l = batchRunningList();
      l.batch!.steps = [
        ...l.batch!.steps!,
        { key: 'instance:ntfy', label: 'Updating ntfy', state: 'done', outcome: 'skipped', detail: 'skipped: ntfy was deleted' },
      ];
      return l;
    };
    serve(list);
    renderPage();
    await waitFor(() => expect(batchRows()).toHaveLength(8));
    const row = rowOf('instance:ntfy');
    expect(row.querySelectorAll('td')[0]).toHaveTextContent('8');
    expect(row).toHaveTextContent('ntfy was deleted');
    // No action, an empty change.
    expect(within(row).queryByRole('link', { name: /Database|Review/ })).toBeNull();
    expect(row.querySelectorAll('td')[3]!.textContent).toBe('');
    await userEvent.click(toggleOf('instance:ntfy'));
    expect(detOf('instance:ntfy')).toHaveTextContent('skipped: ntfy was deleted');
  });

  it('404 record → no longer kept text', async () => {
    serve(() => batchRunningList(), { ...defaultRecords(), gitea: () => json({ error: 'not found' }, 404) });
    renderPage();
    await loaded();
    const det = detOf('instance:gitea');
    expect(det.closest('[data-upd-det-row]')).toBe(detRowOf('instance:gitea'));
    expect(toggleOf('instance:gitea')).toHaveAttribute('aria-controls', det.id);
    expect(toggleOf('instance:gitea')).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(det).toHaveTextContent('Updating gitea — its record is no longer kept'));
    expect(det).toHaveTextContent(
      "The Hub no longer keeps this operation's record (it keeps the last 20 per app): its outcome can't be read. Check the app to see where it stands."
    );
  });

  it('another op id → the error text', async () => {
    serve(() => batchRunningList(), { ...defaultRecords(), gitea: { ...giteaRecord(), op_id: 'ffff0000ffff0000' } });
    renderPage();
    await loaded();
    await waitFor(() =>
      expect(detOf('instance:gitea')).toHaveTextContent(
        "The record can't be read right now: the Hub answered another operation."
      )
    );
    expect(detOf('instance:gitea')).not.toHaveTextContent('Updating gitea failed');
  });

  it('an open Output stays open across a poll', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: at1422() });
    const log = serve(() => batchRunningList());
    renderPage();
    for (let i = 0; i < 20 && batchRows().length < 7; i++) await act(() => vi.advanceTimersByTimeAsync(20));
    for (let i = 0; i < 20 && !detOf('instance:gitea').querySelector('details'); i++)
      await act(() => vi.advanceTimersByTimeAsync(20));
    const out = detOf('instance:gitea').querySelector('details')!;
    expect(out.querySelector('summary')).toHaveTextContent('Output');
    out.open = true;
    const toggle = toggleOf('instance:gitea');
    toggle.focus();
    const reads = log.listReads;
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(log.listReads).toBe(reads + 1);
    // The same node, still open; the focus kept.
    expect(detOf('instance:gitea').querySelector('details')).toBe(out);
    expect(out.open).toBe(true);
    expect(toggleOf('instance:gitea')).toBe(toggle);
    expect(toggle).toHaveFocus();
  });

  it('announces an open row reaching its outcome once', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ now: at1422() });
    let done = false;
    serve(() => {
      if (!done) return batchRunningList();
      const l = batchRunningList();
      l.batch!.steps = l.batch!.steps!.map((s) =>
        s.key === 'instance:firefly-iii' ? { ...s, state: 'done', outcome: 'updated', ended_at: new Date().toISOString() } : s
      );
      l.instances = l.instances!.map((u) => (u.instance === 'firefly-iii' ? { ...u, updating: undefined } : u));
      return l;
    });
    renderPage();
    for (let i = 0; i < 20 && batchRows().length < 7; i++) await act(() => vi.advanceTimersByTimeAsync(20));
    const live = q('[data-upd-live]')!;
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live.textContent).toBe('');
    done = true;
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(live.textContent).toBe('firefly-iii is updated');
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(live.textContent).toBe('firefly-iii is updated');
  });

  it('ended: Last batch line with stopped by, Open batch details toggles the list', async () => {
    serve(() => batchEndedList(), { ...defaultRecords(), 'firefly-iii': childRecord('firefly-iii') });
    renderPage();
    await waitFor(() => expect(q('[data-upd-batch]')).toBeTruthy());
    // batch.html's ended summary (R31): the line, then its counts row.
    expect(q('[data-upd-batch]')).toHaveTextContent(
      'Last batch: Update all started by admin@example.org at 14:00, ended 14:31 (31 min) · stopped by admin@example.org at 14:25'
    );
    const counts = [...document.querySelectorAll('[data-upd-count]')];
    expect(counts.map((b) => b.textContent)).toEqual([
      '2 updated', '1 failed', '1 skipped', '2 not started', '1 stopped',
    ]);
    // A row of its own, after the line, not inside it.
    expect(counts.every((b) => !q('[data-upd-batch]')!.contains(b))).toBe(true);
    expect(q('[data-upd-batch]')!.compareDocumentPosition(counts[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(q('[data-upd-batch-stop]')).toBeNull();
    // The list is folded; the fleet is whole again (no Other apps).
    const open = screen.getByRole('button', { name: 'Open batch details' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(batchRows()).toHaveLength(0);
    expect(screen.queryByRole('heading', { name: 'Other apps' })).toBeNull();
    expect(q('[data-upd-row="nextcloud"]')).toBeTruthy();

    await userEvent.click(open);
    expect(screen.getByRole('button', { name: 'Hide batch details' })).toHaveAttribute('aria-expanded', 'true');
    expect(batchRows()).toHaveLength(7);
    expect(rowOf('instance:firefly-iii').querySelector('[data-upd-batch-state]')).toHaveTextContent('stopped');
    expect(rowOf('instance:vaultwarden').querySelector('[data-upd-batch-state]')).toHaveTextContent('not started');

    // The stopped row's Details: its own record (its update still finished).
    await userEvent.click(toggleOf('instance:firefly-iii'));
    await waitFor(() => expect(detOf('instance:firefly-iii')).toHaveTextContent('firefly-iii is updated'));

    // A count opens its rows.
    await userEvent.click(q('[data-upd-count="not_started"]')!);
    await waitFor(() => expect(toggleOf('instance:vaultwarden')).toHaveFocus());
    expect(detOf('instance:vaultwarden')).toHaveTextContent('not started: the batch was stopped');

    await userEvent.click(screen.getByRole('button', { name: 'Hide batch details' }));
    expect(batchRows()).toHaveLength(0);
  });

  it("ended: an app's own stopped update reads stopped and its why, never failed:", async () => {
    const list = () => {
      const l = batchEndedList();
      l.batch!.steps = l.batch!.steps!.map((s) =>
        s.key === 'instance:gitea' ? { ...s, outcome: 'stopped', detail: 'failed: stopped by admin@example.org' } : s
      );
      return l;
    };
    serve(list, { ...defaultRecords(), 'firefly-iii': childRecord('firefly-iii') });
    renderPage();
    await waitFor(() => expect(q('[data-upd-batch]')).toBeTruthy());
    expect(q('[data-upd-count="stopped"]')).toHaveTextContent('2 stopped');
    await userEvent.click(screen.getByRole('button', { name: 'Open batch details' }));
    const row = rowOf('instance:gitea');
    expect(row.querySelector('[data-upd-batch-state]')).toHaveTextContent(/^stopped$/);
    expect(row).toHaveTextContent('stopped by admin@example.org');
    expect(row).not.toHaveTextContent('failed:');
  });

  it("ended: an app's unrelated later update never shows on its batch row", async () => {
    const list = () => {
      const l = batchEndedList();
      l.instances = (l.instances || []).map((u) =>
        u.instance === 'immich'
          ? {
              ...u,
              updating: {
                op_id: 'ffffffffffffffff',
                actor: 'admin@example.org',
                started_at: new Date().toISOString(),
                step: 'Downloading the new images',
                index: 2,
                total: 8,
                stoppable: true,
                stopping: false,
                point_of_no_return: false,
                steps: [],
              },
            }
          : u
      );
      return l;
    };
    serve(list, { ...defaultRecords(), 'firefly-iii': childRecord('firefly-iii') });
    renderPage();
    await waitFor(() => expect(q('[data-upd-batch]')).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: 'Open batch details' }));
    const row = rowOf('instance:immich');
    expect(row.querySelector('[data-upd-batch-state]')).toHaveTextContent('updated');
    expect(row.querySelector('[data-upd-now]')).toBeNull();
    expect(row).not.toHaveTextContent('Downloading the new images');
    // It doesn't open by itself, and its Details is the batch's own record.
    expect(toggleOf('instance:immich')).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggleOf('instance:immich'));
    await waitFor(() => expect(detOf('instance:immich')).toHaveTextContent('immich is updated'));
    expect(detOf('instance:immich').querySelector('[data-upd-open-panel]')).toBeNull();
  });

  it('backups taken links to /backups/?instance=', async () => {
    serve(() => batchRunningList());
    renderPage();
    await loaded();
    const line = await waitFor(() => {
      const el = q('[data-upd-batch-backups]');
      expect(el).toHaveTextContent('3 backups taken: immich, gitea, jellyfin.');
      return el!;
    });
    expect(within(line).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/backups/?instance=immich',
      '/backups/?instance=gitea',
      '/backups/?instance=jellyfin',
    ]);
  });

  it('Other apps rows say wait for the batch', async () => {
    serve(() => batchRunningList());
    renderPage();
    await loaded();
    expect(screen.getByRole('heading', { level: 2, name: 'Other apps' })).toBeTruthy();
    const rows = [...document.querySelectorAll<HTMLElement>('[data-upd-row]')];
    expect(rows.map((r) => r.dataset.updRow)).toEqual(['nextcloud', 'stalwart']);
    for (const r of rows) expect(r).toHaveTextContent('wait for the batch');
    expect(q('[data-upd-one]')).toBeNull();
    expect(q('[data-upd-mail]')).toBeNull();
    // The page's batch actions wait too.
    expect(q('[data-upd-all]')).toBeDisabled();
    expect(q('[data-upd-check]')).toBeDisabled();
  });

  it('an unknown outcome fails closed: a muted badge with its raw value, never counted', async () => {
    const list = () => {
      const l = batchRunningList();
      l.batch!.steps = l.batch!.steps!.map((s) =>
        s.key === 'instance:jellyfin' ? ({ ...s, outcome: 'exploded' } as unknown as typeof s) : s
      );
      return l;
    };
    serve(list);
    renderPage();
    await loaded();
    const badge = rowOf('instance:jellyfin').querySelector<HTMLElement>('[data-upd-batch-state]')!;
    expect(badge).toHaveAttribute('data-upd-batch-state', 'unknown');
    expect(badge).toHaveTextContent('unknown: exploded');
    expect(badge).toHaveClass('text-text-muted');
    expect(badge).not.toHaveClass('bg-success');
    // Not updated, not done: 1 updated, 2 of 7 done; its own count.
    expect(q('[data-upd-batch]')).toHaveTextContent('· 2 of 7 apps done');
    expect(q('[data-upd-status]')).toHaveTextContent('Update all is running · 2 of 7 apps done');
    expect(q('[data-upd-count="updated"]')).toHaveTextContent('1 updated');
    expect(q('[data-upd-count="unknown"]')).toHaveTextContent('1 outcome unknown');
    // Its Details open by themselves and show its own record.
    expect(toggleOf('instance:jellyfin')).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(detOf('instance:jellyfin')).toHaveTextContent('jellyfin is updated'));
  });

  it('an unknown step state fails closed instead of reading queued', async () => {
    const list = () => {
      const l = batchRunningList();
      l.batch!.steps = l.batch!.steps!.map((s) =>
        s.key === 'instance:mealie' ? ({ ...s, state: 'melting' } as unknown as typeof s) : s
      );
      return l;
    };
    serve(list);
    renderPage();
    await loaded();
    const row = rowOf('instance:mealie');
    expect(row.querySelector('[data-upd-batch-state]')).toHaveTextContent('unknown: melting');
    expect(row).not.toHaveTextContent('before it');
    expect(q('[data-upd-count="queued"]')).toHaveTextContent('1 queued');
    expect(detOf('instance:mealie')).not.toHaveTextContent('Waiting for its turn');
  });

  it('a database batch: upgraded rows with their image change, Other apps worded for it', async () => {
    const list = () => {
      const l = batchRunningList();
      l.batch = {
        op: 'db_upgrade_batch',
        op_id: 'dbb1dbb1dbb1dbb1',
        at: l.batch!.at,
        ok: false,
        running: true,
        actor: 'admin@example.org',
        steps: [
          {
            key: 'database:mealie',
            label: 'Upgrading the database of mealie',
            state: 'done',
            outcome: 'updated',
            detail: 'upgraded',
            changes: [{ service: 'postgres', change: 'database', from: 'docker.io/library/postgres:17.5', to: 'docker.io/library/postgres:18.1' }],
          },
          { key: 'database:wikijs', label: 'Upgrading the database of wikijs', state: 'waiting' },
        ],
      };
      return l;
    };
    serve(list);
    renderPage();
    await waitFor(() => expect(batchRows()).toHaveLength(2));
    expect(q('[data-upd-batch]')).toHaveTextContent('Upgrade all databases started by admin@example.org');
    const row = rowOf('database:mealie');
    expect(row.querySelector('[data-upd-batch-state]')).toHaveTextContent('upgraded');
    expect(row.querySelectorAll('td')[3]).toHaveTextContent('postgres 17.5 → 18.1');
    // A queued database row reads its app's pending database major, not the app's update.
    expect(rowOf('database:wikijs').querySelectorAll('td')[3]).toHaveTextContent('db 16 → 18');
    expect(rowOf('database:wikijs')).not.toHaveTextContent('wiki 2.5.307');
    expect(screen.getByText('The apps whose databases are not in this batch (unchanged from the list view).')).toBeTruthy();
  });

  it('phone: rows are cards with Hide details', async () => {
    stubWide(false);
    serve(() => batchRunningList());
    renderPage();
    await loaded();
    expect(q('table [data-upd-batch-row]')).toBeNull();
    expect(rowOf('instance:gitea').tagName).toBe('LI');
    expect(toggleOf('instance:gitea')).toHaveTextContent('Hide details');
    expect(toggleOf('instance:immich')).toHaveTextContent('Details');
    expect(rowOf('instance:gitea').contains(detOf('instance:gitea'))).toBe(true);
    expect(q('[data-upd-batch-stop]')).toHaveClass('w-full');
    // The instance link is a 44 px target.
    expect(within(rowOf('instance:gitea')).getByRole('link', { name: 'gitea' }).style.minHeight).toBe('var(--pc-touch)');
  });

  it('passes axe (running, ended with its list open)', async () => {
    serve(() => batchRunningList());
    const { container } = renderPage();
    await loaded();
    await waitFor(() => expect(q('[data-upd-batch-backups]')).toBeTruthy());
    // jsdom has no canvas: axe's colour-contrast rule can't run here.
    const rules = { rules: { 'color-contrast': { enabled: false } } };
    expect((await axe(container, rules)).violations).toEqual([]);
    cleanup();
    serve(() => batchEndedList(), { ...defaultRecords(), 'firefly-iii': childRecord('firefly-iii') });
    const second = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Open batch details' }));
    await waitFor(() => expect(batchRows()).toHaveLength(7));
    expect((await axe(second.container, rules)).violations).toEqual([]);
  });
});
