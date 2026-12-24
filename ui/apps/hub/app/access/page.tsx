import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { AccessPage } from '../../components/access/access-page';

/**
 * /access/: SSH access, VPN devices and Sign-in history (the old #access
 * tab). ?section=, ?sub= and the sub-sections' parameters are runtime
 * data, so the page reads them from the query string: the export
 * pre-renders the fallback and the browser renders the page
 * (useSearchParams needs this boundary).
 */
export default function AccessRoute() {
  return (
    <div id="tab-access">
      <div id="access-root">
        <Suspense fallback={<Skeleton className="m-4 h-32" />}>
          <AccessPage />
        </Suspense>
      </div>
    </div>
  );
}
