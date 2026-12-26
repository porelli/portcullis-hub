/**
 * Plan 9b Task 6: the person's Sign-in card offers exactly what the
 * view's `can` allows (TestPersonSignInTabActions), and a read error
 * shows Try again in the old fallback's place.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider, TypedConfirmProvider } from '@portcullis/ui';
import type { HelpCan } from '@portcullis/api';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { SignInCard } from './signin-card';
import { ALL_HELP, NO_HELP, signinView } from '../../test/signin-fixtures';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/people/',
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ push: vi.fn(), replace, prefetch: vi.fn() }),
}));

const cancel = vi.fn();
vi.mock('@portcullis/ui', async (orig) => {
  const m = await orig<typeof import('@portcullis/ui')>();
  return {
    ...m,
    cancelFreshAuth: () => {
      cancel();
      m.cancelFreshAuth();
    },
  };
});

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };
const HIST = () => json({ entries: [], next: '', unknown: [] });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  replace.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function card(can: HelpCan, props: Partial<React.ComponentProps<typeof SignInCard>> = {}) {
  mockApi({
    'GET /api/session': () => json(SESSIONS.alice),
    'GET /api/directory/users/bob/signin': () => json(signinView({ can })),
    'GET /api/directory/users/bob/signin/history': HIST,
    'DELETE /api/directory/users/bob/certificates/4F2A9C01': () => json({}),
  });
  return renderWithSession(
    <ConfirmProvider>
      <TypedConfirmProvider>
        <SignInCard user="bob" admin={false} passwordOn authenticatorOn onSecret={() => {}} {...props} />
      </TypedConfirmProvider>
    </ConfirmProvider>
  );
}

const acts = (root: ParentNode) =>
  [...root.querySelectorAll<HTMLElement>('[data-act], [data-msi-act]')]
    .map((b) => b.dataset.act || b.dataset.msiAct)
    .filter((a) => a !== 'hist-reload');

describe('<SignInCard>', () => {
  it('exactly what can allows', async () => {
    // Nothing allowed: the rows, no actions, no hint.
    let r = card(NO_HELP);
    let sec = await findEl(r.container, '[data-msi-person="bob"]');
    await findEl(sec, '[data-msi-method="password"]');
    expect(sec).toHaveAttribute('aria-labelledby', 'pd-pp-sign-h');
    expect(acts(sec)).toEqual([]);
    expect(sec.querySelector('[data-pw-hint]')).toBeNull();
    expect(sec.querySelector('.msi-person-acts')).toBeNull();
    expect(sec).toHaveTextContent('You can help bob sign in (Help with sign-in).');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Only revoke: Revoke… on the two live browser certificates, nothing else.
    r = card({ ...NO_HELP, revoke: true });
    sec = await findEl(r.container, '[data-msi-act="revoke"]').then(() => r.container);
    expect(acts(sec)).toEqual(['revoke', 'revoke']);
    // A revoke reads the card again, which cancels a fresh sign-in in progress; so does the unmount.
    const user = userEvent.setup();
    const b = sec.querySelector<HTMLElement>('[data-serial="4F2A9C01"]')!;
    cancel.mockReset();
    await waitFor(() => expect(b).not.toBeDisabled());
    await user.click(b);
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(sec.querySelector('[data-msi-status]')).toHaveTextContent('Revoked 4F2A9C01.'));
    expect(cancel).toHaveBeenCalledTimes(1);
    r.unmount();
    expect(cancel).toHaveBeenCalledTimes(2);
    cleanup();

    // A holder (revoke, setup_link, remove_passkeys): Revoke on each live
    // certificate and the two buttons, never Reset password or Issue.
    r = card({ ...NO_HELP, revoke: true, setup_link: true, remove_passkeys: true });
    await findEl(r.container, '.msi-person-acts');
    expect(acts(r.container).sort()).toEqual(['invite', 'reset-passkeys', 'revoke', 'revoke']);
    expect(r.container.querySelector('[data-pw-hint]')).toBeNull();
    cleanup();

    // Everything: each action once, in its place.
    r = card(ALL_HELP);
    sec = await findEl(r.container, '[data-msi-person="bob"]');
    await findEl(sec, '.msi-person-acts');
    expect(sec.querySelector('[data-msi-method="password"] [data-act="password"]')).toHaveTextContent(
      'Reset password…'
    );
    expect(sec.querySelector('[data-msi-method="yubikey_cert"] [data-msi-act="yk-issue"]')).toHaveTextContent(
      'Issue for a YubiKey…'
    );
    expect([...sec.querySelectorAll<HTMLElement>('.msi-person-acts [data-act]')].map((b) => b.dataset.act)).toEqual([
      'invite',
      'require-passkey',
      'clear-actions',
      'reset-passkeys',
      'reset-authenticators',
    ]);
    expect(sec.querySelector('[data-pw-hint]')).toHaveTextContent('Reset password… sets bob’s LLDAP password.');
    expect(sec).not.toHaveTextContent('Help with sign-in');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // ?action=password opens the sheet once and leaves the URL; not allowed = nothing opens.
    r = card(ALL_HELP, { action: 'password' });
    expect(await screen.findByRole('dialog', { name: 'Reset the password of bob' })).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith('/people/?name=bob');
    cleanup();
    replace.mockReset();
    r = card(NO_HELP, { action: 'password' });
    await findEl(r.container, '[data-msi-method="password"]');
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a read error shows Try again in the fallback place', async () => {
    let fail = true;
    mockApi({
      'GET /api/session': () => json(SESSIONS.alice),
      'GET /api/directory/users/bob/signin': () =>
        fail ? json({ error: 'LLDAP is down' }, 502) : json(signinView({ can: NO_HELP })),
      'GET /api/directory/users/bob/signin/history': HIST,
    });
    const r = renderWithSession(<SignInCard user="bob" admin={false} passwordOn authenticatorOn onSecret={() => {}} />);
    const fb = await findEl(r.container, '[data-pp-sign-fallback]');
    expect(fb.querySelector('[role="alert"]')).toHaveTextContent('Sign-in can’t be loaded: LLDAP is down.');
    expect(r.container.querySelector('[data-msi-method]')).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await findEl(r.container, '[data-msi-method="password"]');
    expect(r.container.querySelector('[data-pp-sign-fallback]')).toBeNull();
  });
});
