'use client';

/** A command (exact text) with Copy, as an <li> (the SSH card's CopyLine). */
import * as React from 'react';
import { Copy } from 'lucide-react';
import { Button, Mono } from '@portcullis/ui';

export function CopyLine({ text, hook }: { text: string; hook?: Record<`data-${string}`, string> }) {
  const [note, setNote] = React.useState('');
  const copy = () => {
    const failed = () => setNote('Select the command and copy it.');
    try {
      const p = navigator.clipboard?.writeText(text);
      if (!p) failed();
      else p.then(() => setNote('Copied.'), failed);
    } catch {
      failed();
    }
  };
  return (
    <li className="list-none space-y-1">
      <div className="flex min-w-0 items-start gap-2 rounded border border-border bg-surface-2 p-2">
        <pre {...hook} className="min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-all font-mono text-xs">
          <Mono>{text}</Mono>
        </pre>
        <Button type="button" variant="ghost" size="sm" onClick={copy} aria-label="Copy the command">
          <Copy className="size-4" aria-hidden="true" />
          Copy
        </Button>
      </div>
      <p role="status" className="text-xs text-text-muted">
        {note}
      </p>
    </li>
  );
}
