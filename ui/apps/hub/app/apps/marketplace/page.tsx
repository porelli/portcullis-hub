import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { MarketplacePage } from '../../../components/marketplace/marketplace-page';

/**
 * /apps/marketplace/: add an app. ?filter=<category> and ?id=<template>
 * are runtime data, so the page reads them from the query string: the
 * export pre-renders the fallback and the browser renders the cards
 * (useSearchParams needs this boundary).
 */
export default function MarketplaceRoute() {
  return (
    <div id="mkt-root">
      <Suspense fallback={<Skeleton className="m-4 h-32" />}>
        <MarketplacePage />
      </Suspense>
    </div>
  );
}
