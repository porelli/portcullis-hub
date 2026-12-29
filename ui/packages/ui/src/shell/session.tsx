'use client';

/**
 * <SessionProvider> reads GET /api/session once per page load (spec "API")
 * and renders its children only when it has the session (unless
 * `ungated`: the people app's bare Stop page handles no session itself):
 * - loading: a skeleton (data-testid pc-session-loading);
 * - an error: a retry state;
 * - a lost session (SessionLostError) is not an error: the API client has
 *   already reloaded the page (or called its handler), so the skeleton stays.
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, isReloading, ReloadRefusedError, serializeTabReturn, type Session } from '@portcullis/api';
import { Button } from '../button';
import { Skeleton } from '../skeleton';
import { SessionContext } from './session-context';
import { ChromeContext, chromeOf } from './chrome-context';

export const SESSION_QUERY_KEY = ['session'] as const;

export async function fetchSession(): Promise<Session> {
  return unwrap<Session>(await api.GET('/api/session'));
}

export function useSessionQuery() {
  return useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchSession,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

function SessionLoading() {
  return (
    <div data-testid="pc-session-loading" aria-busy="true" aria-label="Loading" className="flex flex-col gap-3 p-4">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-6 w-1/2" />
    </div>
  );
}

function SessionError({ error, onRetry, busy }: { error: unknown; onRetry: () => void; busy: boolean }) {
  // The client refused to reload: only a reload from the user's click helps.
  const refused = error instanceof ReloadRefusedError;
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 p-8 text-center">
      <p className="text-text">
        {refused ? error.message : "Couldn't load your session. Check your connection and try again."}
      </p>
      <Button type="button" onClick={refused ? () => location.reload() : onRetry} disabled={busy}>
        Retry
      </Button>
    </div>
  );
}

export interface SessionProviderProps {
  children: React.ReactNode;
  /**
   * Render the children without the gate (a bare path, the people Stop
   * page: it reads useSessionQuery() and draws "Checking…" and a failed read
   * itself). The context is the session once loaded, else null
   * (useCanWrite: false).
   */
  ungated?: boolean;
}

export function SessionProvider({ children, ungated = false }: SessionProviderProps) {
  const query = useSessionQuery();
  // A tab back after a long hide reads the session alone first (the token
  // refresh happens once; serializeTabReturn in the API client).
  React.useEffect(() => serializeTabReturn('/api/session'), []);
  const queryClient = useQueryClient();
  const data = query.data;
  // The chrome's facts (ChromeContext) from the same session.
  const chrome = React.useMemo(
    () => (data ? chromeOf(data, () => void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY })) : null),
    [data, queryClient]
  );

  if (data || ungated) {
    return (
      <SessionContext.Provider value={data ?? null}>
        <ChromeContext.Provider value={chrome}>{children}</ChromeContext.Provider>
      </SessionContext.Provider>
    );
  }
  if (query.isError && !isReloading(query.error)) {
    return <SessionError error={query.error} onRetry={() => void query.refetch()} busy={query.isFetching} />;
  }
  return <SessionLoading />;
}

/** The session. Only valid below a SessionProvider (which renders children only once loaded). */
export function useSession(): Session {
  const session = React.useContext(SessionContext);
  if (!session) throw new Error('useSession() needs a <SessionProvider> above it');
  return session;
}
