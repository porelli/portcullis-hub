'use client';

/**
 * <ApplySwitch checked label onApply locked? lockedCode? describedBy?>: a
 * plain on/off switch that applies at once (mockup notes, choice 3; the
 * mockups' `sw`): sign-in methods, the AI master switch, SSH access.
 *
 *   - role="switch" with aria-checked, built on <Button write> (disabled
 *     with READ_ONLY_REASON while impersonating); label is its name, and
 *     "on" / "off" is shown beside the track (never colour alone);
 *   - a click calls onApply(!checked) at once (a fresh sign-in may start
 *     inside it); while it runs the switch is busy and keeps its old
 *     state; it resolves the toast's words ("Password is switched on."),
 *     or nothing for no toast;
 *   - a refusal shows inline under it (role="alert", never a toast) and
 *     the switch stays as it was; a failure without text (a cancelled
 *     sign-in) shows nothing;
 *   - locked: disabled, with <LockedReason> under it (aria-describedby).
 */
import * as React from 'react';
import { Button, cn, toast } from '@portcullis/ui';
import { InUseNote } from './in-use-note';
import { LockedReason } from './locked-reason';
import { isInUse, shownRefusal, type Refusal } from '../../lib/hub-settings/refusal';

export interface ApplySwitchProps {
  checked: boolean;
  /** The switch's accessible name, e.g. "Password". */
  label: string;
  /** Applies next; resolves the success toast's words (none: no toast); rejects with the refusal. */
  onApply: (next: boolean) => Promise<string | void | undefined>;
  /** Why it can't be switched (the LockedReason's reason); set: the switch is disabled. */
  locked?: string;
  /** The lock's refusal code (data-locked), e.g. last_admin_method. */
  lockedCode?: string;
  /** More ids for aria-describedby (e.g. the row's own note). */
  describedBy?: string;
}

export function ApplySwitch({ checked, label, onApply, locked, lockedCode, describedBy }: ApplySwitchProps) {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<Refusal | null>(null);
  const lockId = React.useId();
  const live = React.useRef(true);
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const onClick = () => {
    if (busy || locked) return;
    setError(null);
    setBusy(true);
    // No await before onApply: a fresh sign-in inside it opens in the click.
    let p: Promise<string | void | undefined>;
    try {
      p = Promise.resolve(onApply(!checked));
    } catch (err) {
      p = Promise.reject(err);
    }
    p.then(
      (words) => {
        if (!live.current) return;
        setBusy(false);
        if (words) toast.success(words);
      },
      (err: unknown) => {
        if (!live.current) return;
        setBusy(false);
        setError(shownRefusal(err));
      }
    );
  };

  const described = [describedBy, locked ? lockId : undefined].filter(Boolean).join(' ') || undefined;
  return (
    <div className="min-w-0">
      <Button
        write
        type="button"
        variant="ghost"
        size="sm"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-busy={busy ? true : undefined}
        aria-describedby={described}
        disabled={busy || !!locked}
        onClick={onClick}
        className="sw gap-2.5 px-1"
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
        <LockedReason id={lockId} code={lockedCode}>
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
