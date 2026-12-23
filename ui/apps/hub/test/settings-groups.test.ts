import { describe, it, expect } from 'vitest';
import type { OptionPreview, OptionView, PersonPreview } from '@portcullis/api';
import { initDraft } from '../lib/settings/draft';
import {
  addRow,
  groupChoices,
  moveRow,
  noAccessLines,
  removeRow,
  rowGroupError,
  rowsFrom,
  savedRowErrors,
  staleRows,
  whoGetsWhat,
  whoNote,
  whyText,
} from '../lib/settings/groups';
import { UNRESOLVED } from '../lib/settings/values';
import { sambaPanel } from './fixtures/settings';

const GiB = 2 ** 30;
const quota = sambaPanel.options.find((o) => o.key === 'quota')!;

const person = (user: string, display: string, reason: PersonPreview['reason']): PersonPreview => ({ user, display, reason });
const nine: OptionPreview = {
  changes: 2,
  no_access: { guests: 2, ops: 0 },
  people: [
    person('lea', '200 GB', { source: 'group', group: 'family_adults', rule: 'priority' }),
    person('marco', '200 GB', { source: 'group', group: 'family_adults', rule: 'priority', others: [{ group: 'family_kids', value: 50 * GiB }] }),
    person('tom', '50 GB', { source: 'group', group: 'family_kids', rule: 'priority' }),
    person('anna', '10 GiB', { source: 'default', rule: 'priority' }),
    person('ben', '10 GiB', { source: 'default', rule: 'priority' }),
    person('carla', '10 GiB', { source: 'default', rule: 'priority' }),
    person('dino', UNRESOLVED, { source: 'default', rule: 'priority' }),
    person('eva', '5 GiB', { source: 'fail-closed', rule: 'priority', others: [{ group: 'guests', value: 1 }, { group: 'ops', value: 2 }] }),
    person('finn', 'a, b', { source: 'combined', rule: 'union', groups: ['family_kids', 'ops'] }),
  ],
};

describe('settings group rows', () => {
  it('who gets what pages 1–3 of 9 with the giving group', () => {
    const p1 = whoGetsWhat(quota, nine, '', 0);
    expect(p1.total).toBe(9);
    expect(p1.pages).toBe(3);
    expect(p1.range).toBe('1–3 of 9');
    expect(p1.rows).toEqual([
      { user: 'lea', value: '200 GB', why: [{ text: 'from ' }, { group: 'family_adults' }] },
      {
        user: 'marco',
        value: '200 GB',
        why: [{ text: 'from ' }, { group: 'family_adults' }, { text: ' (also in ' }, { group: 'family_kids' }, { text: ')' }],
      },
      { user: 'tom', value: '50 GB', why: [{ text: 'from ' }, { group: 'family_kids' }] },
    ]);
    expect(p1.rows.map(whyText)).toEqual(['from family_adults', 'from family_adults (also in family_kids)', 'from family_kids']);
    const p3 = whoGetsWhat(quota, nine, '', 2);
    expect(p3.range).toBe('7–9 of 9');
    expect(p3.rows.map((r) => [r.user, r.value, whyText(r)])).toEqual([
      ['dino', UNRESOLVED, 'everyone else with access'],
      ['eva', '5 GiB (fail-closed)', 'fail-closed: the rows could not be resolved safely (guests, ops)'],
      ['finn', 'a, b', 'combined from family_kids, ops'],
    ]);
    // A page past the end is the last one.
    expect(whoGetsWhat(quota, nine, '', 7).page).toBe(2);
    // The search: user, value and why; back to page 1 is the caller's.
    const s = whoGetsWhat(quota, nine, 'KIDS', 0);
    expect(s.rows.map((r) => r.user)).toEqual(['marco', 'tom', 'finn']);
    expect(s.range).toBe('1–3 of 3');
    expect(s.pages).toBe(1);
    expect(whoGetsWhat(quota, nine, 'nobody-here', 0)).toMatchObject({ rows: [], total: 0, pages: 1, range: '' });
    // The page size is the caller's (the old panel's was 50).
    expect(whoGetsWhat(quota, nine, '', 0, 50).rows).toHaveLength(9);
  });

  it('who gets what: the largest and smallest rules name every group with its value (the old words)', () => {
    const ruled: OptionPreview = {
      changes: 0,
      no_access: {},
      people: [
        person('marco', '200 GiB', { source: 'group', group: 'family_adults', rule: 'max', others: [{ group: 'family_kids', value: 50 * GiB }] }),
        person('tom', '5 GiB', { source: 'group', group: 'guests', rule: 'min', others: [{ group: 'family_kids', value: 50 * GiB }] }),
        person('lea', '200 GiB', { source: 'group', group: 'family_adults', rule: 'max' }),
        person('ugo', '1 GiB', { source: 'group', group: 'ops', rule: 'odd', others: [{ group: 'admins', value: 2 * GiB }] }),
      ],
    };
    const p = whoGetsWhat(quota, ruled, '', 0, 50);
    expect(p.rows.map(whyText)).toEqual([
      'largest of family_adults (200 GiB), family_kids (50 GiB)',
      'smallest of guests (5 GiB), family_kids (50 GiB)',
      'from family_adults',
      'odd of ops (1 GiB), admins (2 GiB)',
    ]);
    expect(p.rows[0]!.why.filter((x) => 'group' in x)).toEqual([{ group: 'family_adults' }, { group: 'family_kids' }]);
    // The losing values are searched too.
    expect(whoGetsWhat(quota, ruled, '50 gib', 0).rows.map((r) => r.user)).toEqual(['marco', 'tom']);
    expect(whoNote(quota, { count: 4 }, ruled, '50 GiB', '')).toBe('');
  });

  it("who gets what's notes, as the old panel said them", () => {
    expect(whoNote(quota, { count: 0, why: 'the directory is unavailable' }, nine, '', '')).toBe(
      'Nobody gets a per-person value: the directory is unavailable.',
    );
    expect(whoNote(quota, { count: 9 }, undefined, '', '')).toBe('Loading the preview…');
    expect(whoNote(quota, { count: 9 }, undefined, '', 'bad')).toBe('No preview: fix the error above.');
    expect(whoNote(quota, { count: 9 }, { ...nine, people: [] }, '', '')).toBe('Nobody has access.');
    expect(whoNote(quota, { count: 9 }, nine, 'zzz', '')).toBe('Nobody matches.');
    expect(whoNote(quota, { count: 9 }, nine, '', '')).toBe('');
    expect(noAccessLines(nine, 'Samba · Home')).toEqual([
      { group: 'guests', before: '2 members of ', after: ' have no access to Samba · Home and get nothing.' },
    ]);
    expect(noAccessLines({ ...nine, no_access: { x: 1 } }, 'S')).toEqual([
      { group: 'x', before: '1 member of ', after: ' has no access to S and gets nothing.' },
    ]);
  });

  it('stale group row', () => {
    const d = initDraft(structuredClone(sambaPanel));
    const rows = d.groups.quota!;
    const guests = rows.find((r) => r.group === 'guests')!;
    expect(staleRows(rows, d.panel.directory_groups)).toEqual([guests.uid]);
    // The directory's groups unknown: the server decides.
    expect(staleRows(rows, [])).toEqual([]);
    // Another case is the directory's group.
    expect(staleRows(rowsFrom([{ group: 'FAMILY_KIDS', group_id: 4, value: 1 }]), ['family_kids'])).toEqual([]);
    // A row moved to another group is judged when it's edited, not as stale.
    const moved = rows.map((r) => (r.uid === guests.uid ? { ...r, group: 'ghosts' } : r));
    expect(staleRows(moved, d.panel.directory_groups)).toEqual([]);
    expect(rowGroupError(quota, rows, guests.uid, 'guests', true, d.panel.directory_groups)).toBe(
      'group guests is no longer in the directory: choose another or remove the row',
    );
  });

  it('saved rows that are stale or refused at once', () => {
    const d = initDraft(structuredClone(sambaPanel));
    const rows = d.groups.quota!;
    const uid = (g: string) => rows.find((r) => r.group === g)!.uid;
    expect(savedRowErrors(quota, rows, d.panel.directory_groups)).toEqual({
      [uid('guests')]: 'group guests is no longer in the directory: choose another or remove the row',
    });
    const priv: OptionView = {
      ...quota, privileged: true,
      group_choices: [
        { name: 'family_adults', disabled: false },
        { name: 'family_kids', disabled: true, reason: 'has members without a security key' },
        { name: 'guests', disabled: false },
      ],
    };
    expect(savedRowErrors(priv, rows, d.panel.directory_groups)).toEqual({
      [uid('family_kids')]: "can't grant a privileged value: has members without a security key",
    });
    // A row moved to another group, or a new one, is judged when edited, not here.
    const moved = rows.map((r) => (r.group === 'guests' ? { ...r, group: 'ghosts' } : r));
    expect(savedRowErrors(quota, addRow(moved, 0), d.panel.directory_groups)).toEqual({});
    // The directory unknown: the server decides.
    expect(savedRowErrors(quota, rows, [])).toEqual({});
  });

  it('a row group: the old reasons', () => {
    const d = initDraft(structuredClone(sambaPanel));
    let rows = addRow(d.groups.quota!, 0);
    const added = rows[rows.length - 1]!;
    expect(added).toMatchObject({ group: '', value: 0 });
    const dir = d.panel.directory_groups;
    expect(rowGroupError(quota, rows, added.uid, '', false, dir)).toBe('choose a group');
    expect(rowGroupError(quota, rows, added.uid, 'nope', false, dir)).toBe('no group of that name in the directory');
    expect(rowGroupError(quota, rows, added.uid, 'Family_Adults', false, dir)).toBe('already has a row');
    expect(rowGroupError(quota, rows, added.uid, 'ops', false, dir)).toBeNull();
    expect(rowGroupError(quota, rows, added.uid, 'x', false, [])).toBeNull();
    expect(groupChoices(quota, rows, added.uid, dir).find((c) => c.name === 'family_kids')).toEqual({
      name: 'family_kids', disabled: true, reason: 'already has a row',
    });
    const priv: OptionView = {
      ...quota, privileged: true,
      group_choices: [{ name: 'admins', disabled: false }, { name: 'family_kids', disabled: true, reason: 'has members without a security key' }],
    };
    expect(rowGroupError(priv, rows, added.uid, 'family_kids', false, dir)).toBe(
      "can't grant a privileged value: has members without a security key",
    );
    expect(rowGroupError(priv, rows, added.uid, 'ops', false, dir)).toBe('not one of the groups that can get this value');
    expect(rowGroupError(priv, rows, added.uid, 'admins', false, dir)).toBeNull();
    // Rows: remove, move (no-ops answer the same rows).
    rows = removeRow(rows, added.uid);
    expect(rows.map((r) => r.group)).toEqual(['family_adults', 'family_kids', 'guests']);
    const moved = moveRow(rows, rows[2]!.uid, 0);
    expect(moved.map((r) => r.group)).toEqual(['guests', 'family_adults', 'family_kids']);
    expect(moveRow(rows, rows[0]!.uid, 0)).toBe(rows);
    expect(moveRow(rows, rows[0]!.uid, 3)).toBe(rows);
    expect(removeRow(rows, 'nope')).toBe(rows);
    expect(rows.map((r) => r.group)).toEqual(['family_adults', 'family_kids', 'guests']);
  });
});
