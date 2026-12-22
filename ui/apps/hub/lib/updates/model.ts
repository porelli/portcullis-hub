import type {
  UpdatesList,
  UpdateView,
  UpdateChange,
  UpdateWindow,
} from '@portcullis/api';
import { batchSummary } from './batch';

/**
 * tagOf: an image ref without its digest (the part after @).
 */
export function tagOf(ref: string | undefined): string {
  const str = ref || '';
  return str.split('@')[0] || '';
}

/**
 * shortTag: the part after the last : of tagOf, or — when there is no colon.
 */
export function shortTag(ref: string | undefined): string {
  const tag = tagOf(ref);
  if (!tag) return '—';
  const parts = tag.split(':');
  return parts.length > 1 ? parts[parts.length - 1] || '—' : '—';
}

/**
 * changeText: formats a change as "service from → to" using shortTag for the versions.
 */
export function changeText(c: UpdateChange): string {
  return `${c.service} ${shortTag(c.from)} → ${shortTag(c.to)}`;
}

/**
 * isUpToDate: the old isCurrent from web/updates.js.
 * Line 369: !u.updating && (u.status === 'current' || (u.status === 'mail' && !u.mail_held))
 */
export function isUpToDate(u: UpdateView): boolean {
  return !u.updating && (u.status === 'current' || (u.status === 'mail' && !u.mail_held));
}

/**
 * MODES, MODE_SHORT, modeLabel: copied verbatim from web/updates.js.
 */
export const MODES: Array<[string, string]> = [
  ['auto_minor', 'Automatic: patch and minor updates (the default)'],
  ['auto_all', 'Automatic: majors too'],
  ['manual', 'Manual: only when I click Update'],
];

export const MODE_SHORT: Record<string, string> = {
  auto_minor: 'automatic: patch + minor',
  auto_all: 'automatic: every update',
  manual: 'manual',
};

export function modeLabel(m: string): string {
  const mode = MODES.find((x) => x[0] === m);
  const label = mode ? mode[1] : m;
  return label + " — change it on the app's page";
}

/**
 * kindVariant: maps update kind to badge variant.
 */
export function kindVariant(kind: 'patch' | 'minor' | 'major'): 'secondary' | 'info' | 'danger' {
  if (kind === 'patch') return 'secondary';
  if (kind === 'minor') return 'info';
  return 'danger';
}

type StatusResult = {
  text: string;
  note?: string;
  tone: 'muted' | 'warn' | 'danger' | 'accent';
};

/**
 * statusText: computes the status text and optional note for an UpdateView.
 * securityDays is from UpdatesList.security_days.
 */
export function statusText(u: UpdateView, w: UpdateWindow, securityDays: number): StatusResult {
  // Failed status
  if (u.status === 'failed') {
    return {
      text: 'Paused: the last update failed',
      tone: 'danger',
    };
  }

  // Database status
  if (u.status === 'database') {
    return {
      text: 'Database upgrade first',
      tone: 'warn',
    };
  }

  // Mail provider held
  if (u.status === 'mail' && u.mail_held) {
    return {
      text: 'Update available',
      note: 'confirmed on its Mail tab, with a fresh sign-in',
      tone: 'accent',
    };
  }

  // Available status
  if (u.status === 'available') {
    // Check for security overdue first (highest priority)
    if (u.security && u.security.overdue && u.security.since) {
      const daysHeld = Math.floor(
        (Date.now() - new Date(u.security.since).getTime()) / (1000 * 60 * 60 * 24)
      );
      return {
        text: 'Update available',
        note: `held ${daysHeld} days, past the ${securityDays}-day security delay`,
        tone: 'danger',
      };
    }

    // Check if held major
    if (u.kind === 'major' && !u.automatic) {
      return {
        text: 'Held: major update',
        note: 'waits for you: its mode applies patch + minor only',
        tone: 'warn',
      };
    }

    // Automatic mode with window
    if (u.automatic) {
      return {
        text: 'Update available',
        note: `applied in the next window ${w.start}–${w.end}`,
        tone: 'muted',
      };
    }

    // Manual or other available states
    return {
      text: 'Update available',
      tone: 'muted',
    };
  }

  // Current or other statuses
  return {
    text: 'Up to date',
    tone: 'muted',
  };
}

type RowAction = {
  kind: 'progress' | 'update' | 'review' | 'database' | 'mail' | 'wait' | 'none';
};

/**
 * rowAction: determines what action button to show for an update row.
 */
export function rowAction(u: UpdateView, batchRunning: boolean): RowAction {
  // Progress when updating
  if (u.updating) {
    return { kind: 'progress' };
  }

  // Wait when a batch is running and an update is available (the held mail
  // provider's too: batch.html's "Other apps")
  if (batchRunning && (u.status === 'available' || (u.status === 'mail' && u.mail_held))) {
    return { kind: 'wait' };
  }

  // Mail for held mail provider
  if (u.status === 'mail' && u.mail_held) {
    return { kind: 'mail' };
  }

  // Review for failed
  if (u.status === 'failed') {
    return { kind: 'review' };
  }

  // Database for database status
  if (u.status === 'database') {
    return { kind: 'database' };
  }

  // Update for available
  if (u.status === 'available') {
    return { kind: 'update' };
  }

  // None for current or other states
  return { kind: 'none' };
}

/**
 * batchCandidates: filters instances that can be included in a batch.
 * Server's rule: status is 'available', not failed or updating, and kind rank <= requested kind.
 * Ranks as templates.Change.Rank: patch 1, minor 2, major 3, anything else
 * (no kind: the template left the catalog) 0.
 */
export function batchCandidates(l: UpdatesList, kind: 'minor' | 'major'): UpdateView[] {
  const kindRank: Record<string, number> = { patch: 1, minor: 2, major: 3 };
  const maxRank = kindRank[kind]!;

  return (l.instances || []).filter((u) => {
    // Must be available
    if (u.status !== 'available') return false;

    // Cannot be updating
    if (u.updating) return false;

    // Check kind rank
    const uRank = (u.kind && kindRank[u.kind]) || 0;
    return uRank <= maxRank;
  });
}

/**
 * plural: returns "N word" or "N words" depending on count.
 */
export function plural(n: number, one: string): string {
  return n + ' ' + one + (n === 1 ? '' : 's');
}

/**
 * headerStatus: computes the page header status line.
 */
export function headerStatus(l: UpdatesList, now: Date, short: boolean): string {
  // Check if batch is running
  if (l.batch && l.batch.running) {
    const summary = batchSummary(l.batch, now);
    const steps = l.batch.steps || [];
    const done = steps.filter((s) => s.state === 'done').length;
    const total = steps.length;
    const parts = [`${summary.title} is running · ${done} of ${total} apps done`];
    const syncPart = formatLastSync(l.last_sync?.finished_at, now, short);
    if (syncPart) parts.push(syncPart);
    return parts.join(' · ');
  }

  // Count pending updates
  const pending = (l.instances || []).filter(
    (u) =>
      u.status === 'available' ||
      u.status === 'database' ||
      u.status === 'failed' ||
      (u.status === 'mail' && u.mail_held)
  );
  const majors = pending.filter((u) => u.kind === 'major').length;

  // Count database upgrades
  const dbCount = (l.databases || []).filter((d) => d.state !== 'kept').length;

  const parts = [];

  if (short) {
    // Phone format
    if (pending.length > 0) {
      parts.push(`${pending.length} apps wait${majors > 0 ? ` (${majors} major)` : ''}`);
    }
    if (dbCount > 0) {
      parts.push(`${plural(dbCount, 'database upgrade')}`);
    }
    const syncPart = formatLastSync(l.last_sync?.finished_at, now, true);
    if (syncPart) parts.push(syncPart);
    if (l.window) {
      parts.push(`window ${l.window.start}–${l.window.end}`);
    }
  } else {
    // Desktop format
    if (pending.length > 0) {
      parts.push(`${plural(pending.length, 'app')} wait for an update${majors > 0 ? ` (${majors} major)` : ''}`);
    }
    if (dbCount > 0) {
      parts.push(`${plural(dbCount, 'database upgrade')}`);
    }
    const syncPart = formatLastSync(l.last_sync?.finished_at, now, false);
    if (syncPart) parts.push(syncPart);
    if (l.window) {
      parts.push(`maintenance window ${l.window.start}–${l.window.end} server time`);
    }
  }

  return parts.filter(Boolean).join(' · ');
}

/**
 * clockOf: an absolute timestamp on the browser's clock: its HH:MM, whether
 * it is today (the same local date as now), and its short date ("Dec 21").
 */
export function clockOf(iso: string | undefined, now: Date): { time: string; today: boolean; date: string } | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const date = `${d.toLocaleDateString('en-US', { month: 'short' })} ${d.getDate()}`;
  return { time, today, date };
}

function formatLastSync(lastSync: string | undefined, now: Date, short: boolean): string {
  const c = clockOf(lastSync, now);
  if (!c) return '';
  if (short) return c.today ? `checked ${c.time}` : `checked ${c.date} ${c.time}`;
  return c.today ? `templates checked today ${c.time}` : `templates checked ${c.date} ${c.time}`;
}

/** The database engines' names (ENGINES of web/dbupgrade.js); others as given. */
const ENGINES: Record<string, string> = {
  postgres: 'PostgreSQL',
  mariadb: 'MariaDB',
  mysql: 'MySQL',
  mongo: 'MongoDB',
  elasticsearch: 'Elasticsearch',
};

export function engineLabel(engine: string): string {
  return ENGINES[engine] ?? engine;
}

/**
 * A fleet note in parts: plain text, a monospace value (an HH:MM, a
 * service), or the "why" link that opens the failed op's record.
 */
export type NotePart = string | { mono: string } | { why: string };

/** "db PostgreSQL 16 → 18, …": u's database majors, the engine from l.databases. */
function databaseParts(u: UpdateView, l: UpdatesList): NotePart[] | undefined {
  const dbs = u.databases || [];
  if (!dbs.length) return undefined;
  const parts: NotePart[] = [];
  dbs.forEach((d, i) => {
    const view = (l.databases || []).find((x) => x.instance === u.instance && x.service === d.service);
    if (i) parts.push(', ');
    parts.push({ mono: d.service }, `${view ? ' ' + engineLabel(view.engine) : ''} ${d.from} → ${d.to}`);
  });
  return parts;
}

/** When a failed update was rolled back: "today " or "Dec 21 ", and its HH:MM. */
function rolledBack(u: UpdateView, now: Date): { day: string; time: string } | undefined {
  const c = clockOf(u.failed?.at, now);
  return c && { day: c.today ? 'today ' : `${c.date} `, time: c.time };
}

/**
 * statusNoteParts: the desktop status note of a failed row ("rolled back
 * today 03:12 · why") or a database row ("the app update waits for db
 * PostgreSQL 16 → 18"), from structured data; undefined otherwise (then
 * statusText's note applies).
 */
export function statusNoteParts(u: UpdateView, l: UpdatesList, now: Date): NotePart[] | undefined {
  if (u.status === 'failed') {
    const r = rolledBack(u, now);
    if (!r) return undefined;
    const parts: NotePart[] = [`rolled back ${r.day}`, { mono: r.time }];
    if (u.failed?.op_id) parts.push(' · ', { why: u.failed.op_id });
    return parts;
  }
  if (u.status === 'database') {
    const dbs = databaseParts(u, l);
    return dbs && ['the app update waits for ', ...dbs];
  }
  return undefined;
}

/**
 * cardMetaParts: the phone card's status line of a failed row ("Paused:
 * the last update failed and was rolled back (03:12)") or a database row
 * ("Database upgrade first: db PostgreSQL 16 → 18"); undefined otherwise.
 */
export function cardMetaParts(u: UpdateView, l: UpdatesList, now: Date): NotePart[] | undefined {
  if (u.status === 'failed') {
    const r = rolledBack(u, now);
    if (!r) return undefined;
    const day = r.day === 'today ' ? '' : r.day;
    return [`Paused: the last update failed and was rolled back (${day}`, { mono: r.time }, ')'];
  }
  if (u.status === 'database') {
    const dbs = databaseParts(u, l);
    return dbs && ['Database upgrade first: ', ...dbs];
  }
  return undefined;
}

/**
 * elapsed: formats elapsed time as "45s", "3m 05s" or "1h 02m".
 * Copied from web/updates.js since() function.
 */
export function elapsed(fromISO: string, now: Date): string {
  const t = Date.parse(fromISO);
  if (isNaN(t)) return '';
  const s = Math.max(0, Math.floor((now.getTime() - t) / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm ' + String(s % 60).padStart(2, '0') + 's';
  return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
}
