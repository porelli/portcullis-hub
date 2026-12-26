'use client';

/**
 * <SignInStatus>: the Sign-in card's status line (data-msi-status) or a
 * method panel's (panel: data-msi-pstatus), role="status"; warn draws it
 * in the warn colour (the words carry the meaning).
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';

export interface SignInStatusProps {
  text: string;
  warn?: boolean;
  /** A method panel's line (data-msi-pstatus) instead of the card's (data-msi-status). */
  panel?: boolean;
  className?: string;
}

export function SignInStatus({ text, warn, panel, className }: SignInStatusProps) {
  const hook = panel ? { 'data-msi-pstatus': '' } : { 'data-msi-status': '' };
  return (
    <p
      {...hook}
      role="status"
      className={cn('min-h-[1lh] text-sm', warn ? 'text-warn-text' : 'text-text-muted', className)}
    >
      {text}
    </p>
  );
}
