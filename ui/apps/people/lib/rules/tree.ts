/**
 * The rule editor's tree (the old RuleEditor helpers, case for case): the
 * API's Expr, shown as blocks under an all/any group at the top; a
 * top-level single condition is sent unwrapped. Every edit is pure: it
 * answers a new tree.
 */

export type Group = { op: 'all' | 'any'; not?: boolean; items: Expr[] };
export type CondOp = 'is' | 'is_not' | 'in' | 'empty' | 'reports_to';
export type Cond = { op: CondOp; not?: boolean; field: string; values: string[] };
export type Expr = Group | Cond;

/** "" the root, "1" its second item, "1.0" that one's first. */
export type Path = string;

export type FieldLike = { name: string; label?: string; kind: string; values?: readonly string[] };

export const COND_OPS: readonly { op: CondOp; label: string }[] = [
  { op: 'is', label: 'is' },
  { op: 'is_not', label: 'is not' },
  { op: 'in', label: 'is one of' },
  { op: 'empty', label: 'is empty' },
  { op: 'reports_to', label: 'reports to' },
];

export const isGroup = (e: Expr): e is Group => e.op === 'all' || e.op === 'any';

const clone = <T>(e: T): T => JSON.parse(JSON.stringify(e)) as T;

/** A new condition on the first field (is ""). */
export function newCond(fields: readonly FieldLike[]): Cond {
  return { op: 'is', field: fields[0] ? fields[0].name : '', values: [''] };
}

/** The blocks' tree of e: always a group at the top. */
export function rootTree(e: unknown, fields: readonly FieldLike[]): Group {
  if (!e || typeof e !== 'object') return { op: 'all', items: [newCond(fields)] };
  const x = clone(e) as Expr;
  if (isGroup(x)) return { ...x, items: x.items || [] };
  return { op: 'all', items: [x] };
}

/** What a condition or group sends (values trimmed to what its op takes). */
export function clean(e: Expr): Expr {
  if (isGroup(e)) {
    const o: Group = { op: e.op, items: (e.items || []).map(clean) };
    if (e.not) o.not = true;
    return o;
  }
  const o: Cond = { op: e.op, field: e.field, values: [] };
  if (e.not) o.not = true;
  if (e.op === 'in') o.values = (e.values || []).filter((v) => v !== '');
  else if (e.op !== 'empty') o.values = [(e.values || [])[0] || ''];
  else delete (o as Partial<Cond>).values;
  return o;
}

/** The body's expr of the blocks' tree. */
export function serialize(tree: Group): Expr {
  if (tree.op === 'all' && !tree.not && tree.items && tree.items.length === 1) return clean(tree.items[0] as Expr);
  return clean(tree);
}

/** The first gap the server would refuse anyway ('' when complete). */
export function incomplete(e: Expr): string {
  if (isGroup(e)) {
    if (!e.items || !e.items.length) return 'a group has no conditions';
    for (const i of e.items) {
      const m = incomplete(i);
      if (m) return m;
    }
    return '';
  }
  if (!e.field) return 'a condition has no field';
  if (e.op === 'empty') return '';
  if (!(e.values || []).filter((v) => v !== '').length) return `the condition on ${e.field} has no value`;
  return '';
}

export function nodeAt(tree: Group, path: Path): Expr | undefined {
  if (path === '') return tree;
  let n: Expr | undefined = tree;
  for (const i of path.split('.')) {
    if (!n || !isGroup(n)) return undefined;
    n = n.items[Number(i)];
  }
  return n;
}

export function parentOf(tree: Group, path: Path): { parent: Group; idx: number } | undefined {
  if (path === '') return undefined;
  const parts = path.split('.');
  const idx = Number(parts.pop());
  const parent = nodeAt(tree, parts.join('.'));
  return parent && isGroup(parent) ? { parent, idx } : undefined;
}

/** A child's path. */
export const childPath = (path: Path, i: number): Path => (path === '' ? String(i) : `${path}.${i}`);

function edit(tree: Group, path: Path, f: (n: Expr, t: Group) => void): Group {
  const t = clone(tree);
  const n = nodeAt(t, path);
  if (n) f(n, t);
  return t;
}

const asCond = (n: Expr): Cond | null => (isGroup(n) ? null : n);
const asGroup = (n: Expr): Group | null => (isGroup(n) ? n : null);

export function setGroupOp(tree: Group, path: Path, op: 'all' | 'any'): Group {
  return edit(tree, path, (n) => {
    const g = asGroup(n);
    if (g) g.op = op;
  });
}

export function toggleNot(tree: Group, path: Path): Group {
  return edit(tree, path, (n) => {
    if (n.not) delete n.not;
    else n.not = true;
  });
}

export function setField(tree: Group, path: Path, field: string, fields: readonly FieldLike[]): Group {
  return edit(tree, path, (n) => {
    const c = asCond(n);
    if (!c) return;
    const f = fields.find((x) => x.name === field);
    c.field = field;
    if (c.op === 'reports_to' && f && f.kind !== 'person') c.op = 'is';
    c.values = c.op === 'empty' ? [] : [''];
  });
}

export function setOp(tree: Group, path: Path, op: CondOp): Group {
  return edit(tree, path, (n) => {
    const c = asCond(n);
    if (!c) return;
    const was = c.op;
    c.op = op;
    if (op === 'empty') c.values = [];
    else if (op === 'in') c.values = (c.values || []).filter((v) => v !== '');
    else c.values = [(c.values || [])[0] || ''];
    if (was === 'reports_to' || op === 'reports_to') c.values = op === 'empty' ? [] : [''];
  });
}

export function setValue(tree: Group, path: Path, i: number, v: string): Group {
  return edit(tree, path, (n) => {
    const c = asCond(n);
    if (!c) return;
    c.values = c.values || [];
    c.values[i] = v;
  });
}

export function toggleInValue(tree: Group, path: Path, v: string, on: boolean): Group {
  return edit(tree, path, (n) => {
    const c = asCond(n);
    if (!c) return;
    const vs = new Set(c.values || []);
    if (on) vs.add(v);
    else vs.delete(v);
    c.values = Array.from(vs);
  });
}

export function addValue(tree: Group, path: Path): Group {
  return edit(tree, path, (n) => {
    const c = asCond(n);
    if (c) c.values = (c.values || []).concat(['']);
  });
}

export function delValue(tree: Group, path: Path, i: number): Group {
  return edit(tree, path, (n) => {
    const c = asCond(n);
    if (c) c.values.splice(i, 1);
  });
}

export function addCond(tree: Group, path: Path, fields: readonly FieldLike[]): Group {
  return edit(tree, path, (n) => {
    const g = asGroup(n);
    if (g) g.items = (g.items || []).concat([newCond(fields)]);
  });
}

export function addGroup(tree: Group, path: Path, fields: readonly FieldLike[]): Group {
  return edit(tree, path, (n) => {
    const g = asGroup(n);
    if (g) g.items = (g.items || []).concat([{ op: g.op === 'all' ? 'any' : 'all', items: [newCond(fields)] }]);
  });
}

export function remove(tree: Group, path: Path): Group {
  const t = clone(tree);
  const p = parentOf(t, path);
  if (p) p.parent.items.splice(p.idx, 1);
  return t;
}

/** The deepest a group may nest (the server's limit is 16). */
export const MAX_DEPTH = 15;
