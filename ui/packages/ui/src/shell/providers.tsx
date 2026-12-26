'use client';

/**
 * <AppProviders>: what every page of both apps sits in: one QueryClient,
 * the theme, the session (children render once it has loaded), the in-page
 * confirmation dialogs and the toaster.
 */
import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmProvider } from '../confirm-dialog';
import { TypedConfirmProvider } from '../typed-confirm-dialog';
import { Toaster } from '../toast';
import { SessionProvider } from './session';
import { ThemeProvider } from './theme';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: 1, refetchOnWindowFocus: false },
    },
  });
}

export interface AppProvidersProps {
  children: React.ReactNode;
  /**
   * Drawn above the session gate (the people app's impersonation banner, so
   * it can say "Couldn't check…" above the session error). The Hub passes none.
   */
  banner?: React.ReactNode;
  /** The children render without the session gate (SessionProvider's `ungated`: the people Stop page). */
  ungated?: boolean;
}

export function AppProviders({ children, banner, ungated }: AppProvidersProps) {
  const [client] = React.useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        {banner}
        <SessionProvider ungated={ungated}>
          <ConfirmProvider>
            <TypedConfirmProvider>{children}</TypedConfirmProvider>
          </ConfirmProvider>
        </SessionProvider>
        <Toaster />
      </ThemeProvider>
    </QueryClientProvider>
  );
}
