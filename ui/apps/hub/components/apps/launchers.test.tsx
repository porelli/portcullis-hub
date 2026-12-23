import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { useQueryClient } from '@tanstack/react-query';
import { useDeleteLauncher, useSetupLauncher } from './launchers';
import { AXE_RULES, renderApps, serveApps } from '../../test/test-render';
import { appsCatalog, appsInstances } from '../../test/fixtures/apps';
import { json } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Openers() {
  const setup = useSetupLauncher();
  const del = useDeleteLauncher();
  const qc = useQueryClient();
  return (
    <div>
      <button type="button" onClick={() => setup.open('nextcloud', { another: true })}>
        Set up
      </button>
      <button type="button" onClick={() => setup.open('ghost')}>
        Set up ghost
      </button>
      <button type="button" onClick={() => del.open('nextcloud-family')}>
        Delete
      </button>
      <button type="button" onClick={() => qc.setQueryData(['templates'], appsCatalog)}>
        Load catalog
      </button>
    </div>
  );
}

describe('launchers', () => {
  it('until Plan 3d, setup opens the placeholder named after the app', async () => {
    const sent = serveApps();
    renderApps(<Openers />);
    await userEvent.click(await screen.findByRole('button', { name: 'Load catalog' }));
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Set up Nextcloud' })).toBeTruthy();
    expect(dlg).toHaveTextContent('This form arrives with Plan 3d.');
    // No approve button: only Cancel (and the close ✕).
    expect(document.querySelector('#cf-approve')).toBeNull();
    expect((await axe(document.body, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // An app the catalog doesn't know is named by its id; nothing was fetched for it.
    await userEvent.click(screen.getByRole('button', { name: 'Set up ghost' }));
    expect(await screen.findByRole('heading', { name: 'Set up ghost' })).toBeTruthy();
    expect(sent.filter((s) => s.path !== '/api/session')).toEqual([]);
  });

  it('delete opens the typed delete dialog for the id', async () => {
    serveApps({ 'GET /api/instances': () => json(appsInstances) });
    renderApps(<Openers />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Delete Nextcloud · Family?' })).toBeTruthy();
    expect(dlg).not.toHaveTextContent('Plan 3d');
    expect(document.querySelector('#cf-typed')).toHaveAttribute('data-inst-del-confirm');
    expect(document.querySelector('#cf-approve')).toHaveAttribute('data-inst-delete', '1');
  });

  it('a spy launcher replaces the body, not the API', async () => {
    serveApps();
    const setup = { open: vi.fn() };
    const del = { open: vi.fn() };
    renderApps(<Openers />, { setup, del });
    await userEvent.click(await screen.findByRole('button', { name: 'Set up' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(setup.open).toHaveBeenCalledWith('nextcloud', { another: true });
    expect(del.open).toHaveBeenCalledWith('nextcloud-family');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
