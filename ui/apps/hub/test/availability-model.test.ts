import { describe, it, expect } from 'vitest';
import type { AvailabilityView } from '@portcullis/api';
import {
  PRIORITIES,
  availBody,
  formOf,
  isRefusal,
  n1Problem,
  n1Rows,
  nodeOff,
  notChanged,
  priorityBody,
  priorityOption,
} from '../lib/availability/model';

const v: AvailabilityView = {
  priority: 'high',
  runs_on: { mode: 'only', nodes: ['n1'] },
  nodes: [
    { name: 'n1', class: 'home', site: 'garage', small: false },
    { name: 'n2', class: 'home', site: 'attic', small: false },
    { name: 'pi', class: 'small', site: 'garage', small: true },
  ],
  n_minus_1: [],
};

describe('availability model', () => {
  it('priority words', () => {
    expect(PRIORITIES.map((p) => p.value)).toEqual(['critical', 'high', 'normal', 'low']);
    expect(priorityOption('high')).toBe('High — keeps running before Normal and Low');
    expect(priorityOption('normal')).toBe('Normal — the default');
    expect(notChanged('high')).toBe('Not changed: still High.');
  });

  it('bodies as the old bodyOf sent them', () => {
    const f = formOf(v);
    expect(availBody(f, v.nodes)).toEqual({ priority: 'high', runs_on: { mode: 'only', nodes: ['n1'] } });
    expect(availBody({ ...f, mode: 'anywhere' }, v.nodes)).toEqual({ priority: 'high', runs_on: { mode: 'anywhere' } });
    expect(availBody({ ...f, mode: 'prefer', prefer: 'class', cls: 'cloud' }, v.nodes, true)).toEqual({
      priority: 'high',
      runs_on: { mode: 'prefer', class: 'cloud' },
      confirm_n_minus_1: true,
    });
    expect(availBody({ ...f, mode: 'prefer', prefer: 'site', site: 'attic' }, v.nodes)).toEqual({
      priority: 'high',
      runs_on: { mode: 'prefer', site: 'attic' },
    });
    expect(availBody({ ...f, mode: 'prefer', prefer: 'nodes', nodes: ['n2', 'n1'] }, v.nodes)).toEqual({
      priority: 'high',
      runs_on: { mode: 'prefer', nodes: ['n1', 'n2'] },
    });
    // The JSON key order is the old one.
    expect(JSON.stringify(availBody(f, v.nodes, true))).toBe(
      '{"priority":"high","runs_on":{"mode":"only","nodes":["n1"]},"confirm_n_minus_1":true}'
    );
  });

  it('disabled node is not sent', () => {
    // A small node left checked from Only is off under Prefer, and never sent.
    const f = { ...formOf(v), mode: 'prefer' as const, prefer: 'nodes' as const, nodes: ['n1', 'pi'] };
    expect(nodeOff(f, v.nodes[2]!)).toBe(true);
    expect(nodeOff(f, v.nodes[0]!)).toBe(false);
    expect(availBody(f, v.nodes)).toEqual({ priority: 'high', runs_on: { mode: 'prefer', nodes: ['n1'] } });
    // Only these nodes takes a small node.
    expect(availBody({ ...f, mode: 'only' }, v.nodes)).toEqual({ priority: 'high', runs_on: { mode: 'only', nodes: ['n1', 'pi'] } });
    // A node the cluster no longer lists isn't sent either.
    expect(availBody({ ...f, mode: 'only', nodes: ['gone', 'n2'] }, v.nodes).runs_on.nodes).toEqual(['n2']);
  });

  it('formOf: the saved choice, defaults filled', () => {
    expect(formOf({ ...v, runs_on: { mode: 'prefer', site: 'attic' } })).toMatchObject({ mode: 'prefer', prefer: 'site', site: 'attic' });
    expect(formOf({ ...v, runs_on: { mode: 'prefer', nodes: ['n2'] } })).toMatchObject({ prefer: 'nodes', nodes: ['n2'] });
    // No site saved: the first site the cluster has.
    expect(formOf({ ...v, runs_on: { mode: 'anywhere' } })).toMatchObject({ mode: 'anywhere', prefer: 'class', cls: 'home', site: 'attic' });
  });

  it('priorityBody: the setup form’s priority, Runs on stays anywhere', () => {
    expect(priorityBody('critical')).toEqual({ priority: 'critical', runs_on: { mode: 'anywhere' } });
    expect(priorityBody('high', true)).toEqual({ priority: 'high', runs_on: { mode: 'anywhere' }, confirm_n_minus_1: true });
  });

  it('n1Rows: level words, pushed off, never a false fits', () => {
    const rows = n1Rows([
      { node: 'n1', level: 'green', unplaced: [], evicted: [] },
      { node: 'n2', level: 'yellow', unplaced: ['immich'], evicted: ['jellyfin'] },
      { node: 'n3', level: 'red', unplaced: ['vault-0'], evicted: [] },
      { node: 'n4', level: 'unknown', unplaced: [], evicted: [] },
      { node: 'n5', level: 'purple' as 'green', unplaced: [], evicted: [] },
    ]);
    expect(rows.map((r) => [r.node, r.level, r.words])).toEqual([
      ['n1', 'fits', 'fits'],
      ['n2', 'tight', 'tight'],
      ['n3', 'doesnt_fit', "doesn't fit"],
      ['n4', 'unknown', 'unknown'],
      ['n5', 'unknown', 'unknown'],
    ]);
    expect(rows[1]!.who).toEqual(['immich', 'jellyfin (pushed off)']);
    expect(rows[0]!.who).toEqual([]);
  });

  it('n1Problem: why the check says nothing', () => {
    expect(n1Problem(v.nodes, [{ node: 'n1', level: 'green', unplaced: [], evicted: [] }, { node: 'n2', level: 'unknown', unplaced: [], evicted: [] }])).toBe('');
    expect(
      n1Problem(v.nodes, [
        { node: 'n1', level: 'unknown', unplaced: [], evicted: [] },
        { node: 'n2', level: 'unknown', unplaced: [], evicted: [] },
      ])
    ).toMatch(/can't judge the cluster/);
    expect(n1Problem([v.nodes[0]!], [{ node: 'n1', level: 'red', unplaced: ['x'], evicted: [] }])).toMatch(/single node/);
    expect(n1Problem([], [])).toMatch(/no nodes/);
    expect(n1Problem(v.nodes, [])).toMatch(/no result/);
  });

  it('isRefusal tells the N−1 refusal from a plain 409', () => {
    expect(isRefusal({ error: 'x', n_minus_1: [] })).toBe(true);
    expect(isRefusal({ error: 'availability needs Kubernetes' })).toBe(false);
    expect(isRefusal(null)).toBe(false);
  });
});
