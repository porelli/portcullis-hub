import type { UpdatesList } from '@portcullis/api';

export type NavBadge = {
  key: string;
  count: number;
  tone: 'neutral' | 'danger';
  label: string;
};

/**
 * badgeCounts: pending updates by kind — major, and minor (patch and
 * minor, a held mail provider's too). Paused (failed) ones count: they
 * still wait. db is the database major upgrades waiting (shown in the
 * major badge); a "kept" one is already counted as its app's update.
 */
export function badgeCounts(l: UpdatesList | undefined): { minor: number; major: number; db: number } {
  const c = { minor: 0, major: 0, db: 0 };
  for (const u of (l && l.instances) || []) {
    const pending =
      u.status === 'available' ||
      u.status === 'database' ||
      u.status === 'failed' ||
      (u.status === 'mail' && u.mail_held);
    if (pending) c[u.kind === 'major' ? 'major' : 'minor']++;
  }
  for (const d of (l && l.databases) || []) if (d.state !== 'kept') c.db++;
  return c;
}

function plural(n: number, one: string): string {
  return n + ' ' + one + (n === 1 ? '' : 's');
}

export function updatesNavBadges(c: { minor: number; major: number; db: number }): NavBadge[] {
  const minorLabel = c.minor ? plural(c.minor, 'patch or minor update') + ' pending' : '';
  const majorParts = [
    c.major ? plural(c.major, 'major update') : '',
    c.db ? plural(c.db, 'database upgrade') : '',
  ].filter(Boolean);
  const majorLabel = majorParts.length ? majorParts.join(', ') + ' pending' : '';

  return [
    { key: 'minor', tone: 'neutral', count: c.minor, label: minorLabel },
    { key: 'major', tone: 'danger', count: c.major + c.db, label: majorLabel },
  ];
}
