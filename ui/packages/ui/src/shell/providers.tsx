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

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <SessionProvider>
          <ConfirmProvider>
            <TypedConfirmProvider>{children}</TypedConfirmProvider>
          </ConfirmProvider>
        </SessionProvider>
        <Toaster />
      </ThemeProvider>
    </QueryClientProvider>
  );
}
