'use client';

/**
 * <AppProviders>: what every page of both apps sits in: one QueryClient,
 * the theme, the session (children render once it has loaded), the in-page
 * confirmation dialogs and the toaster. The VPN page uses BaseProviders
 * (the same without the session) and its own reduced session.
 */
import * as React from 'react';
import { BaseProviders, createQueryClient } from './base-providers';
import { SessionProvider } from './session';

export { createQueryClient };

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
  return (
    <BaseProviders banner={banner} gate={(inner) => <SessionProvider ungated={ungated}>{inner}</SessionProvider>}>
      {children}
    </BaseProviders>
  );
}
