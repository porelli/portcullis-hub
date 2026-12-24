import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { json, newQueryClient } from '../../../../packages/ui/test/session-fixture';
import { ended } from '../backups-tab/test-helpers';
import { ArchivesSection } from './archives-section';
import { ARCHIVES, NOW, arch, runningOp, serveArchives } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/backups',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const rowOf = (archive: string) =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[data-bk-row="${CSS.escape(archive)}"]`);
    if (!el) throw new Error('no row for ' + archive);
    return el;
  });
const panelOf = (archive: string) =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[data-bk-panel="${CSS.escape(archive)}"]`);
    if (!el) throw new Error('no panel for ' + archive);
    return el;
  });
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-bk-row]')].map((r) => r.getAttribute('data-bk-row'));

const name = (i: number) => ARCHIVES[i]!.archive;
const NEWEST = name(0);
const IMMICH = name(1);
const BEFORE_UPDATE = name(2);
const GITEA = name(5);
const JELLYFIN = name(7);

describe('<ArchivesTable>', () => {
  it('rows carry their hooks, words and in-core badges', async () => {
    // TestBackupsRowsAndSchedules' row half: hostile names stay text.
    const evil = arch('ev"il', '2026-12-01T0000', { template: '<t>', reason: '<img src=x>', size: 10, in_core: 'local' });
    const gone = arch('gone', '2026-12-19T0000', { reason: 'delete', in_core: 'not_yet', instance_exists: false });
    serveArchives({ list: [gone, evil, ...ARCHIVES.slice(0, 3)], ops: { 'ev"il': runningOp('restore') } });
    const { container } = renderPage(<ArchivesSection />);
    const live = await rowOf(evil.archive);

    const table = container.querySelector('table[data-bk-table]')!;
    expect(within(table as HTMLElement).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Created',
      'Instance',
      'Reason',
      'Size',
      'In core backup',
      'Actions',
    ]);
    expect(container.querySelector('[data-bk-total]')).toHaveTextContent('5 archives · 15.6 GiB · 4 instances');

    // Created: the date, the file name under it in mono.
    expect(live).toHaveTextContent('1 Dec 2026, 00:00');
    expect(within(live).getByText('2026-12-01T0000.tar.zst').tagName).toBe('CODE');
    const id = live.querySelector('[data-bk-instance="ev\\"il"]')!;
    expect(id.tagName).toBe('CODE');
    expect(id).toHaveAttribute('title', 'ev"il');
    expect(live).toHaveTextContent('<img src=x>');
    expect(live.querySelector('img')).toBeNull();
    expect(live.querySelector('[data-bk-incore="local"]')).toHaveTextContent('local');
    await waitFor(() => expect(live.querySelector('[data-bk-op]')).toHaveTextContent('Restoring…'));
    expect(within(live).getByRole('button', { name: 'Show progress' })).toHaveAttribute('data-op-show', 'ev"il');

    const restore = within(live).getByRole('button', { name: 'Restore here…' });
    expect(restore).toHaveAttribute('data-bk-restore', evil.archive);
    expect(restore).toHaveAttribute('data-bk-instance', 'ev"il');
    const asNew = within(live).getByRole('button', { name: 'Restore as new…' });
    expect(asNew).toHaveAttribute('data-bk-restore-as', evil.archive);
    expect(asNew).toHaveAttribute('data-bk-template', '<t>');
    const del = within(live).getByRole('button', { name: `Delete backup ${evil.archive}` });
    expect(del).toHaveAttribute('data-bk-delete', evil.archive);
    expect(del).toHaveAttribute('data-bk-exists', '1');

    // Reasons in words.
    expect(await rowOf(BEFORE_UPDATE)).toHaveTextContent('before update');

    // A deleted instance: the deleted badge, not yet, no Restore here, no op.
    const g = await rowOf(gone.archive);
    expect(g).toHaveTextContent('deleted');
    expect(g.querySelector('[data-bk-incore="not yet"]')).toHaveTextContent('not yet');
    expect(within(g).queryByRole('button', { name: 'Restore here…' })).toBeNull();
    expect(within(g).getByRole('button', { name: 'Restore as new…' })).toBeInTheDocument();
    expect(within(g).getByRole('button', { name: `Delete backup ${gone.archive}` })).toHaveAttribute('data-bk-exists', '');
    expect(g.querySelector('[data-bk-op]')).toBeNull();

    expect(screen.getByText(/^In core backup: the archive was in a core backup at least once \(offsite = restic\)\./)).toHaveTextContent(
      'In core backup: the archive was in a core backup at least once (offsite = restic). Core and restic retention may have pruned it since.'
    );
    expect(container.querySelector('[data-bk-panel]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('op chip with Show progress opens the sheet', async () => {
    const sent = serveArchives({
      ops: { immich: runningOp('backup', 'op-bk') },
      routes: { 'GET /api/instances/immich/op': () => json(ended('op-bk', 'backup', { running: true })) },
    });
    renderPage(<ArchivesSection />);
    const row = await rowOf(IMMICH);
    await waitFor(() => expect(row.querySelector('[data-bk-op]')).toHaveTextContent('Backing up…'));
    // Only immich's rows carry the chip.
    expect((await rowOf(NEWEST)).querySelector('[data-bk-op]')).toBeNull();
    await userEvent.click(within(row).getByRole('button', { name: 'Show progress' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(sent.some((s) => s.path === '/api/instances/immich/op' && s.query.includes('op_id=op-bk'))).toBe(true));
  });

  it("one panel at a time; delete of a deleted instance's archive says it may be the only copy", async () => {
    let deleted = false;
    const sent = serveArchives({
      list: () => (deleted ? ARCHIVES.filter((b) => b.archive !== GITEA) : ARCHIVES),
      routes: {
        [`DELETE /api/backups/gitea/2026-12-18T0951.tar.zst`]: () => {
          deleted = true;
          return new Response(null, { status: 204 });
        },
      },
    });
    const { container } = renderPage(<ArchivesSection />);
    const first = await rowOf(NEWEST);
    await userEvent.click(within(first).getByRole('button', { name: 'Restore here…' }));
    expect((await panelOf(NEWEST)).previousElementSibling).toBe(first);

    const g = await rowOf(GITEA);
    await userEvent.click(within(g).getByRole('button', { name: `Delete backup ${GITEA}` }));
    const panel = await panelOf(GITEA);
    expect(container.querySelectorAll('[data-bk-panel]')).toHaveLength(1);
    expect(panel.previousElementSibling).toBe(g);
    expect(panel).toHaveTextContent('gitea was deleted: this may be the only copy of its data.');
    expect(within(panel).getByText(/was deleted: this may be the only copy/).closest('li')!.className).toContain('text-danger-text');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // As strict as before: only the exact archive name deletes.
    const go = within(panel).getByRole('button', { name: 'Delete this backup' });
    const input = within(panel).getByRole('textbox');
    await userEvent.type(input, 'gitea/2026-12-18T0951');
    expect(go).toBeDisabled();
    await userEvent.type(input, '.tar.zst');
    expect(go).toBeEnabled();
    await userEvent.click(go);
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'DELETE')).toEqual([expect.objectContaining({ body: { confirm: GITEA } })])
    );
    // The list is read again: the row and its panel are gone.
    await waitFor(() => expect(rows()).not.toContain(GITEA));
    expect(container.querySelector('[data-bk-panel]')).toBeNull();
  });

  it('a restore success invalidates the lists and nav counts', async () => {
    serveArchives({
      routes: {
        'POST /api/instances/nextcloud-family/restore': () =>
          json({ op_id: 'op-rs', op: 'restore', instance: 'nextcloud-family', poll: '' }, 202),
        'GET /api/instances/nextcloud-family/op': () => json(ended('op-rs', 'restore')),
      },
    });
    const client = newQueryClient();
    const spy = vi.spyOn(client, 'invalidateQueries');
    renderPage(<ArchivesSection />, {}, client);
    const row = await rowOf(BEFORE_UPDATE);
    await userEvent.click(within(row).getByRole('button', { name: 'Restore here…' }));
    const panel = await panelOf(BEFORE_UPDATE);
    await userEvent.click(within(panel).getByRole('button', { name: 'Replace the data of nextcloud-family' }));
    await waitFor(() => expect(panel).toHaveTextContent('Restored into nextcloud-family.'));
    await waitFor(() => {
      const keys = spy.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
      expect(keys).toContain('["backups"]');
      expect(keys).toContain('["nav-counts"]');
    });
  });

  it("shows 8, then Show all; an open panel's row stays visible", async () => {
    const fresh = arch('immich', '2026-12-23T0900', { reason: 'manual' });
    let grown = false;
    serveArchives({ list: () => (grown ? [fresh, ...ARCHIVES] : ARCHIVES) });
    const client = newQueryClient();
    const { container } = renderPage(<ArchivesSection />, {}, client);
    await rowOf(NEWEST);
    expect(rows()).toEqual(ARCHIVES.slice(0, 8).map((b) => b.archive));
    expect(container.querySelector('[data-bk-shown]')).toHaveTextContent('Showing 8 of 14');
    expect(screen.getByRole('button', { name: 'Show all' })).toBeInTheDocument();

    // The 8th row's panel is open when a new archive pushes it down.
    await userEvent.click(within(await rowOf(JELLYFIN)).getByRole('button', { name: 'Restore as new…' }));
    await panelOf(JELLYFIN);
    grown = true;
    await act(() => client.invalidateQueries({ queryKey: ['backups'] }));
    await rowOf(fresh.archive);
    expect(rows()).toEqual([fresh.archive, ...ARCHIVES.slice(0, 8).map((b) => b.archive)]);
    expect(await panelOf(JELLYFIN)).toBeTruthy();
    expect(container.querySelector('[data-bk-shown]')).toHaveTextContent('Showing 9 of 15');

    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(rows()).toHaveLength(15);
    expect(container.querySelector('[data-bk-shown]')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull();
  });

  it('phone: cards with full-width buttons', async () => {
    stubWide(false);
    serveArchives({ ops: { immich: runningOp('delete') } });
    const { container } = renderPage(<ArchivesSection />);
    const card = await rowOf(NEWEST);
    expect(container.querySelector('table')).toBeNull();
    expect(card.tagName).toBe('LI');
    expect(container.querySelector('[data-bk-total]')).toHaveTextContent('14 archives');

    // The id and size, "<date> · <reason> · <in-core>", the mono file name.
    expect(card.querySelector('[data-bk-instance="nextcloud-family"]')).toHaveAttribute('title', 'nextcloud-family');
    expect(card).toHaveTextContent('2.4 GiB');
    expect(card).toHaveTextContent('22 Dec 2026, 03:12 · scheduled · not yet');
    const file = within(card).getByText('2026-12-22T0312.tar.zst');
    expect(file.tagName).toBe('CODE');
    expect(file.className).toContain('truncate');
    expect(file).toHaveAttribute('title', NEWEST);

    // Full-width buttons, As new… for Restore as new….
    const here = within(card).getByRole('button', { name: 'Restore here…' });
    const asNew = within(card).getByRole('button', { name: 'As new…' });
    expect(asNew).toHaveAttribute('data-bk-restore-as', NEWEST);
    expect(here.className).toContain('flex-1');
    expect(asNew.className).toContain('flex-1');
    expect(here.parentElement!.className).toContain('w-full');
    expect(within(card).getByRole('button', { name: `Delete backup ${NEWEST}` })).toBeInTheDocument();

    const immich = await rowOf(IMMICH);
    await waitFor(() => expect(immich.querySelector('[data-bk-op]')).toHaveTextContent('Deleting…'));
    expect(screen.getByRole('button', { name: 'Show all 14' })).toBeInTheDocument();
    expect(container).toHaveTextContent(
      'In core backup: in a core backup at least once (offsite = restic); retention may have pruned it since.'
    );

    // The panel opens under its card.
    await userEvent.click(asNew);
    expect((await panelOf(NEWEST)).previousElementSibling).toBe(card);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
