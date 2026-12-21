'use client';

/**
 * The Hub's root page (ruling R8). The fresh-auth callback has already run
 * by now: /freshauth-callback.js is the first script of every page
 * (packages/ui/src/freshauth/callback.ts), so a popup's ?code&state is gone
 * from the URL before the session request this page waits for. Then the
 * old Users & Groups deep links go to people.<domain> (legacy-redirect.ts:
 * nothing renders), and only then the page renders.
 */
import * as React from 'react';
import { useSession } from '@portcullis/ui';
import { peopleRedirect } from './legacy-redirect';
import { replaceLocation } from './navigate';
import { Placeholder } from './placeholder';

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}
const hashNow = () => window.location.hash.slice(1);
const noHash = () => '';

export function HubHome() {
  const { people_url: peopleURL } = useSession();
  const hash = React.useSyncExternalStore(subscribe, hashNow, noHash);
  const frag = peopleRedirect(hash);

  React.useLayoutEffect(() => {
    if (frag !== null) replaceLocation(peopleURL + frag);
  }, [frag, peopleURL]);

  if (frag !== null) return null;
  return <Placeholder title="Overview" />;
}
