import * as React from 'react';
import { cn } from '@portcullis/ui';

/**
 * <OverviewCard title action?>: one of the Overview's cards (the mockup's
 * section.card): a region named by its h2, with an optional action at the
 * h2's right (Containers' Refresh).
 */
export function OverviewCard({
  title,
  action,
  className,
  children,
  ...props
}: Omit<React.HTMLAttributes<HTMLElement>, 'title'> & { title: string; action?: React.ReactNode }) {
  const headingId = React.useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cn('min-w-0 rounded-lg border border-border bg-surface p-4', className)}
      {...props}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
