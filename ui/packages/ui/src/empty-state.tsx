'use client';

import * as React from 'react';
import { cn } from './lib/utils';

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
  /** The title's heading level (default 3): the level after the page's own headings. */
  headingLevel?: 2 | 3 | 4;
}

export function EmptyState({ title = 'No items', description, headingLevel = 3, className, children, ...props }: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className={cn('flex flex-col items-center justify-center p-8 text-center', className)} {...props}>
      <Heading className="text-lg font-semibold text-text">{title}</Heading>
      {description && <p className="mt-2 text-sm text-text-muted">{description}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}
