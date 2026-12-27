/** Plan 9c Task 7: the text editor's suggestions (the old renderSuggest / insert). */
import { describe, it, expect } from 'vitest';
import { insert, suggest } from '../lib/rules/suggest';
import { FIELDS } from './people-data';

const USERS = ['alice', 'bob', 'bobby', 'carol'];

describe('rule suggestions', () => {
  it('values after an operator, words elsewhere, nothing inside a string word', () => {
    expect(suggest('team in ("family", "gue', FIELDS, USERS)).toEqual([
      { from: 'gue', text: 'guests"', label: 'guests' },
    ]);
    expect(suggest('city = "', FIELDS, USERS).map((s) => s.label)).toEqual(['Milan', 'Lyon', 'Oslo']);
    expect(suggest('ci', FIELDS, USERS)).toEqual([{ from: 'ci', text: 'city ', label: 'city' }]);
    expect(suggest('manager reports-to "b', FIELDS, USERS).map((s) => s.text)).toEqual(['bob"', 'bobby"']);
    expect(suggest('manager = "c', FIELDS, USERS).map((s) => s.label)).toEqual(['carol']);
    // Inside a string that isn't a value: nothing.
    expect(suggest('"abc', FIELDS, USERS)).toEqual([]);
    // After a space: every word, at most 14.
    const all = suggest('city = "Milan" ', FIELDS, USERS);
    expect(all.map((s) => s.label)).toEqual([
      'manager',
      'city',
      'team',
      'and',
      'or',
      'not',
      'in (',
      'is empty',
      'reports-to',
      '= "',
      '!= "',
    ]);
    expect(all.find((s) => s.label === 'in (')?.text).toBe('in (');
    expect(all.find((s) => s.label === 'and')?.text).toBe('and ');
    // A value with a quote is escaped.
    expect(suggest('city = "', [{ name: 'city', kind: 'list', values: ['a"b'] }], [])[0]?.text).toBe('a\\"b"');
  });

  it('insert replaces the typed part at the caret', () => {
    expect(insert('team in ("gue) or x', 13, 'gue', 'guests"')).toEqual({ text: 'team in ("guests") or x', caret: 17 });
    expect(insert('ci', 2, 'ci', 'city ')).toEqual({ text: 'city ', caret: 5 });
  });
});
