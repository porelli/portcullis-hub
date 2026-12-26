'use client';

import { BaseProviders } from '@portcullis/ui/vpn';
import { VPNSessionProvider } from '../lib/session';
import { VPNShell } from './vpn-shell';

/**
 * The providers without the full session (BaseProviders: no /api/session),
 * the reduced VPN session, then the chrome.
 */
export function VPNProviders({ children }: { children: React.ReactNode }) {
  return (
    <BaseProviders>
      <VPNSessionProvider>
        <VPNShell>{children}</VPNShell>
      </VPNSessionProvider>
    </BaseProviders>
  );
}
