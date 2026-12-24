'use client';

/**
 * <ApplySwitch checked label onApply locked? lockedCode? lockedLead?
 * describedBy? data-*? id?>: a plain on/off switch that applies at once
 * (mockup notes, choice 3; the mockups' `sw`): sign-in methods, the AI
 * master switch, SSH access.
 *
 *   - role="switch" with aria-checked, built on <Button write> (disabled
 *     with READ_ONLY_REASON while impersonating); label is its name, and
 *     "on" / "off" is shown beside the track (never colour alone); data-*
 *     props and id land on the switch element (the parity hooks);
 *   - a click calls onApply(!checked) at once (a fresh sign-in may start
 *     inside it); it resolves the toast's words ("Password is switched
 *     on."), nothing for no toast, or false for "not applied" (a confirm()
 *     inside onApply was cancelled): pending clears at once, no toast.
 *     While busy the switch is aria-disabled (clicks ignored), never
 *     natively disabled, so the focus stays on it. The switch is busy and keeps its old
 *     state until the caller's `checked` shows the applied value or the
 *     apply fails, and at most APPLY_FALLBACK_MS (5 s) after onApply
 *     resolved. Callers should refetch (or set checked) once onApply
 *     resolves: the fallback only ends a stuck busy, it never changes
 *     aria-checked;
 *   - a refusal shows inline under it (role="alert", never a toast) and
 *     the switch stays as it was; a cancelled sign-in shows nothing
 *     (shownRefusal). A fresh_auth_required refusal shows as its text: a
 *     switch whose write needs a proof starts useFreshThen() in onApply;
 *     no FreshNote retry here (ledgered);
 *   - locked: disabled, with <LockedReason> under it (aria-describedby).
 */
import * as React from 'react';
import { Button, cn, toast } from '@portcullis/ui';
import { InUseNote } from './in-use-note';
import { LockedReason } from './locked-reason';
import { hookProps, type HookProps } from './hook-props';
import { isInUse, shownRefusal, type Refusal } from '../../lib/hub-settings/refusal';

/** How long after onApply resolved the switch waits for checked to follow before it leaves busy. */
export const APPLY_FALLBACK_MS = 5000;

/** What onApply resolves: the toast's words, nothing (no toast), or false (not applied: a cancelled confirm). */
export type ApplyResult = string | false | void | undefined;

export type ApplySwitchProps = {
  checked: boolean;
  /** The switch's accessible name, e.g. "Password". */
  label: string;
  /**
   * Applies next; resolves the success toast's words (none: no toast), or
   * false when nothing was applied (the admin cancelled a confirm() inside
   * it: the switch leaves busy at once, no toast); rejects with the refusal.
   */
  onApply: (next: boolean) => Promise<ApplyResult>;
  /** Why it can't be switched (the LockedReason's reason); set: the switch is disabled. */
  locked?: string;
  /** The lock's refusal code (data-locked), e.g. last_admin_method. */
  lockedCode?: string;
  /** The LockedReason's lead (default "Can't be switched off"). */
  lockedLead?: string;
  /** More ids for aria-describedby (e.g. the row's own note). */
  describedBy?: string;
} & HookProps;

export function ApplySwitch({
  checked,
  label,
  onApply,
  locked,
  lockedCode,
  lockedLead,
  describedBy,
  ...rest
}: ApplySwitchProps) {
  // data-* hooks and an id, on the switch element itself.
  const hooks = hookProps(rest);
  // The value being applied; settled once onApply resolved. The switch
  // stays busy until the caller's checked shows it (or the apply fails),
  // so a second click can't send it again.
  const [pending, setPending] = React.useState<{ next: boolean; settled: boolean } | null>(null);
  if (pending && pending.settled && checked === pending.next) setPending(null);
  const busy = pending !== null;
  const [error, setError] = React.useState<Refusal | null>(null);
  const lockId = React.useId();
  const live = React.useRef(true);
  // The way out of busy when the caller's checked never shows the applied
  // value (a failed refetch, a server that kept the old one).
  const fallback = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopFallback = () => {
    if (fallback.current !== null) clearTimeout(fallback.current);
    fallback.current = null;
  };
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      stopFallback();
    };
  }, []);
  // The match (or a failure) cleared pending: the fallback isn't needed.
  React.useEffect(() => {
    if (pending === null) stopFallback();
  }, [pending]);

  const onClick = () => {
    if (busy || locked) return;
    const next = !checked;
    setError(null);
    setPending({ next, settled: false });
    // No await before onApply: a fresh sign-in inside it opens in the click.
    let p: Promise<ApplyResult>;
    try {
      p = Promise.resolve(onApply(next));
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then(
      (words) => {
        if (!live.current) return;
        // Not applied (a cancelled confirm): ready again at once, no toast.
        if (words === false) {
          setPending(null);
          stopFallback();
          return;
        }
        setPending((s) => (s ? { ...s, settled: true } : s));
        stopFallback();
        fallback.current = setTimeout(() => {
          fallback.current = null;
          if (live.current) setPending(null);
        }, APPLY_FALLBACK_MS);
        if (words) toast.success(words);
      },
      (err: unknown) => {
        if (!live.current) return;
        setPending(null);
        setError(shownRefusal(err));
      }
    );
  };

  const described = [describedBy, locked ? lockId : undefined].filter(Boolean).join(' ') || undefined;
  return (
    <div className="min-w-0">
      <Button
        {...hooks}
        write
        type="button"
        variant="ghost"
        size="sm"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-busy={busy ? true : undefined}
        aria-describedby={described}
        // Busy is aria-disabled (onClick ignores it), not disabled: the
        // focus stays on the switch. A lock is a real disabled.
        aria-disabled={busy && !locked ? true : undefined}
        disabled={!!locked}
        onClick={onClick}
        className="sw gap-2.5 px-1 aria-disabled:cursor-wait aria-disabled:opacity-50"
      >
        <span
          aria-hidden="true"
          className={cn(
            'relative inline-block h-5 w-9 shrink-0 rounded-full border transition-colors',
            checked ? 'border-accent bg-accent' : 'border-border bg-surface-2'
          )}
        >
          <span
            className={cn(
              'absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all',
              checked ? 'left-[18px] bg-accent-fg' : 'left-0.5 bg-text-muted'
            )}
          />
        </span>
        <span aria-hidden="true" className="text-sm font-medium">
          {checked ? 'on' : 'off'}
        </span>
      </Button>
      {locked ? (
        <LockedReason id={lockId} code={lockedCode} lead={lockedLead}>
          {locked}
        </LockedReason>
      ) : null}
      {error ? (
        isInUse(error) ? (
          <InUseNote refusal={error} />
        ) : (
          <p role="alert" className="mt-1 text-sm text-danger-text">
            {error.text}
          </p>
        )
      ) : null}
    </div>
  );
}
