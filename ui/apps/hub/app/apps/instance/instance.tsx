'use client';

import { EmptyState, NotFound, useQueryParam } from '@portcullis/ui';

export function Instance() {
  const id = useQueryParam('id');
  if (!id) return <NotFound what="instance" />;
  return (
    <section className="p-4 md:p-6">
      <h1 className="mb-4 truncate font-mono text-xl font-semibold" title={id}>
        {id}
      </h1>
      <EmptyState title="Instance page is coming" description="This page is not built yet." />
    </section>
  );
}
