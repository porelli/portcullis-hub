'use client';

import * as React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import { Button } from './button';

type ConfirmOptions = {
  title: string;
  body: React.ReactNode;
  /** The approve button's words (a node: words that follow the body's
   * state, e.g. a picker's); null: no approve button. */
  confirmLabel?: React.ReactNode;
  cancelLabel?: string;
  /** Extra classes on the dialog's content (e.g. a bottom sheet below md). */
  className?: string;
  danger?: boolean;
  onApprove?: () => Promise<void>;
  /**
   * How onApprove's rejection shows, as typedConfirm's (e.g. an in_use
   * refusal with its users linked); the node carries its own role="alert".
   * Without it: the message as text. ctx.cancel closes the dialog as
   * Cancel does (a link in the refusal calls it before it navigates).
   */
  refusal?: (err: unknown, ctx: { cancel: () => void }) => React.ReactNode;
  /** Each `name` (data-name="") or `name=value` (data-name="value"). */
  hooks?: {
    dialog?: string;
    approve?: string;
    cancel?: string;
  };
  ack?: {
    label: React.ReactNode;
    hook?: string;
  };
};

/**
 * A hook: `name` (data-name="") or `name=value` (data-name="value", e.g.
 * the old UI's data-signin-action="impact-apply"), as typedConfirm's.
 */
function hookAttr(hook: string | undefined): Record<string, string> {
  if (!hook) return {};
  const eq = hook.indexOf('=');
  return eq < 0 ? { [`data-${hook}`]: '' } : { [`data-${hook.slice(0, eq)}`]: hook.slice(eq + 1) };
}

// Global registry for the confirm function
let globalConfirmFn: ((options: ConfirmOptions) => Promise<boolean>) | null = null;

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [options, setOptions] = React.useState<ConfirmOptions | null>(null);
  const [isBusy, setIsBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // options.refusal's view of the last rejection (shown in place of error's text).
  const [refused, setRefused] = React.useState<{ node: React.ReactNode } | null>(null);
  const [isAckTicked, setIsAckTicked] = React.useState(false);
  const resolveRef = React.useRef<((value: boolean) => void) | null>(null);
  const cancelButtonRef = React.useRef<HTMLButtonElement>(null);
  // What had the focus when it opened: it gets it back on close (Radix
  // returns it only to a Dialog.Trigger, and this dialog has none).
  const openerRef = React.useRef<HTMLElement | null>(null);

  const confirmFn = React.useCallback((opts: ConfirmOptions): Promise<boolean> => {
    // Resolve any pending promise with false before opening new one
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;

    return new Promise((resolve) => {
      setOptions(opts);
      setIsOpen(true);
      setIsBusy(false);
      setError(null);
      setRefused(null);
      setIsAckTicked(false);
      resolveRef.current = resolve;
    });
  }, []);

  // Register the confirm function globally
  React.useEffect(() => {
    globalConfirmFn = confirmFn;
    return () => {
      globalConfirmFn = null;
    };
  }, [confirmFn]);

  const handleCancel = React.useCallback(() => {
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
    setIsOpen(false);
    setOptions(null);
    setIsBusy(false);
    setError(null);
    setRefused(null);
    setIsAckTicked(false);
  }, []);

  const handleConfirm = React.useCallback(() => {
    const { onApprove, confirmLabel } = options || {};

    // If confirmLabel is null, there's no approve button, so this shouldn't be called
    if (confirmLabel === null) {
      return;
    }
    // Defence in depth: the approve button is disabled until the ack is
    // ticked, and nothing else (Enter, a script) approves without it.
    if (options?.ack && !isAckTicked) {
      return;
    }

    if (!onApprove) {
      // Simple confirm without onApprove
      if (resolveRef.current) {
        resolveRef.current(true);
        resolveRef.current = null;
      }
      setIsOpen(false);
      setOptions(null);
      setError(null);
      setRefused(null);
      return;
    }

    // Capture this invocation's resolver before calling onApprove
    const thisResolver = resolveRef.current;

    // Call onApprove synchronously
    setIsBusy(true);
    setError(null);
    setRefused(null);

    // Still synchronous (a fresh sign-in starts inside the click); a
    // synchronous throw ends like a rejection, never leaving it busy.
    let promise: Promise<void>;
    try {
      promise = onApprove();
    } catch (err) {
      promise = Promise.reject(err);
    }

    promise
      .then(() => {
        // Only proceed if this is still the current invocation
        if (resolveRef.current === thisResolver && thisResolver) {
          thisResolver(true);
          resolveRef.current = null;
          setIsOpen(false);
          setOptions(null);
          setIsBusy(false);
          setError(null);
          setRefused(null);
        }
      })
      .catch((err: unknown) => {
        // Only proceed if this is still the current invocation
        if (resolveRef.current === thisResolver) {
          setIsBusy(false);
          if (options?.refusal) {
            setError(null);
            setRefused({ node: options.refusal(err, { cancel: handleCancel }) });
            return;
          }
          const message = err instanceof Error ? err.message : 'An error occurred';
          const truncated = message.length > 200 ? message.slice(0, 200) : message;
          setError(truncated);
        }
      });
  }, [options, isAckTicked, handleCancel]);

  const dialogProps = hookAttr(options?.hooks?.dialog);
  const approveProps = hookAttr(options?.hooks?.approve);
  const cancelProps = hookAttr(options?.hooks?.cancel);

  const hasApproveButton = options?.confirmLabel !== null;
  const ackCheckboxId = React.useId();
  const ackHookProps = options?.ack?.hook ? { [`data-${options.ack.hook}`]: '' } : {};
  const isApproveDisabled = isBusy || (options?.ack && !isAckTicked);

  return (
    <>
      {children}
      <Dialog open={isOpen} onOpenChange={(open) => !open && handleCancel()}>
        <DialogContent
          {...dialogProps}
          className={options?.className}
          // The safe choice has the initial focus, never the first tabbable
          // (the ack's checkbox comes before Cancel).
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cancelButtonRef.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            const el = openerRef.current;
            openerRef.current = null;
            // Only when nobody else placed the focus meanwhile (it is still in the dialog, or nowhere).
            const a = document.activeElement;
            const free = !a || a === document.body || (e.target instanceof Node && e.target.contains(a));
            if (el && el.isConnected && free) {
              e.preventDefault();
              el.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{options?.title}</DialogTitle>
            {/* A div, not Radix's <p>: a rich body holds paragraphs and lists. */}
            <DialogDescription asChild>
              <div>{options?.body}</div>
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div role="alert" className="text-sm text-danger-text">
              {error}
            </div>
          )}
          {refused ? refused.node : null}
          {options?.ack && (
            <div className="flex items-start gap-3">
              <input
                type="checkbox"
                id={ackCheckboxId}
                checked={isAckTicked}
                onChange={(e) => {
                  setIsAckTicked(e.target.checked);
                }}
                className="rounded border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
                style={{ minWidth: 'var(--pc-touch)', minHeight: 'var(--pc-touch)' }}
                {...ackHookProps}
              />
              <label htmlFor={ackCheckboxId} className="text-sm leading-tight pt-2">
                {options.ack.label}
              </label>
            </div>
          )}
          <DialogFooter>
            <Button
              ref={cancelButtonRef}
              variant="outline"
              onClick={handleCancel}
              {...cancelProps}
            >
              {options?.cancelLabel || 'Cancel'}
            </Button>
            {hasApproveButton && (
              <Button
                id="cf-approve"
                variant={options?.danger ? 'danger' : 'default'}
                onClick={handleConfirm}
                disabled={isApproveDisabled}
                {...approveProps}
              >
                {options?.confirmLabel || 'Confirm'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function confirm(options: ConfirmOptions): Promise<boolean> {
  if (!globalConfirmFn) {
    throw new Error('confirm must be used within ConfirmProvider');
  }
  return globalConfirmFn(options);
}
