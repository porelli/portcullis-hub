import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { GroupsEntry } from './groups-entry';

/**
 * /groups/ (the list) and /groups/?name=<group>[&pick=<person>] (a group's
 * page, Plan 9c). The export pre-renders the fallback; the browser reads
 * the query (useSearchParams needs this boundary).
 */
export default function GroupsPage() {
  return (
    <div data-panel="groups">
      <Suspense fallback={<Skeleton className="m-4 h-32" />}>
        <GroupsEntry />
      </Suspense>
    </div>
  );
}
