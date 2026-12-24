'use client';

/**
 * <LockedReason id? code? children>: why a control can't be switched off,
 * on the page under it, never a tooltip (mockup notes, choice 4; the old
 * UI's "why?" title): the lock icon and "Can't be switched off: <reason>."
 * The control it explains is disabled with aria-describedby={id}.
 * data-locked carries the refusal's code (e.g. last_admin_method).
 */
import * as React from 'react';
import { Lock } from 'lucide-react';

export interface LockedReasonProps {
  /** The id the locked control's aria-describedby points at. */
  id?: string;
  /** The refusal code behind the lock (data-locked). */
  code?: string;
  /** The reason, e.g. "the last administrators sign in with it, and Strong needs it". */
  children: React.ReactNode;
}

export function LockedReason({ id, code, children }: LockedReasonProps) {
  // One full stop: a reason that already ends with one gets no second.
  const reason = typeof children === 'string' ? children.replace(/\.+\s*$/, '') : children;
  return (
    <p id={id} data-locked={code} className="lockt mt-1 flex items-start gap-1.5 text-xs text-text-muted">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        Can&apos;t be switched off: {reason}.
      </span>
    </p>
  );
}
