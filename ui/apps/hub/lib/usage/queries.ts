'use client';

/**
 * The Usage reads (contract §11.11): one instance's group, and the
 * overview's hosts (what a CPU or memory share is of). Both every 15 s,
 * only while the caller is shown (usePoll also pauses while hidden).
 */
import { api, unwrap, type InstanceUsage, type UsageView } from '@portcullis/api';
import { usePoll } from '@portcullis/ui';
import { USAGE_POLL_MS } from './instance';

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
