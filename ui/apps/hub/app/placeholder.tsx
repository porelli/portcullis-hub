'use client';

import { EmptyState } from '@portcullis/ui';

/** A section that isn't built yet (plan 1 foundation). */
export function Placeholder({ title }: { title: string }) {
  return (
    <section className="p-4 md:p-6">
      <h1 className="mb-4 text-xl font-semibold">{title}</h1>
      <EmptyState title={`${title} is coming`} description="This section is not built yet." />
    </section>
  );
}
