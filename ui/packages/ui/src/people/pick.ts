/**
 * The person / group picker's rules (the old UI's PortcullisPicker in
 * web/directory.js, and settings.js's row group check), pure: <PickInput>
 * and 9a–9g's own fields use them over pickSource(useDirectory().data).
 */

export type PickKind = 'person' | 'group';

export type PickPerson = {
  name: string;
  display?: string;
  email?: string;
  protected?: boolean;
};
export type PickGroup = { name: string; builtin?: boolean; rule?: boolean };
export type PickSource = { people: PickPerson[]; groups: PickGroup[] };

export type PickProblem = '' | 'empty' | 'unknown' | 'case' | 'refused';

export type PickOptions = {
  /**
   * The field names a member of an app's population (the old
   * data-pick-population): a protected account (the bootstrap admin, whom
   * every group refuses) is never offered there, and refused when typed.
   */
  population?: boolean;
};

export const PICK_MAX = 8;

const lower = (s: unknown) => String(s ?? '').toLowerCase();

type Item = { value: string; fields: string[]; protected: boolean };

function items(kind: PickKind, src: PickSource | null | undefined): Item[] {
  if (!src) return [];
  if (kind === 'person') {
    return (src.people || [])
      .filter((p) => p && p.name)
      .map((p) => ({
        value: p.name,
        fields: [p.name, p.display || '', p.email || ''].map(lower),
        protected: !!p.protected,
      }));
  }
  return (src.groups || [])
    .filter((g) => g && g.name)
    .map((g) => ({ value: g.name, fields: [lower(g.name)], protected: false }));
}

/** The lowercased names left out: every non-empty line of every entry (a textarea's other lines). */
function excludedSet(exclude: readonly string[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const e of exclude || []) {
    for (const line of String(e ?? '').split('\n')) {
      const t = line.trim();
      if (t) out.add(lower(t));
    }
  }
  return out;
}

// 1: the name's prefix, 2: another field's prefix, 3: a substring; -1: no match.
function score(it: Item, q: string): number {
  if (!q) return 0;
  if (it.fields[0]!.startsWith(q)) return 1;
  if (it.fields.some((f) => f.startsWith(q))) return 2;
  if (it.fields.some((f) => f.includes(q))) return 3;
  return -1;
}

/**
 * Up to 8 case-insensitive prefix-then-substring matches, excluding
 * `exclude`. Every line of every entry given counts: a textarea caller
 * passes its other lines and must leave out the line being edited (else
 * that line's own text excludes its match). A population field never
 * offers a protected person.
 */
export function pickMatches(
  kind: PickKind,
  q: string,
  src: PickSource | null | undefined,
  exclude: readonly string[] = [],
  opts: PickOptions = {}
): string[] {
  const query = lower(q).trim();
  const ex = excludedSet(exclude);
  const refuseProtected = kind === 'person' && !!opts.population;
  const out: { value: string; s: number; i: number }[] = [];
  items(kind, src).forEach((it, i) => {
    if (ex.has(lower(it.value))) return;
    if (refuseProtected && it.protected) return;
    const s = score(it, query);
    if (s >= 0) out.push({ value: it.value, s, i });
  });
  out.sort((a, b) => a.s - b.s || a.i - b.i);
  return out.slice(0, PICK_MAX).map((x) => x.value);
}

/** The source's own spelling of value (any case), or '' when there is none. */
export function pickCanonical(kind: PickKind, value: string, src: PickSource | null | undefined): string {
  const v = String(value ?? '').trim();
  if (!v) return '';
  const all = items(kind, src);
  const exact = all.find((it) => it.value === v);
  if (exact) return exact.value;
  const lv = lower(v);
  return all.find((it) => lower(it.value) === lv)?.value ?? '';
}

/**
 * The old settings row check: '' | 'empty' | 'unknown' | 'case' (another
 * case of an existing name) | 'refused' (a protected person in a
 * population field, in any case).
 */
export function pickProblem(
  kind: PickKind,
  value: string,
  src: PickSource | null | undefined,
  opts: PickOptions = {}
): PickProblem {
  const v = String(value ?? '').trim();
  if (!v) return 'empty';
  const name = pickCanonical(kind, v, src);
  if (!name) return 'unknown';
  if (kind === 'person' && opts.population) {
    const p = items('person', src).find((it) => it.value === name);
    if (p && p.protected) return 'refused';
  }
  return name === v ? '' : 'case';
}
