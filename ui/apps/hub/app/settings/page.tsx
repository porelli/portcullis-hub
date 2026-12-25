import { Suspense } from 'react';
import { Skeleton } from '@portcullis/ui';
import { SettingsPage } from '../../components/hub-settings/settings-page';

/**
 * /settings/: the Hub's Settings (the old #tab-settings): eight sections in
 * tabs. ?section= and the sections' deep-link parameters are runtime data,
 * so the page reads them from the query string: the export pre-renders the
 * fallback and the browser renders the page (useSearchParams needs this
 * boundary).
 */
export default function SettingsRoute() {
  return (
    <div id="tab-settings">
      <Suspense fallback={<Skeleton className="m-4 h-32" />}>
        <SettingsPage />
      </Suspense>
    </div>
  );
}
