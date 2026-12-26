'use client';

import { EmptyState } from '@portcullis/ui';

/** A page its sub-plan hasn't built yet: its heading, then "Built in Plan <plan>". */
export function Placeholder({ title, plan }: { title: string; plan: string }) {
  return (
    <section className="p-4 md:p-6">
      <h1 className="mb-4 text-xl font-semibold">{title}</h1>
      <EmptyState title={`Built in Plan ${plan}`} headingLevel={2} />
    </section>
  );
}
