'use client';

/**
 * The session context on its own (no components), so Button can read
 * useCanWrite() without importing the provider and its dependencies.
 */
import * as React from 'react';
import type { Session } from '@portcullis/api';
import { ChromeContext } from './chrome-context';

/** The reason a write is refused while an admin is signed in as someone else. */
export const READ_ONLY_REASON = 'Read-only while impersonating';

/** null outside a SessionProvider (or before the session has loaded). */
export const SessionContext = React.createContext<Session | null>(null);

/**
 * false while the session is an impersonation: the Hub refuses every write
 * then (RefuseWhileImpersonated), so the UI disables them and says why.
 * Fails closed: false without a session (outside a provider of the
 * chrome's facts, ChromeContext: SessionProvider or the VPN page's own,
 * which render their children only once the session is loaded).
 */
export function useCanWrite(): boolean {
  const chrome = React.useContext(ChromeContext);
  return chrome !== null && !chrome.impersonation;
}
