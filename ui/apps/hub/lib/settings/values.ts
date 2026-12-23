/**
 * The Settings tab's canonical values and words, ported verbatim from the
 * frozen web/settings.js (its constants and its "values" block): sizes in
 * bytes, durations in seconds, "unlimited"; the applies / no-restart /
 * skip words and the resolve labels.
 */

/** The preview runs this long after the last edit (settings.js DEBOUNCE_MS). */
export const DEBOUNCE_MS = 400;
export const UNRESOLVED = "unresolved: the app's own default applies";

export const SIZE_MULT: Record<string, number> = { B: 1, KiB: 2 ** 10, MiB: 2 ** 20, GiB: 2 ** 30, TiB: 2 ** 40, PiB: 2 ** 50 };
export const SIZE_UNITS = ['MiB', 'GiB', 'TiB'] as const;
export const DUR_MULT: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
export const DUR_UNITS: ReadonlyArray<readonly [string, string]> = [
  ['s', 'seconds'],
  ['m', 'minutes'],
  ['h', 'hours'],
  ['d', 'days'],
];

/** The resolve rules' words: the mockup's where it draws them (ruling R26), else the old panel's. */
export const RESOLVE_LABEL: Record<string, string> = {
  max: 'the largest value',
  min: 'smallest wins',
  priority: 'the first matching group (priority)',
  union: 'everything any of their groups gives',
  intersection: 'only what all of their groups give',
  any: 'on if any of their groups says on',
  all: 'on only if all of their groups say on',
};
export const RULE_OF: Record<string, string> = { max: 'largest of', min: 'smallest of', priority: 'first of' };
export const APPLIES: Record<string, string> = {
  live: 'applies: at once',
  next_request: 'applies: at the next request',
  next_sign_in: 'applies: at the next sign-in',
  account_creation: 'applies: when an account is created',
  reload: 'applies: after a reload',
  restart: 'applies: after a restart',
};
/** What a save of an option with no reload/restart effect means. */
export const NO_RESTART_TEXT: Record<string, string> = {
  live: 'Takes effect at once; no restart',
  next_request: "Takes effect at each person's next request; no restart",
  next_sign_in: "Takes effect at each person's next sign-in; no restart",
  account_creation: 'Applies to accounts created from now on (existing accounts keep their value); no restart',
};
export const SKIP_TEXT: Record<string, string> = {
  unchanged: 'unchanged: nothing new to deliver',
  'not running': 'not running: delivered when the app starts',
  'directory unavailable': 'skipped: Users & Groups was unavailable, the last delivery is kept',
  busy: 'skipped: the app was busy with another operation, it runs again shortly',
  superseded: 'skipped: a newer save replaced this run, which runs again',
  'not supported': 'not supported by this app',
  'previous run still running': 'waiting: the previous run of this hook is still running',
};

/** What the value helpers read of an option (an OptionView or a record field). */
export type ValueOption = {
  type: string;
  options?: { value: string; label?: string }[];
  unit?: string;
  default?: unknown;
};

/** A size literal ("10GiB", a number of bytes, "unlimited") in bytes; null when it isn't one. */
export function sizeBytes(v: unknown): number | 'unlimited' | null {
  if (v === 'unlimited') return 'unlimited';
  if (typeof v === 'number') return v;
  const m = /^\s*(\d+(?:\.\d+)?)\s*(B|KiB|MiB|GiB|TiB|PiB)\s*$/.exec(String(v == null ? '' : v));
  return m ? Math.round(Number(m[1]) * SIZE_MULT[m[2]!]!) : null;
}

/** Bytes in the largest binary unit they reach: "10 GiB", "1.5 GiB". */
export function showSize(n: unknown): string {
  if (n === 'unlimited') return 'unlimited';
  if (typeof n !== 'number') return String(n);
  let unit = 'B';
  for (const u of ['KiB', 'MiB', 'GiB', 'TiB', 'PiB']) if (n >= SIZE_MULT[u]!) unit = u;
  return Number((n / SIZE_MULT[unit]!).toPrecision(4)) + ' ' + unit;
}

/** A duration literal ("1d12h", a number of seconds) in seconds; null when it isn't one. */
export function durSeconds(v: unknown): number | null {
  if (typeof v === 'number') return v;
  const s = String(v == null ? '' : v).trim();
  if (!/^(\d+[wdhms])+$/.test(s)) return null;
  let n = 0;
  for (const m of s.matchAll(/(\d+)([wdhms])/g)) n += Number(m[1]) * DUR_MULT[m[2]!]!;
  return n;
}

/** Seconds as "1d12h" ("0s" for none). */
export function showDur(n: unknown): string {
  if (typeof n !== 'number') return String(n);
  if (n === 0) return '0s';
  let out = '';
  for (const [u, k] of [['d', 86400], ['h', 3600], ['m', 60], ['s', 1]] as const) {
    if (n >= k) {
      out += Math.floor(n / k) + u;
      n %= k;
    }
  }
  return out;
}

/**
 * A template literal (a default, a step) in the panel's canonical form
 * (sizes in bytes, durations in seconds); null for none.
 */
export function canonical(o: Pick<ValueOption, 'type'>, raw: unknown): unknown {
  if (raw === undefined || raw === null) return null;
  switch (o.type) {
    case 'size':
      return sizeBytes(raw);
    case 'duration':
      return durSeconds(raw);
    case 'int':
      return typeof raw === 'number' ? raw : Number(raw);
    default:
      return raw;
  }
}

/** An enum value's label (the value itself when it has none, or isn't a choice). */
export function choiceLabel(o: Pick<ValueOption, 'options'>, v: unknown): string {
  const c = (o.options || []).find((x) => x.value === v);
  return c ? c.label || c.value : String(v);
}

/** A value as the old panel showed it in text ("200 GiB", "on", "—"). */
export function display(o: ValueOption, v: unknown): string {
  if (v === null || v === undefined) return '—';
  switch (o.type) {
    case 'size':
      return showSize(v);
    case 'duration':
      return showDur(v);
    case 'enum':
      return choiceLabel(o, v);
    case 'multi_enum':
      return ((v as unknown[]) || []).map((x) => choiceLabel(o, x)).join(', ') || '(none)';
    case 'bool':
      return v ? 'on' : 'off';
    case 'int':
      return String(v) + (o.unit ? ' ' + o.unit : '');
    case 'secret':
      return '[set]';
  }
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') || '(none)';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** The option's "applies: …" tag ('' for an applies the old panel had no words for). */
export function appliesText(o: { effect?: string; applies?: string }): string {
  if (o.effect === 'restart') return APPLIES.restart!;
  if (o.effect === 'reload') return APPLIES.reload!;
  return APPLIES[o.applies || 'restart'] || '';
}

export const scopeOf = (o: { scope?: string }): string => o.scope || 'instance';
export const jsonEq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
export const plural = (n: number, one: string, many: string): string => n + ' ' + (n === 1 ? one : many);
