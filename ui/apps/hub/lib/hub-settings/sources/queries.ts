'use client';

/**
 * Settings → Template sources, the data hooks. The list and the last sync
 * are read on open (each visit mounts fresh) and again after each write
 * (sourcesChanged), never on an interval: nothing polls, as in the old tab.
 */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api, unwrap, type SourceSyncStatus, type SourceView } from '@portcullis/api';
import { invalidateSettingsCounts } from '../attention';

export const SOURCES_KEY = ['sources'] as const;
export const SOURCE_SYNC_KEY = ['sources', 'sync'] as const;
/** 3a's catalog (useCatalog in lib/apps/queries.ts). */
const CATALOG_KEY = ['templates'] as const;

/** GET /api/sources: the sources, URLs without credentials. */
export function useSources() {
  return useQuery({
    queryKey: SOURCES_KEY,
    queryFn: async (): Promise<SourceView[]> => (await unwrap<SourceView[]>(await api.GET('/api/sources', {}))) || [],
  });
}

/** GET /api/sources/sync: the last sync since the Hub started, or null. */
export function useSourceSync() {
  return useQuery({
    queryKey: SOURCE_SYNC_KEY,
    queryFn: async (): Promise<SourceSyncStatus | null> =>
      (await unwrap<{ last: SourceSyncStatus | null }>(await api.GET('/api/sources/sync', {}))).last ?? null,
  });
}

/** After every source write or sync (also a failed one): the list, the sync status, the catalog and the Settings counts. */
export async function sourcesChanged(qc: QueryClient): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: SOURCES_KEY, exact: true }),
    qc.invalidateQueries({ queryKey: SOURCE_SYNC_KEY }),
    qc.invalidateQueries({ queryKey: CATALOG_KEY }),
    invalidateSettingsCounts(qc),
  ]);
}
