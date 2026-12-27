import { describe, expect, it } from 'vitest';
import { groupRows, MARK_LEGEND, MARK_WORDS } from '../lib/groups/rows';
import { FAMILY_GROUP, group, groupsDirectory, NEXTCLOUD_GROUP } from './groups-data';

const day = (iso: string) => `day(${iso})`;
const dir = groupsDirectory();

describe('group rows', () => {
  it('every RROWS state with its words', () => {
    const rows = groupRows(NEXTCLOUD_GROUP, dir, true, day);
    const by = Object.fromEntries(rows.map((r) => [r.user, r]));
    expect(rows.map((r) => r.user)).toEqual([
      'alice',
      'bob',
      'carol',
      'erin',
      'frank',
      'gina',
      'oldsam',
      'portcullis-hub',
    ]);
    expect(by.alice).toEqual({ user: 'alice', marks: ['rule'], notes: [], acts: ['keepout'] });
    expect(by.bob?.marks).toEqual(['rule']);
    expect(by.carol).toEqual({
      user: 'carol',
      marks: ['hand', 'ending'],
      state: { until: '2027-01-31T17:00:00Z', reason: 'helps with the family photos' },
      notes: [],
      acts: ['end', 'remove'],
    });
    expect(by.erin).toEqual({
      user: 'erin',
      marks: ['hand', 'also_rule'],
      state: { reason: 'kept before the rule' },
      notes: ['keeps access if they stop matching'],
      acts: ['end', 'remove'],
    });
    expect(by.frank).toEqual({
      user: 'frank',
      marks: ['kept_out', 'ending'],
      state: { until: '2027-01-31T23:00:00Z', reason: 'on leave' },
      notes: ['still in until the next sync'],
      acts: ['letin'],
    });
    expect(by.gina).toEqual({ user: 'gina', marks: ['rule'], notes: ['joins at the next sync'], acts: ['keepout'] });
    expect(by.oldsam).toEqual({
      user: 'oldsam',
      marks: ['unexplained'],
      notes: ['leaves at the next sync'],
      acts: [],
    });
    expect(by['portcullis-hub']).toEqual({
      user: 'portcullis-hub',
      marks: ['protected'],
      notes: ['the rules leave it as it is'],
      acts: [],
    });
    expect(MARK_WORDS.rule.word).toBe('matches the rule');
    expect(MARK_WORDS.hand.word).toBe('added by hand');
    expect(MARK_WORDS.also_rule.word).toBe('also matches the rule');
    expect(MARK_WORDS.kept_out.word).toBe('kept out');
    expect(MARK_WORDS.unexplained.word).toBe('not explained by the rule');
    expect(MARK_WORDS.protected.word).toBe('protected account');
    expect(MARK_WORDS.member.word).toBe('member');
    expect(MARK_WORDS.not_in.word).toBe('not in the group');
    expect(MARK_WORDS.ending.word).toBe('ending');
    expect(MARK_WORDS.pending.word).toBe('pending: press Add');
    expect(MARK_LEGEND).toEqual(['rule', 'hand', 'kept_out', 'ending', 'pending']);
  });

  it('entries that ended, an added-by-hand entry not in the group yet, nobody left', () => {
    const g = group('g', {
      rule: NEXTCLOUD_GROUP.rule,
      members: ['bob'],
      matches: ['bob'],
      exceptions: [
        { user: 'Bob', include: false, until: '2026-01-01T00:00:00Z', reason: 'x', expired: true },
        { user: 'carol', include: true, until: null, reason: 'helps' },
        { user: 'zed', include: true, until: '2026-02-01T00:00:00Z', reason: 'x', expired: true },
      ],
    });
    const rows = groupRows(g, dir, true, day);
    expect(rows).toEqual([
      {
        user: 'bob',
        marks: ['rule'],
        notes: ['kept-out entry ended day(2026-01-01T00:00:00Z)'],
        acts: ['keepout'],
      },
      {
        user: 'carol',
        marks: ['hand'],
        state: { reason: 'helps' },
        notes: ['not in the group yet'],
        acts: ['end', 'remove'],
      },
      { user: 'zed', marks: ['not_in'], notes: ['added-by-hand entry ended day(2026-02-01T00:00:00Z)'], acts: [] },
    ]);
  });

  it('manual rows, locked members, non-admin names only', () => {
    const rows = groupRows(FAMILY_GROUP, dir, true, day);
    expect(rows.find((r) => r.user === 'erin')).toEqual({
      user: 'erin',
      marks: ['member', 'ending'],
      state: { until: '2027-01-06T17:00:00Z' },
      notes: [],
      acts: ['end', 'remove'],
    });
    expect(rows.find((r) => r.user === 'bob')).toEqual({
      user: 'bob',
      marks: ['member'],
      notes: [],
      acts: ['end', 'remove'],
    });
    // lldap_admin: no end; admin and yourself (alice) are locked.
    const adm = groupRows(group('lldap_admin', { members: ['admin', 'alice', 'dana'] }), dir, true, day);
    expect(adm.map((r) => [r.user, r.acts])).toEqual([
      ['admin', []],
      ['alice', []],
      ['dana', ['remove']],
    ]);
    // The service user is locked anywhere.
    expect(groupRows(group('x', { members: ['portcullis-hub'] }), dir, true, day)[0]?.acts).toEqual([]);
    // Anyone but an administrator: names only, whatever the group.
    for (const g of [NEXTCLOUD_GROUP, FAMILY_GROUP]) {
      const rs = groupRows(g, dir, false, day);
      expect(rs.map((r) => r.user)).toEqual(g.members);
      for (const r of rs) expect(r).toEqual({ user: r.user, marks: [], notes: [], acts: [] });
    }
  });
});
