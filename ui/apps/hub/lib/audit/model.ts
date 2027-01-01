/**
 * The Audit page's pure model (web/directory.js renderAudit, loadAudit,
 * auditEntryRow, auditAccessRow and aiDecision ported; contract §15.11):
 * the three filters, the heading, results and access-log decisions in
 * words, an AI request's "what", the columns and the empty words.
 */
import type { AccessLine, AuditAccess, AuditPage } from '@portcullis/api';
import { CUT_OFF_WORDS, cutOff } from '../ai/model';

/** GET /api/audit's filter: all stands for the old '' (every change). */
export type AuditFilter = 'all' | 'ai' | 'access';

export const FILTERS: readonly (readonly [AuditFilter, string])[] = [
  ['all', 'All changes'],
  ['ai', 'Changes made via AI'],
  ['access', 'Via AI, with the AI requests (access log)'],
];

/**
 * The old heading texts. While one page (or none) is loaded they say
 * "100", as the old page did; once Older has added pages, the count of
 * what is loaded (an access page can hold fewer than 100 lines: the Hub
 * trims it to keep the time order, so the counts come from the items).
 * With the access filter and unequal counts, both are said.
 */
export function heading(filter: AuditFilter, pages: readonly AuditPage[]): string {
  let changes = 100;
  let requests = 100;
  if (pages.length > 1) {
    changes = 0;
    requests = 0;
    for (const p of pages) {
      for (const it of p.items || []) {
        if (it.source === 'access') requests++;
        else changes++;
      }
    }
  }
  if (filter === 'access') {
    const n = changes === requests ? `${changes} of each` : `${changes} changes and ${requests} AI requests`;
    return `Audit log via AI and AI requests (last ${n})`;
  }
  if (filter === 'ai') return `Audit log: changes made via AI (last ${changes})`;
  return `Audit log (last ${changes} changes)`;
}

export type WordVariant = 'success' | 'warn' | 'danger' | 'info' | 'secondary';
export interface Word {
  word: string;
  variant: WordVariant;
}

/** An audit entry's result (ok, refused or error) as a badge. */
export const RESULT: Readonly<Record<'ok' | 'refused' | 'error', Word>> = {
  ok: { word: 'ok', variant: 'success' },
  refused: { word: 'refused', variant: 'warn' },
  error: { word: 'error', variant: 'danger' },
};

/** A result in words; an unknown one shows its own text, neutral. */
export function resultWords(result: string): Word {
  return Object.prototype.hasOwnProperty.call(RESULT, result)
    ? RESULT[result as keyof typeof RESULT]
    : { word: String(result || ''), variant: 'secondary' };
}

/** An access-log decision (contract §15.8), the old aiDecision: the badge carries the word, no glyphs; after: the line's after. */
export function decisionWords(d: string, after?: string): Word {
  d = String(d || '');
  if (cutOff(d, after)) return { word: CUT_OFF_WORDS, variant: 'warn' };
  if (d === 'allow') return { word: 'allowed', variant: 'success' };
  if (d === 'rate_limited') return { word: 'rate limited', variant: 'warn' };
  if (d.startsWith('confirm:')) return { word: 'waiting for confirmation', variant: 'info' };
  if (d.startsWith('deny:')) return { word: 'denied: ' + d.slice(5), variant: 'danger' };
  return { word: d, variant: 'secondary' };
}

/** What an AI request did: the aggregate's <instance>__<tool>, the tool, or the method. */
export function accessWhat(l: Pick<AccessLine, 'instance' | 'tool' | 'method'>): string {
  return l.tool ? (l.instance ? l.instance + '__' + l.tool : l.tool) : l.method;
}

const PLAIN_COLUMNS = ['Time', 'Who', 'Action', 'Target', 'Result'] as const;
const ACCESS_COLUMNS = ['Time', 'Who (client)', 'Action or AI request', 'Target or resource', 'Result or decision'] as const;

/** The table's columns: the access set only with the access filter and a readable access log. */
export function columns(filter: AuditFilter, accessState?: AuditAccess['state']): readonly string[] {
  return filter === 'access' && accessState !== 'unavailable' ? ACCESS_COLUMNS : PLAIN_COLUMNS;
}

export interface EmptyWords {
  title: string;
  body?: string;
}

/**
 * An empty page's words: every change, or (ai and access) what was made
 * via AI. more (the last page has a next): with ai and access the Hub's
 * scan of the newest part of the log found nothing via AI, but Older
 * reads further back (ruling R19's copy).
 */
export function emptyWords(filter: AuditFilter, more = false): EmptyWords {
  if (filter === 'all') return { title: 'No changes yet.' };
  if (more) return { title: 'Nothing via AI in the newest part of the log.', body: 'Older looks further back.' };
  return {
    title: 'Nothing made via AI yet',
    body: 'Changes made through the Portcullis MCP show here, with the AI client\u2019s name.',
  };
}
