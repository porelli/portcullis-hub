import type { UpdatesList } from '@portcullis/api';
import type { NavBadge } from '@portcullis/ui';
import { isPending, plural } from './format';

/**
 * badgeCounts: pending updates by kind — major, and minor (patch and
 * minor, a held mail provider's too). Paused (failed) ones count: they
 * still wait. db is the database major upgrades waiting (shown in the
 * major badge); a "kept" one is already counted as its app's update.
 */
export function badgeCounts(l: UpdatesList | undefined): { minor: number; major: number; db: number } {
  const c = { minor: 0, major: 0, db: 0 };
  for (const u of (l && l.instances) || []) {
    if (isPending(u)) c[u.kind === 'major' ? 'major' : 'minor']++;
  }
  for (const d of (l && l.databases) || []) if (d.state !== 'kept') c.db++;
  return c;
}

export function updatesNavBadges(c: { minor: number; major: number; db: number }): NavBadge[] {
  const minorLabel = c.minor ? plural(c.minor, 'patch or minor update') + ' pending' : '';
  const majorParts = [
    c.major ? plural(c.major, 'major update') : '',
    c.db ? plural(c.db, 'database upgrade') : '',
  ].filter(Boolean);
  const majorLabel = majorParts.length ? majorParts.join(', ') + ' pending' : '';

  // `data-upd-badge` is the old Updates tab's hook (kept, the parity list).
  return [
    { key: 'minor', tone: 'neutral', count: c.minor, label: minorLabel, hook: 'upd-badge' },
    { key: 'major', tone: 'danger', count: c.major + c.db, label: majorLabel, hook: 'upd-badge' },
  ];
}
