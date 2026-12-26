'use client';

/**
 * A Copy button for an id, a URL or a command (web/myai.js copyBtn and
 * copy()): it copies its value byte for byte, then reads "Copied", "Copy
 * failed" or "Select and copy" (no clipboard here) for 1.5 s, also said
 * through a polite live region. Not a write: copying works while
 * impersonating.
 */
import * as React from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@portcullis/ui';

export const COPY_NOTE_MS = 1500;

export interface CopyButtonProps {
  value: string;
  /** What is copied, for the name "Copy <what>" (the value when none). */
  what?: string;
}

export function CopyButton({ value, what }: CopyButtonProps) {
  const [note, setNote] = React.useState('');
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);

  const say = (t: string) => {
    clearTimeout(timer.current);
    setNote(t);
    timer.current = setTimeout(() => setNote(''), COPY_NOTE_MS);
  };

  const copy = () => {
    let p: Promise<void> | undefined;
    try {
      p = navigator.clipboard?.writeText(value);
    } catch {
      p = undefined;
    }
    if (!p) {
      say('Select and copy');
      return;
    }
    p.then(
      () => say('Copied'),
      () => say('Copy failed')
    );
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        data-mai-copy={value}
        aria-label={'Copy ' + (what || value)}
        onClick={copy}
        className="shrink-0"
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        <Copy className="h-4 w-4" aria-hidden="true" />
        {note || 'Copy'}
      </Button>
      <span className="sr-only" aria-live="polite">
        {note}
      </span>
    </>
  );
}
