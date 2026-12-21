'use client';

/**
 * The session context on its own (no components), so Button can read
 * useCanWrite() without importing the provider and its dependencies.
 */
import * as React from 'react';
import type { Session } from '@portcullis/api';

/** The reason a write is refused while an admin is signed in as someone else. */
export const READ_ONLY_REASON = 'Read-only while impersonating';

/** null outside a SessionProvider (or before the session has loaded). */
export const SessionContext = React.createContext<Session | null>(null);

/**
 * false while the session is an impersonation: the Hub refuses every write
 * then (RefuseWhileImpersonated), so the UI disables them and says why.
 * Outside a SessionProvider there is no impersonation to know of (true);
 * SessionProvider renders its children only once the session is loaded.
 */
export function useCanWrite(): boolean {
  const session = React.useContext(SessionContext);
  return !session?.impersonation;
}
