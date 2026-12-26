'use client';

/**
 * people.<domain>'s root page. As on the Hub's (ruling R8): the fresh-auth
 * callback has already scrubbed the URL, then an old hash link of this page
 * (#people/<name>, #groups/<g>, #users/<name>?password|invite, #invite?…,
 * the old tabs) is replaced by its new route (@portcullis/routes'
 * legacy.json: nothing renders), and only then the page renders.
 */
import * as React from 'react';
import { useLegacyRedirect } from '@portcullis/ui';
import { replaceLocation } from './navigate';
import { Placeholder } from './placeholder';

export function PeopleHome() {
  const target = useLegacyRedirect('people');

  React.useLayoutEffect(() => {
    if (target !== null) replaceLocation(target);
  }, [target]);

  if (target !== null) return null;
  return <Placeholder title="People" plan="9a" />;
}
