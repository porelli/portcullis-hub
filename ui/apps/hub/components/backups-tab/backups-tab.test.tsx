import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession } from '../../../../packages/ui/test/session-fixture';
import { BEFORE_UPDATE, LIST, NEWEST, OLDER, OP, Pane, backup, ended, frameBackups, panelOf, rowOf } from './test-helpers';
import { binarySize } from '../../lib/backups/model';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<BackupsTab>', () => {
  it('list rows with their hooks and actions', async () => {
    const gone = backup(`${FAMILY}/2026-12-20T0300.tar.zst`, { instance_exists: false });
    servePage({ backups: { [FAMILY]: [...frameBackups, gone] } });
    const { container } = renderPage(<Pane />);
    const row = await rowOf(NEWEST);

    // The sentence and the All backups link.
    expect(
      screen.getByText('A running instance is stopped while its volumes are copied (databases at rest), then started again.')
    ).toBeInTheDocument();
    expect(linkHref(screen.getByRole('link', { name: 'All backups' }))).toBe(`/backups/?instance=${FAMILY}`);

    // The table: Created, Reason, Size, Archive.
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Created',
      'Reason',
      'Size',
      'Archive',
      'Actions',
    ]);
    expect(row).toHaveAttribute('data-bk-instance', FAMILY);
    expect(row).toHaveAttribute('data-bk-template', 'nextcloud');
    expect(row).toHaveAttribute('data-bk-exists', '1');
    expect(row).toHaveTextContent('22 Dec 2026, 03:00');
    // "scheduled" is shown as the API says it; sizes are binary.
    expect(row).toHaveTextContent('scheduled');
    expect(row).toHaveTextContent('2.2 GiB');
    expect(within(row).getByText(NEWEST).tagName).toBe('CODE');
    expect(await rowOf(BEFORE_UPDATE)).toHaveTextContent('before update');

    const restore = within(row).getByRole('button', { name: 'Restore here…' });
    expect(restore).toHaveAttribute('data-bk-restore', NEWEST);
    const asNew = within(row).getByRole('button', { name: 'Restore as new…' });
    expect(asNew).toHaveAttribute('data-bk-restore-as', NEWEST);
    const del = within(row).getByRole('button', { name: `Delete backup ${NEWEST}` });
    expect(del).toHaveAttribute('data-bk-delete', NEWEST);

    // A deleted instance's archive: no Restore here, data-bk-exists empty.
    const goneRow = await rowOf(gone.archive);
    expect(goneRow).toHaveAttribute('data-bk-exists', '');
    expect(within(goneRow).queryByRole('button', { name: 'Restore here…' })).toBeNull();
    expect(within(goneRow).getByRole('button', { name: 'Restore as new…' })).toBeInTheDocument();

    // No panel until one is asked for; then it opens under its row.
    expect(container.querySelector('[data-bk-panel]')).toBeNull();
    await userEvent.click(restore);
    const panel = await panelOf(NEWEST);
    expect(row.nextElementSibling).toBe(panel);

    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('Back up now opens the sheet and shows the written line', async () => {
    const fresh = `${FAMILY}/2026-12-23T0900.tar.zst`;
    let posted = false;
    const sent = servePage({
      routes: {
        [`POST /api/instances/${FAMILY}/backups`]: () => {
          posted = true;
          return json({ op_id: 'op-bk-now', op: 'backup', instance: FAMILY, poll: '' }, 202);
        },
        [LIST]: () => json(posted ? [backup(fresh, { size: 3 * 1024 ** 3, reason: 'manual' }), ...frameBackups] : frameBackups),
        [OP]: () => json(ended('op-bk-now', 'backup', { result: { archive: fresh } })),
      },
    });
    renderPage(<Pane />);
    await rowOf(NEWEST);
    const now = screen.getByRole('button', { name: 'Back up now' });
    expect(now).toHaveAttribute('data-bk-now', FAMILY);
    await userEvent.click(now);

    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'POST')).toEqual([
        expect.objectContaining({ path: `/api/instances/${FAMILY}/backups`, body: undefined }),
      ])
    );
    // The sheet reads the op.
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(sent.some((s) => s.path === `/api/instances/${FAMILY}/op` && s.query.includes('op_id=op-bk-now'))).toBe(true));

    const result = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-bk-result]');
      if (!el || !el.textContent) throw new Error('no result');
      return el;
    });
    await waitFor(() => expect(result.textContent).toBe(`Backup ${fresh} written (3.0 GiB).`));
    // The list was read again: the new archive is a row.
    await rowOf(fresh);
    expect(await screen.findByText(`Backup ${fresh} written`)).toBeInTheDocument();
  });

  it('a refused Back up now is inline', async () => {
    servePage({
      routes: { [`POST /api/instances/${FAMILY}/backups`]: () => json({ error: 'nextcloud-family is busy' }, 409) },
    });
    renderPage(<Pane />);
    await rowOf(NEWEST);
    await userEvent.click(screen.getByRole('button', { name: 'Back up now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('nextcloud-family is busy');
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeEnabled();
  });

  it('one panel open at a time; Cancel closes', async () => {
    servePage({ backups: { [FAMILY]: frameBackups } });
    const { container } = renderPage(<Pane />);
    const row = await rowOf(NEWEST);
    await userEvent.click(within(row).getByRole('button', { name: 'Restore here…' }));
    await panelOf(NEWEST);

    // Another row's panel replaces it.
    const older = await rowOf(OLDER);
    await userEvent.click(within(older).getByRole('button', { name: `Delete backup ${OLDER}` }));
    await panelOf(OLDER);
    expect(container.querySelectorAll('[data-bk-panel]')).toHaveLength(1);

    // Another kind of panel on the same row replaces it too; the same one toggles it shut.
    await userEvent.click(within(older).getByRole('button', { name: 'Restore as new…' }));
    expect((await panelOf(OLDER)).querySelector('#inst-restore-id')).not.toBeNull();
    await userEvent.click(within(older).getByRole('button', { name: 'Restore as new…' }));
    await waitFor(() => expect(container.querySelector('[data-bk-panel]')).toBeNull());

    // Cancel closes.
    await userEvent.click(within(row).getByRole('button', { name: 'Restore here…' }));
    const panel = await panelOf(NEWEST);
    const cancel = within(panel).getByRole('button', { name: 'Cancel' });
    expect(cancel).toHaveAttribute('data-bk-cancel', '1');
    await userEvent.click(cancel);
    await waitFor(() => expect(container.querySelector('[data-bk-panel]')).toBeNull());
  });

  it('phone: cards with As new…', async () => {
    stubWide(false);
    servePage({ backups: { [FAMILY]: frameBackups } });
    const { container } = renderPage(<Pane />);
    const card = await rowOf(NEWEST);
    expect(screen.queryByRole('table')).toBeNull();
    expect(card).toHaveAttribute('data-bk-instance', FAMILY);
    expect(card).toHaveTextContent('22 Dec 2026, 03:00');
    expect(card).toHaveTextContent('2.2 GiB');
    expect(card).toHaveTextContent('scheduled · 2026-12-22T0300.tar.zst');
    const asNew = within(card).getByRole('button', { name: 'As new…' });
    expect(asNew).toHaveAttribute('data-bk-restore-as', NEWEST);
    expect(within(card).getByRole('button', { name: 'Restore here…' })).toHaveAttribute('data-bk-restore', NEWEST);
    expect(within(card).getByRole('button', { name: `Delete backup ${NEWEST}` })).toBeInTheDocument();
    await userEvent.click(asNew);
    const panel = await panelOf(NEWEST);
    expect(within(panel).getByText('Restore into a new instance')).toBeInTheDocument();
    expect(card.nextElementSibling).toBe(panel);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no backups yet; a failed read says why', async () => {
    servePage({ backups: { [FAMILY]: [] } });
    renderPage(<Pane />);
    expect(await screen.findByText('No backups yet.')).toBeInTheDocument();
    cleanup();
    servePage({ routes: { [LIST]: () => json({ error: 'backups directory unreadable' }, 500) } });
    renderPage(<Pane />);
    expect(await screen.findByRole('alert')).toHaveTextContent('backups directory unreadable');
  });

  it('impersonating: every write is disabled with the reason; the list still reads', async () => {
    servePage({ session: makeSession({ impersonation: IMPERSONATING }), backups: { [FAMILY]: frameBackups } });
    renderPage(<Pane />);
    const row = await rowOf(NEWEST);
    const now = screen.getByRole('button', { name: 'Back up now' });
    await waitFor(() => expect(now).toBeDisabled());
    expect(now.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
    // The rows' buttons share one reason line (said once, not per button).
    for (const name of ['Restore here…', 'Restore as new…', `Delete backup ${NEWEST}`]) {
      const b = within(row).getByRole('button', { name });
      expect(b).toBeDisabled();
      const ids = (b.getAttribute('aria-describedby') || '').split(' ').filter(Boolean);
      expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain(READ_ONLY_REASON);
    }
    expect(row).toHaveTextContent(NEWEST);
  });
});

describe('binarySize', () => {
  it('uses binary units', () => {
    expect(binarySize(512)).toBe('512 B');
    expect(binarySize(1536)).toBe('1.5 KiB');
    expect(binarySize(300 * 1024 ** 2)).toBe('300.0 MiB');
    expect(binarySize(2_400_000_000)).toBe('2.2 GiB');
    expect(binarySize(undefined)).toBe('');
  });
});
