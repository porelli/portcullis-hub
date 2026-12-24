/**
 * Plan 6 Task 7: removeHost(h) (was ssh.js confirm('Remove ' + hst.id +
 * '? A managed host removes …') then fresh('remove-host')): a dialog with
 * Cancel focused, the fresh sign-in started by the approve click, DELETE
 * with the proof.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { EMPTY_PARAMS } from '../access/slots';
import { Hosts } from './hosts';
import { fakePopup, freezeDate, renderSSH, serveSSH, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  freezeDate();
  stubWide(true);
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openRemove(id: string) {
  const row = await waitFor(() => {
    const r = document.querySelector<HTMLElement>(`[data-ssh-host="${id}"]`);
    if (!r) throw new Error('no row');
    return r;
  });
  await userEvent.click(within(row).getByRole('button', { name: `More actions for ${id}` }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove host…' }));
  return screen.findByRole('dialog', { name: `Remove ${id}?` });
}

describe('removeHost', () => {
  it('dialog with Cancel focused; approve starts the popup; sends DELETE with the proof', async () => {
    const { open, answer } = fakePopup();
    const sent = serveSSH({ 'DELETE /api/ssh/hosts/web-2': () => new Response(null, { status: 204 }) });
    const { baseElement } = renderSSH(<Hosts params={EMPTY_PARAMS} go={() => {}} />);

    let dialog = await openRemove('web-2');
    expect(dialog.textContent).toContain(
      "web-2 is managed: at its next sync it removes its Portcullis accounts, their files and its host certificate. People can't reach it through Portcullis any more."
    );
    expect(dialog.textContent).not.toContain('An unmanaged host');
    expect(dialog.textContent).toContain('A fresh sign-in follows.');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    const approve = within(dialog).getByRole('button', { name: 'Remove web-2' });
    expect(approve.className).toContain('bg-danger');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Cancel sends nothing and opens no popup.
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(open).not.toHaveBeenCalled();
    expect(writes(sent)).toEqual([]);

    dialog = await openRemove('web-2');
    const reads = sent.filter((s) => s.method === 'GET' && s.path === '/api/ssh/hosts').length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove web-2' }));
    // The popup opened inside the click.
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('proof-rm');
    await waitFor(() => expect(writes(sent)).toHaveLength(1));
    const w = writes(sent)[0]!;
    expect(w.method).toBe('DELETE');
    expect(w.path).toBe('/api/ssh/hosts/web-2');
    expect(w.body).toMatchObject({ code: 'proof-rm' });
    expect(w.body).toHaveProperty('code_verifier');
    expect(w.body).toHaveProperty('nonce');
    expect(await screen.findByText('Removed web-2.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // ['ssh'] read again.
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'GET' && s.path === '/api/ssh/hosts').length).toBeGreaterThan(reads)
    );
  });

  it('an unmanaged host says so; a refusal stays in the dialog', async () => {
    const { answer } = fakePopup();
    serveSSH({ 'DELETE /api/ssh/hosts/nas': () => Response.json({ error: 'ssh: store down' }, { status: 500 }) });
    renderSSH(<Hosts params={EMPTY_PARAMS} go={() => {}} />);
    const dialog = await openRemove('nas');
    expect(dialog.textContent).toContain('An unmanaged host keeps trusting the CA until you remove the trust from it by hand.');
    expect(dialog.textContent).not.toContain('is managed');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove nas' }));
    await answer();
    expect((await within(dialog).findByRole('alert')).textContent).toBe('ssh: store down');
    expect(screen.getByRole('dialog', { name: 'Remove nas?' })).toBeTruthy();
  });
});
