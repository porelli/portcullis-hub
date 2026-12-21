import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { Instance } from './instance';

/**
 * /apps/instance/?id=<instance>: ids are runtime data, so the page reads
 * them from the query string. The export pre-renders the fallback; the
 * browser renders the instance (useSearchParams needs this boundary).
 */
export default function InstancePage() {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-32" />}>
      <Instance />
    </Suspense>
  );
}
