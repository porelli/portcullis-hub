'use client';

/**
 * A write on a group's page (the old groupAct / settled): run(fn, okWords)
 * awaits the write, then either shows the "saved, not applied yet" note
 * (9b's appliedNote, kept until the next write on this page; no success
 * toast) or toasts okWords and clears the note; the answer's warnings are
 * warn toasts. A refusal is thrown back to the caller, which shows it
 * inline. Afterwards every read of the page is fetched again.
 */
import * as React from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { invalidateDirectory, toast } from '@portcullis/ui';
import { appliedNote, type AppliedNote } from '../../lib/applied';
import { dirHistoryKey } from '../history/dir-history';

export const groupUsesKey = (g: string) => ['group-uses', g] as const;
export const MAIL_SETTINGS_KEY = ['mail-settings'] as const;

type NoteState = { note: AppliedNote | null; setNote: (n: AppliedNote | null) => void };

const NoteContext = React.createContext<NoteState | null>(null);

/** Holds the page's "not applied yet" note for every card of one group's page. */
export function GroupNoteProvider({ children }: { children: React.ReactNode }) {
  const [note, setNote] = React.useState<AppliedNote | null>(null);
  const value = React.useMemo(() => ({ note, setNote }), [note]);
  return React.createElement(NoteContext.Provider, { value }, children);
}

/** The page's note ({note: null} outside a provider). */
export function useGroupNote(): NoteState {
  return React.useContext(NoteContext) || { note: null, setNote: () => {} };
}

/** Every read a group's page shows, fetched again. */
export function invalidateGroup(qc: QueryClient, group: string): Promise<unknown> {
  return Promise.all([
    invalidateDirectory(qc),
    qc.invalidateQueries({ queryKey: groupUsesKey(group) }),
    qc.invalidateQueries({ queryKey: dirHistoryKey({ group }) }),
    qc.invalidateQueries({ queryKey: MAIL_SETTINGS_KEY }),
  ]);
}

export type WriteAnswer = { applied?: unknown; why?: unknown; why_code?: unknown; warnings?: unknown } | undefined;

/** The answer's warnings, as text (anything else dropped). */
export function warningsOf(res: WriteAnswer): string[] {
  const w = res && Array.isArray(res.warnings) ? res.warnings : [];
  return w.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
}

export function useGroupAct(group: string) {
  const qc = useQueryClient();
  const { setNote } = useGroupNote();
  const settle = React.useCallback(
    (res: WriteAnswer, okWords: string) => {
      const n = appliedNote(res);
      if (n) setNote(n);
      else {
        setNote(null);
        if (okWords) toast.success(okWords);
      }
      for (const w of warningsOf(res)) toast.warning(w);
    },
    [setNote]
  );
  const run = React.useCallback(
    async <T extends WriteAnswer>(fn: () => Promise<T>, okWords: string): Promise<T> => {
      const res = await fn();
      settle(res, okWords);
      void invalidateGroup(qc, group);
      return res;
    },
    [qc, group, settle]
  );
  return { run, settle, invalidate: () => invalidateGroup(qc, group) };
}
