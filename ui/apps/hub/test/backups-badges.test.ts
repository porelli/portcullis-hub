import { describe, it, expect } from 'vitest';
import type { AttentionItem, NavCounts } from '@portcullis/api';
import { backupsItems, backupsNavBadges } from '../lib/backups/badges';

const item = (key: string, title: string): AttentionItem => ({
  key,
  tone: 'warn',
  title,
  action: 'Do it.',
  href: '/backups/?section=core',
  link: 'Open',
  at: null,
});

const counts = (items: AttentionItem[] | undefined, extra: Partial<NavCounts> = {}): NavCounts =>
  ({
    backups: { core_stale: true, core_overdue: true, skipped_schedules: 3, ...(items ? { items } : {}) },
    doctor: null,
    settings: null,
    ...extra,
  }) as NavCounts;

describe('backupsNavBadges', () => {
  it('counts the items the page lists, never the flags', () => {
    const n = counts([item('core_backup', 'The last core backup is more than 26 hours old.')]);
    expect(backupsNavBadges(n)).toEqual([
      { key: 'backups', tone: 'warn', count: 1, label: 'The last core backup is more than 26 hours old.' },
    ]);
    expect(backupsItems(n)).toHaveLength(1);
  });

  it('no items: count 0, which renders nothing', () => {
    expect(backupsNavBadges(counts([]))![0]).toMatchObject({ count: 0, label: '' });
    expect(backupsNavBadges(counts(undefined))![0]).toMatchObject({ count: 0 });
  });

  it('a core read error still counts the items the Hub sent (the skipped schedules)', () => {
    const n = counts([item('schedule_skipped:nas', "NAS's scheduled instance backups are skipped.")], {
      backups_error: 'backup_local.prom is not valid',
    });
    expect(backupsNavBadges(n)![0]!.count).toBe(1);
  });

  it('returns undefined when backups is null', () => {
    expect(backupsNavBadges({ backups: null, doctor: null, settings: null })).toBeUndefined();
    expect(backupsItems(undefined)).toEqual([]);
  });
});
