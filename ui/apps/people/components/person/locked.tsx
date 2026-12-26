'use client';

import * as React from 'react';
import { Lock } from 'lucide-react';
import { cn } from '@portcullis/ui';

/** A locked control's or card's reason, in words (the mockup's .locked9). */
export function Locked({ id, children, className }: { id?: string; children: React.ReactNode; className?: string }) {
  return (
    <div id={id} className={cn('locked9 mt-1 flex items-start gap-1.5 text-sm text-text-muted', className)}>
      <Lock className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}
