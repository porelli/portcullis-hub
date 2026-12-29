'use client';

/**
 * The Hub's root page (ruling R8). The fresh-auth callback has already run
 * by now: /freshauth-callback.js is the first script of every page
 * (packages/ui/src/freshauth/callback.ts), so a popup's ?code&state is gone
 * from the URL before the session request this page waits for. Then an old
 * hash link (#apps/<id>, #settings/…, and the Users & Groups ones, which go
 * to people.<domain>) is replaced by its new route (@portcullis/routes'
 * legacy.json). Anything else — no hash, an empty or unknown one — opens
 * Apps, as the old Hub did at its root: /apps/ with the query string kept.
 * Either way the entry is replaced (Back doesn't return here) and nothing
 * renders. While a fresh-auth ?code or state is still in the URL it goes
 * nowhere (the callback scrubs them first; this is the belt to that).
 */
import * as React from 'react';
import { useLegacyRedirect } from '@portcullis/ui';
import { replaceLocation } from './navigate';

/** Where / goes without an old link: Apps, the query kept; null while a fresh-auth code or state is there. */
function appsTarget(search: string): string | null {
  const q = new URLSearchParams(search);
  if (q.has('code') || q.has('state')) return null;
  return '/apps/' + search;
}

export function HubHome() {
  const target = useLegacyRedirect('hub');

  React.useLayoutEffect(() => {
    const to = target ?? appsTarget(window.location.search);
    if (to !== null) replaceLocation(to);
  }, [target]);

  return null;
}
