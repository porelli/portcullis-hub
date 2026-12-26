import { describe, it, expect } from 'vitest';
import { rolesOf } from '@portcullis/ui';
import { canOf, sectionsFor, type PersonUser } from '../lib/person/viewer';
import { ALICE, ALL, BOB, CAROL, CORE, NONE, SESSIONS, person } from './person-fixtures';

const roles = {
  alice: rolesOf(SESSIONS.alice),
  dana: rolesOf(SESSIONS.dana),
  bob: rolesOf(SESSIONS.bob),
};
const PERM_GROUPS = new Set(['helpers']);

describe('sectionsFor', () => {
  it('sections for bob, dana and alice', () => {
    // bob on bob: his own page links to Sign-in; no edit.
    const own = sectionsFor(BOB(NONE, true), 'bob', roles.bob, PERM_GROUPS);
    expect(own).toMatchObject({
      signin: 'link',
      edit: false,
      mail: false,
      access: false,
      apps: false,
      history: false,
      delete: false,
    });
    expect(own.lockedReason).toBe('Your details are changed by an admin or a delegate with Edit details.');

    // bob on alice: details and groups only.
    const other = sectionsFor(ALICE(), 'bob', roles.bob, PERM_GROUPS);
    expect(other).toEqual({
      details: true,
      edit: false,
      markVerified: false,
      groups: true,
      addToGroup: false,
      apps: false,
      signin: null,
      mail: false,
      access: false,
      history: false,
      delete: false,
      invite: false,
    });

    // dana on carol: edit, the Sign-in card, delete; no apps or history.
    const carol = sectionsFor(
      CAROL({ ...NONE, edit: true, delete: true, invite: true, sign_in: true }),
      'dana',
      roles.dana,
      PERM_GROUPS
    );
    expect(carol).toMatchObject({
      edit: true,
      signin: 'card',
      mail: true,
      access: true,
      delete: true,
      apps: false,
      history: false,
    });
    expect(carol.lockedReason).toBeUndefined();

    // dana on alice: the lock in words.
    expect(sectionsFor(ALICE(), 'dana', roles.dana, PERM_GROUPS).lockedReason).toBe(
      'Only an admin can change alice: delegates never act on administrators or members of a permission group.'
    );
    // dana on a member of a permission group.
    const hank = person({ username: 'hank', groups: ['helpers'] });
    expect(sectionsFor(hank, 'dana', roles.dana, PERM_GROUPS).lockedReason).toMatch(/^Only an admin can change hank/);

    // alice on bob: everything.
    expect(sectionsFor(BOB(ALL), 'alice', roles.alice, PERM_GROUPS)).toMatchObject({
      edit: true,
      markVerified: true,
      addToGroup: true,
      apps: true,
      signin: 'card',
      mail: true,
      access: true,
      history: true,
      delete: true,
    });
    // alice on the built-in admin: sign-in only.
    expect(sectionsFor(CORE({ ...NONE, sign_in: true }), 'alice', roles.alice).signin).toBe('card');
  });

  it('a missing or unknown can shows nothing', () => {
    const noCan = { ...BOB() } as Partial<PersonUser>;
    delete noCan.can;
    expect(canOf(noCan)).toEqual(NONE);
    expect(canOf({ can: null })).toEqual(NONE);
    // Truthy non-booleans and unknown keys never enable anything.
    const odd = person({ username: 'x', can: { edit: 'true', delete: 1, sudo: true, history: {} } as never });
    expect(canOf(odd)).toEqual(NONE);
    const s = sectionsFor(odd, 'alice', roles.alice);
    expect(
      Object.entries(s)
        .filter(([, v]) => v === true)
        .map(([k]) => k)
    ).toEqual(['details', 'groups']);
    expect(s.signin).toBeNull();
  });
});
