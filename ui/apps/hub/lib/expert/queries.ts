'use client';

/**
 * The Expert tab's reads, only while the tab shows (no polling): the env
 * rows (secret rows arrive masked and carry no value) and the compose
 * layers.
 */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type ComposeView, type EnvView } from '@portcullis/api';

/** GET /api/instances/{id}/env. */
export function useEnvRows(id: string) {
  return useQuery({
    queryKey: ['instance-env', id],
    queryFn: async () => unwrap<EnvView>(await api.GET('/api/instances/{id}/env', { params: { path: { id } } })),
  });
}

/** GET /api/templates/compose/{id}. */
export function useCompose(id: string) {
  return useQuery({
    queryKey: ['instance-compose', id],
    queryFn: async () => unwrap<ComposeView>(await api.GET('/api/templates/compose/{id}', { params: { path: { id } } })),
  });
}

/** The old loadExpert's failure words. */
export function loadFailed(err: unknown): string {
  return 'Failed to load expert data: ' + (err instanceof Error ? err.message : String(err));
}
