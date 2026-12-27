import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON, Toaster } from '@portcullis/ui';
import { GrantSheet } from './grant-sheet';
import { makeSession, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { ACCESS_LAB, AXE, DANA, GRANTS, HGS, held, serveSSH, writes } from '../../test/ssh-delegated-fixtures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(grant = GRANTS[0]!, onClose = vi.fn()) {
  const r = renderWithSession(
    <>
      <GrantSheet grant={grant} hgs={HGS} onClose={onClose} />
      <Toaster />
    </>
  );
  return { ...r, onClose };
}

describe('<GrantSheet>', () => {
  it('preview in data-ssh-preview; a stale preview is dropped; Save sends the body', async () => {
    let previews = 0;
    const first = held({ rows: ACCESS_LAB.slice(0, 1) });
    const sent = serveSSH({
      'POST /api/ssh/delegated/grants/preview': () =>
        ++previews === 1 ? first.route() : Promise.resolve(Response.json({ rows: ACCESS_LAB.slice(0, 2) })),
      'PUT /api/ssh/delegated/grants/g1': () => Response.json({ ...GRANTS[0], ttl_hours: 6 }),
    });
    const { onClose } = mount();
    const dialog = await screen.findByRole('dialog', { name: 'Edit grant' });
    expect(dialog).toHaveTextContent('kids → lab');
    expect(dialog).toHaveTextContent('a group you manage');
    expect(dialog).toHaveTextContent('1–12; 0 = the default (4 h)');
    expect(dialog).toHaveTextContent('sudo: none (only administrators grant sudo).');
    expect((screen.getByLabelText('Host group') as HTMLSelectElement).value).toBe('lab');
    expect(screen.getByRole('option', { name: 'lab — Lab machines' })).toBeInTheDocument();
    expect((screen.getByLabelText("Each member's own account") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Certificate lifetime in hours') as HTMLInputElement).value).toBe('8');
    const preview = dialog.querySelector('[data-ssh-preview]')!;
    expect(preview).toBeEmptyDOMElement();

    // A preview whose form changed while it was in flight is dropped.
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.change(screen.getByLabelText('Certificate lifetime in hours'), { target: { value: '6' } });
    await act(async () => first.release());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Preview' })).not.toBeDisabled());
    expect(previews).toBe(1);
    expect(preview).toBeEmptyDOMElement();

    // The current form's preview shows.
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByRole('heading', { name: 'Who could reach what with this grant' })).toBeInTheDocument();
    expect(preview).toHaveTextContent('carol');
    expect((await axe(dialog, AXE)).violations).toEqual([]);

    // A bad lifetime keeps Save off.
    fireEvent.change(screen.getByLabelText('Certificate lifetime in hours'), { target: { value: '20' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Use 0 to 12 hours.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Certificate lifetime in hours'), { target: { value: '6' } });

    // Save: PUT with the body, sudo none; "Grant saved." and closed.
    fireEvent.change(screen.getByLabelText('Shared accounts (comma separated)'), { target: { value: 'deploy, ci' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes(sent)).toEqual([
      {
        method: 'PUT',
        path: '/api/ssh/delegated/grants/g1',
        body: {
          group: 'kids',
          host_group: 'lab',
          accounts: ['{username}', 'deploy', 'ci'],
          sudo: 'none',
          ttl_hours: 6,
        },
      },
    ]);
    expect(await screen.findByText('Grant saved.')).toBeInTheDocument();
  });

  it('new: POST, and a refusal stays in the sheet', async () => {
    const sent = serveSSH({
      'POST /api/ssh/delegated/grants': () => new Response('not allowed: you do not manage staff', { status: 403 }),
    });
    const onClose = vi.fn();
    renderWithSession(<GrantSheet grant={null} hgs={HGS} onClose={onClose} />);
    const dialog = await screen.findByRole('dialog', { name: 'New grant' });
    expect((screen.getByLabelText('Certificate lifetime in hours') as HTMLInputElement).value).toBe('0');
    fireEvent.change(screen.getByLabelText('Group'), { target: { value: 'staff' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('not allowed: you do not manage staff')).toBeInTheDocument();
    expect(dialog).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(writes(sent)[0]).toMatchObject({
      method: 'POST',
      path: '/api/ssh/delegated/grants',
      body: { sudo: 'none' },
    });
  });

  it('impersonating: Save is disabled; Preview still works', async () => {
    serveSSH(
      { 'POST /api/ssh/delegated/grants/preview': () => Response.json({ rows: ACCESS_LAB }) },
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
    await screen.findByRole('dialog', { name: 'Edit grant' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('title', READ_ONLY_REASON);
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByRole('heading', { name: 'Who could reach what with this grant' })).toBeInTheDocument();
  });
});
