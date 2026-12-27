/**
 * A group page's People rows (the old directory.js ruleRows / manualRows /
 * peopleRows, case for case). The states come only from GET
 * /api/directory's members, matches, exceptions and expiry: no
 * client-side guess decides membership. Usernames compare lowercased
 * (LLDAP ids are; stored entries may not be).
 */
import { Ban, Clock, Hand, Hourglass, Lock, Minus, TriangleAlert, Users, Zap, type LucideIcon } from 'lucide-react';
import type { components } from '@portcullis/api';

/** A group as either directory view draws it (an administrator's or anyone else's). */
export type DirGroup = components['schemas']['DirectoryGroup'] | components['schemas']['DirectoryPeopleGroup'];
type DirUserLike = { username: string; display_name?: string; protected?: string };
/** What the rows read of the directory view. */
export type DirLike = { me?: string; service_user?: string; users: readonly DirUserLike[] };

export type Mark =
  'rule' | 'hand' | 'also_rule' | 'kept_out' | 'unexplained' | 'protected' | 'member' | 'not_in' | 'ending' | 'pending';
export type RowAct = 'keepout' | 'end' | 'remove' | 'letin';
export type GroupRow = {
  user: string;
  marks: Mark[];
  /** The entry's or membership's end (ISO) and the entry's reason. */
  state?: { until?: string; reason?: string };
  notes: string[];
  acts: RowAct[];
};
export type Tone = 'info' | 'warn' | 'bad' | 'ok' | 'off';

export const MARK_WORDS: Record<Mark, { word: string; icon: LucideIcon; tone: Tone }> = {
  rule: { word: 'matches the rule', icon: Zap, tone: 'info' },
  hand: { word: 'added by hand', icon: Hand, tone: 'warn' },
  also_rule: { word: 'also matches the rule', icon: Zap, tone: 'info' },
  kept_out: { word: 'kept out', icon: Ban, tone: 'bad' },
  unexplained: { word: 'not explained by the rule', icon: TriangleAlert, tone: 'warn' },
  protected: { word: 'protected account', icon: Lock, tone: 'off' },
  member: { word: 'member', icon: Users, tone: 'ok' },
  not_in: { word: 'not in the group', icon: Minus, tone: 'off' },
  ending: { word: 'ending', icon: Hourglass, tone: 'warn' },
  pending: { word: 'pending: press Add', icon: Clock, tone: 'warn' },
};

/** The legend's five marks, in order. */
export const MARK_LEGEND: readonly Mark[] = ['rule', 'hand', 'kept_out', 'ending', 'pending'];

export const lc = (s: unknown) => String(s == null ? '' : s).toLowerCase();

/** The account behind u (any case), when the view lists it. */
export function accountOf(dir: DirLike, u: string): DirUserLike | undefined {
  return dir.users.find((x) => lc(x.username) === lc(u));
}

/** A member nobody may remove or end here: the service user, admin, yourself in lldap_admin (memberLocked). */
export function memberLocked(g: { name: string }, m: string, dir: DirLike): boolean {
  return m === dir.service_user || m === 'admin' || (g.name === 'lldap_admin' && m === dir.me);
}

/** The group's rows as the caller may see them; day formats an end in the Hub's zone. */
export function groupRows(g: DirGroup, dir: DirLike, admin: boolean, day: (iso: string) => string): GroupRow[] {
  if (!admin) return (g.members || []).map((user) => ({ user, marks: [], notes: [], acts: [] }));
  const rows = g.rule ? ruleRows(g, dir, day) : manualRows(g, dir);
  for (const r of rows) {
    if (memberLocked(g, r.user, dir)) r.acts = [];
  }
  return rows;
}

function ruleRows(g: DirGroup, dir: DirLike, day: (iso: string) => string): GroupRow[] {
  const members = new Map((g.members || []).map((u) => [lc(u), u]));
  const matches = new Set(('matches' in g && g.matches ? g.matches : []).map(lc));
  const ex = new Map((g.exceptions || []).map((e) => [lc(e.user), e]));
  const names = Array.from(new Set([...members.keys(), ...matches, ...ex.keys()])).sort();
  return names.map((k) => {
    const e = ex.get(k);
    const inLL = members.has(k);
    const match = matches.has(k);
    const user = members.get(k) || (e && e.user) || k;
    const acct = accountOf(dir, user);
    const r: GroupRow = { user, marks: [], notes: [], acts: [] };
    const live = e && !e.expired; // an ended entry: the rule decides alone
    const entryState = (x: NonNullable<typeof e>) => ({
      ...(x.until ? { until: x.until } : {}),
      ...(x.reason ? { reason: x.reason } : {}),
    });
    if (live && e.include) {
      r.marks = match ? ['hand', 'also_rule'] : ['hand'];
      r.state = entryState(e);
      if (match) r.notes.push('keeps access if they stop matching');
      if (!inLL) r.notes.push('not in the group yet');
      r.acts = ['end', 'remove'];
    } else if (live) {
      r.marks = ['kept_out'];
      r.state = entryState(e);
      if (inLL) r.notes.push('still in until the next sync');
      r.acts = ['letin'];
    } else if (match) {
      r.marks = ['rule'];
      if (!inLL) r.notes.push('joins at the next sync');
      r.acts = ['keepout'];
    } else if (acct && acct.protected && inLL) {
      r.marks = ['protected'];
      r.notes.push('the rules leave it as it is');
    } else if (inLL) {
      r.marks = ['unexplained'];
      r.notes.push('leaves at the next sync');
    } else {
      r.marks = ['not_in'];
    }
    if (live && e.until) r.marks.push('ending');
    if (e && e.expired) {
      const ended = (e.include ? 'added-by-hand' : 'kept-out') + ' entry ended' + (e.until ? ' ' + day(e.until) : '');
      r.notes.unshift(ended);
    }
    return r;
  });
}

function manualRows(g: DirGroup, dir: DirLike): GroupRow[] {
  const expiry = new Map(Object.entries(g.expiry || {}).map(([u, t]) => [lc(u), t]));
  return (g.members || []).map((user) => {
    const until = expiry.get(lc(user));
    const r: GroupRow = { user, marks: until ? ['member', 'ending'] : ['member'], notes: [], acts: [] };
    if (until) r.state = { until };
    if (!memberLocked(g, user, dir)) r.acts = g.name === 'lldap_admin' ? ['remove'] : ['end', 'remove'];
    return r;
  });
}
