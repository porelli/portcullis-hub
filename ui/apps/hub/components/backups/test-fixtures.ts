/**
 * The Backups page's test fixtures: a fixed clock (TestBackupsCoreCard's
 * 18 Dec 2026, 12:00 UTC), core backup statuses, schedules and doctor
 * findings.
 */
import type { BackupEntry, BackupScheduleView, CoreBackupRun, CoreBackupStatus, DoctorFinding, DoctorReport } from '@portcullis/api';

export const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

/** The instant h hours before NOW (negative: after). */
export const hoursAgo = (h: number) => new Date(NOW - h * 3600000).toISOString();

export function run(h: number, d: number | null, s: number | null, stale = h > 26): CoreBackupRun {
  return { last_success: hoursAgo(h), duration_s: d, size: s, stale };
}

export function core(o: Partial<CoreBackupStatus> = {}): CoreBackupStatus {
  return {
    source: 'textfile',
    local: null,
    offsite: null,
    destination: null,
    config_reported: false,
    next_run: null,
    config_at: null,
    error: '',
    stale: false,
    overdue: false,
    ...o,
  };
}

export function sched(o: Partial<BackupScheduleView> = {}): BackupScheduleView {
  return {
    server: 'primary',
    name: 'Primary',
    state: 'ready',
    schedule: { mode: 'daily', hour: 3, weekday: 0 },
    next_run: hoursAgo(-15),
    instances: 9,
    skipped: false,
    ...o,
  };
}

export function finding(o: Partial<DoctorFinding> = {}): DoctorFinding {
  return {
    fp: 'fp-stale-1',
    kind: 'backup_stale',
    severity: 'warning',
    title: 'No core backup to the backup destination in the last 26 hours.',
    why: '',
    token: 't',
    ...o,
  };
}

export function doctor(findings: DoctorFinding[] = []): DoctorReport {
  return { findings, counts: {}, muted: 0, scans: [] };
}

export function entry(o: Partial<BackupEntry> = {}): BackupEntry {
  return {
    archive: 'immich/20261218T030000Z.tar',
    instance: 'immich',
    template: 'immich',
    reason: 'scheduled',
    size: 1024 ** 3,
    created_at: '2026-12-18T03:00:00Z',
    instance_exists: true,
    in_core: 'local',
    ...o,
  };
}
