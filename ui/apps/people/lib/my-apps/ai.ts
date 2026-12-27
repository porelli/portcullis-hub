/**
 * The "Connect your AI" card's models (web/myai.js, rule for rule): the
 * URLs it may show (https only), the Claude Code server names, what "all
 * my apps" covers, and an activity line's decision in words.
 *
 * Decisions (coordinator ruling, 2026-12-22): the UI reads the Hub's
 * decision_kind and deny_code (contract §15.8). Only when decision_kind
 * is absent (a Hub or fixture older than 9f Task 1) is decision split at
 * its first ':', with the Hub's own rules (decisionKindOf); anything else
 * is 'other', which draws the raw decision as text with no mark or link.
 */
import type { AccessLine, MyApp, MyAICompanion } from '@portcullis/api';

/** u when it is an https URL with no space, quote or angle bracket; else ''. */
export function httpsURL(u: string | null | undefined): string {
  return /^https:\/\/[^\s"'<>]+$/i.test(u || '') ? (u as string) : '';
}

/** The main domain behind the aggregate URL (https://mcp.<domain>/mcp → <domain>); '' when unreadable. */
export function domainOf(agg: string): string {
  try {
    const h = new URL(agg).hostname;
    return h.indexOf('mcp.') === 0 ? h.slice(4) : h;
  } catch {
    return '';
  }
}

/** A Claude Code server name: the label lowercased, reduced to [a-z0-9-]. */
export function serverName(label: string): string {
  const s = String(label || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'portcullis-app';
}

/** The aggregate's own server name (no app row ever gets it). */
export const AGGREGATE_SERVER = 'portcullis-apps';

/** An app with AI companions. */
export type AIApp = MyApp & { ai: { companions: MyAICompanion[] } };

/** The apps with at least one AI companion, in the answer's order. */
export function aiApps(apps: MyApp[] | null | undefined): AIApp[] {
  return (apps || []).filter((a): a is AIApp => !!a.ai && (a.ai.companions || []).length > 0);
}

/** A companion row's key: <instance> NUL <companion>. */
export function companionKey(appID: string, companion: string): string {
  return appID + '\u0000' + companion;
}

/**
 * A Claude Code server name per companion row, unique in the card and never
 * portcullis-apps: serverName(label), with -<instance id> when two rows (or
 * the aggregate) would share it, then -<companion> if still needed.
 */
export function serverNames(apps: AIApp[]): Map<string, string> {
  const rows: { key: string; base: string; id: string; comp: string }[] = [];
  for (const a of apps)
    for (const c of a.ai.companions)
      rows.push({ key: companionKey(a.id, c.name), base: serverName(c.label), id: a.id, comp: c.name });
  const count = new Map<string, number>([[AGGREGATE_SERVER, 1]]);
  for (const r of rows) count.set(r.base, (count.get(r.base) || 0) + 1);
  const out = new Map<string, string>();
  const used = new Set<string>([AGGREGATE_SERVER]);
  for (const r of rows) {
    let n = r.base;
    if ((count.get(n) || 0) > 1) n = serverName(n + '-' + r.id);
    if (used.has(n)) n = serverName(n + '-' + r.comp);
    used.add(n);
    out.set(r.key, n);
  }
  return out;
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

/**
 * What "all my apps" covers: the apps with an aggregate: true companion (by
 * name), and the labels of every other companion (connected separately).
 */
export function coverage(apps: AIApp[]): { covered: string[]; separate: string[] } {
  const covered: string[] = [];
  const separate: string[] = [];
  for (const a of apps) {
    for (const c of a.ai.companions) {
      if (c.aggregate === true) {
        const n = a.name || a.id;
        if (!covered.includes(n)) covered.push(n);
      } else if (!separate.includes(c.label)) separate.push(c.label);
    }
  }
  return { covered, separate };
}

/** A companion's access in words. */
export const MODES: Readonly<Record<string, string>> = { read_write: 'read and write', read_only: 'read only' };

/** cut_off is the UI's own: a deny:write_timeout with after 'allow' (§15.8), never a decision_kind. */
export type DecisionKind = 'allow' | 'confirm' | 'deny' | 'rate_limited' | 'other' | 'cut_off';

/** A deny:write_timeout after its request's allow: the answer was cut off, not refused. */
export const CUT_OFF_WORDS = 'answer cut off: the client stopped reading';

export interface Decision {
  kind: DecisionKind;
  words: string;
  /** A confirm line's confirmation id, only when it matches Plan 8's id pattern. */
  confirmation?: string;
}

/** Plan 8's confirmation id pattern. */
export const CONFIRMATION_ID = /^[A-Za-z2-7-]{1,64}$/;
const DENY_CODE = /^[a-z_]{1,32}$/;
const KINDS: readonly string[] = ['allow', 'confirm', 'deny', 'rate_limited', 'other'];

/** Go's decisionKindOf (the fallback only): a gate decision's kind and deny code. */
export function kindOfDecision(decision: string): { kind: DecisionKind; denyCode: string } {
  if (decision === 'allow' || decision === 'rate_limited') return { kind: decision, denyCode: '' };
  const i = decision.indexOf(':');
  if (i > 0) {
    const head = decision.slice(0, i);
    const rest = decision.slice(i + 1);
    if (head === 'confirm' && rest !== '') return { kind: 'confirm', denyCode: '' };
    if (head === 'deny' && DENY_CODE.test(rest)) return { kind: 'deny', denyCode: rest };
  }
  return { kind: 'other', denyCode: '' };
}

/** An activity line's decision in words, from decision_kind / deny_code (the split only without them). */
export function decisionOf(line: Pick<AccessLine, 'decision' | 'confirmation_id'> & Partial<AccessLine>): Decision {
  const raw = String(line.decision ?? '');
  if (raw === 'deny:write_timeout' && line.after === 'allow') return { kind: 'cut_off', words: CUT_OFF_WORDS };
  let kind: DecisionKind;
  let denyCode: string;
  if (line.decision_kind === undefined || line.decision_kind === null) {
    ({ kind, denyCode } = kindOfDecision(raw));
  } else {
    const k = String(line.decision_kind);
    kind = KINDS.includes(k) ? (k as DecisionKind) : 'other';
    denyCode = String(line.deny_code ?? '');
  }
  switch (kind) {
    case 'allow':
      return { kind, words: 'allowed' };
    case 'rate_limited':
      return { kind, words: 'rate limited' };
    case 'confirm': {
      const id = String(line.confirmation_id ?? '');
      return CONFIRMATION_ID.test(id)
        ? { kind, words: 'waiting for your confirmation', confirmation: id }
        : { kind, words: 'waiting for your confirmation' };
    }
    case 'deny':
      return { kind, words: DENY_CODE.test(denyCode) ? 'refused: ' + denyCode.replace(/_/g, ' ') : 'refused' };
  }
  return { kind: 'other', words: raw };
}

/** An activity line's name: <instance>__<tool>, the tool, or the method. */
export function lineName(l: Pick<AccessLine, 'tool' | 'instance' | 'method'>): string {
  if (!l.tool) return l.method || '';
  return l.instance ? l.instance + '__' + l.tool : l.tool;
}

/** How many activity lines show before "All". */
export const RECENT = 3;
