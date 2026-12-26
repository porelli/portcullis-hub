/**
 * Plan 9d Task 3: the delegated permissions table (the old PERMS;
 * TestPermissionsTableListsSignInHelp) and a permission select's options.
 */
import { describe, it, expect } from 'vitest';
import { PERMS as ROLE_PERMS } from '@portcullis/ui';
import { PERMS, permOptions } from '../lib/setup/perms';
import { GROUPS } from './dir-fixture';

describe('PERMS', () => {
  it('five permissions in order, sign_in_help with its words', () => {
    expect(PERMS.map((p) => p.id).join(',')).toBe('edit_details,invite,remove,sign_in_help,ssh_access');
    const help = PERMS[3]!;
    expect(`${help.label} (${help.what})`).toBe('Help with sign-in (setup link, remove passkeys, revoke certificates)');
    expect(PERMS[PERMS.length - 1]!.label).toBe('SSH access');
    // The same five the session's roles know.
    expect(PERMS.map((p) => p.id)).toEqual([...ROLE_PERMS]);
  });
});

describe('permOptions', () => {
  it('options: nobody first, no built-in or admin groups, current kept', () => {
    const o = permOptions(GROUPS, 'helpers');
    expect(o.map((x) => x.value)).toEqual(['', 'family', 'helpers', 'office_milan', 'users_nextcloud-family']);
    expect(o[0]).toEqual({ value: '', label: 'nobody', rule: false, eligible: true });
    expect(o.find((x) => x.value === 'office_milan')).toEqual({
      value: 'office_milan',
      label: 'office_milan (rule-based)',
      rule: true,
      eligible: true,
    });
    // A grant to a group that's gone, or is now an admin group: kept, last, not eligible.
    const gone = permOptions(GROUPS, 'office_old');
    expect(gone[gone.length - 1]).toEqual({
      value: 'office_old',
      label: 'office_old (not eligible)',
      rule: false,
      eligible: false,
    });
    const nowAdmin = permOptions(GROUPS, 'admin_immich');
    expect(nowAdmin.filter((x) => x.value === 'admin_immich')).toEqual([
      { value: 'admin_immich', label: 'admin_immich (not eligible)', rule: false, eligible: false },
    ]);
    expect(permOptions(GROUPS, 'lldap_admin').at(-1)!.eligible).toBe(false);
    // Nobody granted: nothing appended.
    expect(permOptions(GROUPS, '').length).toBe(5);
    expect(permOptions(null, '').map((x) => x.label)).toEqual(['nobody']);
  });
});
