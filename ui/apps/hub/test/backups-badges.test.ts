import { describe, it, expect } from 'vitest';
import type { NavCounts } from '@portcullis/api';
import { backupsNavBadges } from '../lib/backups/badges';

describe('backupsNavBadges', () => {
  it('counts and label', () => {
    const navCounts: NavCounts = {
      backups: {
        core_stale: true,
        core_overdue: false,
        skipped_schedules: 1,
      },
      doctor: null,
      settings: null,
    };

    const badges = backupsNavBadges(navCounts);
    expect(badges).toHaveLength(1);
    expect(badges![0]).toEqual({
      key: 'backups',
      tone: 'warn',
      count: 2,
      label: 'the core backup is stale; 1 scheduled run skipped',
    });
  });

  it('all false and 0 gives count 0 which renders nothing', () => {
    const navCounts: NavCounts = {
      backups: {
        core_stale: false,
        core_overdue: false,
        skipped_schedules: 0,
      },
      doctor: null,
      settings: null,
    };

    const badges = backupsNavBadges(navCounts);
    expect(badges).toHaveLength(1);
    expect(badges![0]).toEqual({
      key: 'backups',
      tone: 'warn',
      count: 0,
      label: '',
    });
  });

  it('returns undefined when backups is null', () => {
    const navCounts: NavCounts = {
      backups: null,
      doctor: null,
      settings: null,
    };

    const badges = backupsNavBadges(navCounts);
    expect(badges).toBeUndefined();
  });

  it('returns undefined when backups_error is set (the core status could not be read)', () => {
    const navCounts: NavCounts = {
      backups: {
        core_stale: false,
        core_overdue: false,
        skipped_schedules: 1,
      },
      doctor: null,
      settings: null,
      backups_error: "backup_offsite.prom isn't a regular file",
    };

    expect(backupsNavBadges(navCounts)).toBeUndefined();
  });

  it('label with core_overdue', () => {
    const navCounts: NavCounts = {
      backups: {
        core_stale: false,
        core_overdue: true,
        skipped_schedules: 0,
      },
      doctor: null,
      settings: null,
    };

    const badges = backupsNavBadges(navCounts);
    expect(badges![0]).toEqual({
      key: 'backups',
      tone: 'warn',
      count: 1,
      label: 'the core backup is overdue',
    });
  });

  it('label with both core flags and skipped schedules', () => {
    const navCounts: NavCounts = {
      backups: {
        core_stale: true,
        core_overdue: true,
        skipped_schedules: 3,
      },
      doctor: null,
      settings: null,
    };

    const badges = backupsNavBadges(navCounts);
    expect(badges![0]).toEqual({
      key: 'backups',
      tone: 'warn',
      count: 4,
      label: 'the core backup is stale; the core backup is overdue; 3 scheduled runs skipped',
    });
  });

  it('label with multiple skipped schedules', () => {
    const navCounts: NavCounts = {
      backups: {
        core_stale: false,
        core_overdue: false,
        skipped_schedules: 5,
      },
      doctor: null,
      settings: null,
    };

    const badges = backupsNavBadges(navCounts);
    expect(badges![0]).toEqual({
      key: 'backups',
      tone: 'warn',
      count: 5,
      label: '5 scheduled runs skipped',
    });
  });
});
