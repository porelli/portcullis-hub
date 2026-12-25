import { describe, it, expect } from 'vitest';
import type { NavCounts } from '@portcullis/api';
import { doctorNavBadges } from '../lib/doctor/badges';

const BACKUPS = { core_stale: false, core_overdue: false, skipped_schedules: 0 };

describe('doctorNavBadges', () => {
  it('two counts with labels', () => {
    expect(doctorNavBadges({ backups: BACKUPS, doctor: { problems: 1, warnings: 3 }, settings: null })).toEqual([
      { key: 'warning', tone: 'neutral', count: 3, label: '3 warnings' },
      { key: 'problem', tone: 'danger', count: 1, label: '1 problem' },
    ]);
    expect(doctorNavBadges({ backups: null, doctor: { problems: 2, warnings: 1 }, settings: null })).toEqual([
      { key: 'warning', tone: 'neutral', count: 1, label: '1 warning' },
      { key: 'problem', tone: 'danger', count: 2, label: '2 problems' },
    ]);
  });

  it('a zero count gives count 0 (which renders nothing) and no label', () => {
    expect(doctorNavBadges({ backups: null, doctor: { problems: 0, warnings: 0 }, settings: null })).toEqual([
      { key: 'warning', tone: 'neutral', count: 0, label: '' },
      { key: 'problem', tone: 'danger', count: 0, label: '' },
    ]);
  });

  it('no badge when the counts are unknown', () => {
    expect(doctorNavBadges(undefined)).toBeUndefined();
    expect(doctorNavBadges({ backups: BACKUPS, doctor: null, settings: null })).toBeUndefined();
    const failed: NavCounts = { backups: BACKUPS, doctor: { problems: 0, warnings: 0 }, doctor_error: 'boom', settings: null };
    expect(doctorNavBadges(failed)).toBeUndefined();
  });
});
