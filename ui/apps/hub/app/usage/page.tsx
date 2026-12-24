import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { UsagePage } from '../../components/usage/usage-page';

/**
 * /usage/: who uses how much (the old #usage tab), polled every 15 s while
 * shown. ?view= is runtime data, so the page reads it from the query
 * string: the export pre-renders the fallback and the browser renders the
 * page (useSearchParams needs this boundary).
 */
export default function UsageRoute() {
  return (
    <div id="usage-root">
      <Suspense fallback={<Skeleton className="m-4 h-32" />}>
        <UsagePage />
      </Suspense>
    </div>
  );
}
