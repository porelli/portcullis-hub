/**
 * Settings → Sign-in's constants and words (contract §8.1), ported from
 * the old web/signin.js verbatim: the method and family names, the core
 * pages, the score text, "who has it", the clipped blocked lists, the
 * template words, the limits' bounds and their refusal, the id a new
 * template gets from its name, and the section's status line.
 *
 * Everything here is plain text: the components render it as text nodes,
 * never as markup.
 */
import { ApiError } from '@portcullis/api';
import type {
  Blocked,
  ImpersonationsView,
  SignInImpact,
  SignInMethodView,
  SignInTemplateView,
  SignInView,
} from '@portcullis/api';

/** The editor's names for the methods (chips and "+ method"). */
export const METHODS: readonly (readonly [string, string])[] = [
  ['password', 'Password'],
  ['totp', 'Authenticator app'],
  ['passkey_synced', 'Synced passkey'],
  ['browser_cert', 'Browser certificate'],
  ['passkey_device', 'Device-bound passkey'],
  ['security_key', 'YubiKey touch'],
  ['yubikey_cert', 'YubiKey certificate'],
];

/** … and for the families. */
export const FAMILIES: readonly (readonly [string, string])[] = [
  ['family:yubikey', 'YubiKey (touch or certificate)'],
  ['family:certificate', 'Certificate (YubiKey or browser)'],
  ['family:passkey', 'Passkey (any kind)'],
];

/** Every leaf (method or family) → its name. */
export const LEAF_LABEL: Readonly<Record<string, string>> = Object.fromEntries([...METHODS, ...FAMILIES]);

/** A leaf's name; an unknown leaf shows itself. */
export function leafLabel(leaf: string): string {
  const label = Object.prototype.hasOwnProperty.call(LEAF_LABEL, leaf) ? LEAF_LABEL[leaf] : undefined;
  return label ?? leaf;
}

/** Portcullis's own pages, in the Core pages card's order. */
export const CORE_PAGES: readonly (readonly [string, string])[] = [
  ['portal', 'Portal'],
  ['hub', 'Hub'],
  ['people', 'People'],
  ['directory', 'Directory'],
  ['metrics', 'Metrics'],
  ['traefik', 'Traefik'],
];

/** tenths → "2.5" (negative reads 0.0). */
export function num(tenths: number): string {
  const t = Math.max(0, tenths | 0);
  return Math.floor(t / 10) + '.' + (t % 10);
}

/** A score → "2.5 / 5". */
export function scoreText(s: { tenths: number } | undefined | null): string {
  return num(s ? s.tenths : 0) + ' / 5';
}

/** The score bar's tone: lo (≤ 1.0), mid (< 3.0), else hi. Always shown with the number. */
export function scoreTone(tenths: number): 'lo' | 'mid' | 'hi' {
  const t = Math.max(0, Math.min(50, tenths | 0));
  return t <= 10 ? 'lo' : t < 30 ? 'mid' : 'hi';
}

export function plural(n: number, one: string, many: string): string {
  return n + ' ' + (n === 1 ? one : many);
}

/** A method's "People who have it": "12 of 14", "not known yet", or off. */
export function peopleText(m: Pick<SignInMethodView, 'on' | 'people'>, total: number): string {
  if (!m.on) return 'off: not offered, not accepted';
  if (m.people < 0 || total < 0) return 'not known yet';
  return m.people + ' of ' + total;
}

/** The most names a "who it blocks" list shows (the rest: "and N more"). */
export const LIST_MAX = 12;

/**
 * A blocked list's shown part and how many more: rendered
 * "**bob** (password only) · … · and 28 more". Without max, never clipped.
 * The count beside the list is always of everyone (blocked.length).
 */
export function blockedParts(blocked: Blocked[] | undefined | null, max?: number): { shown: Blocked[]; more: number } {
  const all = blocked || [];
  const shown = max && all.length > max ? all.slice(0, max) : all.slice();
  return { shown, more: all.length - shown.length };
}

/** Does an impact block anyone (someone blocked, or people unknown)? Then the change asks first. */
export function blocksAnyone(imp: SignInImpact | undefined | null): boolean {
  return !!(imp && (imp.unknown || (imp.affected || []).some((a) => (a.blocked || []).length)));
}

/** A template a pick can take: enabled, without a problem. */
export function usable(t: Pick<SignInTemplateView, 'enabled' | 'problem'>): boolean {
  return t.enabled && !t.problem;
}

export function templateById(view: Pick<SignInView, 'templates'>, id: string): SignInTemplateView | undefined {
  return (view.templates || []).find((t) => t.id === id);
}

/** "Default (Strong · 4.0 / 5)" (the default's id when it's gone). */
export function defaultLabel(view: Pick<SignInView, 'templates' | 'default'>): string {
  const d = templateById(view, view.default);
  return 'Default (' + (d ? d.name + ' · ' + scoreText(d.score) : view.default) + ')';
}

/** "Nextcloud · Family, Immich", or "—" when nothing uses it. */
export function usedByText(t: Pick<SignInTemplateView, 'used_by'>): string {
  const u = t.used_by || [];
  return u.length ? u.map((x) => x.name).join(', ') : '—';
}

/** Why template t (enabled, in use) can't be disabled. */
export function inUseWhy(t: Pick<SignInTemplateView, 'used_by'>): string {
  return "Can't be disabled: used by " + usedByText(t) + '. Pick another template there first.';
}

export type LimitKey = 'browser_cert_days' | 'browser_cert_max_active' | 'history_days';

export interface LimitField {
  key: LimitKey;
  label: string;
  /** The unit beside the input ("days", "valid at once"). */
  unit: string;
  /** The hint under the label, its bounds in it (the mockup's words). */
  hint: (lo: number, hi: number) => string;
  /** [lo, hi], inclusive. */
  bounds: (view: Pick<SignInView, 'ceiling_days'>) => [number, number];
}

/**
 * The limits' bounds (contract §8.1 "Limits"): browser_cert_days 1 to the
 * ceiling (HUB_CLIENT_CERT_TTL in days), max active 1–20, history
 * 30–3650 days.
 */
export const LIMIT_FIELDS: readonly LimitField[] = [
  {
    key: 'browser_cert_days',
    label: 'Browser certificate lifetime',
    unit: 'days',
    hint: (lo, hi) => 'The most a person can pick when creating one (' + lo + '–' + hi + ').',
    bounds: (v) => [1, Math.max(1, v.ceiling_days | 0)],
  },
  {
    key: 'browser_cert_max_active',
    label: 'Browser certificates per person',
    unit: 'valid at once',
    hint: (lo, hi) => lo + '–' + hi,
    bounds: () => [1, 20],
  },
  {
    key: 'history_days',
    label: 'Sign-in history kept',
    unit: 'days',
    hint: (lo, hi) => 'Also how long Keycloak keeps its sign-in events (' + lo + '–' + hi + ').',
    bounds: () => [30, 3650],
  },
];

/** Why vals can't be saved with the view's bounds ('' = fine), as the Hub would refuse it. */
export function limitsProblem(
  vals: Partial<Record<LimitKey, string | number | null>>,
  view: Pick<SignInView, 'ceiling_days'>
): string {
  for (const f of LIMIT_FIELDS) {
    const [lo, hi] = f.bounds(view);
    const v = vals[f.key];
    const s = String(v == null ? '' : v).trim();
    if (!/^\d+$/.test(s) || Number(s) < lo || Number(s) > hi) {
      return f.label + ' must be a whole number from ' + lo + ' to ' + hi + '.';
    }
  }
  return '';
}

/** A failed read's words: "<status> <message>" (no trailing full stop; "failed" without a message). */
export function loadErrorWords(error: Error): string {
  const message = (error.message || 'failed').trim().replace(/\.+$/, '');
  const status = error instanceof ApiError && error.status ? `${error.status} ` : '';
  return status + message;
}

/** The id a new template gets from its name (the admin may type another). */
export function idFromName(name: string | null | undefined): string {
  let s = String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '');
  s = s.slice(0, 32).replace(/-+$/, '');
  return s;
}

/** Whole minutes left until `until` (at least 1 while it runs, 0 once past or unreadable). */
export function minLeft(until: string, nowMs: number): number {
  const t = new Date(until).getTime();
  if (isNaN(t)) return 0;
  const rem = t - nowMs;
  return rem <= 0 ? 0 : Math.max(1, Math.ceil(rem / 60000));
}

/**
 * The section's status line: "7 methods, 5 on · 6 templates, the default
 * is Strong (4.0 / 5) · root is signed in as alice (26 min left)"; the
 * last part only while an impersonation runs (each running one, joined
 * with ", ").
 */
export function signinStatus(view: SignInView, imp: ImpersonationsView | undefined | null, nowMs: number): string {
  const methods = view.methods || [];
  const on = methods.filter((m) => m.on).length;
  const d = templateById(view, view.default);
  const parts = [
    plural(methods.length, 'method', 'methods') + ', ' + on + ' on',
    plural((view.templates || []).length, 'template', 'templates') +
      ', the default is ' +
      (d ? d.name + ' (' + scoreText(d.score) + ')' : view.default),
  ];
  const run = (imp && imp.running) || [];
  if (run.length) {
    parts.push(run.map((r) => r.admin + ' is signed in as ' + r.person + ' (' + minLeft(r.until, nowMs) + ' min left)').join(', '));
  }
  return parts.join(' · ');
}
