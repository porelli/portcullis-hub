'use client';

/**
 * <OpProgressProvider>: one progress sheet for the whole Hub. Anything under
 * it opens an instance's operation with useOpProgress().open(instance,
 * opId); without an op id the sheet shows the instance's last operation.
 */
import * as React from 'react';
import { OpProgressSheet } from './op-progress-sheet';

export interface OpProgress {
  open(instance: string, opId?: string): void;
}

const OpProgressContext = React.createContext<OpProgress | null>(null);

export function OpProgressProvider({ children, progress }: { children: React.ReactNode; progress?: OpProgress }) {
  const [shown, setShown] = React.useState<{ instance: string; opId?: string } | null>(null);
  const defaultValue = React.useMemo<OpProgress>(() => ({ open: (instance, opId) => setShown({ instance, opId }) }), []);
  const value = progress ?? defaultValue;
  return (
    <OpProgressContext.Provider value={value}>
      {children}
      {!progress && shown && (
        // A new operation gets a fresh sheet (no confirm or notice carried over).
        <OpProgressSheet
          key={`${shown.instance}/${shown.opId ?? ''}`}
          instance={shown.instance}
          opId={shown.opId}
          onClose={() => setShown(null)}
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
