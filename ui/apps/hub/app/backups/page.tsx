import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { BackupsPage } from '../../components/backups/backups-page';

/**
 * /backups/: the core backup, the scheduled instance backups and every
 * instance archive. ?instance= and ?section=core are runtime data, so the
 * page reads them from the query string: the export pre-renders the
 * fallback and the browser renders the page (useSearchParams needs this
 * boundary).
 */
export default function BackupsRoute() {
  return (
    <div id="backups-root">
      <Suspense fallback={<Skeleton className="m-4 h-32" />}>
        <BackupsPage />
      </Suspense>
    </div>
  );
}
