import type { NavCounts } from '@portcullis/api';
import type { NavBadge } from '@portcullis/ui';

/**
 * backupsNavBadges: the amber Backups count in the sidebar.
 * Returns undefined when n?.backups is null (the caller can't read Backups)
 * or backups_error is set (the core status couldn't be read: its flags are
 * unknown, not false). Otherwise returns [{key:'backups', tone:'warn', count, label}], where:
 * - count = (core_stale || core_overdue ? 1 : 0) + skipped_schedules
 * - label joins its parts with "; ": "the core backup is stale" / "the core backup is overdue" / "<n> scheduled run(s) skipped"
 */
export function backupsNavBadges(n?: NavCounts): NavBadge[] | undefined {
  if (!n?.backups || n.backups_error) return undefined;

  const { core_stale, core_overdue, skipped_schedules } = n.backups;

  const count = (core_stale || core_overdue ? 1 : 0) + skipped_schedules;

  const parts: string[] = [];
  if (core_stale) parts.push('the core backup is stale');
  if (core_overdue) parts.push('the core backup is overdue');
  if (skipped_schedules > 0) {
    const plural = skipped_schedules === 1 ? 'run' : 'runs';
    parts.push(`${skipped_schedules} scheduled ${plural} skipped`);
  }
  const label = parts.join('; ');

  return [{ key: 'backups', tone: 'warn', count, label }];
}
