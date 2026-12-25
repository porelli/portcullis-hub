'use client';

/**
 * <FolderDialog title sub busy onClose closeLabel actions note>: the frame
 * of every shared-folder dialog (was web/folders.js's #folder-modal: the
 * assignment preview here, Undo / Re-check in Task 6). Plan 2's Dialog,
 * a bottom sheet below md, mounted while open:
 *
 * - the content is #folder-modal-box (role="dialog", aria-modal), titled
 *   title with the sub-line sub;
 * - the body (data-fd-body) scrolls and is focusable (tabIndex 0), so
 *   the keyboard can scroll it when nothing in it takes the focus;
 * - the ✕ and the footer's Close (closeLabel: "Cancel" before anything
 *   ran) carry data-fd-close; the footer (data-fd-actions) holds the
 *   note, Close, then actions; Close has the initial focus (the safe
 *   choice);
 * - while busy (an apply runs) nothing closes it: Esc, a click outside,
 *   the ✕ and Close do nothing, and both buttons are disabled. The result
 *   stays until the admin closes it.
 */
import * as React from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, cn } from '@portcullis/ui';
import { PHONE } from '../../ssh/code-dialog';

export interface FolderDialogProps {
  title: React.ReactNode;
  sub?: React.ReactNode;
  /** An apply runs: the dialog can't close. */
  busy: boolean;
  onClose: () => void;
  /** The footer's close button ("Close" by default). */
  closeLabel?: string;
  /** The footer's buttons after Close (Apply). */
  actions?: React.ReactNode;
  /** The footer's note, before the buttons. */
  note?: React.ReactNode;
  children: React.ReactNode;
}

export function FolderDialog({ title, sub, busy, onClose, closeLabel = 'Close', actions, note, children }: FolderDialogProps) {
  const closeRef = React.useRef<HTMLButtonElement>(null);
  // Drawn with each busy change: Radix calls this render's handlers.
  const close = () => {
    if (!busy) onClose();
  };
  const hold = (e: Event) => {
    if (busy) e.preventDefault();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent
        id="folder-modal-box"
        aria-modal="true"
        aria-busy={busy ? 'true' : 'false'}
        closeProps={{ 'data-fd-close': '', disabled: busy }}
        onEscapeKeyDown={hold}
        onPointerDownOutside={hold}
        onInteractOutside={hold}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          closeRef.current?.focus();
        }}
        // cn doesn't merge: DialogContent's own max-w-lg and grid stay, so the overrides are important.
        className={cn('flex! max-h-[90dvh] max-w-3xl! flex-col gap-0! p-0!', PHONE)}
      >
        <div className="border-b border-border p-4 pr-14">
          <DialogTitle className="leading-snug [overflow-wrap:anywhere]">{title}</DialogTitle>
          {sub ? <DialogDescription className="mt-1 [overflow-wrap:anywhere]">{sub}</DialogDescription> : null}
        </div>
        <div
          data-fd-body=""
          // Focusable: the keyboard can scroll a long plan or result whose
          // inputs are disabled (axe scrollable-region-focusable on a phone).
          tabIndex={0}
          role="region"
          aria-label="Details"
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
        >
          {children}
        </div>
        <div
          data-fd-actions=""
          className="flex flex-col-reverse gap-2 border-t border-border p-4 md:flex-row md:items-center md:justify-end"
        >
          {note ? <p className="text-sm text-text-muted md:mr-auto">{note}</p> : null}
          <Button ref={closeRef} type="button" variant="outline" data-fd-close="" disabled={busy} onClick={close}>
            {closeLabel}
          </Button>
          {actions}
        </div>
      </DialogContent>
    </Dialog>
  );
}
