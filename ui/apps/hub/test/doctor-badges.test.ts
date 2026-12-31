import { describe, it, expect } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { DoctorReport, NavCounts } from '@portcullis/api';
import { doctorBadgeCounts, doctorNavBadges, syncDoctorBadge } from '../lib/doctor/badges';
import { NAV_COUNTS_KEY } from '../lib/nav/queries';

const BACKUPS = { core_stale: false, core_overdue: false, skipped_schedules: 0, items: [] };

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

describe('syncDoctorBadge', () => {
  const report = (counts: Record<string, number>) => ({ findings: [], counts, muted: 0, scans: [] }) as unknown as DoctorReport;

  it("the badge becomes the page's report: notes never count, an older read is replaced", () => {
    const qc = new QueryClient();
    qc.setQueryData(NAV_COUNTS_KEY, { backups: BACKUPS, doctor: { problems: 2, warnings: 0 }, settings: null });
    syncDoctorBadge(qc, report({ problem: 0, warning: 0, info: 4 }));
    const n = qc.getQueryData<NavCounts>(NAV_COUNTS_KEY);
    expect(n!.doctor).toEqual({ problems: 0, warnings: 0 });
    expect(doctorNavBadges(n)!.every((b) => b.count === 0)).toBe(true);
    expect(doctorBadgeCounts(report({ problem: 1, warning: 2, info: 3 }))).toEqual({ problems: 1, warnings: 2 });
  });

  it('a failed nav read is replaced too; no nav read yet stays none', () => {
    const qc = new QueryClient();
    syncDoctorBadge(qc, report({ problem: 1 }));
    expect(qc.getQueryData(NAV_COUNTS_KEY)).toBeUndefined();
    qc.setQueryData(NAV_COUNTS_KEY, { backups: BACKUPS, doctor: null, doctor_error: 'boom', settings: null });
    syncDoctorBadge(qc, report({ problem: 1 }));
    expect(qc.getQueryData(NAV_COUNTS_KEY)).toEqual({ backups: BACKUPS, doctor: { problems: 1, warnings: 0 }, settings: null });
  });
});
