'use client';

import { useRoles } from '@portcullis/ui';
import { SetupPage as AdminSetup } from '../../components/setup/setup-page';

/**
 * /setup/: the old Setup tab (people.html's #pd-panel-setup), for
 * administrators. Anyone else who types the address gets the note, and no
 * request is made (roles are a hint: the Hub still refuses).
 */
export default function SetupPage() {
  const { admin } = useRoles();
  return (
    <div data-panel="setup">
      <section className="min-w-0 space-y-4 p-4 md:p-6">
        {admin ? (
          <AdminSetup />
        ) : (
          <>
            <h1 className="mb-4 text-xl font-semibold">Setup</h1>
            <p role="note" className="text-text-muted">
              Setup is for administrators.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
