'use client';

import { usePathname } from 'next/navigation';
import { AppProviders, ImpersonationBanner, isBarePath, LeaveGuardProvider, PeopleShell as Shell } from '@portcullis/ui';

/**
 * people.<domain>'s chrome (@portcullis/ui's PeopleShell) inside the app's
 * providers. The impersonation banner sits above the session gate (its
 * unknown state draws when the session read fails); the bare Stop page has
 * none (mockups' stop_page) and is not gated on the session (it draws
 * "Checking…" and the failed read itself).
 */
export function PeopleShell({ children }: { children: React.ReactNode }) {
  const bare = isBarePath(usePathname() ?? '/');
  return (
    <AppProviders banner={bare ? undefined : <ImpersonationBanner />} ungated={bare}>
      {/* Inside AppProviders: its ConfirmProvider draws the leave dialog (Plan 9d: Setup's dirty field rows). */}
      <LeaveGuardProvider>
        <Shell>{children}</Shell>
      </LeaveGuardProvider>
    </AppProviders>
  );
}
