/**
 * Plan 9a Task 4: the Invite sheet (web/directory.js openInvite,
 * fillInvite, createUser). Review Focus 3: a link fills in only text and
 * the groups that grant no extra rights. Create sends the old body; a
 * refusal with a field lands under it; the secret goes to the shown-once
 * flash and nowhere else (not the TanStack cache).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON, takeShownOnce } from '@portcullis/ui';
import { PeopleList } from '../list/people-list';
import { InviteSheet, FROM_LINK } from './invite-sheet';
import { GROUPS } from '../../test/people-data';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';
import { json, newQueryClient } from '../../../../packages/ui/test/session-fixture';

const push = vi.fn();
const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace, prefetch: vi.fn() }),
  usePathname: () => '/people/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  push.mockReset();
  replace.mockReset();
  vi.unstubAllGlobals();
});

const LINK = new URLSearchParams(
  'action=new&username=zoe&email=zoe@example.org&display_name=Zoe%20Park&groups=mail_users,helpers,lldap_admin,users_nextcloud-family,nosuch'
);
const box = (name: string) => document.querySelector(`input[name="nu-group"][value="${name}"]`) as HTMLInputElement;

describe('<InviteSheet>', () => {
  it("fields, prefill note, and the link's safe groups", async () => {
    serve('alice');
    renderPeople(<PeopleList query={LINK} />);
    const dlg = await screen.findByRole('dialog', { name: 'Invite someone' });
    expect(within(dlg).getByText('A new account and a one-time link')).toBeInTheDocument();
    expect(within(dlg).getByRole('note')).toHaveTextContent(FROM_LINK);
    const user = dlg.querySelector('#nu-username') as HTMLInputElement;
    expect(user.value).toBe('zoe');
    expect(user).toHaveFocus();
    expect((dlg.querySelector('#nu-email') as HTMLInputElement).value).toBe('zoe@example.org');
    expect(dlg.querySelector('#nu-email')).toHaveAttribute('type', 'email');
    expect((dlg.querySelector('#nu-display') as HTMLInputElement).value).toBe('Zoe Park');
    // Only groups that grant no extra rights are ticked from a link.
    expect(box('mail_users').checked).toBe(true);
    expect(box('users_nextcloud-family').checked).toBe(true);
    expect(box('helpers').checked).toBe(false);
    expect(box('lldap_admin').checked).toBe(false);
    expect(document.querySelector('[data-act="dialog-close"]')).not.toBeNull();
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);
    // Closing drops the link: the list's own URL.
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(replace).toHaveBeenCalledWith('/');
    cleanup();

    // Without invite, a link opens nothing.
    serve('bob');
    renderPeople(<PeopleList query={LINK} />);
    await screen.findByRole('searchbox', { name: 'Search people' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('delegates get no groups', async () => {
    serve('dana');
    renderPeople(<PeopleList query={LINK} />);
    const dlg = await screen.findByRole('dialog', { name: 'Invite someone' });
    expect((dlg.querySelector('#nu-username') as HTMLInputElement).value).toBe('zoe');
    expect(dlg.querySelector('input[name="nu-group"]')).toBeNull();
    expect(dlg.querySelector('#nu-use-password')).toBeNull();
    expect(dlg.querySelector('[data-pw-onboard-off]')).toBeNull();
    expect(
      within(dlg).getByText(
        'The new person gets a one-time invite link and no groups. Rule-based groups add them once their details match (fill them in after the invite).'
      )
    ).toBeInTheDocument();
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);
  });

  it('create: the body, a field refusal, success hands the secret on', async () => {
    let n = 0;
    const URL_ = 'https://setup.example.org/i/Zq8v3vM';
    const api = serve('alice', {
      'POST /api/directory/users': () =>
        ++n === 1
          ? json({ error: 'zoe is taken: pick another username', field: 'username' }, 409)
          : json({
              invite: { url: URL_, expires_at: '2026-12-29T10:20:00Z' },
              warnings: ['the mail account is set up on first sign-in'],
              applied: false,
              why: 'the group gate is reloading',
            }),
    });
    const client = newQueryClient();
    renderPeople(<PeopleList query={LINK} />, client);
    const dlg = await screen.findByRole('dialog', { name: 'Invite someone' });
    const create = within(dlg).getByRole('button', { name: 'Create and invite' });
    expect(create).toHaveAttribute('data-act', 'invite-create');

    // The rule group they won't match needs a reason: said on it, nothing sent.
    await userEvent.click(create);
    const reason = dlg.querySelector('[data-reason-for="users_nextcloud-family"]') as HTMLInputElement;
    expect(await within(dlg).findByRole('alert')).toHaveTextContent(
      "users_nextcloud-family is rule-based and zoe won't match its rule: adding them by hand needs a reason"
    );
    expect(reason).toHaveAttribute('aria-invalid', 'true');
    await waitFor(() => expect(reason).toHaveFocus());
    expect(api.writes()).toEqual([]);

    await userEvent.type(reason, 'joins the family Nextcloud');
    await userEvent.click(create);
    // A refusal with a field lands under it.
    const user = dlg.querySelector('#nu-username') as HTMLInputElement;
    await waitFor(() => expect(user).toHaveAttribute('aria-invalid', 'true'));
    expect(document.getElementById(user.getAttribute('aria-describedby')!)).toHaveTextContent(
      'zoe is taken: pick another username'
    );
    expect(api.writes()[0]).toEqual({
      method: 'POST',
      path: '/api/directory/users',
      contentType: 'application/json',
      body: {
        username: 'zoe',
        email: 'zoe@example.org',
        display_name: 'Zoe Park',
        groups: ['mail_users', 'users_nextcloud-family'],
        reasons: { 'users_nextcloud-family': 'joins the family Nextcloud' },
        onboarding: 'invite',
      },
    });

    await userEvent.click(create);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(push).toHaveBeenCalledWith('/people/?name=zoe');
    expect(await screen.findByText('zoe created')).toBeInTheDocument();
    // The cache never held the link.
    const cached = JSON.stringify([
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
      client
        .getMutationCache()
        .getAll()
        .map((m) => m.state.data),
    ]);
    expect(cached).not.toContain(URL_);
    expect(takeShownOnce('zoe')).toEqual({
      title: 'One-time invite link for zoe: send it to them now',
      value: URL_,
      meta: 'Expires 29 Dec 2026, 10:20. It works once and replaces any earlier invite. It won’t be shown again.',
      notes: ['saved, not applied yet: the group gate is reloading', 'the mail account is set up on first sign-in'],
    });
  });

  it('while impersonating Create is disabled with the reason', async () => {
    const api = serve('imp');
    renderPeople(<InviteSheet groups={GROUPS} passwordOn onClose={() => {}} />);
    const dlg = await screen.findByRole('dialog', { name: 'Invite someone' });
    const create = within(dlg).getByRole('button', { name: /Create and invite/ });
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute('title', READ_ONLY_REASON);
    await userEvent.type(dlg.querySelector('#nu-username') as HTMLInputElement, 'zoe{Enter}');
    expect(api.writes()).toEqual([]);
  });
});
