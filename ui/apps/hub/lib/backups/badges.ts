import type { AttentionItem, NavCounts } from '@portcullis/api';
import type { NavBadge } from '@portcullis/ui';

/**
 * The Backups attention items (GET /api/nav-counts' backups.items,
 * hub.BackupsAttention): the badge counts them and the Backups page lists
 * them (<AttentionList>), from the same read. [] when Backups can't be read.
 */
export function backupsItems(n?: NavCounts): AttentionItem[] {
  const items = n?.backups?.items;
  return Array.isArray(items) ? items : [];
}

/**
 * backupsNavBadges: the amber Backups count in the sidebar: one per item
 * the Backups page lists, its label their titles joined with " ". No badge
 * (undefined) when the caller can't read Backups; a count of 0 renders
 * nothing.
 */
export function backupsNavBadges(n?: NavCounts): NavBadge[] | undefined {
  if (!n?.backups) return undefined;
  const items = backupsItems(n);
  return [{ key: 'backups', tone: 'warn', count: items.length, label: items.map((i) => i.title).join(' ') }];
}
