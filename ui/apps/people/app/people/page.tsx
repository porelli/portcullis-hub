import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { PeopleEntry } from './people-entry';

/**
 * /people/?name=<person>[&action=…] (9b) or /people/?action=new&… (9a): the
 * People tab's routes (data-panel="people"). The export pre-renders the
 * fallback; the browser reads the query (useSearchParams needs this boundary).
 */
export default function PeopleRoutePage() {
  return (
    <div data-panel="people">
      <Suspense fallback={<Skeleton className="m-4 h-32" />}>
        <PeopleEntry />
      </Suspense>
    </div>
  );
}
