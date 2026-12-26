'use client';

/**
 * <ShownOnceSecret>: the mockup's oncebox (gen/pbase.py), the old UI's
 * .pd-secret: a one-time secret (a setup link, a password, a server
 * command) with Copy and Done.
 *
 * The value lives only in its props (the caller's React state): it is never
 * written to storage, the URL, the TanStack cache or a log. Done, Esc
 * (from inside the box), pagehide and unmount call onDone (once), which
 * must drop it.
 *
 * The input's id is fixed (pd-secret-value), so only one ShownOnceSecret
 * per page.
 *
 * People dialogs and sheets: Plan 1's Dialog / Sheet with
 * closeProps={PD_DIALOG_CLOSE} (the old data-act="dialog-close") and a title
 * with id={PD_DIALOG_TITLE_ID} (Radix labels the dialog with it).
 */
import * as React from 'react';
import { Copy, Lock } from 'lucide-react';
import { Button } from '../button';
import { Input } from '../input';
import { toast } from '../toast';
import { cn } from '../lib/utils';

/** The close control's hook on every people dialog and sheet. */
export const PD_DIALOG_CLOSE = { 'data-act': 'dialog-close' } as const;
/** The title id of every people dialog and sheet. */
export const PD_DIALOG_TITLE_ID = 'pd-dialog-title';

export type ShownOnceSecretProps = {
  title: React.ReactNode;
  value: string;
  meta?: React.ReactNode;
  /** Must drop the value (called once: Done, Esc, pagehide or unmount). */
  onDone: () => void;
  extra?: React.ReactNode;
  /** A monospace value (default true). */
  mono?: boolean;
};

export function ShownOnceSecret({ title, value, meta, onDone, extra, mono = true }: ShownOnceSecretProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const onDoneRef = React.useRef(onDone);
  React.useLayoutEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  const doneRef = React.useRef(false);
  const titleId = React.useId();

  const finish = React.useCallback(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDoneRef.current();
  }, []);

  // A new value is a new secret: its own Done.
  React.useEffect(() => {
    doneRef.current = false;
  }, [value]);

  // StrictMode's test unmount is followed at once by a mount of the same
  // instance: the unmount's finish waits a tick, and that mount calls it off.
  const unmounting = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => {
    clearTimeout(unmounting.current);
    unmounting.current = undefined;
    window.addEventListener('pagehide', finish);
    return () => {
      window.removeEventListener('pagehide', finish);
      unmounting.current = setTimeout(finish, 0);
    };
  }, [finish]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Copied.');
    } catch {
      // The browser refused: the value is selected, to copy by hand.
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    }
  };

  return (
    <section
      role="region"
      // Esc only from inside the box: an Esc that closes another menu or
      // dialog elsewhere on the page keeps the secret.
      onKeyDown={(e) => {
        if (e.key === 'Escape') finish();
      }}
      aria-label="One-time secret"
      className="rounded-lg border border-border bg-surface-2 p-4"
    >
      <div className="mb-2 flex items-center gap-2">
        <Lock className="h-4 w-4" aria-hidden="true" />
        <b id={titleId} className="pd-secret-title">
          {title}
        </b>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          ref={inputRef}
          id="pd-secret-value"
          readOnly
          value={value}
          aria-labelledby={titleId}
          className={cn('min-w-0 flex-1', mono && 'font-mono')}
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button
          type="button"
          size="sm"
          data-act="copy-secret"
          onClick={() => void copy()}
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
          Copy
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-act="hide-secret"
          onClick={finish}
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          Done
        </Button>
      </div>
      {meta ? <div className="pd-secret-meta mt-1.5 text-sm text-text-muted">{meta}</div> : null}
      {extra}
    </section>
  );
}
