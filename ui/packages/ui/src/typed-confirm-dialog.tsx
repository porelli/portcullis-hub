'use client';

import * as React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import { Button } from './button';
import { Label } from './label';
import { Input } from './input';
import { Mono } from './mono';

type TypedConfirmOptions = {
  expected: string;
  title: string;
  body: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  note?: React.ReactNode;
  onApprove?: () => Promise<void>;
  hooks?: {
    dialog?: string;
    input?: string;
    phrase?: string;
    approve?: string;
    cancel?: string;
  };
};

// Global registry for the typedConfirm function
let globalTypedConfirmFn: ((options: TypedConfirmOptions) => Promise<boolean>) | null = null;

export function TypedConfirmProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [options, setOptions] = React.useState<TypedConfirmOptions | null>(null);
  const [inputValue, setInputValue] = React.useState('');
  const [isBusy, setIsBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const resolveRef = React.useRef<((value: boolean) => void) | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const typedConfirmFn = React.useCallback((opts: TypedConfirmOptions): Promise<boolean> => {
    // Resolve any pending promise with false before opening a new one
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }

    return new Promise((resolve) => {
      setOptions(opts);
      setInputValue('');
      setIsOpen(true);
      setIsBusy(false);
      setError(null);
      resolveRef.current = resolve;
    });
  }, []);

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

  const handleConfirm = React.useCallback(() => {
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
    setIsBusy(true);
    setError(null);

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
        }
      });
  }, [options]);

  const handleCancel = React.useCallback(() => {
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
    setIsOpen(false);
    setOptions(null);
    setInputValue('');
    setIsBusy(false);
    setError(null);
  }, []);

  const isMatch = options?.expected === inputValue;

  const dialogProps = options?.hooks?.dialog ? { [`data-${options.hooks.dialog}`]: '' } : {};
  const inputProps = options?.hooks?.input ? { [`data-${options.hooks.input}`]: '' } : {};
  const phraseProps = options?.hooks?.phrase ? { [`data-${options.hooks.phrase}`]: '' } : {};
  const approveProps = options?.hooks?.approve ? { [`data-${options.hooks.approve}`]: '' } : {};
  const cancelProps = options?.hooks?.cancel ? { [`data-${options.hooks.cancel}`]: '' } : {};

  return (
    <>
      {children}
      <Dialog open={isOpen} onOpenChange={(open) => !open && handleCancel()}>
        <DialogContent {...dialogProps}>
          <DialogHeader>
            <DialogTitle>{options?.title}</DialogTitle>
            {/* A div, not Radix's <p>: a rich body holds paragraphs and lists. */}
            <DialogDescription asChild>
              <div>{options?.body}</div>
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="cf-typed">
                Type{' '}
                <Mono {...phraseProps}>{options?.expected}</Mono>{' '}
                to confirm
              </Label>
              <Input
                ref={inputRef}
                id="cf-typed"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={options?.expected}
                disabled={isBusy}
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                {...inputProps}
              />
              {options?.note && <div className="text-sm text-muted-foreground">{options.note}</div>}
            </div>
          </div>
          {error && (
            <div role="alert" className="text-sm text-danger-text">
              {error}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={handleCancel} {...cancelProps}>
              {options?.cancelLabel || 'Cancel'}
            </Button>
            <Button
              id="cf-approve"
              variant={options?.danger ? 'danger' : 'default'}
              onClick={handleConfirm}
              disabled={!isMatch || isBusy}
              {...approveProps}
            >
              {options?.confirmLabel || 'Confirm'}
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
