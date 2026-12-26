/**
 * Plan 9a Task 2: the People list's model (lib/list.ts): search and its
 * count, membership marks in words, the Sign-in words (the old keyStatus)
 * and the email badges in words (TestPeoplePageBadges' badge half).
 */
import { describe, it, expect } from 'vitest';
import type { Roles } from '@portcullis/ui';
import {
  countWords,
  emailState,
  marks,
  matchesSearch,
  signInWords,
  statusLine,
  canImport,
  type ListUser,
} from '../lib/list';
import { USERS, directory } from './people-data';

const day = (iso: string) => `day(${iso.slice(0, 10)})`;
const byName = (n: string) => USERS.find((u) => u.username === n)!;
const roles = (admin: boolean, perms: string[] = []): Roles => ({ admin, perms: new Set(perms) as Roles['perms'] });

describe('people lib/list', () => {
  it('search, count and marks', () => {
    const q = 'zoe';
    expect(USERS.filter((u) => matchesSearch(u, q))).toHaveLength(0);
    expect(countWords(0, USERS.length, q)).toBe('0 of 7');
    expect(countWords(7, 7, '')).toBe('7 people');
    expect(countWords(1, 1, '  ')).toBe('1 person');
    // username, display name, email, a field value, a group; case-insensitive
    expect(USERS.filter((u) => matchesSearch(u, 'ROSSI')).map((u) => u.username)).toEqual(['bob']);
    expect(USERS.filter((u) => matchesSearch(u, 'gina@')).map((u) => u.username)).toEqual(['gina']);
    expect(USERS.filter((u) => matchesSearch(u, 'oslo')).map((u) => u.username)).toEqual(['dana']);
    expect(USERS.filter((u) => matchesSearch(u, 'kids')).map((u) => u.username)).toEqual(['erin']);
    expect(USERS.every((u) => matchesSearch(u, ''))).toBe(true);

    const bob = marks(byName('bob'), { admin: false, day });
    expect(bob.find((m) => m.group === 'users_nextcloud-family')).toEqual({
      group: 'users_nextcloud-family',
      kind: 'rule',
      words: 'through the rule',
    });
    expect(bob.find((m) => m.group === 'family')).toEqual({ group: 'family', kind: 'plain', words: '' });

    // A hand entry's reason is for administrators only.
    const carolAdmin = marks(byName('carol'), { admin: true, day });
    expect(carolAdmin[0]).toEqual({
      group: 'users_nextcloud-family',
      kind: 'hand',
      words: 'added by hand: helps with the photos · until day(2027-01-31)',
    });
    expect(marks(byName('carol'), { admin: false, day })[0]?.words).toBe('added by hand · until day(2027-01-31)');
    expect(marks(byName('erin'), { admin: false, day })[0]).toEqual({
      group: 'family',
      kind: 'ends',
      words: 'until day(2027-01-06)',
    });

    // A rule membership of an account a delegate created names them.
    const made: ListUser = { ...byName('bob'), created_by: 'dana' };
    expect(marks(made, { admin: false, day })[1]?.words).toBe('via rule, account created by dana');

    // memberships win over groups; groups alone are plain; an unknown how is plain.
    const bare: ListUser = { ...byName('bob'), memberships: [], groups: ['x'] };
    expect(marks(bare, { admin: true, day })).toEqual([{ group: 'x', kind: 'plain', words: '' }]);
    const odd: ListUser = { ...byName('bob'), memberships: [{ group: 'y', how: 'excepted' }] };
    expect(marks(odd, { admin: true, day })).toEqual([{ group: 'y', kind: 'plain', words: '' }]);
  });

  it('sign-in words', () => {
    const base = byName('bob');
    expect(signInWords({ ...base, protected: 'service' })).toEqual([
      { tone: 'muted', text: 'service account (not in Keycloak)' },
    ]);
    expect(signInWords({ ...base, keycloak: undefined })).toEqual([{ tone: 'muted', text: 'Keycloak unknown' }]);
    expect(signInWords(byName('erin'))).toEqual([{ tone: 'muted', text: 'not signed in yet' }]);
    expect(signInWords({ ...base, keycloak: { ...base.keycloak!, error: 'down' } })).toEqual([
      { tone: 'bad', text: 'Keycloak status unavailable' },
    ]);
    expect(signInWords(byName('alice'))).toEqual([{ tone: 'ok', text: '2 passkeys' }]);
    expect(signInWords(base)).toEqual([{ tone: 'ok', text: '1 passkey' }]);
    expect(signInWords(byName('carol'))).toEqual([{ tone: 'warn', text: 'no passkey' }]);
    expect(signInWords(byName('frank'))).toEqual([
      { tone: 'ok', text: '1 passkey' },
      { tone: 'bad', text: 'disabled in Keycloak' },
    ]);
    expect(signInWords({ ...base, keycloak: { ...base.keycloak!, required_actions: ['webauthn-register'] } })).toEqual([
      { tone: 'ok', text: '1 passkey' },
      { tone: 'warn', text: 'pending: webauthn-register' },
    ]);
    // A delegate's view has no keycloak: unknown, never a guess.
    const { keycloak: _k, ...people } = base;
    expect(signInWords(people as ListUser)).toEqual([{ tone: 'muted', text: 'Keycloak unknown' }]);
  });

  it('email badges in words', () => {
    expect(emailState(byName('alice'))).toBe('verified');
    expect(emailState(byName('bob'))).toBe('unverified');
    expect(emailState(byName('frank'))).toBeNull();
  });

  it('the status line by role, and who may import', () => {
    const d = directory();
    expect(statusLine(d.users, d.stale_keycloak!, roles(true), 'example.org')).toBe(
      '7 people · 1 not signed in yet · 1 without a passkey · 1 stale Keycloak record'
    );
    expect(statusLine(d.users, [], roles(false, ['edit_details', 'invite', 'sign_in_help']), 'example.org')).toBe(
      '7 people · you can invite people, edit their details and help them sign in'
    );
    expect(statusLine(d.users, [], roles(false, ['ssh_access']), 'example.org')).toBe(
      '7 people in example.org’s directory'
    );
    expect(statusLine(d.users, [], roles(false), 'example.org')).toBe('7 people in example.org’s directory');
    expect(canImport(roles(false))).toBe(false);
    expect(canImport(roles(false, ['sign_in_help', 'ssh_access']))).toBe(false);
    for (const p of ['edit_details', 'invite', 'remove']) expect(canImport(roles(false, [p]))).toBe(true);
    expect(canImport(roles(true))).toBe(true);
  });
});
