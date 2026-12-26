/**
 * Settings → Template sources, the pure model: a row's Last sync, the
 * last sync's summary and missing line, the header status and the add
 * form's hints, in the mockup's words (gen/ssh_sources.py). A sync
 * result's error is the Hub's fixed text, shown as given. NAME_RE and
 * URL_RE are hints before sending; the Hub stays the judge.
 */
import type { SourceSyncStatus, SourceView } from '@portcullis/api';

/** A sync's trigger in words; an unknown trigger shows itself. */
export const TRIGGER_WORDS: Record<string, string> = {
  startup: 'start-up',
  signal: 'upgrade',
  api: 'Sync all',
};

/** The Hub's source name rule (templates.IDRe, internal/templates/validate.go: at most 64). */
export const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const NAME_HINT = 'Use lowercase letters, digits, - and _.';
/** The Hub's sourceURLRe (internal/hub/sources.go). */
export const URL_RE = /^(https?:\/\/[^\s]+|ssh:\/\/[^\s]+|[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+)$/;
export const URL_HINT = 'An https://, http://, ssh:// or user@host:path URL.';

export type Last = SourceSyncStatus | null | undefined;

export interface RowSync {
  variant: 'success' | 'warn' | 'secondary';
  word: string;
  /** A failure's text: the Hub's error, else "failed". */
  detail?: string;
}

const triggerWords = (t: string): string => (Object.prototype.hasOwnProperty.call(TRIGGER_WORDS, t) ? TRIGGER_WORDS[t]! : t);

const commit = (c: string | undefined): string => (c || '').slice(0, 12);

/** Go's zero time (finished_at while a sync runs) counts as no time. */
const isZeroTime = (iso: string | undefined): boolean => !iso || iso.startsWith('0001-01-01');

/** When the sync ended, or (running, or no end written) when it started. */
function syncTime(last: SourceSyncStatus): string {
  return !last.running && !isZeroTime(last.finished_at) ? last.finished_at : last.started_at;
}

type SyncState = 'running' | 'ok' | 'incomplete';
const stateOf = (last: SourceSyncStatus): SyncState => (last.running ? 'running' : last.ok ? 'ok' : 'incomplete');
const STATE_WORDS: Record<SyncState, string> = {
  running: 'running…',
  ok: 'ok',
  incomplete: 'incomplete',
};

/**
 * A row's Last sync. No sync, or no result for this source (added after
 * the last sync): "—", never "failed" (Review Focus 4).
 */
export function rowSync(name: string, last: Last): RowSync {
  const r = last?.sources?.find((s) => s.name === name);
  if (!r) return { variant: 'secondary', word: '—' };
  if (r.ok && r.updated) return { variant: 'success', word: `updated to ${commit(r.after)}` };
  if (r.ok) return { variant: 'success', word: 'up to date' };
  return {
    variant: 'warn',
    word: 'kept the previous version',
    detail: r.error || 'failed',
  };
}

/**
 * The line under the list: "Last sync (<trigger>): <running… | ok |
 * incomplete> · <when> · <per source, joined '; '>." or "No sync since
 * the Hub started.".
 */
export function syncSummary(last: Last, short: (iso: string) => string): { state: 'none' | SyncState; text: string } {
  const p = syncSummaryParts(last, short);
  return { state: p.state, text: p.prefix + p.word + p.rest };
}

/** syncSummary's text in parts (prefix + word + rest), so the state word can be drawn as a badge; no sync: all in prefix, word ''. */
export interface SyncSummaryParts {
  state: 'none' | SyncState;
  prefix: string;
  word: string;
  rest: string;
}

export function syncSummaryParts(last: Last, short: (iso: string) => string): SyncSummaryParts {
  if (!last) return { state: 'none', prefix: 'No sync since the Hub started.', word: '', rest: '' };
  const state = stateOf(last);
  const parts = (last.sources || []).map((r) =>
    !r.ok ? `${r.name} kept the previous version` : r.updated ? `${r.name} updated to ${commit(r.after)}` : `${r.name} up to date`
  );
  const when = ` · ${short(syncTime(last))}`;
  return {
    state,
    prefix: `Last sync (${triggerWords(last.trigger)}): `,
    word: STATE_WORDS[state],
    rest: parts.length ? `${when} · ${parts.join('; ')}.` : `${when}.`,
  };
}

/** "Enabled apps without a valid template (denied until fixed): <ids>.", or '' when none. */
export function missingText(last: Last): string {
  const ids = last?.missing_templates || [];
  return ids.length ? `Enabled apps without a valid template (denied until fixed): ${ids.join(', ')}.` : '';
}

/** "2 template sources": the header status's count, alone while the last sync can't be read. */
export function sourcesCount(list: readonly SourceView[]): string {
  const n = list.length;
  return `${n} template source${n === 1 ? '' : 's'}`;
}

/** The header status: "2 template sources · last sync 22 Dec, 06:00: ok". */
export function sourcesStatus(list: readonly SourceView[], last: Last, short: (iso: string) => string): string {
  const count = sourcesCount(list);
  if (!last) return `${count} · no sync since the Hub started`;
  return `${count} · last sync ${short(syncTime(last))}: ${STATE_WORDS[stateOf(last)]}`;
}
