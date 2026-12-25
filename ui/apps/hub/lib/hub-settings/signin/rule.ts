/**
 * The template editor's rule tree, ported from the old web/signin.js
 * (editRule, marksFor, whyUnusable). Pure: a rule is never changed in
 * place, every accepted edit answers a new rule.
 *
 * The limits are the Hub's (signin.MaxItems, the depth limit): at most
 * MAX_ITEMS parts a group, groups nested up to MAX_LEVEL levels (the top
 * group is level 1), no leaf twice in one group, and the top group can't
 * be removed. A path is the item indexes from the top group ([] = the top
 * group itself); pathKey joins them with "." ('' for the top group), the
 * key of marksFor's map and of the preview's paths.
 */
import type { RuleNode, TemplatePreview } from '@portcullis/api';
import { LEAF_LABEL, leafLabel } from './model';

export const MAX_LEVEL = 3;
export const MAX_ITEMS = 8;

export type Path = number[];
export type Op = 'all' | 'any';
export type Group = { op: Op; items: RuleNode[] };

export function pathKey(p: Path | undefined | null): string {
  return (p || []).join('.');
}

/** The rule as its top group: a bare leaf becomes {op:'any', items:[leaf]}. */
export function topGroup(rule: RuleNode | null | undefined): Group {
  if (typeof rule === 'string') return { op: 'any', items: [rule] };
  return (rule as Group | null | undefined) || { op: 'any', items: [] };
}

export type RuleEdit =
  | { kind: 'add-leaf'; path: Path; leaf: string }
  | { kind: 'add-group'; path: Path }
  | { kind: 'remove'; path: Path }
  | { kind: 'op'; path: Path; op: Op };

const isGroup = (n: RuleNode | undefined): n is Group => !!n && typeof n !== 'string';

/**
 * One editor change on rule, answered as {rule} or, refused,
 * {rule (as it was), refused: why}:
 *   add-leaf   a method or family into the group at path
 *   add-group  an empty "all of" group into it
 *   remove     the part at path (never the top group)
 *   op         the group's all / any
 */
export function editRule(rule: RuleNode | null | undefined, e: RuleEdit): { rule: Group; refused?: string } {
  const top = topGroup(rule);
  const r = JSON.parse(JSON.stringify(top)) as Group;
  const path = e.path || [];
  const at = (p: Path): RuleNode | undefined =>
    p.reduce<RuleNode | undefined>((n, i) => (isGroup(n) && n.items ? n.items[i] : undefined), r);
  const g = at(path);
  const refused = (why: string) => ({ rule: top, refused: why });
  switch (e.kind) {
    case 'add-leaf':
    case 'add-group': {
      if (!isGroup(g)) return refused('not a group');
      g.items = g.items || [];
      if (g.items.length >= MAX_ITEMS) {
        return refused('A group holds at most ' + MAX_ITEMS + ' items: put some in a group of their own.');
      }
      if (e.kind === 'add-leaf') {
        if (!Object.prototype.hasOwnProperty.call(LEAF_LABEL, e.leaf)) return refused('unknown method');
        if (g.items.includes(e.leaf)) return refused(leafLabel(e.leaf) + ' is already in this group.');
        g.items.push(e.leaf);
      } else {
        if (path.length + 2 > MAX_LEVEL) return refused('Groups nest up to ' + MAX_LEVEL + ' levels.');
        g.items.push({ op: 'all', items: [] });
      }
      return { rule: r };
    }
    case 'remove': {
      if (!path.length) return refused('the top group stays');
      const parent = at(path.slice(0, -1));
      const last = path[path.length - 1] ?? -1;
      if (!isGroup(parent) || !parent.items || last < 0 || last >= parent.items.length) return refused('no such part');
      parent.items.splice(last, 1);
      return { rule: r };
    }
    case 'op':
      if (!isGroup(g) || (e.op !== 'all' && e.op !== 'any')) return refused('not a group');
      g.op = e.op;
      return { rule: r };
  }
  return refused('unknown change');
}

/**
 * A node's mark from the preview: why it's greyed out (unusable, or a
 * code-only group with the preview's problem), inside (greyed out with
 * a greyed-out group above it, no reason of its own), codeOnly, and a
 * group's score in tenths.
 */
export type Mark = { why?: string; inside?: boolean; codeOnly?: boolean; tenths?: number };

type Node = { leaf?: string; op?: Op; path: Path };

function nodeList(rule: RuleNode | null | undefined): Node[] {
  const out: Node[] = [];
  const walk = (n: RuleNode, path: Path) => {
    if (typeof n === 'string') {
      out.push({ leaf: n, path });
      return;
    }
    out.push({ op: n.op, path });
    (n.items || []).forEach((it, i) => walk(it, path.concat(i)));
  };
  walk(topGroup(rule), []);
  return out;
}

function whyUnusable(n: Node): string {
  if (n.leaf !== undefined) return n.leaf.startsWith('family:') ? 'none of its methods is on' : 'off on this server';
  return n.op === 'all' ? "a part of it can't be met" : 'none of its parts can be met';
}

/**
 * Every node of rule (document order: a group, then its items) → its
 * mark, keyed by pathKey; without a preview every mark is empty.
 */
export function marksFor(rule: RuleNode | null | undefined, preview?: TemplatePreview | null): Map<string, Mark> {
  const nodes = nodeList(rule);
  const out = new Map<string, Mark>();
  if (!preview) {
    for (const n of nodes) out.set(pathKey(n.path), {});
    return out;
  }
  const bad = new Set((preview.unusable || []).map(pathKey));
  const codeOnly = new Set((preview.code_only || []).map(pathKey));
  const scores = new Map((preview.groups || []).map((g) => [pathKey(g.path), g.tenths] as const));
  for (const n of nodes) {
    const k = pathKey(n.path);
    const m: Mark = {};
    if (bad.has(k)) m.why = whyUnusable(n);
    else if (n.path.some((_, i) => bad.has(pathKey(n.path.slice(0, i))))) m.inside = true;
    if (codeOnly.has(k)) {
      m.codeOnly = true;
      if (!m.why) m.why = preview.problem || "an authenticator code can't be the only way in";
    }
    if (n.op !== undefined && scores.has(k)) m.tenths = scores.get(k);
    out.set(k, m);
  }
  return out;
}
