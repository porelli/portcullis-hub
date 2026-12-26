/**
 * The directory history's words (web/directory.js historyWords, syncWords,
 * personHistoryWords, USER_WORDS and actorWords), built only from the
 * fields the Hub parsed (GET /api/directory/audit, contract §9.5): the
 * client parses no detail. An entry the Hub didn't read (no kind) reads
 * as its action and target.
 */
import type { DirHistoryEntry } from '@portcullis/api';

export type HistoryScope = { group: string } | { user: string };

/** A day formatter (9.0's useDay: "6 Jan 2027"). */
export type DayFn = (iso: string | null | undefined) => string;

/** The old ANY_FIELD_LABEL. */
const ANY_FIELD_LABEL = "Allow any profile field in this group's rule";

/** A person's own account entries, in words (the old USER_WORDS). */
const USER_WORDS: Record<string, string> = {
  'user.create': 'created the account',
  'user.update': 'changed the email or display name',
  'user.details': 'changed the details',
  'user.invite': 'sent a new invite',
  'user.password': 'set a password',
  'user.remove_passkeys': 'reset the passkeys',
  'user.remove_authenticators': 'removed the authenticator apps',
  'user.require_passkey': 'asked for a passkey at the next sign-in',
  'user.clear_actions': 'cleared the pending sign-in actions',
  'user.email_verified': 'marked the email as verified',
  'user.delete': 'deleted the account',
};

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The fallback: the action and target as they are. */
function raw(e: DirHistoryEntry): string {
  const a = str(e.action);
  const t = str(e.target);
  return (a + (t ? ' ' + t : '')).trim() || 'a change';
}

function syncWords(user: string, joined: boolean, cause: string): string {
  switch (cause) {
    case 'rule':
      return joined ? `${user} joined — matches the rule` : `${user} left — no longer matches the rule`;
    case 'exception':
      return joined ? `${user} joined — added by hand` : `${user} left — kept out`;
    case 'exception_expired':
      return joined ? `${user} joined — their kept-out entry ended` : `${user} left — their added-by-hand entry ended`;
    case 'membership_expired':
      return `${user}${joined ? ' joined' : ' left'} — their membership ended`;
    case 'reverted':
      return joined
        ? `${user} joined again — undoing a change made outside the Hub`
        : `${user} left — undoing a change made outside the Hub`;
    default:
      return `${user}${joined ? ' joined' : ' left'}`;
  }
}

/** A group entry's words, without its group (a group page's words). */
function groupWords(e: DirHistoryEntry, day: DayFn): string {
  const s = str(e.subject);
  const until = str(e.until) ? ` until ${day(e.until)}` : '';
  switch (e.kind) {
    case 'group.sync':
      return syncWords(s || 'someone', e.joined === true, str(e.cause));
    case 'group.exception':
      if (e.op === 'add' && s) {
        const reason = str(e.reason);
        return (e.include === true ? `added ${s} by hand` : `kept ${s} out`) + until + (reason ? ` — “${reason}”` : '');
      }
      if (e.op === 'remove' && s) return `removed the entry of ${s}`;
      return 'changed an entry';
    case 'group.rule':
      if (e.op === 'manual') return 'made the group manual';
      if (e.op === 'convert') return `made the group rule-based: ${str(e.rule)}`;
      if (e.op === 'set') return `changed the rule to ${str(e.rule)}`;
      return 'changed the rule';
    case 'group.add_member':
      return `added ${s || 'someone'}${s ? until : ''}${s && str(e.reason) ? ` (${str(e.reason)})` : ''}`;
    case 'group.remove_member':
      return `removed ${s || 'someone'}${s && str(e.reason) ? ` (${str(e.reason)})` : ''}`;
    case 'group.expiry':
      if (!s) return 'changed an end';
      return str(e.until) ? `set the end of ${s} to ${day(e.until)}` : `removed the end of ${s}`;
    case 'group.allow_any_field':
      return `${e.op === 'on' ? 'turned on' : 'turned off'} “${ANY_FIELD_LABEL}”`;
    case 'group.create':
      return 'created the group';
    case 'group.delete':
      return 'deleted the group';
    default:
      return raw(e);
  }
}

/**
 * The entry in words. On a person's page ({user}) a group entry names its
 * group first ("kids: set the end of bob to 6 Jan 2027"); an unknown or
 * missing kind gives the action and target.
 */
export function historyWords(e: DirHistoryEntry, scope: HistoryScope, day: DayFn): string {
  const kind = str(e.kind);
  if (!kind) return raw(e);
  if (kind.startsWith('group.')) {
    if ('group' in scope) return groupWords(e, day);
    const g = str(e.group);
    return (g ? `${g}: ` : '') + groupWords(e, day);
  }
  return (Object.prototype.hasOwnProperty.call(USER_WORDS, kind) && USER_WORDS[kind]) || raw(e);
}

/** Who did it: "the rules" for the evaluator, plus " via AI (<client>)". */
export function actorWords(e: DirHistoryEntry): string {
  const actor = str(e.actor);
  const a = actor === 'portcullis-hub (rules)' ? 'the rules' : actor;
  return a + (e.via === 'ai' ? ' via AI' + (str(e.client) ? ` (${str(e.client)})` : '') : '');
}

/** The result's tag: none for ok, refused (warn), anything else an error. */
export function resultTag(e: DirHistoryEntry): { word: string; tone: 'warn' | 'danger' } | undefined {
  if (e.result === 'ok') return undefined;
  if (e.result === 'refused') return { word: 'refused', tone: 'warn' };
  return { word: 'error', tone: 'danger' };
}

/** The raw line (the old title): action, target, detail and error. */
export function rawLine(e: DirHistoryEntry): string {
  return (
    str(e.action) +
    ' ' +
    str(e.target) +
    (str(e.detail) ? ' · ' + str(e.detail) : '') +
    (str(e.error) ? ' · ' + str(e.error) : '')
  );
}

/** The entries shown: a convert preview is a look, not a change. */
export function visible(entries: readonly DirHistoryEntry[]): DirHistoryEntry[] {
  return entries.filter((e) => e.action !== 'group.convert_preview');
}
