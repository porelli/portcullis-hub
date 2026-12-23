'use client';

/**
 * <OpProgressProvider>: one progress sheet for the whole Hub. Anything under
 * it opens an instance's operation with useOpProgress().open(instance,
 * opId); without an op id the sheet shows the instance's last operation.
 * It also mounts the op error dialog's host (showOpError).
 */
import * as React from 'react';
import { OpErrorDialogHost } from './op-error-dialog';
import { OpProgressSheet } from './op-progress-sheet';

export interface OpProgress {
  open(instance: string, opId?: string): void;
  /** The sheet is open now on an operation of instance. */
  isOpen(instance: string): boolean;
}

const OpProgressContext = React.createContext<OpProgress | null>(null);

export function OpProgressProvider({ children }: { children: React.ReactNode }) {
  const [shown, setShown] = React.useState<{ instance: string; opId?: string } | null>(null);
  const shownRef = React.useRef(shown);
  React.useEffect(() => {
    shownRef.current = shown;
  }, [shown]);
  const value = React.useMemo<OpProgress>(
    () => ({
      open: (instance, opId) => setShown({ instance, opId }),
      isOpen: (instance) => shownRef.current?.instance === instance,
    }),
    []
  );
  return (
    <OpProgressContext.Provider value={value}>
      {children}
      <OpErrorDialogHost />
      {shown && (
        // A new operation gets a fresh sheet (no confirm or notice carried over).
        <OpProgressSheet
          key={`${shown.instance}/${shown.opId ?? ''}`}
          instance={shown.instance}
          opId={shown.opId}
          onClose={() => setShown(null)}
          onOpen={(opId) => setShown({ instance: shown.instance, opId })}
        />
      )}
    </OpProgressContext.Provider>
  );
}

export function useOpProgress(): OpProgress {
  const ctx = React.useContext(OpProgressContext);
  if (!ctx) throw new Error('useOpProgress needs an <OpProgressProvider>');
  return ctx;
}
