/**
 * <WarnNote>: Settings → Sign-in's amber note (the mockups' note warn):
 * the section's notes, the FIDO list's warning and the limits' warning.
 * Its children are text.
 */
import * as React from 'react';
import { AlertTriangle } from 'lucide-react';

export function WarnNote({ children, ...rest }: { children: React.ReactNode } & Record<`data-${string}`, string>) {
  return (
    <div {...rest} className="flex gap-2 rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-text">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}
