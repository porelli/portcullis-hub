/**
 * Plan 9e Task 5: Create a browser certificate (TestMySignInFixRound1):
 * the D26 check and the days before the window, the window from the
 * click (Review Focus 3), the POST with the proof, then the shown-once
 * dialog; the answer never reaches the query cache.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { MySignInPage } from './my-signin-page';
import { renderSelf, selfRoutes, serveSelf } from '../../../test/self-harness';
import { mySignIn } from '../../../test/self-fixtures';
import { findEl } from '../../../test/person-fixtures';
import { fakePopup } from '../../../test/fresh-popup';
import { stubBlobURLs } from '../../../test/blob-urls';
import { AXE_RULES } from '../../../test/render-people';

let restoreNav = () => {};
afterEach(async () => {
  restoreNav();
  cleanup();
  await new Promise((r) => setTimeout(r, 1));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const PW = 'T9qw-4Lmz-Pc2v';
const ANSWER = {
  p12: btoa('p12-bytes'),
  password: PW,
  filename: 'bob-browser.p12',
  certificate: {
    serial: '4F2A9C02',
    kind: 'browser',
    status: 'valid',
    not_before: '2026-12-22T00:00:00Z',
    not_after: '2027-01-21T12:00:00Z',
  },
};

async function openSheet(view = mySignIn()) {
  const s = serveSelf(
    'bob',
    selfRoutes({
      'GET /api/me/signin': () => json(view),
      'POST /api/me/signin/browser-certificates': () => json(ANSWER, 201),
    })
  );
  const r = renderSelf(<MySignInPage />);
  fireEvent.click(await findEl(r.container, '[data-msi-act="bc-create"]'));
  const dlg = await screen.findByRole('dialog', { name: 'Create a browser certificate' });
  return { s, r, dlg };
}

describe('<BrowserCertSheet>', () => {
  it('days, the check before the window, then the dialog', async () => {
    // No fresh method this person has set up: the note, Create off, no window.
    let { open } = fakePopup();
    let o = await openSheet(mySignIn({ cert_fresh: ['passkey_device'] }));
    expect(o.dlg.querySelector('[data-msi-bc-refusal]')).toHaveTextContent(
      'Creating a certificate needs a passkey or YubiKey sign-in that people.example.org accepts: you don’t have one set up yet. Add a passkey first.'
    );
    const off = o.dlg.querySelector<HTMLButtonElement>('[data-msi-act="bc-go"]')!;
    expect(off).toBeDisabled();
    fireEvent.click(off);
    expect(open).not.toHaveBeenCalled();
    expect(o.s.writes()).toEqual([]);
    cleanup();
    vi.restoreAllMocks();

    const b = stubBlobURLs();
    restoreNav = b.restore;
    const fp = fakePopup();
    open = fp.open;
    o = await openSheet();
    const { s, r, dlg } = o;
    expect(dlg).toHaveTextContent('A file you install in this browser or computer');
    const days = dlg.querySelector<HTMLInputElement>('#msi-days[data-msi-days]')!;
    expect(days.value).toBe('30');
    expect(days).toHaveAttribute('max', '30');
    expect(dlg).toHaveTextContent('1 to 30 days (the server’s limit).');
    expect(dlg).toHaveTextContent(
      'You sign in again in a small window with a passkey or your YubiKey to confirm it’s you. Then you download the file and see its password once.'
    );
    expect(dlg.querySelector('[data-msi-bc-refusal]')).toBeNull();
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);
    const go = dlg.querySelector<HTMLButtonElement>('[data-msi-act="bc-go"]')!;
    fireEvent.change(days, { target: { value: '31' } });
    fireEvent.click(go);
    expect(within(dlg).getByRole('alert')).toHaveTextContent('Pick 1 to 30 days.');
    expect(open).not.toHaveBeenCalled();

    fireEvent.change(days, { target: { value: '7' } });
    fireEvent.click(go);
    // The window opens inside the click.
    expect(open).toHaveBeenCalledTimes(1);
    await fp.answer();
    await waitFor(() => expect(s.writes()).toHaveLength(1));
    const post = s.writes()[0]!;
    expect(post.path).toBe('/api/me/signin/browser-certificates');
    expect(Object.keys(post.body as object).sort()).toEqual(['code', 'code_verifier', 'days', 'nonce']);
    expect((post.body as { days: number }).days).toBe(7);
    const once = await screen.findByRole('dialog', { name: 'Your new browser certificate' });
    expect(once.querySelector('[data-msi-pw]')).toHaveTextContent(PW);
    expect(screen.queryByRole('dialog', { name: 'Create a browser certificate' })).toBeNull();
    await waitFor(() => expect(s.reads('/api/me/signin').map((x) => x.search)).toContain('?refresh=1'));
    // The answer is nowhere but the dialog.
    expect(
      JSON.stringify(
        r.client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data)
      )
    ).not.toContain(PW);
    expect(r.client.getMutationCache().getAll()).toHaveLength(0);
    fireEvent.click(once.querySelector('[data-msi-dlg="done"]')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.innerHTML).not.toContain(PW);
  });

  it('at the limit Create is locked with its reason', async () => {
    serveSelf('bob', selfRoutes({ 'GET /api/me/signin': () => json(mySignIn({ active_browser_certs: 3 })) }));
    const r = renderSelf(<MySignInPage />);
    const btn = await findEl<HTMLButtonElement>(r.container, '[data-msi-act="bc-create"]');
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-describedby', 'msi-bc-full');
    expect(r.container.querySelector('#msi-bc-full')).toHaveTextContent(
      'You have the most allowed (3): revoke one first.'
    );
  });

  it('revoke your own browser certificate', async () => {
    const s = serveSelf(
      'bob',
      selfRoutes({ 'DELETE /api/me/signin/certificates/4F2A9C01': () => new Response(null, { status: 204 }) })
    );
    const r = renderSelf(<MySignInPage />);
    const rev = await findEl(r.container, '[data-msi-cert="4F2A9C01"] [data-msi-act="revoke"]');
    // Expired and YubiKey certificates: no Revoke on one's own page.
    expect(r.container.querySelector('[data-msi-cert="3E000001"] [data-msi-act="revoke"]')).toBeNull();
    expect(r.container.querySelector('[data-msi-cert="7E00B1C5"] [data-msi-act="revoke"]')).toBeNull();
    fireEvent.click(rev);
    const ask = await screen.findByRole('dialog', { name: 'Revoke your browser certificate 4F2A9C01?' });
    await waitFor(() => expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    fireEvent.click(within(ask).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(s.writes()).toHaveLength(1));
    expect(s.writes()[0]).toMatchObject({ method: 'DELETE', path: '/api/me/signin/certificates/4F2A9C01' });
    await waitFor(() => expect(r.container.querySelector('[data-msi-status]')).toHaveTextContent('Revoked 4F2A9C01.'));
  });
});
