import { describe, expect, it } from 'vitest';
import { ANY_FIELD_LABEL, anyFieldOffWords, anyFieldOnWords, deleteWhat, suspendRemovals } from '../lib/groups/impact';
import { group, NEXTCLOUD_GROUP, NEXTCLOUD_USES } from './groups-data';

describe('group impact words', () => {
  it('any-field on and off words', () => {
    expect(ANY_FIELD_LABEL).toBe('Allow any profile field in this group’s rule');
    expect(anyFieldOnWords('admin_immich')).toEqual({
      title: 'Turn on “Allow any profile field in this group’s rule” for admin_immich?',
      body: 'A person who can edit these fields for others (a delegate with Edit details) could then grant this group’s rights.',
      confirm: 'Turn on',
    });
    // 4 removals: an active added-by-hand entry (carol) and a protected member are left out.
    const g = group('users_nextcloud-family', {
      rule: NEXTCLOUD_GROUP.rule,
      members: ['alice', 'bob', 'carol', 'erin', 'frank', 'portcullis-hub'],
      exceptions: [
        { user: 'Carol', include: true, until: null, reason: 'x' },
        { user: 'erin', include: true, until: null, reason: 'x', expired: true },
        { user: 'frank', include: false, until: null, reason: 'x' },
      ],
    });
    const n = suspendRemovals(g, (u) => u === 'portcullis-hub');
    expect(n).toEqual(['alice', 'bob', 'erin', 'frank']);
    expect(anyFieldOffWords(g.name, n.length)).toEqual({
      title: 'Turn off “Allow any profile field in this group’s rule” for users_nextcloud-family?',
      body: 'Turning this off removes 4 people the rule added from users_nextcloud-family (people you added by hand stay).',
      confirm: 'Turn off and remove 4',
    });
    expect(anyFieldOffWords('g', 1).body).toBe(
      'Turning this off removes 1 person the rule added from g (people you added by hand stay).'
    );
    expect(anyFieldOffWords('g', 0).confirm).toBe('Turn off');
  });

  it('delete impact words', () => {
    const g = group('users_nextcloud-family', {
      rule: NEXTCLOUD_GROUP.rule,
      members: ['alice', 'bob', 'carol', 'erin', 'frank', 'gina'],
      exceptions: NEXTCLOUD_GROUP.exceptions,
    });
    expect(deleteWhat(g, NEXTCLOUD_USES)).toBe(
      'Deleting users_nextcloud-family removes 6 memberships (they are signed out); the rule and its 3 entries; 1 app setting row naming it; the Help with sign-in permission (nobody holds it then); access through it to Nextcloud · Family; SSH access through it (lab; its grants then grant nothing).'
    );
    // The uses couldn't be read.
    expect(deleteWhat(group('kids', { members: ['bob'] }), null)).toBe(
      'Deleting kids removes 1 membership (they are signed out); every app setting row and permission naming it.'
    );
    // Two permissions, nothing else.
    expect(deleteWhat(group('helpers'), { apps: [], settings: [], permissions: ['invite', 'remove'], ssh: [] })).toBe(
      'Deleting helpers removes 0 memberships (they are signed out); the Invite people, Remove people permissions (nobody holds it then).'
    );
  });
});
