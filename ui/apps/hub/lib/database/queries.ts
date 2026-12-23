'use client';

/**
 * The Database tab's requests (contract §13.19): the upgrade's preview,
 * read once each time the panel opens (no-store, never polled), the
 * upgrade's start and the hold's release.
 */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type AsyncOp, type DBHoldReleased, type DBUpgradeBody, type DBUpgradePreview } from '@portcullis/api';

export function useDBUpgradePreview(id: string) {
  return useQuery({
    queryKey: ['db-upgrade', id],
    queryFn: async () =>
      unwrap<DBUpgradePreview>(await api.GET('/api/instances/{id}/db-upgrade', { params: { path: { id } } })),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export async function startDBUpgrade(id: string, body: DBUpgradeBody): Promise<AsyncOp> {
  return unwrap<AsyncOp>(await api.POST('/api/instances/{id}/db-upgrade', { params: { path: { id } }, body }));
}

export async function releaseDBHold(id: string, confirm: string): Promise<DBHoldReleased> {
  return unwrap<DBHoldReleased>(
    await api.POST('/api/instances/{id}/db-hold/release', { params: { path: { id } }, body: { confirm } })
  );
}
