/**
 * Plan 9d Task 2: the org chart model (the old renderOrg, iterative):
 * the tree, the people alone, loops, self and unknown managers, deep
 * chains, the chart field's choice.
 */
import { describe, it, expect } from 'vitest';
import {
  buildChart,
  chartField,
  personFields,
  reportsNote,
  type Chart,
  type OrgNode,
  type OrgPerson,
} from '../lib/org/chart';

const p = (username: string, manager?: string, mentor?: string): OrgPerson => ({
  username,
  display_name: username.toUpperCase(),
  attrs: {
    ...(manager !== undefined ? { manager: [manager] } : {}),
    ...(mentor !== undefined ? { mentor: [mentor] } : {}),
  },
});

/** pdata's people, plus zoe alone. */
const PDATA: OrgPerson[] = [
  p('alice'),
  p('bob', 'alice'),
  p('carol', 'dana'),
  p('dana', 'alice'),
  p('erin', 'bob'),
  p('frank', 'alice'),
  p('gina', 'dana'),
  p('zoe'),
];

/** Every username the chart places, each time it places it. */
function placed(c: Chart): string[] {
  const out: string[] = [];
  const stack: OrgNode[] = [...c.tree];
  for (const l of c.loops) for (const m of l.members) stack.push(...(l.reports[m] || []));
  while (stack.length) {
    const n = stack.pop()!;
    out.push(n.username);
    stack.push(...n.reports);
  }
  for (const l of c.loops) out.push(...l.members);
  return [...out, ...c.alone, ...c.others];
}

const shape = (n: OrgNode): unknown => (n.reports.length ? { [n.username]: n.reports.map(shape) } : n.username);

describe('buildChart', () => {
  it('tree, alone and report counts', () => {
    const c = buildChart(PDATA, 'manager', []);
    expect(c.field).toBe('manager');
    expect(c.tree.map(shape)).toEqual([{ alice: [{ bob: ['erin'] }, { dana: ['carol', 'gina'] }, 'frank'] }]);
    expect(c.tree[0]!.reports.length).toBe(3);
    expect(reportsNote(c.tree[0]!.reports.length)).toBe('3 reports');
    expect(reportsNote(1)).toBe('1 report');
    expect(reportsNote(0)).toBe('');
    expect(c.alone).toEqual(['zoe']);
    expect(c.loops).toEqual([]);
    expect(c.others).toEqual([]);
    expect(c.inLoop.size).toBe(0);
  });

  it('loops, self, unknown and deep chains', () => {
    const people = [
      ...PDATA,
      p('hugo', 'ines'),
      p('ines', 'hugo'),
      p('ivy', 'hugo'), // reports into the loop: under hugo in its card
      p('x', 'x'),
      p('lost', 'ghost'),
      p('kid', 'lost'),
      p('pp', 'qq'),
      p('qq', 'pp'),
    ];
    const c = buildChart(people, 'manager', [['pp', 'qq']]);
    const hi = c.loops.find((l) => l.members.includes('hugo'))!;
    expect(hi.members).toEqual(['hugo', 'ines']);
    expect(hi.reportsTo).toEqual({ hugo: 'ines', ines: 'hugo' });
    expect(hi.reports.hugo!.map(shape)).toEqual(['ivy']);
    expect(hi.reports.ines).toEqual([]);
    // Neither loop member is in the tree.
    const inTree = new Set(placed({ ...c, loops: [], alone: [], others: [] }));
    expect(inTree.has('hugo') || inTree.has('ines')).toBe(false);
    // A self manager is none: x is alone; an unknown one too: lost is a root.
    expect(c.alone).toContain('x');
    expect(c.inLoop.has('x')).toBe(false);
    expect(c.managerOf.x).toBe('');
    expect(c.tree.map(shape)).toContainEqual({ lost: ['kid'] });
    // The API's cycle is flagged.
    expect(c.inLoop.has('pp') && c.inLoop.has('qq')).toBe(true);
    // Every person exactly once.
    const all = placed(c);
    expect(all.sort()).toEqual(people.map((x) => x.username).sort());

    // 300 people in one chain: no recursion, each once.
    const chain: OrgPerson[] = Array.from({ length: 300 }, (_, i) => p(`u${i}`, i ? `u${i - 1}` : undefined));
    const d = buildChart(chain, 'manager', []);
    const names = placed(d);
    expect(names.length).toBe(300);
    expect(new Set(names).size).toBe(300);
    expect(d.tree.length).toBe(1);
    // A 300-long loop, too.
    const ring: OrgPerson[] = Array.from({ length: 300 }, (_, i) => p(`r${i}`, `r${(i + 1) % 300}`));
    const r = buildChart(ring, 'manager', []);
    expect(r.loops.length).toBe(1);
    expect(r.loops[0]!.members.length).toBe(300);
    expect(placed(r).length).toBe(300);
  });

  it('a second person field charts on its own', () => {
    const c = buildChart([p('a', undefined, 'b'), p('b'), p('c', 'a')], 'mentor', []);
    expect(c.tree.map(shape)).toEqual([{ b: ['a'] }]);
    expect(c.alone).toEqual(['c']);
  });
});

describe('chartField', () => {
  it('chart field: stored, manager, first', () => {
    const f = [{ name: 'mentor' }, { name: 'manager' }, { name: 'buddy' }];
    expect(chartField(f, 'buddy')).toBe('buddy');
    expect(chartField(f, 'gone')).toBe('manager');
    expect(chartField(f, null)).toBe('manager');
    expect(chartField([{ name: 'mentor' }, { name: 'buddy' }], null)).toBe('mentor');
    expect(chartField([], 'manager')).toBeNull();
  });

  it('person fields keep their order and fall back to the name', () => {
    expect(
      personFields([
        { name: 'city', kind: 'list', label: 'City' },
        { name: 'mentor', kind: 'person', label: '' },
        { name: 'manager', kind: 'person', label: 'Manager' },
      ])
    ).toEqual([
      { name: 'mentor', label: 'mentor' },
      { name: 'manager', label: 'Manager' },
    ]);
    expect(personFields(null)).toEqual([]);
  });
});
