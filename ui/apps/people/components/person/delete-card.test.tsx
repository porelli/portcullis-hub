/** Plan 9b Task 8: Delete <u>: the typed name, the DELETE, back to People. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Toaster, TypedConfirmProvider } from '@portcullis/ui';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { DeleteCard } from './delete-card';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/people/',
  useRouter: () => ({ push: vi.fn(), replace, prefetch: vi.fn() }),
}));

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

afterEach(() => {
  cleanup();
  replace.mockReset();
  vi.unstubAllGlobals();
});

describe('<DeleteCard>', () => {
  it('typed name; delete goes back to People', async () => {
    const bodies: unknown[] = [];
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'DELETE /api/directory/users/bob': async (r) => {
        bodies.push(await r.json());
        return json({});
      },
    });
    const user = userEvent.setup();
    const r = renderWithSession(
      <TypedConfirmProvider>
        <DeleteCard user="bob" viewerAdmin />
        <Toaster />
      </TypedConfirmProvider>
    );
    const sec = await findEl(r.container, '#pp-delete');
    expect(sec).toHaveTextContent('Deletes bob from LLDAP and Keycloak. This can’t be undone.');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    const b = sec.querySelector<HTMLElement>('[data-act="delete-user"]')!;
    expect(b).toHaveTextContent('Delete bob…');
    await waitFor(() => expect(b).not.toBeDisabled());
    await user.click(b);
    const dlg = await screen.findByRole('dialog', { name: 'Delete bob?' });
    expect(dlg).toHaveTextContent(
      'Delete bob from LLDAP and Keycloak. They lose every app at once. This can’t be undone.'
    );
    const approve = dlg.querySelector<HTMLButtonElement>('#cf-approve')!;
    expect(approve).toHaveTextContent('Delete bob');
    expect(approve).toBeDisabled();
    await user.type(dlg.querySelector<HTMLInputElement>('#cf-typed')!, 'BOB');
    expect(approve).toBeDisabled();
    await user.clear(dlg.querySelector<HTMLInputElement>('#cf-typed')!);
    await user.type(dlg.querySelector<HTMLInputElement>('#cf-typed')!, 'bob');
    await user.click(approve);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(bodies).toEqual([{ confirm: 'bob' }]);
    expect(await screen.findByText('Deleted bob')).toBeInTheDocument();
    cleanup();

    // A delegate's words.
    mockApi({ 'GET /api/session': () => json(SESSIONS.dana) });
    const r2 = renderWithSession(<DeleteCard user="bob" viewerAdmin={false} />);
    expect(await findEl(r2.container, '#pp-delete')).toHaveTextContent(
      'You can delete people (Remove people). This can’t be undone.'
    );
  });
});
