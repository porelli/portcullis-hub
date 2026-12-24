/**
 * Plan 6 Task 9: useRevoke() (was ssh.js's two revoke confirm()s): Cancel
 * sends nothing; a refusal stays in the dialog; one person's keys name
 * portcullis login.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Button } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { useRevoke } from './revoke';
import { FP_LD, FP_M3, FP_Q8, mockIssued } from './certs.test-fixtures';
import { freezeDate, renderSSH, serveSSH, writes } from './test-helpers';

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
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness({ fps, onDone }: { fps: string[]; onDone: () => void }) {
  const { revokeSelected, revokeAll } = useRevoke();
  return (
    <>
      <Button type="button" onClick={() => revokeSelected(fps, mockIssued(), onDone)}>
        selected
      </Button>
      <Button type="button" onClick={() => revokeAll('bob', 1)}>
        all
      </Button>
    </>
  );
}

describe('useRevoke', () => {
  it('cancel sends nothing; a refusal stays in the dialog', async () => {
    const sent = serveSSH({
      'POST /api/ssh/certificates/revoke': () => new Response('ssh: store down', { status: 500 }),
    });
    const onDone = vi.fn();
    const { baseElement } = renderSSH(<Harness fps={[FP_Q8, FP_LD]} onDone={onDone} />);
    await userEvent.click(await screen.findByRole('button', { name: 'selected' }));
    let dlg = await screen.findByRole('dialog', { name: 'Revoke 2 keys?' });
    // One person: the login line.
    expect(dlg.textContent).toContain('anna can sign in again with portcullis login to get new ones.');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'selected' }));
    dlg = await screen.findByRole('dialog', { name: 'Revoke 2 keys?' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Revoke 2 keys' }));
    expect((await within(dlg).findByRole('alert')).textContent).toContain('ssh: store down');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('two people: no login line; revoke all names the count', async () => {
    serveSSH({ 'POST /api/ssh/certificates/revoke': () => json({ revoked: 1 }) });
    renderSSH(<Harness fps={[FP_Q8, FP_M3]} onDone={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'selected' }));
    const dlg = await screen.findByRole('dialog', { name: 'Revoke 2 keys?' });
    expect(dlg.textContent).not.toContain('portcullis login');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'all' }));
    const all = await screen.findByRole('dialog', { name: 'Revoke every certificate of bob?' });
    expect(all.textContent).toContain('All 1 unexpired SSH certificates of bob are revoked.');
  });
});
