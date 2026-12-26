'use client';

/** <HistoryCard>: a person's History (the audit log), when can.history (administrators). */
import * as React from 'react';
import { DirHistory } from '../history/dir-history';

export function HistoryCard({ user }: { user: string }) {
  const scope = React.useMemo(() => ({ user }), [user]);
  return (
    <div id="pp-history">
      <DirHistory
        scope={scope}
        headingId="pd-pp-hist-h"
        title="History"
        sub={`Changes to ${user}’s account and memberships, newest first (the audit log).`}
      />
    </div>
  );
}
