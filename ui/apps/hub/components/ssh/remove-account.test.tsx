/**
 * Plan 6 Task 7: Remove an account… (was ssh.js prompt()): a dialog with a
 * "Portcullis account" field suggesting the host's reported accounts; the
 * Hub's refusal shows under the field and the dialog stays open.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { HostMenu } from './host-menu';
import { mockHosts, renderSSH, serveSSH, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const REFUSAL = 'web-2 has no Portcullis account “carla”. Its accounts: anna, bob, deploy.';

describe('Remove an account', () => {
  it('field with suggestions; refusal under it; stays open', async () => {
    const sent = serveSSH({
      'POST /api/ssh/hosts/web-2/accounts/carla/remove': () => json({ error: REFUSAL }, 400),
      'POST /api/ssh/hosts/web-2/accounts/bob/remove': () => new Response(null, { status: 204 }),
    });
    const { baseElement } = renderSSH(<HostMenu host={mockHosts()[1]!} go={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for web-2' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove an account…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove an account from web-2' });
    expect(dialog.textContent).toContain('The host locks the account, ends its sessions and removes it at its next sync.');
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));

    const field = within(dialog).getByLabelText('Portcullis account') as HTMLInputElement;
    const list = document.getElementById(field.getAttribute('list') || '')!;
    expect(list.tagName).toBe('DATALIST');
    expect(Array.from(list.querySelectorAll('option')).map((o) => o.value)).toEqual(['anna', 'bob', 'deploy']);

    const go = within(dialog).getByRole('button', { name: 'Remove the account' }) as HTMLButtonElement;
    expect(go.className).toContain('bg-danger');
    expect(go.disabled).toBe(true);
    await userEvent.type(field, '   ');
    expect(go.disabled).toBe(true);
    await userEvent.clear(field);
    await userEvent.type(field, 'carla');
    expect(go.disabled).toBe(false);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(go);
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toBe(REFUSAL);
    // Under the field.
    expect(field.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Remove an account from web-2' })).toBe(dialog);
    expect(field.value).toBe('carla');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    await userEvent.clear(field);
    await userEvent.type(field, 'bob');
    await userEvent.click(go);
    expect(await screen.findByText('The host removes bob at its next sync.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove an account from web-2' })).toBeNull());
    expect(writes(sent).map((w) => [w.method, w.path, w.body])).toEqual([
      ['POST', '/api/ssh/hosts/web-2/accounts/carla/remove', {}],
      ['POST', '/api/ssh/hosts/web-2/accounts/bob/remove', {}],
    ]);
  });

  it('Cancel sends nothing', async () => {
    const sent = serveSSH();
    renderSSH(<HostMenu host={mockHosts()[1]!} go={() => {}} />);
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for web-2' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove an account…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Remove an account from web-2' });
    await userEvent.type(within(dialog).getByLabelText('Portcullis account'), 'anna');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);
  });
});
