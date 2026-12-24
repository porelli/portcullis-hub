'use client';

/**
 * The Usage reads (contract §11.11): one instance's group, and the
 * overview's hosts (what a CPU or memory share is of). Both every 15 s,
 * only while the caller is shown (usePoll also pauses while hidden).
 * Plan 5 Task 9 adds: useUsageView, useUsageStorage, useMeasure.
 */
import { useMutation } from '@tanstack/react-query';
import { api, unwrap, type InstanceUsage, type StorageView, type UsageView } from '@portcullis/api';
import { usePoll } from '@portcullis/ui';
import { USAGE_POLL_MS } from './instance';

// Plan 3e hooks (kept working).

/** GET /api/usage/instances/{id}. */
export function useInstanceUsage(id: string, enabled = true) {
  return usePoll(
    ['usage', id],
    async () => unwrap<InstanceUsage>(await api.GET('/api/usage/instances/{id}', { params: { path: { id } } })),
    USAGE_POLL_MS,
    { enabled }
  );
}

/** GET /api/usage: the overview, read for its hosts. */
export function useUsageOverview(enabled = true) {
  return usePoll(['usage-overview'], async () => unwrap<UsageView>(await api.GET('/api/usage', {})), USAGE_POLL_MS, {
    enabled,
  });
}

// Plan 5 Task 9 hooks.

/** GET /api/usage[?window=last|1h]: the usage overview. */
export function useUsageView(window: 'last' | '1h', enabled = true) {
  return usePoll(
    ['usage', window],
    async () => unwrap<UsageView>(await api.GET('/api/usage', { params: { query: { window } } })),
    USAGE_POLL_MS,
    { enabled }
  );
}

/** GET /api/usage/storage: the storage view. */
export function useUsageStorage({ enabled = true }: { enabled?: boolean } = {}) {
  return usePoll(
    ['usage', 'storage'],
    async () => {
      const result = await api.GET('/api/usage/storage', {});
      return unwrap<StorageView>(result);
    },
    USAGE_POLL_MS,
    { enabled }
  );
}

/** POST /api/usage/storage/measure: start a measurement. */
export function useMeasure() {
  return useMutation({
    mutationFn: async (body: { instance?: string } = {}) => {
      const result = await api.POST('/api/usage/storage/measure', { body });
      return unwrap(result);
    },
  });
}
