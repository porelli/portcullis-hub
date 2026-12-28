'use client';

/**
 * <VPNSessionProvider>: the VPN page's session, off the VPN (Plan 9g). It
 * reads GET /vpn/api/session, the reduced body (user, people_url,
 * time_zone, impersonation, vpn, fresh_auth), never /api/session (which is
 * VPN-only in server mode), and provides the chrome's facts
 * (ChromeContext) from it: PeopleChrome, the link banner, useCanWrite and
 * usePeopleFresh read those. useVPNSession() gives the page vpn and
 * fresh_auth.
 *
 * Until it loads the page shows the loading state and no action; a failed
 * read shows an inline alert with Try again, and no action.
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, isReloading, ReloadRefusedError, serializeTabReturn, type VPNSession } from '@portcullis/api';
import { Button, ChromeContext, Skeleton, type Chrome } from '@portcullis/ui/vpn';

export const VPN_SESSION_KEY = ['vpn-session'] as const;

export async function fetchVPNSession(): Promise<VPNSession> {
  return unwrap<VPNSession>(await api.GET('/vpn/api/session'));
}

const VPNSessionContext = React.createContext<VPNSession | null>(null);

/** The reduced session. Only valid below a VPNSessionProvider (which renders children only once loaded). */
export function useVPNSession(): VPNSession {
  const s = React.useContext(VPNSessionContext);
  if (!s) throw new Error('useVPNSession() needs a <VPNSessionProvider> above it');
  return s;
}

function Loading() {
  return (
    <div data-testid="vpn-session-loading" aria-busy="true" aria-label="Loading" className="flex flex-col gap-3 p-4">
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-6 w-2/3" />
    </div>
  );
}

export function VPNSessionProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  // A tab back after a long hide reads the session alone first (serializeTabReturn).
  React.useEffect(() => serializeTabReturn('/vpn/api/session'), []);
  const query = useQuery({
    queryKey: VPN_SESSION_KEY,
    queryFn: fetchVPNSession,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
  const data = query.data;
  const chrome = React.useMemo<Chrome | null>(
    () =>
      data
        ? {
            user: data.user,
            peopleURL: data.people_url,
            timeZone: data.time_zone || 'UTC',
            impersonation: data.impersonation ?? null,
            reread: () => void queryClient.invalidateQueries({ queryKey: VPN_SESSION_KEY }),
          }
        : null,
    [data, queryClient]
  );

  if (data && chrome) {
    return (
      <VPNSessionContext.Provider value={data}>
        <ChromeContext.Provider value={chrome}>{children}</ChromeContext.Provider>
      </VPNSessionContext.Provider>
    );
  }
  if (query.isError && !isReloading(query.error)) {
    // The client refused to reload: only a reload from the user's click helps.
    const refused = query.error instanceof ReloadRefusedError;
    return (
      <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-4 p-8 text-center">
        <p className="text-text">
          {refused ? query.error.message : "Couldn't load your session. Check your connection and try again."}
        </p>
        <Button
          type="button"
          onClick={refused ? () => location.reload() : () => void query.refetch()}
          disabled={query.isFetching}
        >
          Try again
        </Button>
      </div>
    );
  }
  return <Loading />;
}
