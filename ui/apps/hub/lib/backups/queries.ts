'use client';

/**
 * The Backups tab's reads and writes (contract §11.5, §11.6): the
 * instance's archives (the Overview's last-backup line shares the
 * ['backups', id] key), Back up now, restore here, restore as new and
 * delete a backup. Every operation answers 202 with its op; delete
 * answers 204.
 *
 * The Backups page's three sections (contract §11.5–11.7) are three
 * queries, so one failing never blanks another. Their keys start with '@',
 * which an instance id can't, so they never meet ['backups', <id>].
 */
import * as React from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type AsyncOp,
  type BackupEntry,
  type BackupScheduleView,
  type BackupView,
  type CoreBackupStatus,
  type DoctorFinding,
} from '@portcullis/api';
import { useDoctorReport } from '../instance/queries';
import { NAV_COUNTS_KEY } from '../nav/queries';
import { backupSegments } from './model';

export const CORE_BACKUP_KEY = ['backups', '@core'] as const;
export const BACKUP_SCHEDULES_KEY = ['backups', '@schedules'] as const;
export const BACKUPS_KEY = ['backups', '@list'] as const;

/** GET /api/backups/core: what core's backup records say. */
export function useCoreBackup() {
  return useQuery({
    queryKey: CORE_BACKUP_KEY,
    queryFn: async () => unwrap<CoreBackupStatus>(await api.GET('/api/backups/core', {})),
  });
}

/** GET /api/backups/schedules: each server's scheduled instance backups. */
export function useBackupSchedules() {
  return useQuery({
    queryKey: BACKUP_SCHEDULES_KEY,
    queryFn: async () =>
      ((await unwrap<BackupScheduleView[] | null>(await api.GET('/api/backups/schedules', {}))) ??
        []) as BackupScheduleView[],
  });
}

/** GET /api/backups: every instance archive, deleted instances' included. */
export function useBackups() {
  return useQuery({
    queryKey: BACKUPS_KEY,
    queryFn: async () =>
      ((await unwrap<BackupEntry[] | null>(await api.GET('/api/backups', {}))) ?? []) as BackupEntry[],
  });
}

const BACKUP_FINDINGS = new Set(['backup_stale', 'server_no_recent_backup']);

/**
 * The doctor's unmuted backup findings (GET /api/doctor, read once with no
 * polling, the ['doctor'] key the instance page shares). An error gives []:
 * the Doctor page says why.
 */
export function useBackupDoctorFindings(): DoctorFinding[] {
  const { data } = useDoctorReport();
  return React.useMemo(
    () => ((data && data.findings) || []).filter((f) => !f.muted && BACKUP_FINDINGS.has(f.kind)),
    [data]
  );
}

/**
 * After a backup, a restore or a delete: every ['backups', …] read (the
 * page's three and each instance's list) and the sidebar's counts.
 */
export function invalidateBackups(qc: QueryClient): Promise<void> {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['backups'] }),
    qc.invalidateQueries({ queryKey: NAV_COUNTS_KEY }),
  ]).then(() => undefined);
}

/** GET /api/instances/{id}/backups, newest first; read while the tab shows. */
export function useBackupsList(id: string) {
  return useQuery({
    queryKey: ['backups', id],
    queryFn: async () =>
      ((await unwrap<BackupView[] | null>(await api.GET('/api/instances/{id}/backups', { params: { path: { id } } }))) ??
        []) as BackupView[],
  });
}

/** POST /api/instances/{id}/backups. */
export async function startBackup(id: string): Promise<AsyncOp> {
  return unwrap<AsyncOp>(await api.POST('/api/instances/{id}/backups', { params: { path: { id } } }));
}

/** POST /api/instances/{id}/restore {archive}. */
export async function startRestore(id: string, archive: string): Promise<AsyncOp> {
  return unwrap<AsyncOp>(
    await api.POST('/api/instances/{id}/restore', { params: { path: { id } }, body: { archive } })
  );
}

/** POST /api/instances/restore {archive, id}. */
export async function startRestoreAs(archive: string, id: string): Promise<AsyncOp> {
  return unwrap<AsyncOp>(await api.POST('/api/instances/restore', { body: { archive, id } }));
}

/** DELETE /api/backups/<id>/<name> {confirm}: 204. */
export async function deleteBackup(archive: string, confirm: string): Promise<void> {
  await unwrap<void>(
    await api.DELETE('/api/backups/{id}/{name}', { params: { path: backupSegments(archive) }, body: { confirm } })
  );
}
