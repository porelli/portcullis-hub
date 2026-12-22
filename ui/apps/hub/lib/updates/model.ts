import type {
  UpdatesList,
  UpdateView,
  UpdateChange,
  UpdateWindow,
} from '@portcullis/api';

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

  // Wait when batch is running and status is available
  if (batchRunning && u.status === 'available') {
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
 */
export function batchCandidates(l: UpdatesList, kind: 'minor' | 'major'): UpdateView[] {
  const kindRank: Record<string, number> = { patch: 0, minor: 1, major: 2 };
  const maxRank = kindRank[kind] ?? 999;

  return (l.instances || []).filter((u) => {
    // Must be available
    if (u.status !== 'available') return false;

    // Cannot be updating
    if (u.updating) return false;

    // Check kind rank
    const uRank = u.kind ? kindRank[u.kind] ?? 999 : 999;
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
    const steps = l.batch.steps || [];
    const done = steps.filter((s) => s.state === 'done').length;
    const total = steps.length;
    const parts = [`Update all is running · ${done} of ${total} apps done`];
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

function formatLastSync(lastSync: string | undefined, now: Date, short: boolean): string {
  if (!lastSync) return '';
  const d = new Date(lastSync);
  if (isNaN(d.getTime())) return '';

  // Browser-local time
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const time = `${hours}:${minutes}`;

  // Check if it's today
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();

  if (short) {
    if (isToday) {
      return `checked ${time}`;
    } else {
      // Not today - include date like desktop
      const month = d.toLocaleDateString('en-US', { month: 'short' });
      const day = d.getDate();
      return `checked ${month} ${day} ${time}`;
    }
  }

  if (isToday) {
    return `templates checked today ${time}`;
  } else {
    // Not today - show date
    const month = d.toLocaleDateString('en-US', { month: 'short' });
    const day = d.getDate();
    return `templates checked ${month} ${day} ${time}`;
  }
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
