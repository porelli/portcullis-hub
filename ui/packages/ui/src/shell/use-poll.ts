'use client';

/**
 * usePoll(key, fn, ms): a TanStack query that refetches every `ms` while the
 * tab is visible (spec: "Polling pauses when the tab is hidden").
 *
 * - refetchInterval returns false while document.visibilityState is hidden;
 * - the hook listens to visibilitychange: hidden disables the query (fn is
 *   never called while hidden, also not on mount), and visible enables it
 *   again, which refetches at once (the data is stale) and restarts the
 *   interval, so a poll comes within one interval of the tab coming back.
 */
import * as React from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function subscribe(callback: () => void) {
  document.addEventListener('visibilitychange', callback);
  return () => document.removeEventListener('visibilitychange', callback);
}

/** true while the document is visible (the static export renders visible). */
export function useDocumentVisible(): boolean {
  return React.useSyncExternalStore(
    subscribe,
    () => !isHidden(),
    () => true
  );
}

export function usePoll<T>(key: QueryKey, fn: () => Promise<T>, ms: number, options: { enabled?: boolean } = {}) {
  const visible = useDocumentVisible();
  return useQuery({
    queryKey: key,
    queryFn: fn,
    enabled: (options.enabled ?? true) && visible,
    staleTime: 0,
    refetchInterval: () => (isHidden() ? false : ms),
    refetchIntervalInBackground: false,
    // Coming back is handled above (once), not by a second focus refetch.
    refetchOnWindowFocus: false,
  });
}
