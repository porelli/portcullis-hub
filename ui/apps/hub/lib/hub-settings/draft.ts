/**
 * A Settings card's draft (mockup notes, choice 3: each card has its own
 * Save and Discard, with "No changes" or "2 changes" beside them).
 *
 * useCardDraft(server, {guardKey, guardName, count?}) holds what the admin
 * edits, starting from the server's value:
 *
 *   - changes counts the top-level keys whose values differ (deep-equal on
 *     JSON-shaped values), or count(base, draft) when given;
 *   - a clean card adopts each refetched server value; a dirty one keeps
 *     its draft, and stale says the server's value changed meanwhile
 *     (Discard then loads it);
 *   - saved(fresh) makes fresh the new base and draft (the refetch that
 *     follows is adopted, the card being clean);
 *   - while changes > 0 the leave guard asks "Leave <guardName>?".
 *
 * Until the first server value arrives, draft is undefined and changes 0:
 * a card renders its body only once its query has data.
 */
import * as React from 'react';
import { useLeaveGuard } from '../../components/instance/leave-guard';
import { jsonEq } from '../settings/values';

export type CardDraft<T> = {
  draft: T;
  set: (patch: Partial<T>) => void;
  changes: number;
  /** true when the server's value changed while the card was dirty. */
  stale: boolean;
  discard: () => void;
  saved: (fresh: T) => void;
};

export type CardDraftOptions<T> = {
  guardKey: string;
  guardName: string;
  count?: (a: T, b: T) => number;
};

/** The footer's words: 0 → "No changes", 1 → "1 change", n → "<n> changes". */
export function changesWords(n: number): string {
  if (n <= 0) return 'No changes';
  return n === 1 ? '1 change' : `${n} changes`;
}

/** The top-level keys of a and b whose values differ (deep-equal). */
function countKeys<T extends object>(a: T, b: T): number {
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
  let n = 0;
  for (const k of keys) if (!jsonEq(ra[k], rb[k])) n++;
  return n;
}

type State<T> = {
  /** The server value last seen (by identity). */
  seen: T | undefined;
  /** The value the draft started from. */
  base: T | undefined;
  draft: T | undefined;
  stale: boolean;
};

export function useCardDraft<T extends object>(server: T | undefined, opts: CardDraftOptions<T>): CardDraft<T> {
  const { guardKey, guardName, count } = opts;
  const countOf = React.useCallback(
    (a: T | undefined, b: T | undefined) => (a === undefined || b === undefined ? 0 : count ? count(a, b) : countKeys(a, b)),
    [count]
  );
  const [st, setSt] = React.useState<State<T>>(() => ({ seen: server, base: server, draft: server, stale: false }));

  // A new server value (adjusting state while rendering, not in an effect:
  // the card never paints the old value first).
  let cur = st;
  if (server !== st.seen) {
    const dirty = countOf(st.base, st.draft) > 0;
    cur = dirty
      ? { ...st, seen: server, stale: server !== undefined && st.base !== undefined && !jsonEq(server, st.base) }
      : { seen: server, base: server, draft: server, stale: false };
  }
  const changes = countOf(cur.base, cur.draft);
  // A stale card made clean again by hand adopts the server's value.
  if (changes === 0 && cur.stale) cur = { seen: cur.seen, base: cur.seen, draft: cur.seen, stale: false };
  if (cur !== st) setSt(cur);

  useLeaveGuard(guardKey, changes > 0, guardName);

  const set = React.useCallback((patch: Partial<T>) => {
    setSt((s) => (s.draft === undefined ? s : { ...s, draft: { ...s.draft, ...patch } }));
  }, []);
  const discard = React.useCallback(() => {
    setSt((s) => ({ seen: s.seen, base: s.seen, draft: s.seen, stale: false }));
  }, []);
  const saved = React.useCallback((fresh: T) => {
    setSt((s) => ({ ...s, base: fresh, draft: fresh, stale: false }));
  }, []);

  return { draft: cur.draft as T, set, changes, stale: cur.stale, discard, saved };
}
