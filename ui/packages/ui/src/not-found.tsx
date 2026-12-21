'use client';

import * as React from 'react';
import { cn } from './lib/utils';

export interface NotFoundProps extends React.HTMLAttributes<HTMLDivElement> {
  what?: string;
}

export function NotFound({ what = 'Page', className, ...props }: NotFoundProps) {
  return (
    <div className={cn('flex flex-col items-center justify-center p-8 text-center', className)} {...props}>
      <h2 className="text-2xl font-bold text-text">{what} not found</h2>
      <p className="mt-2 text-text-muted">The {what.toLowerCase()} you&apos;re looking for doesn&apos;t exist.</p>
    </div>
  );
}
