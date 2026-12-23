import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { AppsPage } from '../../components/apps/apps-page';

/**
 * /apps/: the installed apps. ?filter=<template> is runtime data, so the
 * page reads it from the query string: the export pre-renders the
 * fallback and the browser renders the list (useSearchParams needs this
 * boundary).
 */
export default function AppsRoute() {
  return (
    <div id="tab-apps">
      <Suspense fallback={<Skeleton className="m-4 h-32" />}>
        <AppsPage />
      </Suspense>
    </div>
  );
}
