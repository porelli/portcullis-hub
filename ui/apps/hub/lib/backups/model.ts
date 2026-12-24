/**
 * The Backups tab's pure helpers: archive names, the new instance id's
 * rule and binary sizes (the Plan 4/5 checkpoint's correction: GiB/MiB,
 * as the rest of the UI). The Backups page's (Plan 4) follow: reasons in
 * words, the filters, totals, the header status and the old web/backups.js
 * helpers.
 */
import type { BackupEntry, BackupScheduleView, CoreBackupStatus, InCore } from '@portcullis/api';
import type { BadgeProps } from '@portcullis/ui';
import { agoWords } from '../time/hub-time';

/** The old INSTANCE_ID_RE (an instance id, contract §11). */
export const INSTANCE_ID_RE = /^[a-z][a-z0-9-]{0,30}$/;

/** The new instance id's problem before anything is sent ('' when it's fine). */
export function instanceIdProblem(id: string): string {
  return INSTANCE_ID_RE.test(id) ? '' : 'the instance id must match ' + INSTANCE_ID_RE.source;
}

/**
 * An archive "<instance-id>/<file>" as DELETE /api/backups/{id}/{name}'s
 * path segments. The client encodes each one (encodeURIComponent), as the
 * old archive.split('/').map(encodeURIComponent) did.
 */
export function backupSegments(archive: string): { id: string; name: string } {
  const i = archive.indexOf('/');
  return i < 0 ? { id: archive, name: '' } : { id: archive.slice(0, i), name: archive.slice(i + 1) };
}

/** The archive's file name, without its instance directory (the phone card's). */
export function archiveFile(archive: string): string {
  return backupSegments(archive).name || archive;
}

/** Bytes in binary units: "512 B", "1.5 KiB", "2.2 GiB" ('' for no size). */
export function binarySize(n: number | undefined): string {
  if (typeof n !== 'number' || !(n >= 0)) return '';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return (i ? n.toFixed(1) : String(n)) + ' ' + units[i];
}

/** The old web/backups.js fmtSize: the same helper. */
export const fmtSize = binarySize;

/** The old fmtDur: "45 s", "5 min", "2.0 h" ('' for none). */
export function fmtDur(s: number | null | undefined): string {
  if (typeof s !== 'number' || !(s >= 0)) return '';
  if (s < 90) return Math.round(s) + ' s';
  if (s < 5400) return Math.round(s / 60) + ' min';
  return (s / 3600).toFixed(1) + ' h';
}

/** The archive reasons, in the old chips' order (the API's keys). */
export const REASONS = ['manual', 'scheduled', 'update', 'db_upgrade', 'delete', 'restore', 'move', 'core'] as const;

/** The reasons in words; the chips still filter on the keys. */
export const REASON_WORDS: Record<string, string> = {
  manual: 'manual',
  scheduled: 'scheduled',
  update: 'before update',
  db_upgrade: 'before DB upgrade',
  delete: 'before delete',
  restore: 'before restore',
  move: 'move',
  core: 'core',
};

/** A reason in words; a key the UI doesn't know reads as itself. */
export function reasonWord(reason: string): string {
  return REASON_WORDS[reason] ?? reason;
}

type BadgeVariant = NonNullable<BadgeProps['variant']>;

/** The "In core backup" badge: its word (never colour alone) and variant. */
export const IN_CORE: Record<InCore, { word: string; variant: BadgeVariant }> = {
  offsite: { word: 'offsite', variant: 'success' },
  local: { word: 'local', variant: 'info' },
  not_yet: { word: 'not yet', variant: 'warn' },
  unknown: { word: 'unknown', variant: 'secondary' },
};

/** Archives shown before "Show all". */
export const PAGE_SIZE = 8;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** The old schedText: "daily at 03:00", "weekly on Sunday at 04:00", "off". */
export function schedText(s: BackupScheduleView['schedule']): string {
  const hr = String(s.hour).padStart(2, '0') + ':00';
  if (s.mode === 'daily') return 'daily at ' + hr;
  if (s.mode === 'weekly') return 'weekly on ' + (DAYS[s.weekday] || '?') + ' at ' + hr;
  return 'off';
}

/** The archive filters: one instance ('' = every one), reason keys, deleted instances only. */
export type Filters = { instance: string; reasons: Set<string>; deleted: boolean };

/** The old filter rule. */
export function filtered(list: BackupEntry[], f: Filters): BackupEntry[] {
  return list.filter(
    (b) =>
      (!f.instance || b.instance === f.instance) &&
      (!f.reasons.size || f.reasons.has(b.reason)) &&
      (!f.deleted || !b.instance_exists)
  );
}

export interface Totals {
  archives: number;
  bytes: number;
  instances: number;
}

/** The rows' count, their bytes (no negative size) and their instances. */
export function totals(rows: BackupEntry[]): Totals {
  return {
    archives: rows.length,
    bytes: rows.reduce((a, b) => a + (b.size > 0 ? b.size : 0), 0),
    instances: new Set(rows.map((b) => b.instance)).size,
  };
}

function count(n: number, one: string): string {
  return n + ' ' + (n === 1 ? one : one + 's');
}

/** "14 archives · 38.2 GiB · 6 instances". */
export function totalLine(t: Totals): string {
  return count(t.archives, 'archive') + ' · ' + fmtSize(t.bytes) + ' · ' + count(t.instances, 'instance');
}

/**
 * The page header's status line. Desktop: "14 archives · 38.2 GiB ·
 * 6 instances · core: local 9 hours ago, offsite 2 days ago"; phone (short)
 * drops the instances. core: undefined while it loads (no core words),
 * null when its read failed; a failed read, a records error or no records
 * source read "core: can't be read".
 */
export function headerStatus(t: Totals, core: CoreBackupStatus | null | undefined, now: number, short: boolean): string {
  const parts = [count(t.archives, 'archive'), fmtSize(t.bytes)];
  if (!short) parts.push(count(t.instances, 'instance'));
  if (core !== undefined) parts.push('core: ' + coreWords(core, now));
  return parts.join(' · ');
}

function coreWords(core: CoreBackupStatus | null, now: number): string {
  if (!core || core.error || core.source === 'none') return "can't be read";
  const runs: string[] = [];
  if (core.local) runs.push('local ' + agoWords(core.local.last_success, now));
  if (core.offsite) runs.push('offsite ' + agoWords(core.offsite.last_success, now));
  return runs.length ? runs.join(', ') : 'no backup recorded';
}

/**
 * The instance filter's options: the archives' ids sorted, "(deleted)" on
 * an id none of whose archives has a live instance. An unknown current id
 * (?instance=foo with no archives) is listed first, unmarked (notes §2.3).
 */
export function instanceOptions(list: BackupEntry[], current: string): { value: string; label: string }[] {
  const ids = new Map<string, boolean>();
  for (const b of list) ids.set(b.instance, ids.get(b.instance) || b.instance_exists);
  const out = [...ids.keys()].sort().map((id) => ({ value: id, label: ids.get(id) ? id : id + ' (deleted)' }));
  if (current && !ids.has(current)) out.unshift({ value: current, label: current });
  return out;
}

/** "Reason: before restore · Deleted instances only" ('' with no filter). */
export function filterSummary(f: Filters): string {
  const parts: string[] = [];
  if (f.instance) parts.push('Instance: ' + f.instance);
  const reasons = [...f.reasons].sort((a, b) => reasonOrder(a) - reasonOrder(b) || a.localeCompare(b));
  if (reasons.length) parts.push('Reason: ' + reasons.map(reasonWord).join(', '));
  if (f.deleted) parts.push('Deleted instances only');
  return parts.join(' · ');
}

function reasonOrder(r: string): number {
  const i = (REASONS as readonly string[]).indexOf(r);
  return i < 0 ? REASONS.length : i;
}

/** The instance's newest archive's size, or undefined when it has none. */
export function lastSize(list: BackupEntry[], id: string): number | undefined {
  let newest: BackupEntry | undefined;
  for (const b of list) {
    if (b.instance !== id) continue;
    if (!newest || Date.parse(b.created_at) > Date.parse(newest.created_at)) newest = b;
  }
  return newest?.size;
}

const GiB = 1024 ** 3;

/** How long a backup of this many bytes takes, in words. */
export function expectWords(bytes: number): string {
  if (bytes < GiB) return 'expect under a minute';
  if (bytes < 10 * GiB) return 'expect a minute or two';
  return 'expect several minutes';
}

/** "1.4 of 2.2 GiB": done in the total's unit. */
function sizeOf(done: number, total: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  let t = total;
  while (t >= 1024 && i < units.length - 1) {
    t /= 1024;
    i++;
  }
  const d = done / 1024 ** i;
  return (i ? d.toFixed(1) + ' of ' + t.toFixed(1) : done + ' of ' + total) + ' ' + units[i];
}

export interface VolumeLine {
  text: string;
  done: boolean;
  /** 0–100 while the total is known and not reached; undefined otherwise. */
  percent?: number;
}

/**
 * One volume of a backup or restore step (OpStep.volumes) in words:
 * "1.4 of 2.2 GiB" with its bar, "done · 180 MiB" once done is the total
 * (a restore marks a volume complete so), "48.0 MiB copied" when the total
 * is unknown (0). A backup counts the tar stream against the volume's
 * allocated size, so done can pass the total: the figures and the bar are
 * clamped to it (never past 100 %, never "2.3 of 2.2 GiB").
 */
export function volumeLine(v: { done_bytes: number; total_bytes: number }): VolumeLine {
  const done = Math.max(0, v.done_bytes || 0);
  const total = Math.max(0, v.total_bytes || 0);
  if (!total) return { text: fmtSize(done) + ' copied', done: false };
  if (done === total) return { text: 'done · ' + fmtSize(total), done: true };
  const shown = Math.min(done, total);
  return { text: sizeOf(shown, total), done: false, percent: Math.round((shown / total) * 100) };
}
