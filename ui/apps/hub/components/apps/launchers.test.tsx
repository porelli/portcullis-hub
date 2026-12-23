import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { useQueryClient } from '@tanstack/react-query';
import { useDeleteLauncher, useSetupLauncher } from './launchers';
import { AXE_RULES, renderApps, serveApps, stubWide } from '../../test/test-render';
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
  it('setup opens the setup form for the template, a fresh one each time', async () => {
    stubWide(true);
    const sent = serveApps({
      'GET /api/runtime': () => json({ runtime: 'docker' }),
      'GET /api/servers': () => json({ servers: [], fresh_auth: null, add_kind: 'worker' }),
      'GET /api/instances': () => json([]),
      'GET /api/instances/defaults': () =>
        json({ template: 'nextcloud', id: '', domain: 'example.org', multi: true, legacy: false, routers: [], domains: [], hosts: {} }),
    });
    renderApps(<Openers />);
    await userEvent.click(await screen.findByRole('button', { name: 'Load catalog' }));
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Set up Nextcloud (another instance)' })).toBeTruthy();
    expect(dlg.querySelector('#setup-form')).toBeTruthy();
    await userEvent.type(dlg.querySelector<HTMLInputElement>('#setup-label')!, 'Family');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Cancel created nothing; opened again, nothing typed is carried over.
    expect(sent.filter((s) => s.method === 'POST')).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }));
    expect((await screen.findByRole('dialog')).querySelector<HTMLInputElement>('#setup-label')!.value).toBe('');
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
