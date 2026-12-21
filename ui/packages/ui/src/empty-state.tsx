'use client';

import * as React from 'react';
import { cn } from './lib/utils';

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  title?: string;
  description?: string;
}

export function EmptyState({ title = 'No items', description, className, children, ...props }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center p-8 text-center', className)} {...props}>
      <h3 className="text-lg font-semibold text-text">{title}</h3>
      {description && <p className="mt-2 text-sm text-text-muted">{description}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}
