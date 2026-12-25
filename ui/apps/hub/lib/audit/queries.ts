'use client';

/**
 * The Audit page's read (contract §15.11): GET /api/audit, newest first,
 * a page at a time; Older passes the page's next back as before, as it
 * came. No polling: read on open, on a filter change, on Refresh and on
 * Older. The access-log fallback is in the answer (access.state
 * unavailable): the page never asks another URL itself.
 */
import * as React from 'react';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api, unwrap, type AuditAccess, type AuditItem, type AuditPage } from '@portcullis/api';
import { useDocumentVisible } from '@portcullis/ui';
import { agoWords, useNow } from '../time/hub-time';
import type { AuditFilter } from './model';

export const auditKey = (filter: AuditFilter) => ['audit', filter] as const;

/** How often "read <ago>" is worked out again. */
const AGO_TICK_MS = 5000;

const NO_PAGES: AuditPage[] = [];

export function useAudit(filter: AuditFilter) {
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: auditKey(filter),
    initialPageParam: '',
    queryFn: async ({ pageParam }: { pageParam: string }) =>
      unwrap<AuditPage>(
        await api.GET('/api/audit', {
          params: { query: pageParam ? { filter, before: pageParam } : { filter } },
        })
      ),
    getNextPageParam: (last: AuditPage) => last.next || undefined,
    // Leaving a filter drops its pages: coming back reads the first page only.
    gcTime: 0,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const pages = query.data?.pages ?? NO_PAGES;
  const items = React.useMemo<AuditItem[]>(() => pages.flatMap((p) => p.items || []), [pages]);
  const incomplete = pages.some((p) => p.incomplete);
  // The note follows the newest read (the last page); the columns are the
  // access set once any page read the access log (its rows are shown).
  const access: AuditAccess | undefined = pages[pages.length - 1]?.access;
  const accessState: AuditAccess['state'] | undefined = pages.some((p) => p.access?.state === 'ok') ? 'ok' : access?.state;

  const { refetch } = query;
  /** Refresh: keep only the first page, then read it again. */
  const refresh = React.useCallback(async () => {
    qc.setQueryData<InfiniteData<AuditPage, string>>(auditKey(filter), (d) =>
      d ? { pages: d.pages.slice(0, 1), pageParams: d.pageParams.slice(0, 1) } : d
    );
    await refetch();
  }, [qc, filter, refetch]);

  // Ticks only while the tab is visible.
  const now = useNow(AGO_TICK_MS, useDocumentVisible());
  const readAgo = query.dataUpdatedAt ? agoWords(new Date(query.dataUpdatedAt).toISOString(), Math.max(now, query.dataUpdatedAt)) : '';

  return { query, pages, items, incomplete, access, accessState, refresh, readAgo };
}
