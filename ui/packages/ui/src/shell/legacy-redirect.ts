'use client';

/**
 * useLegacyRedirect(app): where this root page sends an old hash link
 * (@portcullis/routes' legacy.json), or null to render. It follows the hash
 * as it changes (the old pages routed on hashchange too). The caller does
 * the location.replace and renders nothing while this is non-null.
 *
 * Page order (ruling R8): /freshauth-callback.js has already scrubbed a
 * popup's ?code&state before the session request this hook needs (for
 * people_url); redirectLegacyHash refuses while either is still there.
 */
import * as React from 'react';
import { redirectLegacyHash, type App } from '@portcullis/routes';
import { useSession } from './session';

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
const hashNow = () => window.location.hash;
const noHash = () => '';

export function useLegacyRedirect(app: App): string | null {
  const { people_url: peopleURL } = useSession();
  const hash = React.useSyncExternalStore(subscribe, hashNow, noHash);
  if (!hash) return null;
  const { search, protocol } = window.location;
  return redirectLegacyHash({ hash, search, protocol }, { app, peopleURL });
}
