import type { QueryClient } from '@tanstack/react-query';
import type { DoctorReport, NavCounts } from '@portcullis/api';
import { NAV_COUNTS_KEY } from '../nav/queries';
import type { NavBadge } from '@portcullis/ui';
import { countWords } from './model';

/**
 * doctorNavBadges: the Doctor's two sidebar counts (notes §1.11), as on
 * Updates: grey for warnings, then red for problems.
 * Returns undefined when n?.doctor is null (the caller can't read the
 * Doctor) or doctor_error is set (its counts are unknown, not 0): no badge
 * rather than a wrong count. A count of 0 has an empty label and renders
 * nothing (backupsNavBadges' convention).
 */
export function doctorNavBadges(n?: NavCounts): NavBadge[] | undefined {
  if (!n?.doctor || n.doctor_error) return undefined;
  const { warnings, problems } = n.doctor;
  return [
    { key: 'warning', tone: 'neutral', count: warnings, label: warnings ? countWords('warning', warnings) : '' },
    { key: 'problem', tone: 'danger', count: problems, label: problems ? countWords('problem', problems) : '' },
  ];
}

/**
 * The badge's counts from a report: its unmuted problems and warnings (the
 * page's chips, model.ts chips); notes (info) never count.
 */
export function doctorBadgeCounts(r: DoctorReport): { problems: number; warnings: number } {
  const c = r.counts || {};
  return { problems: c.problem || 0, warnings: c.warning || 0 };
}

/**
 * The Doctor page read a report: the sidebar's counts become that
 * report's, so the badge and the page never disagree (the nav's own read
 * may be older: a finding that cleared since).
 */
export function syncDoctorBadge(qc: QueryClient, r: DoctorReport): void {
  qc.setQueryData<NavCounts>(NAV_COUNTS_KEY, (old) => {
    if (!old) return old;
    const doctor = doctorBadgeCounts(r);
    if (old.doctor && old.doctor.problems === doctor.problems && old.doctor.warnings === doctor.warnings && !old.doctor_error) return old;
    const { doctor_error: _, ...rest } = old;
    return { ...rest, doctor };
  });
}
