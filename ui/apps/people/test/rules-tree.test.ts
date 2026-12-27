/** Plan 9c Task 7: the rule editor's tree (the old RuleEditor helpers, case for case). */
import { describe, it, expect } from 'vitest';
import * as T from '../lib/rules/tree';
import { FIELDS } from './people-data';

const city: T.Cond = { op: 'is', field: 'city', values: ['Milan'] };
const team: T.Cond = { op: 'in', field: 'team', values: ['family'] };

describe('rule tree', () => {
  it('serialize, clean and incomplete as before', () => {
    // A single-item all collapses; a top-level condition is wrapped for the blocks.
    expect(T.serialize({ op: 'all', items: [city] })).toEqual(city);
    expect(T.rootTree(city, FIELDS)).toEqual({ op: 'all', items: [city] });
    expect(T.rootTree(null, FIELDS)).toEqual({ op: 'all', items: [{ op: 'is', field: 'manager', values: [''] }] });
    expect(T.serialize({ op: 'all', not: true, items: [city] })).toEqual({ op: 'all', not: true, items: [city] });
    // in drops empty values; is keeps the first; empty needs none.
    expect(T.clean({ op: 'in', field: 'team', values: ['family', '', 'work'] })).toEqual({
      op: 'in',
      field: 'team',
      values: ['family', 'work'],
    });
    expect(T.clean({ op: 'is', field: 'city', values: ['Milan', 'Oslo'] })).toEqual(city);
    expect(T.clean({ op: 'empty', field: 'phone', values: ['x'] })).toEqual({ op: 'empty', field: 'phone' });
    expect(T.clean({ op: 'is_not', not: true, field: 'city', values: [] })).toEqual({
      op: 'is_not',
      not: true,
      field: 'city',
      values: [''],
    });
    expect(T.incomplete({ op: 'any', items: [] })).toBe('a group has no conditions');
    expect(T.incomplete({ op: 'all', items: [city, { op: 'is', field: '', values: ['x'] }] })).toBe(
      'a condition has no field'
    );
    expect(T.incomplete({ op: 'in', field: 'team', values: [''] })).toBe('the condition on team has no value');
    expect(T.incomplete({ op: 'empty', field: 'phone', values: [] })).toBe('');
    expect(T.incomplete({ op: 'any', items: [city, team] })).toBe('');
  });

  it('edits by path', () => {
    const tree: T.Group = { op: 'any', items: [city, { op: 'all', items: [team, city] }] };
    const frozen = JSON.stringify(tree);
    // 1.0: tick guests in team's in.
    const a = T.toggleInValue(tree, '1.0', 'guests', true);
    expect((T.nodeAt(a, '1.0') as T.Cond).values).toEqual(['family', 'guests']);
    expect(JSON.stringify(tree)).toBe(frozen); // pure
    expect((T.nodeAt(T.toggleInValue(a, '1.0', 'family', false), '1.0') as T.Cond).values).toEqual(['guests']);
    // remove 1.
    expect(T.remove(tree, '1')).toEqual({ op: 'any', items: [city] });
    // addGroup at the root: the other op, with a new condition.
    expect(T.addGroup(tree, '', FIELDS).items[2]).toEqual({
      op: 'all',
      items: [{ op: 'is', field: 'manager', values: [''] }],
    });
    expect(T.addCond(tree, '1', FIELDS).items[1]).toMatchObject({
      items: [team, city, { op: 'is', field: 'manager' }],
    });
    expect(T.setGroupOp(tree, '', 'all').op).toBe('all');
    expect(T.nodeAt(T.toggleNot(tree, '0'), '0')).toEqual({ ...city, not: true });
    expect(T.nodeAt(T.toggleNot(T.toggleNot(tree, '0'), '0'), '0')).toEqual(city);
    // A field change: reports_to only on a person field; values reset.
    const rt: T.Group = { op: 'all', items: [{ op: 'reports_to', field: 'manager', values: ['bob'] }] };
    expect(T.nodeAt(T.setField(rt, '0', 'city', FIELDS), '0')).toEqual({ op: 'is', field: 'city', values: [''] });
    // An op change: in keeps non-empty values, empty drops them, reports_to resets.
    expect(T.nodeAt(T.setOp(tree, '0', 'in'), '0')).toEqual({ op: 'in', field: 'city', values: ['Milan'] });
    expect(T.nodeAt(T.setOp(tree, '0', 'empty'), '0')).toEqual({ op: 'empty', field: 'city', values: [] });
    expect(T.nodeAt(T.setOp(rt, '0', 'is'), '0')).toEqual({ op: 'is', field: 'manager', values: [''] });
    // Values.
    const v = T.addValue(T.setValue(tree, '0', 0, 'Oslo'), '0');
    expect((T.nodeAt(v, '0') as T.Cond).values).toEqual(['Oslo', '']);
    expect((T.nodeAt(T.delValue(v, '0', 0), '0') as T.Cond).values).toEqual(['']);
    expect(T.childPath('', 2)).toBe('2');
    expect(T.childPath('1', 0)).toBe('1.0');
  });
});
