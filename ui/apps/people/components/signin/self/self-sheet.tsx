'use client';

/**
 * <SelfSheet>: the frame of the Sign-in page's forms (the mockup's
 * sheet(): full screen below md): the title and sub line, the body, and
 * the sticky footer with its buttons. Closing (Esc, the ×, Cancel) calls
 * onClose, which drops whatever the form held.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import { PD_DIALOG_CLOSE, PD_DIALOG_TITLE_ID, Sheet, SheetContent, SheetDescription, SheetTitle } from '@portcullis/ui';

export interface SelfSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  sub: string;
  /** The sub line's id (aria-describedby). */
  subId: string;
  children: React.ReactNode;
  footer: React.ReactNode;
}

export function SelfSheet({ open, onClose, title, sub, subId, children, footer }: SelfSheetProps) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        closeProps={PD_DIALOG_CLOSE}
        aria-describedby={subId}
        className="flex w-full flex-col gap-0 overflow-y-auto p-0 max-md:inset-0 max-md:h-full max-md:w-full sm:max-w-lg"
      >
        <div className="border-b border-border p-4 pr-14">
          <SheetTitle id={PD_DIALOG_TITLE_ID}>{title}</SheetTitle>
          <SheetDescription id={subId}>{sub}</SheetDescription>
        </div>
        <div className="flex-1 space-y-3 p-4">{children}</div>
        <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-border bg-surface p-4">
          {footer}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** The lock line of a form that asks for a fresh sign-in. */
export function FreshLine({ children }: { children: React.ReactNode }) {
  return (
    <p className="freshline flex items-start gap-1.5 text-sm text-text-muted">
      <Lock className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** A refusal or a rule, inline (role="alert"). */
export function InlineAlert({ id, text }: { id?: string; text: string }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-sm text-danger-text">
      {text}
    </p>
  );
}

/** The message of a failure (an ApiError's text, a FreshAuthError's words; '' for a cancelled window). */
export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e ?? '');
}
