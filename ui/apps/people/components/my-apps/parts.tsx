'use client';

/**
 * My apps' small parts: a tag in words (never colour alone) and an inline
 * refusal (role="alert", the icon and the words, under what it concerns).
 */
import * as React from 'react';
import { XCircle } from 'lucide-react';
import { cn } from '@portcullis/ui';

export type Tone = 'off' | 'info' | 'warn' | 'ok' | 'bad';

const TONES: Record<Tone, string> = {
  off: 'border-border text-text-muted',
  info: 'border-info/50 text-text',
  warn: 'border-warn/60 text-warn-text',
  ok: 'border-success/50 text-success-text',
  bad: 'border-danger/60 text-danger-text',
};

/** A tag: its words, with an optional icon (aria-hidden). */
export function Tag({
  tone,
  icon: Icon,
  children,
  className,
  ...props
}: { tone: Tone; icon?: React.ComponentType<{ className?: string }> } & React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium',
        TONES[tone],
        className
      )}
      {...props}
    >
      {Icon ? <Icon className="h-3.5 w-3.5" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

/** An inline refusal under a field, row or card (the old .ferr). */
export function FieldError({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div role="alert" className="ferr mt-1 flex items-start gap-1.5 text-sm text-danger-text" {...props}>
      <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}
