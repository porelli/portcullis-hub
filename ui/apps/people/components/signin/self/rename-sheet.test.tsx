/** Plan 9e Task 4: renaming your passkeys and authenticator apps (TestMySignInRename). */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { MySignInPage } from './my-signin-page';
import { renderSelf, selfRoutes, serveSelf } from '../../../test/self-harness';
import { findEl } from '../../../test/person-fixtures';
import { AXE_RULES } from '../../../test/render-people';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ok = () => new Response(null, { status: 204 });

describe('<RenameSheet>', () => {
  it('passkey rename: rule, PUT, reload', async () => {
    const s = serveSelf('bob', selfRoutes({ 'PUT /api/me/signin/passkeys/pk-1/label': ok }));
    const r = renderSelf(<MySignInPage />);
    fireEvent.click(await findEl(r.container, '[data-msi-key="pk-1"] [data-msi-act="pk-rename"]'));
    const dlg = await screen.findByRole('dialog', { name: 'Rename your passkey' });
    expect(dlg).toHaveTextContent('Only you see this name');
    const input = dlg.querySelector<HTMLInputElement>('#msi-pklabel[data-msi-pklabel]')!;
    expect(input.value).toBe('iPhone');
    expect(input).toHaveAttribute('maxlength', '64');
    expect(dlg).toHaveTextContent('1–64 characters on one line.');
    const save = dlg.querySelector<HTMLButtonElement>('[data-msi-act="pk-rename-go"]')!;
    fireEvent.change(input, { target: { value: 'x'.repeat(65) } });
    fireEvent.click(save);
    expect(within(dlg).getByRole('alert')).toHaveTextContent('A passkey name is 1–64 characters on one line.');
    fireEvent.change(input, { target: { value: 'a\u202eb' } });
    fireEvent.click(save);
    expect(within(dlg).getByRole('alert')).toHaveTextContent('A passkey name is 1–64 characters on one line.');
    expect(s.writes()).toEqual([]);
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    const reads = s.reads('/api/me/signin').length;
    fireEvent.change(input, { target: { value: '  Blue key ' } });
    fireEvent.click(save);
    await waitFor(() => expect(s.writes()).toHaveLength(1));
    expect(s.writes()[0]).toMatchObject({
      method: 'PUT',
      path: '/api/me/signin/passkeys/pk-1/label',
      body: { label: 'Blue key' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(s.reads('/api/me/signin').length).toBeGreaterThan(reads));
    expect(r.container.querySelector('[data-msi-status]')).toHaveTextContent('Renamed to “Blue key”.');
  });

  it('authenticator rename', async () => {
    let refuse = true;
    const s = serveSelf(
      'bob',
      selfRoutes({
        'PUT /api/me/signin/authenticators/otp-1/label': () =>
          refuse
            ? new Response('you already have a sign-in method named “iPhone”', { status: 409 })
            : new Response(null, { status: 204 }),
      })
    );
    const r = renderSelf(<MySignInPage />);
    fireEvent.click(await findEl(r.container, '[data-msi-auth="otp-1"] [data-msi-act="totp-rename"]'));
    const dlg = await screen.findByRole('dialog', { name: 'Rename your authenticator app' });
    const input = dlg.querySelector<HTMLInputElement>('#msi-authlabel[data-msi-authlabel]')!;
    expect(input.value).toBe('Pixel');
    const save = dlg.querySelector<HTMLButtonElement>('[data-msi-act="totp-rename-go"]')!;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(save);
    expect(within(dlg).getByRole('alert')).toHaveTextContent('An authenticator name is 1–64 characters on one line.');
    // The Hub's refusal stays in the sheet.
    fireEvent.change(input, { target: { value: 'iPhone' } });
    fireEvent.click(save);
    expect(await within(dlg).findByText('you already have a sign-in method named “iPhone”')).toBeTruthy();
    refuse = false;
    fireEvent.change(input, { target: { value: 'Aegis on Pixel' } });
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(s.writes().map((w) => w.body)).toEqual([{ label: 'iPhone' }, { label: 'Aegis on Pixel' }]);
  });
});
