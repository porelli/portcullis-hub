'use client';

/**
 * A Copy button for an id, a URL or a command (web/myai.js copyBtn and
 * copy()): it copies its value byte for byte, then "Copied", "Copy failed"
 * or "Select and copy" (no clipboard here) shows beside it for 1.5 s, in a
 * polite live region (the button keeps its words, so its name still holds
 * them). Not a write: copying works while impersonating.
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
        Copy
      </Button>
      {/* Beside the button, not in it: its name stays "Copy <what>" (WCAG 2.5.3). */}
      <span className="text-xs text-text-muted empty:hidden" aria-live="polite" data-mai-copied="">
        {note}
      </span>
    </>
  );
}
