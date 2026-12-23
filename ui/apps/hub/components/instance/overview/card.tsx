import * as React from 'react';
import { cn } from '@portcullis/ui';

/**
 * <Card>: a simple card container for the Overview tab's sections (a rounded
 * border with padding and a background).
 */
export function Card({
  children,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('rounded-lg border border-stroke bg-bg p-4', className)}
      {...props}
    >
      {children}
    </div>
  );
}
