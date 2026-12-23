'use client';

/**
 * The op error dialog (#op-modal, the old showOpError): a synchronous
 * OpError answer, an action that failed outside a tracked operation. It
 * says "<id>: <op> failed" (#op-modal-title), then the error (with "—
 * rolled back: …" when the previous state was put back), the hint with
 * its Open Settings (<OpHint>), and compose's Output as a <details>
 * (#op-modal-body); Close (data-op-error-close, in #op-modal-actions) is
 * focused and gives the focus back to what had it, the button that failed.
 *
 * showOpError(err, id) opens it from anywhere under <OpErrorDialogHost>
 * (mounted by <OpProgressProvider>); hasOpError(err) tells an OpError from
 * a plain refusal, which stays inline.
 */
import * as React from 'react';
import { ApiError, type OpErrorDetails } from '@portcullis/api';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@portcullis/ui';
import { OpHint } from './op-hint';

interface Shown {
  id: string;
  message: string;
  details: OpErrorDetails;
  returnFocus: HTMLElement | null;
}

let open: ((s: Shown) => void) | null = null;

/** An ApiError whose JSON body named its op (an OpError answer). */
export function hasOpError(err: unknown): err is ApiError & { details: OpErrorDetails & { op: string } } {
  return err instanceof ApiError && !!err.details?.op;
}

/**
 * Opens the op error dialog for instance id's failed action. returnFocus
 * (default: what has the focus now) gets the focus back on Close.
 */
export function showOpError(err: ApiError, id: string, returnFocus?: HTMLElement | null): void {
  if (!open) throw new Error('showOpError needs an <OpErrorDialogHost>');
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  open({
    id,
    message: err.message,
    details: err.details ?? {},
    returnFocus: returnFocus !== undefined ? returnFocus : active instanceof HTMLElement ? active : null,
  });
}

function Output({ text }: { text: string }) {
  const ref = React.useRef<HTMLPreElement>(null);
  // The end of compose's output is where it failed (the old dialog scrolled there).
  React.useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer select-none" style={{ minHeight: 'var(--pc-touch)' }}>
        Output
      </summary>
      <pre
        ref={ref}
        // Focusable: the keyboard can scroll it (axe scrollable-region-focusable).
        tabIndex={0}
        aria-label="Output"
        className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 font-mono text-xs [overflow-wrap:anywhere] focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {text}
      </pre>
    </details>
  );
}

export function OpErrorDialogHost() {
  // The last error stays drawn while the dialog closes.
  const [shown, setShown] = React.useState<Shown | null>(null);
  const [isOpen, setOpen] = React.useState(false);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const returnTo = React.useRef<HTMLElement | null>(null);

  React.useEffect(() => {
    open = (s) => {
      returnTo.current = s.returnFocus;
      setShown(s);
      setOpen(true);
    };
    return () => {
      open = null;
    };
  }, []);

  const close = React.useCallback(() => setOpen(false), []);
  const d = shown?.details;

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && close()}>
      {shown && d && (
        <DialogContent
          id="op-modal"
          // Important: cn doesn't merge, and DialogContent's own max-w-lg stays in the list.
          className="max-w-2xl!"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            closeRef.current?.focus();
          }}
          onCloseAutoFocus={(e) => {
            const el = returnTo.current;
            returnTo.current = null;
            if (el && el.isConnected) {
              e.preventDefault();
              el.focus();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">
              <span id="op-modal-title">
                {shown.id}: {d.op || 'operation'} failed
              </span>
            </DialogTitle>
          </DialogHeader>
          <div id="op-modal-body" className="flex min-w-0 flex-col gap-3">
            <DialogDescription className="text-sm text-text [overflow-wrap:anywhere]">
              {shown.message}
              {d.rolled_back ? ' — rolled back: the previous state was put back.' : ''}
            </DialogDescription>
            <OpHint record={d} instance={shown.id} onLeave={close} />
            {d.output && <Output text={d.output} />}
          </div>
          <DialogFooter id="op-modal-actions">
            <Button ref={closeRef} variant="outline" size="lg" data-op-error-close="" onClick={close}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
