'use client';

/**
 * Settings → Sign-in's reads and the end of every write (contract §8.1).
 *
 * - useSignIn(): GET /api/signin at ['signin']; useImpersonations(): GET
 *   /api/impersonations at ['impersonations'], read on its own so its
 *   failure shows in its card only. Neither polls: they are read on open
 *   and again after each write (afterChange) or on Try again.
 * - usePreview(draft): POST /api/signin/templates/preview for the
 *   editor's draft, PREVIEW_MS after its last edit and again whenever the
 *   ['signin'] view changes (a method switched elsewhere changes what the
 *   draft can meet). Each run takes the next sequence number, which is in
 *   its query key ['signin-preview', seq]: an answer for an older draft
 *   lands in a key nobody observes and is dropped. Never cached (gcTime 0).
 *   The answer is shown only for the draft it is for: while a run is due
 *   or in flight it is {pending: true} without a preview.
 * - afterChange(qc, ch?): every Sign-in write ends here, done (with its
 *   SignInChange, or none for a 204) — see its comment.
 *
 * The section's notes (the last change's warnings and "Restarting to
 * apply the change: <ids>", or "Limits saved.") live in the React Query
 * cache at NOTES_KEY = ['signin-notes'], a root key of their own so that
 * invalidating ['signin'] never wipes them. Read them with
 * useSignInNotes(); afterChange writes them, setSignInNotes(qc, notes)
 * sets others (e.g. the limits' "Limits saved."). They stay until the next
 * write replaces them.
 */
import * as React from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type ImpersonationsView,
  type RuleNode,
  type SignInChange,
  type SignInView,
  type TemplatePreview,
} from '@portcullis/api';
import { invalidateSettingsCounts } from '../attention';

export const SIGNIN_KEY = ['signin'] as const;
export const IMPERSONATIONS_KEY = ['impersonations'] as const;
export const NOTES_KEY = ['signin-notes'] as const;
export const PREVIEW_KEY = 'signin-preview';

/** The preview runs this long after the last edit. */
export const PREVIEW_MS = 300;

const readSignIn = async () => unwrap<SignInView>(await api.GET('/api/signin', {}));

/** GET /api/signin. */
export function useSignIn() {
  return useQuery({ queryKey: SIGNIN_KEY, queryFn: readSignIn });
}

/** GET /api/impersonations (its own read: a failure stays in its card). */
export function useImpersonations() {
  return useQuery({
    queryKey: IMPERSONATIONS_KEY,
    queryFn: async () => unwrap<ImpersonationsView>(await api.GET('/api/impersonations', {})),
  });
}

const NO_NOTES: string[] = [];

/** The section's notes (see the top of this file). */
export function useSignInNotes(): string[] {
  const { data } = useQuery({
    queryKey: NOTES_KEY,
    // Only ever set by hand: reading it answers what is there.
    queryFn: ({ client }) => client.getQueryData<string[]>(NOTES_KEY) ?? NO_NOTES,
    initialData: NO_NOTES,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data;
}

export function setSignInNotes(qc: QueryClient, notes: string[]): void {
  qc.setQueryData(NOTES_KEY, notes);
}

/** A change's notes: its warnings, then "Restarting to apply the change: <ids>". */
export function notesOf(ch?: SignInChange | null): string[] {
  const notes: string[] = [];
  if (ch) {
    for (const w of ch.warnings || []) notes.push(w);
    if ((ch.restarts || []).length) notes.push('Restarting to apply the change: ' + ch.restarts.join(', '));
  }
  return notes;
}

/**
 * The end of every Sign-in write that was done: the change's notes become
 * the section's notes (none without a change), ch.view is written into
 * ['signin'] as it came, or — without one — ['signin'] is read again (a
 * failed read rejects, so the caller can say "Saved, but the sign-in
 * settings couldn't be read again: …"), and the Settings counts are read
 * again in every case (ledger ruling R4).
 */
export async function afterChange(qc: QueryClient, ch?: SignInChange | null): Promise<void> {
  setSignInNotes(qc, notesOf(ch));
  try {
    if (ch && ch.view) qc.setQueryData(SIGNIN_KEY, ch.view);
    else await qc.invalidateQueries({ queryKey: SIGNIN_KEY, exact: true }, { throwOnError: true });
  } finally {
    void invalidateSettingsCounts(qc);
  }
}

/** The editor's draft: id only for a saved template. */
export interface PreviewDraft {
  id?: string;
  name: string;
  rule: RuleNode;
}

export interface PreviewState {
  preview?: TemplatePreview;
  pending: boolean;
  error?: string;
}

/** The preview's body: {id?, name? (trimmed, left out when empty), rule}. */
function bodyOf(d: PreviewDraft): { id?: string; name?: string; rule: RuleNode } {
  const body: { id?: string; name?: string; rule: RuleNode } = { rule: d.rule };
  const name = (d.name || '').trim();
  if (name) body.name = name;
  if (d.id) body.id = d.id;
  return body;
}

/** The preview of the editor's draft (see the top of this file); null = no editor, nothing asked. */
export function usePreview(draft: PreviewDraft | null): PreviewState {
  const key = draft ? JSON.stringify(bodyOf(draft)) : '';
  // Observes ['signin'] without reading it: a new view runs the preview again.
  const { dataUpdatedAt: version } = useQuery({ queryKey: SIGNIN_KEY, queryFn: readSignIn, enabled: false });
  const seq = React.useRef(0);
  const [asked, setAsked] = React.useState<{ key: string; version: number; seq: number } | null>(null);

  React.useEffect(() => {
    if (!key) return;
    const timer = setTimeout(() => setAsked({ key, version, seq: ++seq.current }), PREVIEW_MS);
    return () => clearTimeout(timer);
  }, [key, version]);

  const current = asked && asked.key === key && asked.version === version ? asked : null;
  const q = useQuery({
    queryKey: [PREVIEW_KEY, current ? current.seq : 0],
    enabled: !!current,
    queryFn: async () =>
      unwrap<TemplatePreview>(
        await api.POST('/api/signin/templates/preview', { body: JSON.parse(current!.key) as ReturnType<typeof bodyOf> })
      ),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  if (!key) return { pending: false };
  if (!current || q.isPending) return { pending: true };
  if (q.isError) return { pending: false, error: q.error instanceof Error ? q.error.message : String(q.error) };
  return { pending: false, preview: q.data };
}
