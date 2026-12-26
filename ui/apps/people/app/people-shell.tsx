'use client';

import { AppProviders, PeopleShell as Shell } from '@portcullis/ui';

/** people.<domain>'s chrome (@portcullis/ui's PeopleShell) inside the app's providers. */
export function PeopleShell({ children }: { children: React.ReactNode }) {
  return (
    <AppProviders>
      <Shell>{children}</Shell>
    </AppProviders>
  );
}
