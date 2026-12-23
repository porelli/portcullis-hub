'use client';

/**
 * <StatusBadge status>: an instance's status as a soft badge, a dot and
 * its words (never colour alone). <CompatBadge compat>: the runtime
 * verdict's badge (the old data-compat-badge), shown for a limited or
 * refused verdict only.
 */
import * as React from 'react';
import type { Compat } from '@portcullis/api';
import { cn } from '@portcullis/ui';
import type { InstStatus, StatusDot, StatusTone } from '../../lib/apps/model';

const TONE: Record<StatusTone, string> = {
  success: 'border-success/50 text-text',
  warn: 'border-warn/60 text-warn-text',
  danger: 'border-danger/60 text-danger-text',
  info: 'border-info/50 text-text',
  muted: 'border-border text-text-muted',
  accent: 'border-accent/60 text-text',
};

const DOT: Record<StatusDot, string> = {
  running: 'bg-success',
  partial: 'bg-warn',
  stopped: 'bg-danger',
  busy: 'bg-accent motion-safe:animate-pulse',
  none: '',
};

const SOFT = 'inline-flex items-center gap-1.5 rounded-full border bg-surface-2 px-2.5 py-0.5 text-xs font-medium';

export function StatusBadge({ status, className }: { status: InstStatus; className?: string }) {
  return (
    <span className={cn(SOFT, TONE[status.tone], className)} data-status-tone={status.tone}>
      {status.dot !== 'none' && <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT[status.dot])} aria-hidden="true" />}
      {status.text}
    </span>
  );
}

/** The verdict's words (marketplace.html, instance-overview.html). */
export function compatWords(c: Compat | undefined | null): { text: string; tone: StatusTone } | null {
  if (!c) return null;
  if (c.status === 'refused') return { text: "can't run here", tone: 'danger' };
  if (c.status === 'degraded' || c.status === 'limited') return { text: 'works, with limits', tone: 'warn' };
  return null;
}

export function CompatBadge({ compat }: { compat: Compat | undefined | null }) {
  const w = compatWords(compat);
  if (!w || !compat) return null;
  return (
    <span className={cn(SOFT, TONE[w.tone])} data-compat-badge={compat.status}>
      {w.text}
    </span>
  );
}
