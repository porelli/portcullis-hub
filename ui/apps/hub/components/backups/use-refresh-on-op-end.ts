'use client';

/**
 * useRefreshOnOpEnd(): reads the archives (and the sidebar's counts) again
 * when an operation that can change the archive list ends: a backup, a
 * restore (restore as new reports op "restore" too), an instance delete,
 * an update (it can write a pre-update archive), a database upgrade or a
 * move (both write an archive). It watches the query
 * cache: an op record the page reads (a panel's or the sheet's poll)
 * turning not running, or such an op leaving the instances' op summaries'
 * running state (useInstanceOps, which it keeps polling). Each op_id once.
 * The Backups page's archives section mounts it, so it lives through the
 * loading, empty and no-match states too.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { OpRecord, OpSummary } from '@portcullis/api';
import { useInstanceOps } from '../../lib/apps/queries';
import { invalidateBackups } from '../../lib/backups/queries';

/** The operations that can change the archive list. */
export const ARCHIVE_OPS = new Set(['backup', 'restore', 'delete', 'update', 'db_upgrade', 'move']);

export function useRefreshOnOpEnd() {
  const qc = useQueryClient();
  useInstanceOps();
  React.useEffect(() => {
    const done = new Set<string>();
    const running = new Map<string, string>();
    const end = (opId: string) => {
      if (done.has(opId)) return;
      done.add(opId);
      void invalidateBackups(qc);
    };
    return qc.getQueryCache().subscribe((e) => {
      if (e.type !== 'updated' || e.action.type !== 'success') return;
      const key = e.query.queryKey;
      if (key[0] === 'op-record') {
        const r = e.query.state.data as OpRecord | undefined;
        if (r && r.op_id && !r.running && ARCHIVE_OPS.has(r.op)) end(r.op_id);
      } else if (key[0] === 'instance-ops') {
        const ops = (e.query.state.data || {}) as Record<string, OpSummary>;
        for (const [id, opId] of running) {
          const o = ops[id];
          if (!o || o.op_id !== opId || !o.running) {
            running.delete(id);
            end(opId);
          }
        }
        for (const [id, o] of Object.entries(ops)) if (o.running && ARCHIVE_OPS.has(o.op)) running.set(id, o.op_id);
      }
    });
  }, [qc]);
}
