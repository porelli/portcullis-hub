/**
 * The org chart model (the old directory.js renderOrg, as data): a tree by
 * one person field, the people with no manager and no reports, the manager
 * loops and a safety net. Nothing recurses: a 300-deep chain or a loop
 * can't overflow the stack, and every person is placed exactly once.
 */

export type OrgPerson = { username: string; display_name?: string; attrs?: Record<string, string[]> | null };

export type OrgNode = { username: string; reports: OrgNode[] };

export type OrgLoop = {
  /** The loop's members, in walk order ("hugo → ines → hugo" is [hugo, ines]). */
  members: string[];
  /** Each member's manager (another member). */
  reportsTo: Record<string, string>;
  /** Each member's reports outside the loop, as trees (the old loop card's sub-lists). */
  reports: Record<string, OrgNode[]>;
};

export type Chart = {
  /** The person field charted. */
  field: string;
  /** Roots that have reports, sorted. */
  tree: OrgNode[];
  /** No manager (or an unknown or self one) and no reports, sorted. */
  alone: string[];
  loops: OrgLoop[];
  /** Safety net: anyone not placed above (normally empty), sorted. */
  others: string[];
  /** The walk's loop members plus the API's cycles. */
  inLoop: ReadonlySet<string>;
  /** Each person's manager by the field ('' for none). */
  managerOf: Record<string, string>;
};

type FieldLike = { name: string; kind: string; label?: string };

/** The person fields, in the overview's order, each with its label (else its name). */
export function personFields(fields: readonly FieldLike[] | null | undefined): { name: string; label: string }[] {
  return (fields || []).filter((f) => f.kind === 'person').map((f) => ({ name: f.name, label: f.label || f.name }));
}

/** pick when it is still one of fields, else `manager`, else the first; null with none. */
export function chartField(fields: readonly { name: string }[], pick: string | null): string | null {
  if (!fields.length) return null;
  if (pick !== null && fields.some((f) => f.name === pick)) return pick;
  return (fields.find((f) => f.name === 'manager') || fields[0])!.name;
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The chart of people by field; apiCycles (the overview's cycles) are flagged too. */
export function buildChart(
  people: readonly OrgPerson[],
  field: string,
  apiCycles: readonly (readonly string[])[] | null | undefined
): Chart {
  const by = new Map<string, OrgPerson>();
  for (const p of people) if (!by.has(p.username)) by.set(p.username, p);
  const names = [...by.keys()].sort(byName);
  // A manager that isn't in the directory, or is the person, is none.
  const managerOf: Record<string, string> = {};
  for (const n of names) {
    const m = (by.get(n)!.attrs?.[field] || [])[0] || '';
    managerOf[n] = m && m !== n && by.has(m) ? m : '';
  }
  const kids = new Map<string, string[]>();
  for (const n of names) {
    const m = managerOf[n];
    if (!m) continue;
    if (!kids.has(m)) kids.set(m, []);
    kids.get(m)!.push(n); // names is sorted, so each list is
  }

  // Loops: walk each chain once (1 = on the current path, 2 = done).
  const inLoop = new Set<string>();
  const loopLists: string[][] = [];
  const walk = new Map<string, 1 | 2>();
  for (const n of names) {
    const path: string[] = [];
    let cur = n;
    while (cur && !walk.get(cur)) {
      walk.set(cur, 1);
      path.push(cur);
      cur = managerOf[cur] ?? '';
    }
    if (cur && walk.get(cur) === 1) {
      const loop = path.slice(path.indexOf(cur));
      loopLists.push(loop);
      for (const m of loop) inLoop.add(m);
    }
    for (const m of path) walk.set(m, 2);
  }
  // The API's cycles (of the configured manager field) are flagged too.
  for (const c of apiCycles || []) for (const n of c) if (by.has(n) && managerOf[n]) inLoop.add(n);

  const seen = new Set<string>();
  /** n's subtree, built with an explicit stack; seen stops any repeat. */
  const grow = (n: string): OrgNode => {
    const root: OrgNode = { username: n, reports: [] };
    seen.add(n);
    const stack: OrgNode[] = [root];
    while (stack.length) {
      const node = stack.pop()!;
      for (const k of kids.get(node.username) || []) {
        if (inLoop.has(k) || seen.has(k)) continue;
        seen.add(k);
        const child: OrgNode = { username: k, reports: [] };
        node.reports.push(child);
        stack.push(child);
      }
    }
    return root;
  };
  const placeable = (n: string) => (kids.get(n) || []).some((k) => !inLoop.has(k));

  const roots = names.filter((n) => !managerOf[n] && !inLoop.has(n));
  const tree = roots.filter(placeable).map(grow);
  const alone = roots.filter((n) => !seen.has(n));
  for (const n of alone) seen.add(n);

  const loops: OrgLoop[] = loopLists.map((members) => {
    for (const m of members) seen.add(m);
    const reportsTo: Record<string, string> = {};
    const reports: Record<string, OrgNode[]> = {};
    for (const m of members) {
      reportsTo[m] = managerOf[m] ?? '';
      reports[m] = (kids.get(m) || []).filter((k) => !inLoop.has(k) && !seen.has(k)).map(grow);
    }
    return { members, reportsTo, reports };
  });

  const others = names.filter((n) => !seen.has(n));
  return { field, tree, alone, loops, others, inLoop, managerOf };
}

/** "1 report" / "3 reports" ('' for none). */
export function reportsNote(n: number): string {
  if (n <= 0) return '';
  return n === 1 ? '1 report' : `${n} reports`;
}
