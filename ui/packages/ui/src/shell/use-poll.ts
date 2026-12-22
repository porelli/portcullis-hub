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
 * - After a SessionLostError, polling stops forever (until the page reloads).
 * - After other failures, the interval backs off exponentially (doubles each
 *   time, capped at 60s), and resets on the first success.
 */
import * as React from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import { SessionLostError } from '@portcullis/api';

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
  const failureCountRef = React.useRef(0);
  const [lost, setLost] = React.useState(false);

  // Wrap the function to track errors and successes
  const wrappedFn = React.useCallback(async () => {
    try {
      const result = await fn();
      failureCountRef.current = 0;
      return result;
    } catch (error) {
      if (error instanceof SessionLostError) {
        setLost(true);
      } else {
        failureCountRef.current += 1;
      }
      throw error;
    }
  }, [fn]);

  return useQuery({
    queryKey: key,
    queryFn: wrappedFn,
    enabled: (options.enabled ?? true) && visible && !lost,
    staleTime: 0,
    refetchInterval: () => {
      if (isHidden() || lost) return false;
      // Back-off: min(ms * 2^failureCount, 60_000)
      const backoffMs = Math.min(ms * Math.pow(2, failureCountRef.current), 60_000);
      return backoffMs;
    },
    refetchIntervalInBackground: false,
    // Coming back is handled above (once), not by a second focus refetch.
    refetchOnWindowFocus: false,
  });
}
