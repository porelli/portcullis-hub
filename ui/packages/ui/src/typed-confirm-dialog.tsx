'use client';

import * as React from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './dialog';
import { Button } from './button';
import { Label } from './label';
import { Input } from './input';

type TypedConfirmOptions = {
  expected: string;
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
};

// Global registry for the typedConfirm function
let globalTypedConfirmFn: ((options: TypedConfirmOptions) => Promise<boolean>) | null = null;

export function TypedConfirmProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = React.useState(false);
  const [options, setOptions] = React.useState<TypedConfirmOptions | null>(null);
  const [inputValue, setInputValue] = React.useState('');
  const resolveRef = React.useRef<((value: boolean) => void) | null>(null);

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

  const handleConfirm = React.useCallback(() => {
    if (resolveRef.current) {
      resolveRef.current(true);
      resolveRef.current = null;
    }
    setIsOpen(false);
    setOptions(null);
    setInputValue('');
  }, []);

  const handleCancel = React.useCallback(() => {
    if (resolveRef.current) {
      resolveRef.current(false);
      resolveRef.current = null;
    }
    setIsOpen(false);
    setOptions(null);
    setInputValue('');
  }, []);

  const isMatch = options?.expected === inputValue;

  return (
    <>
      {children}
      <Dialog open={isOpen} onOpenChange={(open) => !open && handleCancel()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{options?.title}</DialogTitle>
            <DialogDescription>{options?.body}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="cf-typed">Type to confirm</Label>
              <Input
                id="cf-typed"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                placeholder={options?.expected}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={handleCancel}>
              Cancel
            </Button>
            <Button
              id="cf-approve"
              variant={options?.danger ? 'danger' : 'default'}
              onClick={handleConfirm}
              disabled={!isMatch}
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
