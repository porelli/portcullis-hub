import type { NavCounts } from '@portcullis/api';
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
