import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OpRecord } from '@portcullis/api';
import BackupsRoute from '../../app/backups/page';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { FAMILY, pageInstances } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';
import { ended } from '../backups-tab/test-helpers';
import { RING_MS } from './archives-section';
import { ARCHIVES, NOW, arch, core, doctor, sched, serveArchives } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/backups',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const scroll = vi.fn();
beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  scroll.mockReset();
  Element.prototype.scrollIntoView = scroll;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const GiB = 1024 ** 3;
const FRESH = arch(FAMILY, '2026-12-18T1141', { reason: 'manual', size: 3 * GiB, in_core: 'not_yet' });
const POST = `POST /api/instances/${FAMILY}/backups`;
const OP = `GET /api/instances/${FAMILY}/op`;

/** The page's API: a POST adds FRESH to the list; the op record is op(). */
function serve(o: { post?: () => Response; op?: () => OpRecord } = {}) {
  let posted = false;
  const sent = serveArchives({
    list: () => (posted ? [FRESH, ...ARCHIVES] : ARCHIVES),
    routes: {
      'GET /api/backups/core': () => json(core()),
      'GET /api/backups/schedules': () => json([sched()]),
      'GET /api/doctor': () => json(doctor()),
      'GET /api/instances': () => json(pageInstances),
      [POST]: () => {
        if (o.post) return o.post();
        posted = true;
        return json({ op_id: 'op-now', op: 'backup', instance: FAMILY, poll: '' }, 202);
      },
      [OP]: () => json(o.op ? o.op() : ended('op-now', 'backup', { result: { archive: FRESH.archive } })),
    },
  });
  return sent;
}

/** The page with its archives read, then the dialog opened from the header. */
async function openDialog() {
  const view = renderPage(<BackupsRoute />);
  await waitFor(() => expect(document.querySelectorAll('[data-bk-row]').length).toBeGreaterThan(0));
  const header = document.querySelector('header')!;
  const btn = within(header).getByRole('button', { name: 'Back up an instance…' });
  await waitFor(() => expect(btn).toBeEnabled());
  await userEvent.click(btn);
  const dialog = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-bk-now-row]');
    if (!el) throw new Error('no dialog');
    return el;
  });
  return { view, dialog };
}

const pick = (dialog: HTMLElement) => dialog.querySelector<HTMLSelectElement>('[data-bk-now-pick]')!;

async function backUp(dialog: HTMLElement, id = FAMILY) {
  await userEvent.selectOptions(pick(dialog), id);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Back up ' + id }));
}

const note = () =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-bk-tab-result]');
    if (!el) throw new Error('no result');
    return el;
  });

describe('useBackupNow', () => {
  it('picker, last size and expect words; Cancel focused', async () => {
    serve();
    const { view, dialog } = await openDialog();
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(within(dialog).getByRole('heading', { name: 'Back up an instance' })).toBeInTheDocument();
    // Cancel has the focus.
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' })));
    // Every instance, by id, labelled with its name.
    const sel = pick(dialog);
    expect(within(dialog).getByRole('combobox', { name: 'Instance' })).toBe(sel);
    const ids = [...pageInstances.map((i) => i.id)].sort();
    expect(Array.from(sel.options).map((o) => o.value)).toEqual(ids);
    expect(Array.from(sel.options).find((o) => o.value === FAMILY)!.textContent).toBe(`${FAMILY} · Nextcloud · Family`);
    expect(dialog).toHaveTextContent('Only live instances are listed. Deleted instances have no data left to back up.');
    const expect_ = dialog.querySelector('[data-bk-now-expect]')!;
    // The first id is picked; gitea's newest archive is 1.1 GiB.
    expect(sel.value).toBe(ids[0]);
    await userEvent.selectOptions(sel, 'gitea');
    expect(expect_.textContent).toBe(
      'A running instance is stopped while its volumes are copied (databases at rest), then started again. Gitea was about 1.1 GiB last time: expect a minute or two.'
    );
    const approve = dialog.querySelector('[data-bk-tab-now]')!;
    expect(approve).toHaveTextContent('Back up gitea');
    // It follows the pick.
    await userEvent.selectOptions(sel, FAMILY);
    expect(expect_.textContent).toBe(
      'A running instance is stopped while its volumes are copied (databases at rest), then started again. Nextcloud · Family was about 2.4 GiB last time: expect a minute or two.'
    );
    expect(approve).toHaveTextContent('Back up ' + FAMILY);
    await userEvent.selectOptions(sel, 'immich');
    expect(expect_).toHaveTextContent('Immich was about 9.8 GiB last time: expect a minute or two.');
    await userEvent.selectOptions(sel, 'samba');
    expect(expect_.textContent).toMatch(/then started again\. Samba has no archive yet\.$/);
    expect((await axe(view.container.ownerDocument.body, AXE_RULES)).violations).toEqual([]);
    // Below md it is a bottom sheet.
    expect(dialog.className).toContain('max-md:bottom-0');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.querySelector('[data-bk-now-row]')).toBeNull());
  });

  it('approve posts and opens the sheet with the op id', async () => {
    const sent = serve();
    const { dialog } = await openDialog();
    await backUp(dialog);
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'POST')).toEqual([
        expect.objectContaining({ path: `/api/instances/${FAMILY}/backups`, body: undefined }),
      ])
    );
    await waitFor(() => expect(document.querySelector('[data-bk-now-row]')).toBeNull());
    // The sheet reads the op by its id.
    await waitFor(() =>
      expect(sent.some((s) => s.path === `/api/instances/${FAMILY}/op` && s.query.includes('op_id=op-now'))).toBe(true)
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a refusal stays in the dialog', async () => {
    serve({ post: () => json({ error: `${FAMILY} is busy` }, 409) });
    const { dialog } = await openDialog();
    await backUp(dialog);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(`${FAMILY} is busy`);
    expect(document.querySelector('[data-bk-now-row]')).toBe(dialog);
    expect(within(dialog).getByRole('button', { name: 'Back up ' + FAMILY })).toBeEnabled();
    expect(document.querySelector('[data-bk-tab-result]')).toBeNull();
  });

  it('done: written note and the new row ringed', async () => {
    serve();
    const { dialog } = await openDialog();
    await backUp(dialog);
    const result = await note();
    await waitFor(() => expect(result.textContent).toBe(`Backup ${FRESH.archive} written (3.0 GiB).`));
    const row = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(`[data-bk-new="${CSS.escape(FRESH.archive)}"]`);
      if (!el) throw new Error('no ring');
      return el;
    });
    expect(row).toHaveAttribute('data-bk-row', FRESH.archive);
    expect(row.className).toContain('ring-2');
    // Scrolled to once.
    expect(scroll.mock.contexts.filter((el) => el === row)).toHaveLength(1);
    expect(document.querySelectorAll('[data-bk-new]')).toHaveLength(1);
    // The ring goes after RING_MS; the note stays.
    await waitFor(() => expect(document.querySelector('[data-bk-new]')).toBeNull(), { timeout: RING_MS + 1500 });
    expect(row.className).not.toContain('ring-2');
    expect(document.querySelector('[data-bk-tab-result]')).toHaveTextContent('written (3.0 GiB).');
    expect(scroll.mock.contexts.filter((el) => el === row)).toHaveLength(1);
  });

  it('done but filtered out: hidden note and Clear the filters', async () => {
    serve();
    renderPage(<BackupsRoute />);
    await waitFor(() => expect(document.querySelector('[data-bk-filters]')).toBeTruthy());
    // Only scheduled archives: the manual backup is filtered out.
    await userEvent.click(screen.getByRole('button', { name: 'scheduled' }));
    await userEvent.click(within(document.querySelector('header')!).getByRole('button', { name: 'Back up an instance…' }));
    const dialog = await waitFor(() => document.querySelector<HTMLElement>('[data-bk-now-row]')!);
    await backUp(dialog);
    const result = await note();
    await waitFor(() =>
      expect(result.textContent).toBe(`Backup ${FRESH.archive} written (3.0 GiB). It's hidden by the filters.Clear the filters`)
    );
    expect(document.querySelector(`[data-bk-row="${CSS.escape(FRESH.archive)}"]`)).toBeNull();
    expect(document.querySelector('[data-bk-new]')).toBeNull();
    // The sheet closed, the page is reachable again.
    await userEvent.click(document.querySelector<HTMLElement>('[data-opp-close]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(within(result).getByRole('button', { name: 'Clear the filters' }));
    // Shown now: ringed then, and the note says written only.
    const row = await waitFor(() => document.querySelector<HTMLElement>('[data-bk-new]')!);
    expect(row).toHaveAttribute('data-bk-row', FRESH.archive);
    expect(document.querySelector('[data-bk-tab-result]')!.textContent).toBe(`Backup ${FRESH.archive} written (3.0 GiB).`);
    expect(screen.getByRole('button', { name: 'scheduled' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('stopped or failed: no backup written, nothing ringed', async () => {
    const stoppedAt = new Date(NOW).toISOString();
    let sent = serve({ op: () => ended('op-now', 'backup', { ok: false, stopped_at: stoppedAt }) });
    let { dialog } = await openDialog();
    const reads = () => sent.filter((s) => s.method === 'GET' && s.path === '/api/backups').length;
    const before = reads();
    await backUp(dialog);
    let result = await note();
    expect(result.textContent).toBe('No backup was written: the partial archive was deleted; the app is back as before');
    expect(result).toHaveAttribute('role', 'alert');
    // The lists are read again; nothing is ringed.
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(document.querySelector('[data-bk-new]')).toBeNull();
    cleanup();

    sent = serve({
      op: () => ended('op-now', 'backup', { ok: false, error: 'backup of volume pc-x_data failed (no archive written): disk full' }),
    });
    ({ dialog } = await openDialog());
    await backUp(dialog);
    result = await note();
    expect(result.textContent).toBe(
      'No backup was written: backup of volume pc-x_data failed (no archive written): disk full'
    );
    await waitFor(() => expect(sent.filter((s) => s.method === 'GET' && s.path === '/api/backups').length).toBeGreaterThan(1));
    expect(document.querySelector('[data-bk-new]')).toBeNull();
  });
});
