'use client';

import * as React from 'react';
import { cn } from './lib/utils';

export interface MonoProps extends React.HTMLAttributes<HTMLElement> {}

export function Mono({ className, ...props }: MonoProps) {
  return <code className={cn('font-mono text-sm', className)} {...props} />;
}
