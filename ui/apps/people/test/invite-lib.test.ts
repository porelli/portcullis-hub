/**
 * Plan 9a Task 2: the invite sheet's model (lib/invite.ts): a link's
 * pre-fill keeps only safe groups (Review Focus 3), the new-person rule
 * hint fails closed, and the request bodies.
 */
import { describe, it, expect } from 'vitest';
import { EMPTY_FORM, inviteBody, inviteProblem, matchesNewPerson, prefill, type InviteGroup } from '../lib/invite';
import { GROUPS, NEXTCLOUD_RULE } from './people-data';

describe('people lib/invite', () => {
  it('a link pre-fills only safe groups', () => {
    const q = new URLSearchParams(
      'action=new&username=zoe&groups=lldap_admin,family,users_nextcloud-family,helpers,nope&email=%3Cb%3E'
    );
    // users_nextcloud-family has no guarding flag here: it counts as guarding.
    const groups: InviteGroup[] = GROUPS.map((g) =>
      g.name === 'users_nextcloud-family' ? { ...g, guarding: undefined } : g
    );
    expect(prefill(q, groups, true)).toEqual({
      username: 'zoe',
      email: '<b>',
      display_name: '',
      groups: ['family'],
      fromLink: true,
    });
    // A delegate gets no group at all.
    expect(prefill(q, groups, false).groups).toEqual([]);
    // No pre-fill keys: not from a link.
    expect(prefill(new URLSearchParams('action=new'), groups, true).fromLink).toBe(false);
  });

  it("rule groups a new person can't match need a reason", () => {
    expect(matchesNewPerson(NEXTCLOUD_RULE.expr)).toBe(false);
    expect(matchesNewPerson({ op: 'is', field: 'city', values: ['Milan'], not: true })).toBe(true);
    expect(matchesNewPerson({ op: 'empty', field: 'city' })).toBe(true);
    expect(
      matchesNewPerson({
        op: 'all',
        items: [
          { op: 'is_not', field: 'city', values: ['Milan'] },
          { op: 'empty', field: 'team' },
        ],
      })
    ).toBe(true);
    // invalid trees match nobody
    expect(matchesNewPerson({ op: 'empty', field: 'City' })).toBe(false);
    expect(matchesNewPerson({ op: 'is', field: 'city', values: [], not: true })).toBe(false);
    expect(matchesNewPerson({ op: 'any', items: [], not: true })).toBe(false);
    expect(matchesNewPerson({ op: 'all', items: [null], not: true })).toBe(false);
    expect(matchesNewPerson({ op: 'nope', field: 'city', not: true })).toBe(false);
    expect(matchesNewPerson(null)).toBe(false);

    const form = { ...EMPTY_FORM, username: 'zoe', groups: ['mail_users', 'users_nextcloud-family'] };
    expect(inviteProblem(form, GROUPS)).toEqual({
      field: 'reason:users_nextcloud-family',
      text: "users_nextcloud-family is rule-based and zoe won't match its rule: adding them by hand needs a reason",
    });
    expect(inviteProblem({ ...form, reasons: { 'users_nextcloud-family': '  ' } }, GROUPS)?.field).toBe(
      'reason:users_nextcloud-family'
    );
    expect(inviteProblem({ ...form, reasons: { 'users_nextcloud-family': 'joins' } }, GROUPS)).toBeNull();
    expect(inviteProblem({ ...form, username: ' ' }, GROUPS)).toEqual({
      field: 'username',
      text: 'A username is required',
    });
  });

  it('the body for an invite and for a password', () => {
    const form = {
      ...EMPTY_FORM,
      username: ' zoe ',
      email: 'zoe@example.org ',
      display_name: 'Zoe Park',
      groups: ['mail_users', 'users_nextcloud-family'],
      reasons: { 'users_nextcloud-family': ' joins the family Nextcloud ', mail_users: 'not a rule group' },
    };
    expect(inviteBody(form, GROUPS)).toEqual({
      username: 'zoe',
      email: 'zoe@example.org',
      display_name: 'Zoe Park',
      groups: ['mail_users', 'users_nextcloud-family'],
      reasons: { 'users_nextcloud-family': 'joins the family Nextcloud' },
      onboarding: 'invite',
    });
    expect(inviteBody({ ...form, groups: [] }, GROUPS)).toEqual({
      username: 'zoe',
      email: 'zoe@example.org',
      display_name: 'Zoe Park',
      groups: [],
      onboarding: 'invite',
    });
    const gen = inviteBody({ ...form, groups: [], usePassword: true, password: 'ignored-for-generate' }, GROUPS);
    expect(gen).toEqual({
      username: 'zoe',
      email: 'zoe@example.org',
      display_name: 'Zoe Park',
      groups: [],
      onboarding: 'password',
      generate_password: true,
      require_passkey: true,
    });
    const set = inviteBody(
      {
        ...form,
        groups: [],
        usePassword: true,
        pwMode: 'set',
        password: 'correct horse battery',
        requirePasskey: false,
      },
      GROUPS
    );
    expect(set).toMatchObject({
      onboarding: 'password',
      generate_password: false,
      password: 'correct horse battery',
      require_passkey: false,
    });
    expect(inviteProblem({ ...form, groups: [], usePassword: true, pwMode: 'set', password: 'short' }, GROUPS)).toEqual(
      {
        field: 'password',
        text: 'at least 12 characters',
      }
    );
    expect(
      inviteProblem({ ...form, groups: [], usePassword: true, pwMode: 'generate', password: '' }, GROUPS)
    ).toBeNull();
  });
});
