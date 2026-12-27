'use client';

/**
 * <ChromeContext>: the only session facts the shared chrome and hooks read
 * (PeopleChrome, the link banner, useCanWrite, useDay, usePeopleFresh), so
 * the same chrome runs on the full GET /api/session (SessionProvider) and on
 * the VPN page's reduced GET /vpn/api/session (Plan 9g's VPNSessionProvider)
 * alike.
 */
import * as React from 'react';
import type { Session, SessionImpersonation } from '@portcullis/api';

export type Chrome = {
  user: string;
  peopleURL: string;
  timeZone: string;
  impersonation: SessionImpersonation | null;
  /** Ask the Hub for the session again (the banner, once the impersonation is ending). */
  reread?: () => void;
};

/** null outside a provider (or before its session has loaded). */
export const ChromeContext = React.createContext<Chrome | null>(null);

/** The chrome's session facts. Only valid below a provider that has loaded its session. */
export function useChrome(): Chrome {
  const chrome = React.useContext(ChromeContext);
  if (!chrome) throw new Error('useChrome() needs a session provider above it');
  return chrome;
}

/** The four facts from a full Session. */
export function chromeOf(session: Session, reread?: () => void): Chrome {
  return {
    user: session.user,
    peopleURL: session.people_url,
    timeZone: session.time_zone || 'UTC',
    impersonation: session.impersonation ?? null,
    reread,
  };
}
