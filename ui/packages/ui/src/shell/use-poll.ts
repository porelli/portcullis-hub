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
 * - After a SessionLostError (this poll's or any other call's), polling stops
 *   forever (until the page reloads).
 * - After other failures, the interval backs off exponentially (doubles each
 *   time, capped at 60s), and resets on the first success.
 * - `ms` may be a number or a function that takes the latest data and returns
 *   number | false. When it returns false, polling stops.
 */
import * as React from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import { SessionLostError, sessionIsLost, subscribeSessionLost } from '@portcullis/api';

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

export function usePoll<T>(
  key: QueryKey,
  fn: () => Promise<T>,
  ms: number | ((data: T | undefined) => number | false),
  options: {
    enabled?: boolean;
    staleTime?: number | ((data: T | undefined) => number);
    refetchOnMount?: boolean | 'always';
  } = {}
) {
  const visible = useDocumentVisible();
  const failureCountRef = React.useRef(0);
  const [ownLost, setLost] = React.useState(false);
  // Any call that finds the session lost stops every poller, not just its own.
  const anyLost = React.useSyncExternalStore(subscribeSessionLost, sessionIsLost, () => false);
  const lost = ownLost || anyLost;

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
    staleTime: typeof options.staleTime === 'function'
      ? (query) => {
          const staleFn = options.staleTime as (data: T | undefined) => number;
          return staleFn(query.state.data as T | undefined);
        }
      : (options.staleTime ?? 0),
    refetchInterval: (query) => {
      if (isHidden() || lost) return false;

      // Get base interval from ms (number or function)
      const data = query.state.data as T | undefined;
      const baseMs = typeof ms === 'function' ? ms(data) : ms;
      if (baseMs === false) return false;

      // Back-off: min(baseMs * 2^failureCount, 60_000)
      const backoffMs = Math.min(baseMs * Math.pow(2, failureCountRef.current), 60_000);
      return backoffMs;
    },
    refetchIntervalInBackground: false,
    // Coming back is handled above (once), not by a second focus refetch.
    refetchOnWindowFocus: false,
    refetchOnMount: options.refetchOnMount,
  });
}
