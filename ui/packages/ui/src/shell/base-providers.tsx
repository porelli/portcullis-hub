'use client';

/**
 * <BaseProviders>: AppProviders without the session: one QueryClient, the
 * theme, the in-page confirmation dialogs and the toaster. The VPN page
 * (Plan 9g) mounts it with its own reduced session provider; its own
 * module, so the VPN bundle never carries SessionProvider's /api/session
 * read (check-offvpn.mjs).
 */
import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SessionLostError, subscribeSessionLost } from '@portcullis/api';
import { ConfirmProvider } from '../confirm-dialog';
import { TypedConfirmProvider } from '../typed-confirm-dialog';
import { Toaster } from '../toast';
import { ThemeProvider } from './theme';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // A lost session is final for the page: never retried.
        retry: (failures, error) => !(error instanceof SessionLostError) && failures < 1,
        refetchOnWindowFocus: false,
      },
    },
  });
}

/** A lost session (any call found it) cancels every query of `client`; the API client rejects the rest. */
function useStopOnSessionLost(client: QueryClient): void {
  React.useEffect(
    () =>
      subscribeSessionLost(() => {
        void client.cancelQueries();
      }),
    [client]
  );
}

export interface BaseProvidersProps {
  children: React.ReactNode;
  /** Drawn above `gate` (AppProviders' banner slot). */
  banner?: React.ReactNode;
  /** Wraps the dialogs and children (AppProviders' SessionProvider); none: they render directly. */
  gate?: (inner: React.ReactNode) => React.ReactNode;
}

export function BaseProviders({ children, banner, gate }: BaseProvidersProps) {
  const [client] = React.useState(createQueryClient);
  useStopOnSessionLost(client);
  const inner = (
    <ConfirmProvider>
      <TypedConfirmProvider>{children}</TypedConfirmProvider>
    </ConfirmProvider>
  );
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        {banner}
        {gate ? gate(inner) : inner}
        <Toaster />
      </ThemeProvider>
    </QueryClientProvider>
  );
}
