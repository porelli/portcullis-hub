import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';
import { LIST, NEWEST, OLDER, Pane, backup, frameBackups, panelOf, rowOf } from './test-helpers';
import { backupSegments } from '../../lib/backups/model';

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

async function openDelete(archive: string) {
  const row = await rowOf(archive);
  await userEvent.click(within(row).getByRole('button', { name: `Delete backup ${archive}` }));
  const panel = await panelOf(archive);
  const input = panel.querySelector<HTMLInputElement>('[data-bk-del-confirm]')!;
  const go = within(panel).getByRole('button', { name: 'Delete this backup' });
  return { panel, input, go };
}

describe('<DeleteBackupPanel>', () => {
  // Parity: TestHubDeleteBackupUI (the panel's words, the only-copy
  // warning, the disabled button, the Cancel hook, names never markup).
  it('delete panel: words, only-copy warning, names as text', async () => {
    const odd = '<x>/y';
    servePage({
      backups: {
        [FAMILY]: [...frameBackups, backup(odd, { instance: '<x>', instance_exists: false })],
      },
    });
    const { container } = renderPage(<Pane />);
    const { panel, input, go } = await openDelete(OLDER);
    expect(panel.querySelector('[data-bk-title]')?.textContent).toBe(`Delete the backup ${OLDER} for good?`);
    expect(
      within(panel).getByText("The archive is removed from the Hub's backups directory: it can't be restored afterwards.")
    ).toBeInTheDocument();
    expect(panel).toHaveTextContent('Copies already in core backups (./portcullis backup, --offsite) are not touched.');
    // The instance exists: no only-copy warning.
    expect(panel).not.toHaveTextContent('only copy');
    expect(within(panel).getByLabelText(`Type ${OLDER} to confirm`)).toBe(input);
    expect(input).toHaveAttribute('data-bk-del-confirm', OLDER);
    expect(input).toHaveAttribute('placeholder', OLDER);
    await waitFor(() => expect(input).toHaveFocus());
    expect(within(panel).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Delete this backup']);
    expect(within(panel).getByRole('button', { name: 'Cancel' })).toHaveAttribute('data-bk-cancel', '1');
    expect(go).toHaveAttribute('data-bk-go-delete', OLDER);
    expect(go).toBeDisabled();
    expect(go.className).toContain('bg-danger');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A deleted instance's archive: the only-copy warning, in words; the names stay text.
    const gone = await openDelete(odd);
    expect(gone.panel.querySelector('[data-bk-title]')?.textContent).toBe('Delete the backup <x>/y for good?');
    expect(gone.panel).toHaveTextContent('<x> was deleted: this may be the only copy of its data.');
    expect(gone.panel.querySelector('x')).toBeNull();
  });

  // Parity: TestHubDeleteBackupTypedRun (nothing is sent while the typed
  // name differs; exactly the typed name is sent when it matches) and
  // Review Focus 1 (each segment encoded; a trailing space keeps it disabled).
  it('delete: exact archive name, encoded path', async () => {
    const archive = 'my app/2026 12%23.tar';
    let gone = false;
    const sent = servePage({
      routes: {
        [LIST]: () => json(gone ? [] : [backup(archive)]),
        'DELETE /api/backups/my%20app/2026%2012%2523.tar': () => {
          gone = true;
          return new Response(null, { status: 204 });
        },
      },
    });
    renderPage(<Pane />);
    const { input, go } = await openDelete(archive);

    // Short of the name, a trailing space, a leading space: disabled, nothing sent.
    await userEvent.type(input, 'my app/2026 12%23');
    expect(go).toBeDisabled();
    await userEvent.type(input, '.tar ');
    expect(input.value).toBe(archive + ' ');
    expect(go).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, ' ' + archive);
    expect(go).toBeDisabled();
    expect(sent.filter((s) => s.method === 'DELETE')).toEqual([]);

    // The exact name: enabled; the DELETE carries it as typed.
    await userEvent.clear(input);
    await userEvent.type(input, archive);
    expect(go).toBeEnabled();
    await userEvent.click(go);
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'DELETE')).toEqual([
        expect.objectContaining({ path: '/api/backups/my%20app/2026%2012%2523.tar', body: { confirm: archive } }),
      ])
    );
    // 204: the toast, the list read again (the row and its panel are gone).
    expect(await screen.findByText(`Backup ${archive} deleted`)).toBeInTheDocument();
    expect(await screen.findByText('No backups yet.')).toBeInTheDocument();
    expect(document.querySelector('[data-bk-panel]')).toBeNull();
  });

  it('a refused delete stays in the panel', async () => {
    servePage({
      backups: { [FAMILY]: frameBackups },
      routes: {
        [`DELETE /api/backups/${FAMILY}/2026-12-22T0300.tar.zst`]: () =>
          json({ error: 'the archive is being restored' }, 409),
      },
    });
    renderPage(<Pane />);
    const { panel, input, go } = await openDelete(NEWEST);
    await userEvent.type(input, NEWEST);
    await userEvent.click(go);
    expect(await within(panel).findByRole('alert')).toHaveTextContent('the archive is being restored');
    expect(input.value).toBe(NEWEST);
    expect(go).toBeEnabled();
  });

  it('backupSegments splits the archive into the path segments', () => {
    expect(backupSegments(`${FAMILY}/2026-12-22T0300.tar.zst`)).toEqual({ id: FAMILY, name: '2026-12-22T0300.tar.zst' });
    expect(backupSegments('a b/c%d e')).toEqual({ id: 'a b', name: 'c%d e' });
  });
});
