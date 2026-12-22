'use client';

import { EmptyState, NotFound, useQueryParam } from '@portcullis/ui';
import { InstanceUpdatesCard } from '../../../components/updates/instance-updates-card';

export function Instance() {
  const id = useQueryParam('id');
  const tab = useQueryParam('tab');
  if (!id) return <NotFound what="instance" />;
  return (
    <section className="p-4 md:p-6">
      <h1 className="mb-4 truncate font-mono text-xl font-semibold" title={id}>
        {id}
      </h1>
      {/* Plan 3 moves the card into the instance page's tab bar. */}
      {tab === 'updates' ? (
        <InstanceUpdatesCard id={id} />
      ) : (
        <EmptyState title="Instance page is coming" description="This page is not built yet." />
      )}
    </section>
  );
}
