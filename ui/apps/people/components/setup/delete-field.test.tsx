/**
 * Plan 9d Task 4: Delete field, behind the typed name (the old
 * field-delete's typed(…)): the DELETE with {confirm}, and a field a rule
 * uses: the dialog stays open with its groups from `by`, linked; without
 * `by`, the server's text as it is.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { useQueryClient } from '@tanstack/react-query';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, renderSetup, serveSetup } from '../../test/setup-harness';
import { deleteField } from './delete-field';

vi.mock('next/navigation', () => ({
  usePathname: () => '/setup/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let result: Promise<boolean> | null = null;

function Opener({ name }: { name: string }) {
  const qc = useQueryClient();
  return (
    <button type="button" onClick={() => (result = deleteField(name, qc))}>
      open
    </button>
  );
}

const IN_USE = () =>
  new Response('field is used in rules of users_nextcloud-family', {
    status: 409,
    headers: { 'X-Portcullis-Error-Kind': 'in_use', 'X-Portcullis-Error-By': 'group:users_nextcloud-family' },
  });

describe('deleteField', () => {
  it('typed name, Cancel focused, DELETE with confirm', async () => {
    const api = serveSetup({ 'DELETE /api/directory/fields/city': () => json({ status: 'deleted' }) });
    renderSetup(<Opener name="city" />);
    await userEvent.click(await screen.findByRole('button', { name: 'open' }));
    const dlg = await screen.findByRole('dialog', { name: 'Delete the field city?' });
    expect(dlg).toHaveTextContent('Deletes city and its values from everyone. Refused while a rule uses it.');
    expect(within(dlg).getByText('city', { selector: 'b' })).toBeInTheDocument();
    const del = within(dlg).getByRole('button', { name: 'Delete field' });
    expect(del).toHaveAttribute('data-act', 'field-delete');
    expect(del.className).toMatch(/danger/);
    expect(del).toBeDisabled();
    // The focus is on the typed name, never on the red button; Cancel is there.
    await waitFor(() => expect(document.activeElement?.tagName).toBe('INPUT'));
    expect(document.activeElement).not.toBe(del);
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect((await axe(dlg, AXE)).violations).toEqual([]);
    await userEvent.type(document.activeElement as HTMLElement, 'cit');
    expect(del).toBeDisabled();
    await userEvent.type(document.activeElement as HTMLElement, 'y');
    expect(del).toBeEnabled();
    await userEvent.click(del);
    expect(await screen.findByText('Field city deleted')).toBeInTheDocument();
    expect(await result).toBe(true);
    expect(api.writes()).toEqual([{ method: 'DELETE', path: '/api/directory/fields/city', body: { confirm: 'city' } }]);
  });

  it('in use: the groups from by, as links', async () => {
    serveSetup({ 'DELETE /api/directory/fields/city': IN_USE });
    renderSetup(<Opener name="city" />);
    await userEvent.click(await screen.findByRole('button', { name: 'open' }));
    let dlg = await screen.findByRole('dialog', { name: 'Delete the field city?' });
    await userEvent.type(within(dlg).getByRole('textbox'), 'city');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete field' }));
    const alert = await within(dlg).findByRole('alert');
    expect(alert).toHaveTextContent('city is used by the rule of users_nextcloud-family: change the rule first.');
    expect(within(alert).getByRole('link', { name: 'users_nextcloud-family' })).toHaveAttribute(
      'href',
      '/groups/?name=users_nextcloud-family'
    );
    // The dialog stays.
    expect(screen.getByRole('dialog', { name: 'Delete the field city?' })).toBeInTheDocument();
    expect((await axe(dlg, AXE)).violations).toEqual([]);
    // Cancel ends it, not deleted.
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(await result).toBe(false);
    cleanup();

    // Two groups, joined ", ".
    serveSetup({
      'DELETE /api/directory/fields/city': () =>
        new Response('field is used in rules of a_team, users_nextcloud-family', {
          status: 409,
          headers: {
            'X-Portcullis-Error-Kind': 'in_use',
            'X-Portcullis-Error-By': 'group:a_team,group:users_nextcloud-family',
          },
        }),
    });
    renderSetup(<Opener name="city" />);
    await userEvent.click(await screen.findByRole('button', { name: 'open' }));
    dlg = await screen.findByRole('dialog', { name: 'Delete the field city?' });
    await userEvent.type(within(dlg).getByRole('textbox'), 'city');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete field' }));
    const two = await within(dlg).findByRole('alert');
    expect(two).toHaveTextContent('city is used by the rule of a_team, users_nextcloud-family: change the rule first.');
    expect(within(two).getAllByRole('link')).toHaveLength(2);
    cleanup();

    // No by: the server's text as it is.
    serveSetup({
      'DELETE /api/directory/fields/city': () =>
        new Response('field is used in rules of users_nextcloud-family', { status: 409 }),
    });
    renderSetup(<Opener name="city" />);
    await userEvent.click(await screen.findByRole('button', { name: 'open' }));
    dlg = await screen.findByRole('dialog', { name: 'Delete the field city?' });
    await userEvent.type(within(dlg).getByRole('textbox'), 'city');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete field' }));
    const plain = await within(dlg).findByRole('alert');
    expect(plain).toHaveTextContent(/^field is used in rules of users_nextcloud-family$/);
    expect(within(plain).queryByRole('link')).toBeNull();
  });
});
