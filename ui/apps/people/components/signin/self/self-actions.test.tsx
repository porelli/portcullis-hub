/**
 * Plan 9e Task 5: Renew… on one's own YubiKey certificate: 9b's CSR sheet
 * in self mode, no fresh sign-in (as before), POST {csr}, then the PEM.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { MySignInPage } from './my-signin-page';
import { renderSelf, selfRoutes, serveSelf } from '../../../test/self-harness';
import { mySignIn } from '../../../test/self-fixtures';
import { findEl } from '../../../test/person-fixtures';
import { fakePopup } from '../../../test/fresh-popup';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CSR = '-----BEGIN CERTIFICATE REQUEST-----\nMIIB\n-----END CERTIFICATE REQUEST-----';
const PEM = '-----BEGIN CERTIFICATE-----\nMIIC\n-----END CERTIFICATE-----';

describe('<SelfActions> renew', () => {
  it('renew opens the CSR sheet without a window', async () => {
    const base = mySignIn();
    const view = {
      ...base,
      certificates: [
        ...base.certificates,
        {
          serial: '7E00B1C6',
          kind: 'yubikey',
          status: 'valid',
          not_before: '2026-06-01T00:00:00Z',
          not_after: '2027-06-01T00:00:00Z',
        },
      ],
    } as typeof base;
    const s = serveSelf(
      'bob',
      selfRoutes({
        'GET /api/me/signin': () => json(view),
        'POST /api/me/signin/yubikey-certificate/renew': () =>
          json({ certificate: PEM, serial: '7E00B1C7', not_after: '2027-12-22T00:00:00Z' }),
      })
    );
    const { open } = fakePopup();
    const r = renderSelf(<MySignInPage />);
    fireEvent.click(await findEl(r.container, '[data-msi-act="yk-renew"]'));
    const dlg = await screen.findByRole('dialog', { name: 'Renew your YubiKey certificate' });
    expect(dlg.querySelector('[data-msi-cmds]')).toHaveTextContent('--subject "CN=bob"');
    fireEvent.change(dlg.querySelector('#msi-csr')!, { target: { value: CSR } });
    fireEvent.click(dlg.querySelector('[data-msi-act="yk-renew-go"]')!);
    await waitFor(() => expect(s.writes()).toHaveLength(1));
    expect(open).not.toHaveBeenCalled();
    expect(s.writes()[0]).toMatchObject({
      method: 'POST',
      path: '/api/me/signin/yubikey-certificate/renew',
      body: { csr: CSR },
    });
    expect(await screen.findByRole('dialog', { name: 'Your new YubiKey certificate' })).toBeTruthy();
    expect(screen.getByRole('dialog').querySelector<HTMLTextAreaElement>('[data-msi-pem]')!.value).toBe(PEM);
  });

  it('no active YubiKey certificate: no Renew', async () => {
    serveSelf('bob');
    const r = renderSelf(<MySignInPage />);
    await findEl(r.container, '[data-msi-method="yubikey_cert"]');
    expect(r.container.querySelector('[data-msi-act="yk-renew"]')).toBeNull();
  });
});
