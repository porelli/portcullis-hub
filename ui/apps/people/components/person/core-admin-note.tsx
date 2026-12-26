'use client';

/**
 * The built-in administrator's note (protected: core-admin; the old
 * CORE_ADMIN_NOTE, the mockup's core_admin_page): every group refuses it,
 * so it can't use any app.
 */

export const CORE_ADMIN_NOTE =
  'This is the built-in administrator. It manages Portcullis (apps, people, settings) but can’t be added to groups, so it can’t use your apps. To use apps, invite yourself as a regular person and add that account to the apps’ groups.';

/** The disabled Add to group's reason (described by #pd-core-admin-why). */
export const CORE_ADMIN_WHY = 'The built-in administrator can’t be added to groups.';

export function CoreAdminNote() {
  return (
    <div role="note" className="pd-core-admin rounded-md border border-warn bg-surface-2 p-3 text-sm text-warn-text">
      {CORE_ADMIN_NOTE}
    </div>
  );
}
