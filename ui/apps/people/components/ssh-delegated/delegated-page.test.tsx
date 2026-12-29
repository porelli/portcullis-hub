import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ConfirmProvider, READ_ONLY_REASON, Toaster } from '@portcullis/ui';
import { DelegatedSSHPage, NO_PERMISSION } from './delegated-page';
import { renderWithSession, makeSession } from '../../../../packages/ui/test/session-fixture';
import { AXE, DANA, GRANTS, serveSSH, writes } from '../../test/ssh-delegated-fixtures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mount = () =>
  renderWithSession(
    <ConfirmProvider>
      <DelegatedSSHPage />
      <Toaster />
    </ConfirmProvider>
  );

const grantRow = async (id: string) => {
  await waitFor(() => expect(document.querySelector(`[data-ssh-grant="${id}"]`)).not.toBeNull());
  return document.querySelector(`[data-ssh-grant="${id}"]`) as HTMLElement;
};

describe('<DelegatedSSHPage>', () => {
  it('grants with their hooks; privileged is administrators only', async () => {
    const hostile = [{ ...GRANTS[0]!, id: 'g9', group: '<img src=x>' }, ...GRANTS];
    serveSSH({}, { grants: hostile });
    const { container } = mount();
    const form = await waitFor(() => {
      const f = container.querySelector('[data-ssh-delegate-form]');
      expect(f).not.toBeNull();
      return f as HTMLElement;
    });
    await grantRow('g1');
    expect(screen.getByRole('heading', { level: 1, name: 'SSH access' })).toBeInTheDocument();
    expect(form).toHaveTextContent('Grants on delegable host groups');

    const g1 = await grantRow('g1');
    expect(g1).toHaveTextContent('kids');
    expect(g1).toHaveTextContent('lab');
    expect(g1).toHaveTextContent('own account');
    expect(g1).toHaveTextContent('8 h');
    expect(within(g1).getByRole('link', { name: 'kids' })).toHaveAttribute('href', '/groups/?name=kids');
    expect(within(g1).getByRole('button', { name: /^Edit/ })).toBeInTheDocument();
    expect(within(g1).getByRole('button', { name: /^Delete/ })).toBeInTheDocument();

    const g2 = await grantRow('g2');
    expect(g2).toHaveTextContent('own account, deploy');
    expect(g2).toHaveTextContent('default (4 h)');

    // A privileged grant: the lock and "administrators only", no Edit or Delete.
    const g3 = await grantRow('g3');
    expect(g3).toHaveTextContent('administrators only');
    expect(within(g3).queryByRole('button')).toBeNull();

    // A hostile group name is text.
    const g9 = await grantRow('g9');
    expect(within(g9).getByText('<img src=x>')).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();

    // New grant, and one Who can reach per host group.
    expect(screen.getByRole('button', { name: 'New grant' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Who can reach lab' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Who can reach media' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Who can reach lab' }));
    expect(await screen.findByRole('heading', { name: 'Who can reach lab' })).toBeInTheDocument();
    expect(await screen.findByText('no sign-in method')).toBeInTheDocument();
    expect((await axe(container, AXE)).violations).toEqual([]);
  });

  it('403 says why; empty states', async () => {
    serveSSH({ 'GET /api/ssh/delegated/grants': () => new Response('not allowed: needs ssh_access', { status: 403 }) });
    let r = mount();
    expect(await screen.findByRole('note')).toHaveTextContent(NO_PERMISSION);
    expect(NO_PERMISSION).toBe('Granting SSH access needs the ssh_access permission. Ask an administrator.');
    expect(screen.queryByRole('button', { name: 'New grant' })).toBeNull();
    expect(r.container.querySelector('[data-ssh-delegate-form]')).toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
    cleanup();
    vi.unstubAllGlobals();

    // The note comes from the status, never the text.
    serveSSH({ 'GET /api/ssh/delegated/grants': () => new Response('needs ssh_access', { status: 500 }) });
    mount();
    expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent('needs ssh_access');
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    cleanup();
    vi.unstubAllGlobals();

    serveSSH({}, { grants: [], hgs: [] });
    r = mount();
    expect(await screen.findByText('No host group is delegable yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New grant' })).toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
    cleanup();
    vi.unstubAllGlobals();

    serveSSH({}, { grants: [] });
    mount();
    expect(await screen.findByText('No grants on delegable host groups.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New grant' })).toBeInTheDocument();
  });

  it('delete asks with Cancel focused', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    const sent = serveSSH({ 'DELETE /api/ssh/delegated/grants/g1': () => new Response(null, { status: 204 }) });
    mount();
    const g1 = await grantRow('g1');
    fireEvent.click(within(g1).getByRole('button', { name: /^Delete/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete the grant kids → lab?' });
    expect(dialog).toHaveTextContent(
      "Members of kids can't get new certificates for lab. Certificates already issued keep working until they expire (up to 8 h)."
    );
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    fireEvent.click(within(await grantRow('g1')).getByRole('button', { name: /^Delete/ }));
    const again = await screen.findByRole('dialog');
    const del = within(again).getByRole('button', { name: 'Delete' });
    expect(del.className).toMatch(/danger/);
    fireEvent.click(del);
    await waitFor(() =>
      expect(writes(sent)).toEqual([
        expect.objectContaining({ method: 'DELETE', path: '/api/ssh/delegated/grants/g1' }),
      ])
    );
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  it('impersonating: New grant, Edit and Delete are disabled; Who can reach still works', async () => {
    serveSSH(
      {},
      {
        session: makeSession({
          ...DANA,
          impersonation: {
            admin: 'alice',
            target: 'dana',
            started_at: '2026-12-22T09:00:00Z',
            expires_at: new Date(Date.now() + 6e5).toISOString(),
            reason: 'x',
          },
        }),
      }
    );
    mount();
    const g1 = await grantRow('g1');
    for (const b of [
      screen.getByRole('button', { name: 'New grant' }),
      within(g1).getByRole('button', { name: /^Edit/ }),
      within(g1).getByRole('button', { name: /^Delete/ }),
    ]) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Who can reach lab' }));
    expect(await screen.findByRole('heading', { name: 'Who can reach lab' })).toBeInTheDocument();
  });
});
