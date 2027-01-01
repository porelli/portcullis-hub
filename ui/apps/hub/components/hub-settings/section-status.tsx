'use client';

/**
 * The Settings header's status line (mockup notes, choice 2: "the page
 * subtitle is a one-line status of the tab"). The shown section sets it
 * with useSectionStatus(text), e.g. "7 methods, 5 on · 6 templates, the
 * default is Strong (4.0 / 5) · root is signed in as alice (26 min left)";
 * undefined (its data still loading) keeps "Loading…", and the line goes
 * back to "Loading…" when the section unmounts.
 *
 * <SectionStatusProvider> holds it; <SectionStatusLine> draws it
 * (`<p data-settings-status>`). Outside a provider the hook does nothing.
 */
import * as React from 'react';

const SetContext = React.createContext<((t: string | undefined) => void) | null>(null);
const TextContext = React.createContext<string | undefined>(undefined);

export function SectionStatusProvider({ children }: { children: React.ReactNode }) {
  const [text, setText] = React.useState<string | undefined>(undefined);
  return (
    <SetContext.Provider value={setText}>
      <TextContext.Provider value={text}>{children}</TextContext.Provider>
    </SetContext.Provider>
  );
}

export function SectionStatusLine() {
  const text = React.useContext(TextContext);
  return (
    <p data-settings-status="" className="min-h-5 text-sm text-text-muted">
      {text ?? 'Loading…'}
    </p>
  );
}

/**
 * Sets the header's status line while the calling section is mounted.
 * Layout effects: the line changes in the same commit as the section, so
 * it never reads "Loading…" beside a loaded body (a passive effect runs
 * after the paint when a read lands, and the line lagged a frame).
 */
export function useSectionStatus(text: string | undefined): void {
  const set = React.useContext(SetContext);
  React.useLayoutEffect(() => {
    set?.(text);
  }, [set, text]);
  React.useLayoutEffect(() => {
    if (!set) return;
    return () => set(undefined);
  }, [set]);
}
