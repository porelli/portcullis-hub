'use client';

import { EmptyState, useRoles } from '@portcullis/ui';

/**
 * /setup/: the old Setup tab (people.html's #pd-panel-setup), for
 * administrators. Anyone else who types the address gets the note, and no
 * request is made (roles are a hint: the Hub still refuses).
 */
export default function SetupPage() {
  const { admin } = useRoles();
  return (
    <div data-panel="setup">
      <section className="p-4 md:p-6">
        <h1 className="mb-4 text-xl font-semibold">Setup</h1>
        {admin ? (
          <EmptyState title="Built in Plan 9d" headingLevel={2} />
        ) : (
          <p role="note" className="text-text-muted">
            Setup is for administrators.
          </p>
        )}
      </section>
    </div>
  );
}
