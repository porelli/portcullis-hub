/**
 * Plan 9e Task 4: Change your password — the rules inline, then the
 * fresh sign-in window from the click, then PUT with the proof; Remove
 * asks with Cancel focused.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { MySignInPage } from './my-signin-page';
import { renderSelf, selfRoutes, serveSelf } from '../../../test/self-harness';
import { findEl } from '../../../test/person-fixtures';
import { fakePopup } from '../../../test/fresh-popup';
import { AXE_RULES } from '../../../test/render-people';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openSheet() {
  const s = serveSelf(
    'bob',
    selfRoutes({
      'PUT /api/me/signin/password': () => new Response(null, { status: 204 }),
      'DELETE /api/me/signin/password': () => new Response(null, { status: 204 }),
    })
  );
  const r = renderSelf(<MySignInPage />);
  const change = await findEl<HTMLButtonElement>(r.container, '[data-msi-act="pw-change"]');
  fireEvent.click(change);
  const dlg = await screen.findByRole('dialog', { name: 'Change your password' });
  return { s, r, dlg };
}

describe('<PasswordSheet>', () => {
  it('rules inline, then the window from the click, then PUT with the proof', async () => {
    const { s, dlg } = await openSheet();
    const { open, answer } = fakePopup();
    const pw1 = dlg.querySelector<HTMLInputElement>('#msi-pw1[data-msi-pw1]')!;
    const pw2 = dlg.querySelector<HTMLInputElement>('#msi-pw2[data-msi-pw2]')!;
    expect(pw1).toHaveAttribute('autocomplete', 'new-password');
    expect(dlg).toHaveTextContent('12 to 128 characters.');
    expect(dlg).toHaveTextContent(
      'You sign in again in a small window to confirm it’s you. Changing it signs you out everywhere.'
    );
    const go = dlg.querySelector<HTMLButtonElement>('[data-msi-act="pw-go"]')!;
    // Too short, then two different ones: words inline, no window.
    fireEvent.change(pw1, { target: { value: 'short' } });
    fireEvent.change(pw2, { target: { value: 'short' } });
    fireEvent.click(go);
    expect(within(dlg).getByRole('alert')).toHaveTextContent('The password must be 12 to 128 characters.');
    fireEvent.change(pw1, { target: { value: 'correct horse battery' } });
    fireEvent.change(pw2, { target: { value: 'correct horse batterx' } });
    fireEvent.click(go);
    expect(within(dlg).getByRole('alert')).toHaveTextContent('The two passwords differ.');
    expect(pw2).toHaveAttribute('aria-invalid', 'true');
    expect(open).not.toHaveBeenCalled();
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // Matching: the window opens inside the click.
    fireEvent.change(pw2, { target: { value: 'correct horse battery' } });
    fireEvent.click(go);
    expect(open).toHaveBeenCalledTimes(1);
    await answer('the-code');
    await waitFor(() => expect(s.writes()).toHaveLength(1));
    const put = s.writes()[0]!;
    expect(put.method).toBe('PUT');
    expect(put.path).toBe('/api/me/signin/password');
    const body = put.body as Record<string, string>;
    expect(Object.keys(body).sort()).toEqual(['code', 'code_verifier', 'nonce', 'password']);
    expect(body.password).toBe('correct horse battery');
    expect(body.code).toBe('the-code');
    expect(await screen.findByText('Your password is saved. You are signed out of your other sessions.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Nothing holds the password afterwards; the next view read has ?refresh=1.
    expect(document.body.innerHTML).not.toContain('correct horse battery');
    await waitFor(() => expect(s.reads('/api/me/signin').map((x) => x.search)).toContain('?refresh=1'));
  });

  it('a refusal stays in the sheet and empties both inputs; Cancel closes', async () => {
    const s = serveSelf(
      'bob',
      selfRoutes({ 'PUT /api/me/signin/password': () => new Response('that password is too common', { status: 400 }) })
    );
    const r = renderSelf(<MySignInPage />);
    fireEvent.click(await findEl(r.container, '[data-msi-act="pw-change"]'));
    const dlg = await screen.findByRole('dialog', { name: 'Change your password' });
    const { answer } = fakePopup();
    const pw1 = dlg.querySelector<HTMLInputElement>('#msi-pw1')!;
    const pw2 = dlg.querySelector<HTMLInputElement>('#msi-pw2')!;
    fireEvent.change(pw1, { target: { value: 'password1234' } });
    fireEvent.change(pw2, { target: { value: 'password1234' } });
    fireEvent.click(dlg.querySelector('[data-msi-act="pw-go"]')!);
    await answer();
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('that password is too common');
    expect(pw1.value).toBe('');
    expect(pw2.value).toBe('');
    expect(s.writes()).toHaveLength(1);
    fireEvent.click(dlg.querySelector('[data-msi-act="panel-close"]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Cancel while the sign-in window is open closes it and sends nothing', async () => {
    const s = serveSelf('bob', selfRoutes());
    const r = renderSelf(<MySignInPage />);
    fireEvent.click(await findEl(r.container, '[data-msi-act="pw-change"]'));
    const dlg = await screen.findByRole('dialog', { name: 'Change your password' });
    const { popup, open } = fakePopup();
    fireEvent.change(dlg.querySelector('#msi-pw1')!, { target: { value: 'password1234' } });
    fireEvent.change(dlg.querySelector('#msi-pw2')!, { target: { value: 'password1234' } });
    fireEvent.click(dlg.querySelector('[data-msi-act="pw-go"]')!);
    await waitFor(() => expect(open).toHaveBeenCalled());
    fireEvent.click(dlg.querySelector('[data-msi-act="panel-close"]')!);
    await waitFor(() => expect(popup.closed).toBe(true));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(s.writes()).toHaveLength(0);
  });

  it('pagehide empties the inputs', async () => {
    const { dlg } = await openSheet();
    const pw1 = dlg.querySelector<HTMLInputElement>('#msi-pw1')!;
    fireEvent.change(pw1, { target: { value: 'correct horse battery' } });
    fireEvent(window, new Event('pagehide'));
    await waitFor(() => expect(pw1.value).toBe(''));
  });

  it('remove asks, Cancel focused', async () => {
    const { s, r } = await openSheet();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(r.container.querySelector('[data-msi-act="pw-remove"]')!);
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Remove your password?');
    expect(dlg).toHaveTextContent('You then sign in with your other methods only. This signs you out everywhere.');
    await waitFor(() => expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(s.writes()).toEqual([]);

    fireEvent.click(r.container.querySelector('[data-msi-act="pw-remove"]')!);
    const again = await screen.findByRole('dialog');
    fireEvent.click(within(again).getByRole('button', { name: 'Remove password' }));
    await waitFor(() =>
      expect(s.writes().map((w) => `${w.method} ${w.path}`)).toEqual(['DELETE /api/me/signin/password'])
    );
    await waitFor(() =>
      expect(r.container.querySelector('[data-msi-status]')).toHaveTextContent('Your password is removed.')
    );
  });
});
