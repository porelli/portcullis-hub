/**
 * Plan 6 Task 9: useUnrevoke() (was ssh.js's prompt() for the fingerprint,
 * then fresh('unrevoke')): a typedConfirm whose expected value is the full
 * fingerprint; approve starts the fresh sign-in inside the click, then
 * POSTs /unrevoke {fingerprint, confirm, ...proof}.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Button, TypedConfirmProvider, cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { useUnrevoke } from './unrevoke';
import { FP_ZZ, mockRevoked } from './certs.test-fixtures';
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

function Harness() {
  const unrevoke = useUnrevoke();
  return (
    <Button type="button" onClick={() => unrevoke(mockRevoked()[0]!)}>
      open
    </Button>
  );
}

describe('useUnrevoke', () => {
  it('typed full fingerprint, then the popup in the click', async () => {
    const { open, answer } = fakePopup();
    const sent = serveSSH({ 'POST /api/ssh/certificates/unrevoke': () => json({ unrevoked: true }) });
    const { baseElement } = renderSSH(
      <TypedConfirmProvider>
        <Harness />
      </TypedConfirmProvider>
    );
    expect(document.getElementById('cf-typed')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'open' }));
    const dlg = await screen.findByRole('dialog', { name: 'Take SHA256:Zz91…a0Pq off the revoked list?' });
    expect(dlg.textContent).toContain(
      "Hosts accept the key again from their next sync, for any certificate of it that hasn't expired."
    );
    expect(dlg.textContent).toContain("Type the key's full fingerprint to confirm");
    expect(dlg.textContent).toContain(FP_ZZ);
    expect(dlg.textContent).toContain("A fresh sign-in follows. There's no AI tool for this.");
    const input = document.getElementById('cf-typed') as HTMLInputElement;
    const approve = within(dlg).getByRole('button', { name: 'Un-revoke' }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    // Nothing typed yet: no mismatch note.
    expect(dlg.textContent).not.toContain("It doesn't match yet.");
    // The phone's bottom sheet, as the revoke confirms.
    expect(dlg.className).toContain('max-md:bottom-0');
    // The short form, or a wrong one, keeps approve off.
    fireEvent.change(input, { target: { value: 'SHA256:Zz91…a0Pq' } });
    expect(approve.disabled).toBe(true);
    expect(dlg.textContent).toContain("It doesn't match yet.");
    fireEvent.change(input, { target: { value: FP_ZZ + 'x' } });
    expect(approve.disabled).toBe(true);
    fireEvent.change(input, { target: { value: FP_ZZ } });
    expect(approve.disabled).toBe(false);
    await waitFor(() => expect(dlg.textContent).not.toContain("It doesn't match yet."));
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    fireEvent.click(approve);
    // The popup opened inside the click, before any request.
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('proof-unrevoke');
    await screen.findByText('Taken off the revoked list.');
    const w = writes(sent);
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toBe('/api/ssh/certificates/unrevoke');
    expect(w[0]!.body).toMatchObject({ fingerprint: FP_ZZ, confirm: FP_ZZ, code: 'proof-unrevoke' });
    expect(w[0]!.body).toHaveProperty('code_verifier');
    expect(w[0]!.body).toHaveProperty('nonce');
    // Closed: #cf-typed is gone.
    await waitFor(() => expect(document.getElementById('cf-typed')).toBeNull());
  });

  it('a cancelled sign-in shows nothing and sends nothing', async () => {
    const { open } = fakePopup();
    const sent = serveSSH({ 'POST /api/ssh/certificates/unrevoke': () => json({ unrevoked: true }) });
    renderSSH(
      <TypedConfirmProvider>
        <Harness />
      </TypedConfirmProvider>
    );
    await userEvent.click(await screen.findByRole('button', { name: 'open' }));
    const dlg = await screen.findByRole('dialog', { name: 'Take SHA256:Zz91…a0Pq off the revoked list?' });
    fireEvent.change(document.getElementById('cf-typed')!, { target: { value: FP_ZZ } });
    const approve = within(dlg).getByRole('button', { name: 'Un-revoke' }) as HTMLButtonElement;
    fireEvent.click(approve);
    expect(open).toHaveBeenCalledTimes(1);
    cancelFreshAuth();
    await waitFor(() => expect(approve.disabled).toBe(false));
    expect(within(dlg).queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Taken off the revoked list.')).toBeNull();
    expect(writes(sent)).toEqual([]);
  });
});
