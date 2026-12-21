'use client';

/**
 * The Hub's root page (ruling R8). The fresh-auth callback has already run
 * by now: /freshauth-callback.js is the first script of every page
 * (packages/ui/src/freshauth/callback.ts), so a popup's ?code&state is gone
 * from the URL before the session request this page waits for. Then an old
 * hash link (#apps/<id>, #settings/…, and the Users & Groups ones, which go
 * to people.<domain>) is replaced by its new route (@portcullis/routes'
 * legacy.json: nothing renders), and only then the page renders.
 */
import * as React from 'react';
import { useLegacyRedirect } from '@portcullis/ui';
import { replaceLocation } from './navigate';
import { Placeholder } from './placeholder';

export function HubHome() {
  const target = useLegacyRedirect('hub');

  React.useLayoutEffect(() => {
    if (target !== null) replaceLocation(target);
  }, [target]);

  if (target !== null) return null;
  return <Placeholder title="Overview" />;
}
