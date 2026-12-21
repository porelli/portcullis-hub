'use client';

import * as React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import { Button } from './button';

type ConfirmOptions = {
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
};

// Global registry for the confirm function
let globalConfirmFn: ((options: ConfirmOptions) => Promise<boolean>) | null = null;

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [options, setOptions] = React.useState<ConfirmOptions | null>(null);
  const resolveRef = React.useRef<((value: boolean) => void) | null>(null);

  const confirmFn = React.useCallback((opts: ConfirmOptions): Promise<boolean> => {
    // Resolve any pending promise with false before opening new one
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }

    return new Promise((resolve) => {
      setOptions(opts);
      setIsOpen(true);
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

  const handleConfirm = React.useCallback(() => {
    if (resolveRef.current) {
      resolveRef.current(true);
      resolveRef.current = null;
    }
    setIsOpen(false);
    setOptions(null);
  }, []);

  const handleCancel = React.useCallback(() => {
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
    setIsOpen(false);
    setOptions(null);
  }, []);

  return (
    <>
      {children}
      <Dialog open={isOpen} onOpenChange={(open) => !open && handleCancel()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{options?.title}</DialogTitle>
            <DialogDescription>{options?.body}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={handleCancel}>
              Cancel
            </Button>
            <Button variant={options?.danger ? 'danger' : 'default'} onClick={handleConfirm}>
              {options?.confirmLabel || 'Confirm'}
            </Button>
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
