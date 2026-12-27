'use client';

import * as React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import { Button } from './button';
import { Label } from './label';
import { Input } from './input';
import { Mono } from './mono';
import { useCanWrite } from './shell/session-context';

/**
 * A hook: `name` (data-name="") or `name=value` (data-name="value", the
 * old UI's data-inst-delete="1").
 */
function hookProps(hook: string | undefined): Record<string, string> {
  if (!hook) return {};
  const eq = hook.indexOf('=');
  return eq < 0 ? { [`data-${hook}`]: '' } : { [`data-${hook.slice(0, eq)}`]: hook.slice(eq + 1) };
}

/**
 * An opt-in choice row under the typed id (the delete's "Delete without a
 * backup"): a bordered checkbox row, off by default, red while ticked;
 * while ticked whenOn.note shows and the approve button says
 * whenOn.confirmLabel. onApprove receives whether it is ticked.
 */
export type TypedConfirmOption = {
  label: React.ReactNode;
  description: React.ReactNode;
  /** On the checkbox. */
  hook?: string;
  /** On whenOn.note. */
  noteHook?: string;
  whenOn: { note: React.ReactNode; confirmLabel: string };
};

export type TypedConfirmOptions = {
  expected: string;
  title: string;
  body: React.ReactNode;
  /** The approve button's words (a node: e.g. a lock icon before them). */
  confirmLabel?: React.ReactNode;
  cancelLabel?: string;
  danger?: boolean;
  /** Under the field; a function gets the typed value (e.g. "It doesn't match yet."). */
  note?: React.ReactNode | ((typed: string) => React.ReactNode);
  /** Extra classes on the dialog's content (e.g. a bottom sheet below md). */
  className?: string;
  option?: TypedConfirmOption;
  onApprove?: (r: { option: boolean }) => Promise<void>;
  /**
   * While onApprove runs, Cancel, Esc, × and outside clicks do nothing: the
   * dialog ends with onApprove's answer (a request that, cancelled, would
   * run untracked: the delete). Off, Cancel stays live while busy (a fresh
   * sign-in onApprove waits on can be given up).
   */
  holdWhileBusy?: boolean;
  /** The typed value matches once trimmed (the old UI's value.trim() === id). */
  trim?: boolean;
  /**
   * How onApprove's rejection shows (e.g. an in_use refusal with its users
   * linked); the node carries its own role="alert". Without it: the
   * message as text. ctx.cancel closes the dialog as Cancel does (a link
   * in the refusal calls it before it navigates).
   */
  refusal?: (err: unknown, ctx: { cancel: () => void }) => React.ReactNode;
  hooks?: {
    dialog?: string;
    input?: string;
    /** The input's id (and its label's htmlFor) in place of cf-typed. */
    id?: string;
    phrase?: string;
    approve?: string;
    cancel?: string;
    /** On the refusal's slot, drawn (empty) from the start. */
    result?: string;
  };
};

// Global registry for the typedConfirm function
let globalTypedConfirmFn: ((options: TypedConfirmOptions) => Promise<boolean>) | null = null;

export function TypedConfirmProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [options, setOptions] = React.useState<TypedConfirmOptions | null>(null);
  const [inputValue, setInputValue] = React.useState('');
  const [isBusy, setIsBusyState] = React.useState(false);
  // Read by Cancel / Esc / outside clicks, which must not end a
  // holdWhileBusy dialog while onApprove's request is in flight (it would
  // run untracked).
  const busyRef = React.useRef(false);
  const setIsBusy = React.useCallback((b: boolean, hold = false) => {
    busyRef.current = b && hold;
    setIsBusyState(b);
  }, []);
  const [error, setError] = React.useState<string | null>(null);
  // options.refusal's view of the last rejection (shown in place of error's text).
  const [refused, setRefused] = React.useState<{ node: React.ReactNode } | null>(null);
  const [optionOn, setOptionOn] = React.useState(false);
  const optionId = React.useId();
  // The approve is a write; so is the option it carries (read-only while impersonating).
  const canWrite = useCanWrite();
  const resolveRef = React.useRef<((value: boolean) => void) | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  // What had the focus when it opened: it gets it back on close (Radix
  // returns it only to a Dialog.Trigger, and this dialog has none).
  const openerRef = React.useRef<HTMLElement | null>(null);

  const typedConfirmFn = React.useCallback((opts: TypedConfirmOptions): Promise<boolean> => {
    // Resolve any pending promise with false before opening a new one
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;

    return new Promise((resolve) => {
      setOptions(opts);
      setInputValue('');
      setIsOpen(true);
      setIsBusy(false);
      setError(null);
      setOptionOn(false);
      resolveRef.current = resolve;
    });
  }, [setIsBusy]);

  // Register the typedConfirm function globally
  React.useEffect(() => {
    globalTypedConfirmFn = typedConfirmFn;
    return () => {
      globalTypedConfirmFn = null;
    };
  }, [typedConfirmFn]);

  // Focus input when dialog opens
  React.useEffect(() => {
    if (isOpen && inputRef.current) {
      // Small delay to ensure the dialog is fully rendered
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  const handleCancel = React.useCallback(() => {
    // Busy: the approve's request is in flight; the dialog ends with its answer.
    if (busyRef.current) return;
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
    setIsOpen(false);
    setOptions(null);
    setInputValue('');
    setIsBusy(false);
    setError(null);
    setOptionOn(false);
  }, [setIsBusy]);

  const isMatch = options?.expected === (options?.trim ? inputValue.trim() : inputValue);

  const handleConfirm = React.useCallback(() => {
    // Defence in depth (as ConfirmDialog's ack): the disabled button isn't the only gate.
    if (!isMatch) return;
    const { onApprove } = options || {};

    if (!onApprove) {
      // Simple confirm without onApprove
      if (resolveRef.current) {
        resolveRef.current(true);
        resolveRef.current = null;
      }
      setIsOpen(false);
      setOptions(null);
      setInputValue('');
      setError(null);
      return;
    }

    // Capture this invocation's resolver before calling onApprove
    const thisResolver = resolveRef.current;

    // Call onApprove synchronously
    setIsBusy(true, !!options?.holdWhileBusy);
    setError(null);

    // Still synchronous (a fresh sign-in starts inside the click); a
    // synchronous throw ends like a rejection, never leaving it busy.
    let promise: Promise<void>;
    try {
      promise = onApprove({ option: !!options?.option && optionOn });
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
          setInputValue('');
          setIsBusy(false);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        // Only proceed if this is still the current invocation
        if (resolveRef.current === thisResolver) {
          setIsBusy(false);
          const message = err instanceof Error ? err.message : 'An error occurred';
          const truncated = message.length > 200 ? message.slice(0, 200) : message;
          setError(truncated);
          setRefused(options?.refusal ? { node: options.refusal(err, { cancel: handleCancel }) } : null);
        }
      });
  }, [options, optionOn, isMatch, setIsBusy, handleCancel]);

  const inputId = options?.hooks?.id || 'cf-typed';
  const holding = isBusy && !!options?.holdWhileBusy;

  const dialogProps = hookProps(options?.hooks?.dialog);
  const inputProps = hookProps(options?.hooks?.input);
  const phraseProps = hookProps(options?.hooks?.phrase);
  const approveProps = hookProps(options?.hooks?.approve);
  const cancelProps = hookProps(options?.hooks?.cancel);
  const option = options?.option;
  const ticked = !!option && optionOn;
  const confirmLabel = ticked ? option.whenOn.confirmLabel : options?.confirmLabel || 'Confirm';
  const note = typeof options?.note === 'function' ? options.note(inputValue) : options?.note;

  return (
    <>
      {children}
      <Dialog open={isOpen} onOpenChange={(open) => !open && handleCancel()}>
        <DialogContent
          {...dialogProps}
          className={options?.className}
          closeProps={{ disabled: holding }}
          onEscapeKeyDown={(e) => busyRef.current && e.preventDefault()}
          onInteractOutside={(e) => busyRef.current && e.preventDefault()}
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
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              {/* A long phrase (a full fingerprint) wraps instead of overflowing a phone. */}
              <Label htmlFor={inputId} className="leading-normal">
                Type{' '}
                <Mono className="break-all" {...phraseProps}>
                  {options?.expected}
                </Mono>{' '}
                to confirm
              </Label>
              <Input
                ref={inputRef}
                id={inputId}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={options?.expected}
                disabled={isBusy}
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                {...inputProps}
              />
              {note ? <div className="text-sm text-text-muted">{note}</div> : null}
            </div>
            {option && (
              <div
                data-cf-option=""
                className={
                  'grid gap-2 rounded-md border p-2 ' + (ticked ? 'border-danger bg-danger/10' : 'border-border')
                }
              >
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    id={optionId}
                    checked={optionOn}
                    disabled={isBusy || !canWrite}
                    onChange={(e) => setOptionOn(e.target.checked)}
                    aria-describedby={optionId + '-d'}
                    className="shrink-0 rounded border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                    style={{ minWidth: 'var(--pc-touch)', minHeight: 'var(--pc-touch)' }}
                    {...hookProps(option.hook)}
                  />
                  <div className="min-w-0 pt-2 text-sm">
                    <label htmlFor={optionId} className={'font-medium' + (ticked ? ' text-danger-text' : '')}>
                      {option.label}
                    </label>
                    <div id={optionId + '-d'} className="text-text-muted">
                      {option.description}
                    </div>
                  </div>
                </div>
                {ticked && (
                  <div className="break-words text-sm font-medium text-danger-text" {...hookProps(option.noteHook)}>
                    {option.whenOn.note}
                  </div>
                )}
              </div>
            )}
          </div>
          {(() => {
            const shown = error ? (
              refused ? (
                refused.node
              ) : (
                <div role="alert" className="text-sm text-danger-text">
                  {error}
                </div>
              )
            ) : null;
            return options?.hooks?.result ? <div {...hookProps(options.hooks.result)}>{shown}</div> : shown;
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={handleCancel} disabled={holding} {...cancelProps}>
              {options?.cancelLabel || 'Cancel'}
            </Button>
            {/* A write (a delete, a move, a database upgrade): read-only while
                impersonating, however the dialog was opened. */}
            <Button
              write
              id="cf-approve"
              variant={options?.danger ? 'danger' : 'default'}
              onClick={handleConfirm}
              disabled={!isMatch || isBusy}
              {...approveProps}
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function typedConfirm(options: TypedConfirmOptions): Promise<boolean> {
  if (!globalTypedConfirmFn) {
    throw new Error('typedConfirm must be used within TypedConfirmProvider');
  }
  return globalTypedConfirmFn(options);
}
