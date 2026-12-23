'use client';

/**
 * The Backups tab's reads and writes (contract §11.5, §11.6): the
 * instance's archives (the Overview's last-backup line shares the
 * ['backups', id] key), Back up now, restore here, restore as new and
 * delete a backup. Every operation answers 202 with its op; delete
 * answers 204.
 */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type AsyncOp, type BackupView } from '@portcullis/api';
import { backupSegments } from './model';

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
