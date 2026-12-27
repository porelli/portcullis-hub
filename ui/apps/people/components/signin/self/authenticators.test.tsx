/**
 * Plan 9e Task 4: authenticator apps through Keycloak's actions
 * (TestWebUIMySignInTOTPActions, TestMySignInTOTPFlows): + Add, Replace…
 * and Remove… open the action's window from the click; then one view read
 * with ?refresh=1 and the words.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { FreshAuthError } from '@portcullis/ui';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { MySignInPage } from './my-signin-page';
import { useAuthenticatorAction } from './authenticators';
import { renderSelf, selfRoutes, serveSelf } from '../../../test/self-harness';
import { mySignIn } from '../../../test/self-fixtures';
import { findEl } from '../../../test/person-fixtures';
import { fakePopup } from '../../../test/fresh-popup';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const OTP2 = '3e5a7c9b-1d2f-4a6b-8c0e-2f4a6b8c0d1e';

/** Post Keycloak's action status back from the popup (no code, no state). */
function actionDone(popup: unknown, status: string) {
  const ev = new MessageEvent('message', {
    data: { type: 'portcullis-fresh-auth', code: '', state: '', error: '', kc_action_status: status },
    origin: location.origin,
  });
  Object.defineProperty(ev, 'source', { value: popup });
  window.dispatchEvent(ev);
}

function withApps(apps: { id: string; label: string }[], over: Parameters<typeof mySignIn>[0] = {}) {
  const v = mySignIn(over);
  return {
    ...v,
    methods: v.methods.map((m) =>
      m.id === 'totp'
        ? {
            ...m,
            state: apps.length ? ('set' as const) : ('none' as const),
            authenticators: apps.map((a) => ({ ...a, created_at: '2026-10-01T10:00:00Z' })),
            remove_impact: apps.length === 1 ? ['Nextcloud', 'Vault'] : undefined,
          }
        : m
    ),
  };
}

describe('authenticator apps', () => {
  it("add, replace and remove open Keycloak's action from the click", async () => {
    let apps: { id: string; label: string }[] = [];
    const s = serveSelf('bob', selfRoutes({ 'GET /api/me/signin': () => json(withApps(apps)) }));
    const r = renderSelf(<MySignInPage />);
    const { popup, open } = fakePopup();

    // + Add: the window opens inside the click with CONFIGURE_TOTP.
    fireEvent.click(await findEl(r.container, '[data-msi-act="totp-add"]'));
    expect(open).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(popup.location.href).toContain('kc_action=CONFIGURE_TOTP'));
    expect(r.container.querySelector('[data-msi-method="totp"]')!.parentElement).toHaveTextContent(
      'Sign in again in the sign-in window: your password (or key), then set up the app by scanning its QR code…'
    );
    apps = [{ id: OTP2, label: 'Pixel' }];
    actionDone(popup, 'success');
    expect(
      await screen.findByText(
        'Authenticator app added. Add a second one (another phone, or a password manager) so you can still sign in if you lose this one.'
      )
    ).toBeTruthy();
    expect(s.reads('/api/me/signin').map((x) => x.search)).toEqual(['', '?refresh=1']);

    // Replace…: CONFIGURE_TOTP:<id>; a cancelled one says so.
    popup.location.href = '';
    fireEvent.click(await findEl(r.container, `[data-msi-auth="${OTP2}"] [data-msi-act="totp-replace"]`));
    expect(open).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(popup.location.href).toContain(`kc_action=CONFIGURE_TOTP%3A${OTP2}`));
    actionDone(popup, 'cancelled');
    await waitFor(() =>
      expect(r.container.querySelector('[data-msi-method="totp"]')!.parentElement).toHaveTextContent('Nothing changed.')
    );

    // Remove…: the impact of the last one; Cancel opens nothing.
    fireEvent.click(r.container.querySelector(`[data-msi-auth="${OTP2}"] [data-msi-act="totp-remove"]`)!);
    let dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Remove the authenticator app “Pixel”?');
    expect(dlg).toHaveTextContent('It is your last one: you could no longer open Nextcloud, Vault.');
    expect(dlg).toHaveTextContent('A fresh sign-in follows.');
    await waitFor(() => expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(open).toHaveBeenCalledTimes(2);

    // Approve: the window opens inside that click with delete_credential:<id>.
    fireEvent.click(r.container.querySelector(`[data-msi-auth="${OTP2}"] [data-msi-act="totp-remove"]`)!);
    dlg = await screen.findByRole('dialog');
    popup.location.href = '';
    fireEvent.click(within(dlg).getByRole('button', { name: 'Remove' }));
    expect(open).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(popup.location.href).toContain(`kc_action=delete_credential%3A${OTP2}`));
    apps = [];
    actionDone(popup, 'error');
    await waitFor(() =>
      expect(r.container.querySelector('[data-msi-method="totp"]')!.parentElement).toHaveTextContent(
        'That didn’t work: nothing changed.'
      )
    );
    expect(s.writes()).toEqual([]);
  });

  it('the cap and the limit hide + Add', async () => {
    serveSelf(
      'bob',
      selfRoutes({
        'GET /api/me/signin': () =>
          json(
            withApps([
              { id: 'a1', label: 'One' },
              { id: 'a2', label: 'Two' },
              { id: 'a3', label: 'Three' },
            ])
          ),
      })
    );
    const r = renderSelf(<MySignInPage />);
    const row = await findEl(r.container, '[data-msi-method="totp"]');
    await waitFor(() => expect(row).toHaveTextContent('3 set up: the most allowed'));
    expect(row.querySelector('[data-msi-act="totp-add"]')).toBeNull();
    cleanup();

    const only = mySignIn().methods.map((m) =>
      m.id === 'password' || m.state === 'off' ? m : { ...m, state: 'none' as const, passkeys: [], authenticators: [] }
    );
    serveSelf(
      'bob',
      selfRoutes({ 'GET /api/me/signin': () => json(mySignIn({ add_stronger: false, methods: only })) })
    );
    const r2 = renderSelf(<MySignInPage />);
    const ask = await findEl(r2.container, '[data-msi-method="totp"] [data-msi-askadmin]');
    expect(ask).toHaveTextContent('Ask your admin for a setup link: adding a code first needs a passkey or YubiKey.');
  });

  it('impersonating: rejected, no window', async () => {
    serveSelf('imp');
    const { open } = fakePopup();
    let run: ReturnType<typeof useAuthenticatorAction> | null = null;
    const notes: string[] = [];
    function Probe() {
      run = useAuthenticatorAction({
        view: mySignIn(),
        markRefresh: () => {},
        reload: async () => undefined,
        onNote: (n) => notes.push(n.text),
      });
      return null;
    }
    const r = renderSelf(
      <>
        <Probe />
        <MySignInPage />
      </>
    );
    await findEl(r.container, '[data-msi-readonly]');
    await waitFor(() => expect(run).not.toBeNull());
    for (const [what, action] of [
      ['add', 'CONFIGURE_TOTP'],
      ['replace', `CONFIGURE_TOTP:${OTP2}`],
      ['remove', `delete_credential:${OTP2}`],
    ] as const) {
      let err: unknown = null;
      await act(async () => {
        await run!(what, action).catch((e: unknown) => {
          err = e;
        });
      });
      expect(err).toBeInstanceOf(FreshAuthError);
      expect((err as FreshAuthError).reason).toBe('impersonating');
    }
    expect(open).not.toHaveBeenCalled();
    expect(r.container.querySelector('[data-msi-act="totp-add"], [data-msi-act="totp-remove"]')).toBeNull();
  });
});
