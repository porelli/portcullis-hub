/**
 * The People list's pure model (web/directory.js matchesSearch,
 * membershipPills, keyStatus, emailBadge and renderPeopleTable's count):
 * search, the count, membership marks in words, the Sign-in words, the
 * email state and the status line under the heading. No React here.
 *
 * The list reads GET /api/directory: an administrator's DirectoryView or
 * anyone else's allow-listed DirectoryPeopleView (no keycloak, no stale
 * records); everything below takes either.
 */
import type { components } from '@portcullis/api';
import type { Perm, Roles } from '@portcullis/ui';

export type AdminUser = components['schemas']['DirectoryUser'];
export type PeopleUser = components['schemas']['DirectoryPeopleUser'];
export type ListUser = AdminUser | PeopleUser;
export type ListField = components['schemas']['DirectoryField'] | components['schemas']['DirectoryPeopleField'];
export type StaleRecord = components['schemas']['DirectoryStaleRecord'];

export function plural(n: number, one: string, many = one + 's'): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** A field's values as the table shows them ("family, guests"). */
export function attrText(u: ListUser, field: string): string {
  return ((u.attrs || {})[field] || []).join(', ');
}

/** The groups a person is in: memberships when the view has them, else groups. */
function groupNames(u: ListUser): string[] {
  const ms = u.memberships && u.memberships.length ? u.memberships.map((m) => m.group) : [];
  return ms.length ? ms : u.groups || [];
}

/**
 * Lowercase substring search over the username, display name, email, every
 * field value and the group names; an empty query matches everyone.
 */
export function matchesSearch(u: ListUser, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const hay: string[] = [u.username, u.display_name, u.email];
  for (const vals of Object.values(u.attrs || {})) hay.push(...(vals || []));
  hay.push(...groupNames(u));
  return hay.some((s) =>
    String(s || '')
      .toLowerCase()
      .includes(needle)
  );
}

/** "7 people", "1 person"; with a query, "<shown> of <total>". */
export function countWords(shown: number, total: number, q: string): string {
  return q.trim() ? `${shown} of ${total}` : plural(total, 'person', 'people');
}

export type MarkKind = 'rule' | 'hand' | 'ends' | 'plain';
export type Mark = { group: string; kind: MarkKind; words: string };

/**
 * Each group of a person with how they are in it, in words (never colour
 * or a title alone). memberships win over groups; an unknown how is plain.
 * A hand entry's reason is shown to administrators only. day formats an
 * instant as a date in the Hub's zone (useDay()).
 */
export function marks(u: ListUser, opts: { admin: boolean; day: (iso: string) => string }): Mark[] {
  const ms =
    u.memberships && u.memberships.length ? u.memberships : (u.groups || []).map((g) => ({ group: g, how: 'manual' }));
  return ms.map((m): Mark => {
    const until = 'until' in m && typeof m.until === 'string' ? m.until : '';
    if (m.how === 'rule') {
      return {
        group: m.group,
        kind: 'rule',
        words: u.created_by ? `via rule, account created by ${u.created_by}` : 'through the rule',
      };
    }
    if (m.how === 'exception') {
      const reason = opts.admin && 'reason' in m && m.reason ? `: ${m.reason}` : '';
      return {
        group: m.group,
        kind: 'hand',
        words: 'added by hand' + reason + (until ? ` · until ${opts.day(until)}` : ''),
      };
    }
    if (until) return { group: m.group, kind: 'ends', words: `until ${opts.day(until)}` };
    return { group: m.group, kind: 'plain', words: '' };
  });
}

export type SignInTone = 'ok' | 'warn' | 'bad' | 'muted';
export type SignInWord = { tone: SignInTone; text: string };

/** The Sign-in column (administrators only): the old keyStatus words. */
export function signInWords(u: ListUser): SignInWord[] {
  if (u.protected === 'service') return [{ tone: 'muted', text: 'service account (not in Keycloak)' }];
  const kc = 'keycloak' in u ? u.keycloak : undefined;
  if (!kc) return [{ tone: 'muted', text: 'Keycloak unknown' }];
  if (!kc.imported) return [{ tone: 'muted', text: 'not signed in yet' }];
  const out: SignInWord[] = [];
  if (kc.error) out.push({ tone: 'bad', text: 'Keycloak status unavailable' });
  else if (kc.passkeys > 0) out.push({ tone: 'ok', text: plural(kc.passkeys, 'passkey') });
  else out.push({ tone: 'warn', text: 'no passkey' });
  if (!kc.enabled) out.push({ tone: 'bad', text: 'disabled in Keycloak' });
  for (const a of kc.required_actions || []) out.push({ tone: 'warn', text: `pending: ${a}` });
  return out;
}

/** The email's state, or null without an email ("Verified" / "Not verified"). */
export function emailState(u: ListUser): 'verified' | 'unverified' | null {
  if (!u.email) return null;
  return u.email_verified ? 'verified' : 'unverified';
}

export const EMAIL_WORDS = { verified: 'Verified', unverified: 'Not verified' } as const;

/** What a delegate may do on the list, in the order the status line says it. */
const CAN_WORDS: [Perm, string][] = [
  ['invite', 'invite people'],
  ['edit_details', 'edit their details'],
  ['remove', 'remove people'],
  ['sign_in_help', 'help them sign in'],
];

function andList(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
}

/**
 * The line under "People" (mockup STATUS): for an administrator the
 * people and what needs attention, for a delegate what they can do, for
 * anyone else the directory's size.
 */
export function statusLine(users: ListUser[], stale: StaleRecord[], r: Roles, domain: string): string {
  const n = plural(users.length, 'person', 'people');
  if (r.admin) {
    let notYet = 0;
    let noPasskey = 0;
    for (const u of users) {
      const kc = 'keycloak' in u ? u.keycloak : undefined;
      if (!kc || u.protected === 'service') continue;
      if (!kc.imported) notYet++;
      else if (!kc.error && kc.passkeys === 0) noPasskey++;
    }
    const parts = [n];
    if (notYet) parts.push(`${notYet} not signed in yet`);
    if (noPasskey) parts.push(`${noPasskey} without a passkey`);
    if (stale.length) parts.push(plural(stale.length, 'stale Keycloak record'));
    return parts.join(' · ');
  }
  const can = CAN_WORDS.filter(([p]) => r.perms.has(p)).map(([, w]) => w);
  if (can.length) return `${n} · you can ${andList(can)}`;
  return `${n} in ${domain}’s directory`;
}

/** May the caller import (the old canImport): admin, or edit_details, invite or remove. */
export function canImport(r: Roles): boolean {
  return r.admin || r.perms.has('edit_details') || r.perms.has('invite') || r.perms.has('remove');
}
