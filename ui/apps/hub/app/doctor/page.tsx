import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { DoctorPage } from '../../components/doctor/doctor-page';

/**
 * /doctor/: every finding, by severity, with its fixes. ?fp=&fix= (a link
 * to one finding) and ?instance= are runtime data, so the page reads them
 * from the query string: the export pre-renders the fallback and the
 * browser renders the page (useSearchParams needs this boundary).
 */
export default function DoctorRoute() {
  return (
    <div id="doctor-root">
      <Suspense fallback={<Skeleton className="m-4 h-32" />}>
        <DoctorPage />
      </Suspense>
    </div>
  );
}
