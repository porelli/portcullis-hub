/**
 * The invite sheet's pure model (web/directory.js fillInvite, createUser,
 * inviteRuleHtml / matchesNewPerson): the pre-fill from a link, the
 * new-person rule hint, the request body and the checks made before it is
 * sent. The Hub re-checks everything; these are hints.
 */
import type { CreateUserRequest, components } from '@portcullis/api';

type RuleExpr = components['schemas']['RuleExpr'];

/** The group facts the sheet reads (an administrator's DirectoryGroup). */
export type InviteGroup = {
  name: string;
  builtin?: boolean;
  admin?: boolean;
  guarding?: boolean;
  adds_blocked?: string;
  rule: { text: string; expr: RuleExpr | null } | null;
};

export type Prefill = {
  username: string;
  email: string;
  display_name: string;
  groups: string[];
  fromLink: boolean;
};

const PREFILL_KEYS = ['username', 'email', 'display_name', 'groups'] as const;

/**
 * The sheet's values from /people/?action=new&…: username, email and
 * display name as text, and only the groups the server says grant no
 * extra rights (guarding === false; a missing flag counts as guarding).
 * A non-administrator gets no group at all.
 */
export function prefill(q: URLSearchParams, groups: InviteGroup[], admin: boolean): Prefill {
  const want = (q.get('groups') || '')
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
  const safe = new Set(groups.filter((g) => g.guarding === false).map((g) => g.name));
  return {
    username: q.get('username') || '',
    email: q.get('email') || '',
    display_name: q.get('display_name') || '',
    groups: admin ? [...new Set(want.filter((g) => safe.has(g)))] : [],
    fromLink: PREFILL_KEYS.some((k) => q.has(k)),
  };
}

/** The groups the sheet offers an administrator (the old list: not built-in, but lldap_admin). */
export function offeredGroups(groups: InviteGroup[]): InviteGroup[] {
  return groups.filter((g) => !g.builtin || g.name === 'lldap_admin');
}

const FIELD_RE = /^[a-z][a-z0-9_]{0,30}$/;

function validRule(e: RuleExpr | null | undefined, depth: number, count: { n: number }): e is RuleExpr {
  if (!e || depth > 16 || ++count.n > 256) return false;
  const vals = e.values || [];
  const items = e.items || [];
  const field = FIELD_RE.test(e.field || '');
  switch (e.op) {
    case 'all':
    case 'any':
      return items.length > 0 && !e.field && !vals.length && items.every((i) => validRule(i, depth + 1, count));
    case 'is':
    case 'is_not':
    case 'reports_to':
      return !items.length && field && vals.length === 1;
    case 'in':
      return !items.length && field && vals.length >= 1;
    case 'empty':
      return !items.length && field && !vals.length;
    default:
      return false;
  }
}

function evalNew(e: RuleExpr): boolean {
  let r: boolean;
  switch (e.op) {
    case 'all':
      r = (e.items || []).every((i) => !!i && evalNew(i));
      break;
    case 'any':
      r = (e.items || []).some((i) => !!i && evalNew(i));
      break;
    case 'is_not':
    case 'empty':
      r = true; // a new person has no field values at all
      break;
    default:
      r = false; // is, in, reports_to: nothing to match
  }
  return e.not ? !r : r;
}

/**
 * Would a new person (no field values, so no manager) match the rule? The
 * server's wouldMatch for an invite; an invalid tree matches nobody (fail
 * closed). A hint only: the Hub refuses a non-matching pick without a reason.
 */
export function matchesNewPerson(expr: RuleExpr | null | undefined): boolean {
  return validRule(expr, 0, { n: 0 }) && evalNew(expr);
}

/** The ticked rule-based groups a new person won't match: each needs a reason. */
export function needsReason(picked: string[], groups: InviteGroup[]): string[] {
  const byName = new Map(groups.map((g) => [g.name, g]));
  return picked.filter((name) => {
    const g = byName.get(name);
    return !!g && !!g.rule && !matchesNewPerson(g.rule.expr);
  });
}

export type InviteForm = {
  username: string;
  email: string;
  display_name: string;
  groups: string[];
  reasons: Record<string, string>;
  usePassword: boolean;
  pwMode: 'generate' | 'set';
  password: string;
  requirePasskey: boolean;
};

export const EMPTY_FORM: InviteForm = {
  username: '',
  email: '',
  display_name: '',
  groups: [],
  reasons: {},
  usePassword: false,
  pwMode: 'generate',
  password: '',
  requirePasskey: true,
};

/**
 * POST /api/directory/users's body. onboarding is invite, or password with
 * generate_password, the password when one is set, and require_passkey.
 * reasons holds only the ticked rule groups the person won't match.
 */
export function inviteBody(form: InviteForm, groups: InviteGroup[]): CreateUserRequest {
  const body: CreateUserRequest = {
    username: form.username.trim(),
    email: form.email.trim(),
    display_name: form.display_name.trim(),
    groups: [...form.groups],
    onboarding: 'invite',
  };
  const reasons: Record<string, string> = {};
  for (const g of needsReason(form.groups, groups)) {
    const v = (form.reasons[g] || '').trim();
    if (v) reasons[g] = v;
  }
  if (Object.keys(reasons).length) body.reasons = reasons;
  if (form.usePassword) {
    body.onboarding = 'password';
    body.generate_password = form.pwMode === 'generate';
    if (form.pwMode === 'set' && form.password) body.password = form.password;
    body.require_passkey = form.requirePasskey;
  }
  return body;
}

export type InviteProblem = { field: string; text: string };

/** The first thing to fix before Create sends anything, on its field; null when none. */
export function inviteProblem(form: InviteForm, groups: InviteGroup[]): InviteProblem | null {
  const username = form.username.trim();
  if (!username) return { field: 'username', text: 'A username is required' };
  for (const g of needsReason(form.groups, groups)) {
    if (!(form.reasons[g] || '').trim()) {
      return {
        field: `reason:${g}`,
        text: `${g} is rule-based and ${username} won't match its rule: adding them by hand needs a reason`,
      };
    }
  }
  if (form.usePassword && form.pwMode === 'set' && [...form.password].length < 12) {
    return { field: 'password', text: 'at least 12 characters' };
  }
  return null;
}
