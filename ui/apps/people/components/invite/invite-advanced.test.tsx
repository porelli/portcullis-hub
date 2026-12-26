/**
 * Plan 9a Task 4: the invite sheet's Advanced (password onboarding, only
 * while the Password sign-in method is on) and the body it sends.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { takeShownOnce } from '@portcullis/ui';
import { InviteSheet } from './invite-sheet';
import { GROUPS } from '../../test/people-data';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';
import { json } from '../../../../packages/ui/test/session-fixture';
import type { InviteGroup } from '../../lib/invite';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const G = GROUPS as InviteGroup[];

describe('<InviteAdvanced>', () => {
  it('password on: generate or set; off: the note', async () => {
    let answer: unknown = { password: 'h4Rt-9kLm-q2Zw-Vn7P', warnings: [] };
    const api = serve('alice', { 'POST /api/directory/users': () => json(answer) });
    const r = renderPeople(<InviteSheet groups={G} passwordOn onClose={() => {}} />);
    const dlg = await screen.findByRole('dialog', { name: 'Invite someone' });
    expect(dlg.querySelector('[data-pw-onboard-off]')).toBeNull();
    const use = dlg.querySelector('#nu-use-password') as HTMLInputElement;
    expect(use.closest('label')).toHaveTextContent('Onboard with a password instead of an invite link');
    expect(dlg.querySelector('#nu-password')).toBeNull();
    await userEvent.click(use);
    const pw = dlg.querySelector('#nu-password') as HTMLInputElement;
    expect(within(dlg).getByRole('radio', { name: 'Generate a strong password (shown once)' })).toBeChecked();
    expect(pw).toBeDisabled();
    expect(pw).toHaveAttribute('type', 'password');
    expect(pw).toHaveAttribute('autocomplete', 'new-password');
    expect(pw).toHaveAttribute('placeholder', 'at least 12 characters');
    expect(dlg.querySelector('#nu-require-passkey')).toBeChecked();
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);

    // Set one: at least 12 characters, said on the input, nothing sent.
    await userEvent.type(dlg.querySelector('#nu-username') as HTMLInputElement, 'zoe');
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Set one' }));
    expect(pw).toBeEnabled();
    await userEvent.type(pw, 'short');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Create and invite' }));
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('at least 12 characters');
    expect(pw).toHaveAttribute('aria-invalid', 'true');
    expect(api.writes()).toEqual([]);
    // pagehide clears the typed password.
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(pw.value).toBe('');

    // Generate: the body, and the password goes to the flash.
    await userEvent.click(within(dlg).getByRole('radio', { name: 'Generate a strong password (shown once)' }));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Create and invite' }));
    await waitFor(() => expect(api.writes()).toHaveLength(1));
    expect(api.writes()[0]!.body).toEqual({
      username: 'zoe',
      email: '',
      display_name: '',
      groups: [],
      onboarding: 'password',
      generate_password: true,
      require_passkey: true,
    });
    await waitFor(() =>
      expect(takeShownOnce('zoe')).toEqual({
        title: 'Password for zoe: copy it now',
        value: 'h4Rt-9kLm-q2Zw-Vn7P',
        meta: 'It won’t be shown again. zoe registers a passkey at first sign-in.',
      })
    );
    r.unmount();
    answer = {};

    // Password off: only the note.
    serve('alice');
    const off = renderPeople(<InviteSheet groups={G} passwordOn={false} onClose={() => {}} />);
    const d2 = await screen.findByRole('dialog', { name: 'Invite someone' });
    expect(d2.querySelector('[data-pw-onboard-off]')).toHaveTextContent(
      'Onboarding with a password isn’t offered: the Password sign-in method is off (Hub → Settings → Sign-in).'
    );
    for (const id of ['#nu-use-password', '#nu-password', '#nu-require-passkey'])
      expect(d2.querySelector(id)).toBeNull();
    expect((await axe(off.baseElement, AXE_RULES)).violations).toEqual([]);
  });
});
