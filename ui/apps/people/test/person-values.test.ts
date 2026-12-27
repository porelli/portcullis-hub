import { describe, it, expect } from 'vitest';
import type { PersonValue } from '@portcullis/api';
import { fromParts } from '../lib/person/values';

const v = (over: Partial<PersonValue>): PersonValue => ({
  instance: 'jellyfin',
  app: 'Jellyfin',
  key: 'rating',
  label: 'Max parental rating',
  value: 'PG-13',
  from: '',
  from_groups: [],
  ...over,
});

describe('fromParts', () => {
  it('from parts from the list, never from the joined text', () => {
    expect(fromParts(v({ from: 'a, b', from_groups: ['a, b'] }))).toEqual([{ group: 'a, b' }]);
    expect(fromParts(v({ from: 'kids, family', from_groups: ['kids', 'family'] }))).toEqual([
      { group: 'kids' },
      { group: 'family' },
    ]);
    expect(fromParts(v({ from: 'default', from_note: 'default' }))).toEqual([{ text: 'default' }]);
    expect(fromParts(v({ from_note: 'fail_closed' }))).toEqual([{ text: 'fail-closed' }]);
    expect(fromParts(v({ from_note: 'own_entry' }))).toEqual([{ text: 'own entry' }]);
    expect(fromParts(v({ from_note: 'set_by', set_by: 'alice' }))).toEqual([{ text: 'set by alice' }]);
    expect(fromParts(v({ from_groups: ['kids'], from_note: 'everyone' as never }))).toEqual([
      { group: 'kids' },
      { text: 'everyone with access' },
    ]);
    // An unknown note, or no list: nothing (the joined text is never split).
    expect(fromParts(v({ from: 'x, y', from_note: 'weird' as never }))).toEqual([]);
    expect(fromParts(v({ from: 'x, y', from_groups: null as never }))).toEqual([]);
    expect(fromParts(null)).toEqual([]);
  });
});
