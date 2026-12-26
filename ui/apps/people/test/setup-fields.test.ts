/**
 * Plan 9d Task 3: a field row's patch (the old saveField: only what
 * changed; values for list fields only, trimmed, in order), its problem,
 * and the new field's body (the old createField).
 */
import { describe, it, expect } from 'vitest';
import { createBody, draftOf, fieldPatch, fieldProblem, kindWords, NEW_FIELD, splitValues } from '../lib/setup/fields';
import { FIELDS } from './dir-fixture';

const city = FIELDS[1]!;
const phone = FIELDS[4]!;

describe('fieldPatch', () => {
  it('patch carries only what changed', () => {
    expect(fieldPatch(city, draftOf(city))).toEqual({});
    expect(fieldPatch(city, { ...draftOf(city), label: '  Town ' })).toEqual({ label: 'Town' });
    // Values: trimmed, blanks dropped, compared in order.
    expect(fieldPatch(city, { ...draftOf(city), values: ' Milan\n\nLyon \nOslo\n' })).toEqual({});
    expect(fieldPatch(city, { ...draftOf(city), values: 'Lyon\nMilan\nOslo' })).toEqual({
      values: ['Lyon', 'Milan', 'Oslo'],
    });
    expect(fieldPatch(city, { ...draftOf(city), values: 'Milan\nLyon' })).toEqual({ values: ['Milan', 'Lyon'] });
    // Not a list: values are never sent.
    expect(fieldPatch(phone, { ...draftOf(phone), values: 'x' })).toEqual({});
    expect(fieldPatch(phone, { ...draftOf(phone), admin_only: true })).toEqual({ admin_only: true });
    expect(fieldPatch(phone, { ...draftOf(phone), share_with_apps: true, admin_only: true })).toEqual({
      share_with_apps: true,
      admin_only: true,
    });
    // A blank label is a problem.
    expect(fieldProblem({ ...draftOf(city), label: '  ' })).toBe('A label is needed.');
    expect(fieldProblem(draftOf(city))).toBe('');
  });

  it('values, kinds and the new field body', () => {
    expect(splitValues('Milan\n\nLyon ')).toEqual(['Milan', 'Lyon']);
    expect(kindWords('list')).toBe('list (values you maintain)');
    expect(kindWords('weird')).toBe('weird');
    expect(
      createBody({ ...NEW_FIELD, name: ' city ', label: 'City ', kind: 'list', values: 'Milan\n\nLyon ' })
    ).toEqual({
      name: 'city',
      label: 'City',
      kind: 'list',
      multi: false,
      share_with_apps: true,
      admin_only: false,
      values: ['Milan', 'Lyon'],
    });
    // A person field is never multi, and no values are sent but for a list.
    expect(createBody({ ...NEW_FIELD, name: 'boss', label: 'Boss', kind: 'person', multi: true, values: 'x' })).toEqual(
      {
        name: 'boss',
        label: 'Boss',
        kind: 'person',
        multi: false,
        share_with_apps: true,
        admin_only: false,
      }
    );
  });
});
