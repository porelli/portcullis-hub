'use client';

/**
 * The sidebar's counts (GET /api/nav-counts): the Backups, Doctor and
 * Settings states in one read. Each badge counts its area's items, and the
 * page it leads to lists the same items from this same query
 * (useNavCountsOnPage), so a badge never counts what its page doesn't show.
 *
 * Fresh enough to trust: 15 s stale, read again on focus, on a navigation
 * once stale (useNavCountsRefresh), when an operation ends and after any
 * write that changes them (they invalidate ['nav-counts']). A page that
 * lists the items reads them on every visit.
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type NavCounts, type OpRecord, type OpSummary } from '@portcullis/api';

export const NAV_COUNTS_KEY = ['nav-counts'] as const;

/** How long a read is trusted. */
export const NAV_COUNTS_STALE_MS = 15_000;

const navCountsQuery = {
  queryKey: NAV_COUNTS_KEY,
  queryFn: async () => unwrap<NavCounts>(await api.GET('/api/nav-counts', {})),
  staleTime: NAV_COUNTS_STALE_MS,
};

export function useNavCounts() {
  return useQuery(navCountsQuery);
}

/** The counts on the page their badge leads to: read again on every visit. */
export function useNavCountsOnPage() {
  return useQuery({ ...navCountsQuery, refetchOnMount: 'always' });
}

/** Marks the counts stale and reads them again (any write or op end that may change them). */
export function invalidateNavCounts(qc: ReturnType<typeof useQueryClient>): Promise<void> {
  return qc.invalidateQueries({ queryKey: NAV_COUNTS_KEY });
}

/**
 * useNavCountsRefresh(path): the shell's freshness rules. A navigation
 * (path changes) reads the counts again once they are stale, and every
 * operation that ends (an op record read running, then not, or an instance's
 * op leaving the running state in the instance-ops summaries) invalidates
 * them: an update, a backup or a mail re-confirm can change any badge.
 */
export function useNavCountsRefresh(path: string) {
  const qc = useQueryClient();
  React.useEffect(() => {
    void qc.refetchQueries({ queryKey: NAV_COUNTS_KEY, stale: true });
  }, [qc, path]);
  React.useEffect(() => {
    const done = new Set<string>();
    /** The op records read while running: only their end counts (an old record read once doesn't). */
    const seen = new Set<string>();
    const running = new Map<string, string>();
    const end = (opId: string) => {
      if (done.has(opId)) return;
      done.add(opId);
      void invalidateNavCounts(qc);
    };
    return qc.getQueryCache().subscribe((e) => {
      if (e.type !== 'updated' || e.action.type !== 'success') return;
      const key = e.query.queryKey;
      if (key[0] === 'op-record') {
        const r = e.query.state.data as OpRecord | undefined;
        if (!r || !r.op_id) return;
        if (r.running) seen.add(r.op_id);
        else if (seen.has(r.op_id)) end(r.op_id);
      } else if (key[0] === 'instance-ops') {
        const ops = (e.query.state.data || {}) as Record<string, OpSummary>;
        for (const [id, opId] of running) {
          const o = ops[id];
          if (!o || o.op_id !== opId || !o.running) {
            running.delete(id);
            end(opId);
          }
        }
        for (const [id, o] of Object.entries(ops)) if (o.running) running.set(id, o.op_id);
      }
    });
  }, [qc]);
}
