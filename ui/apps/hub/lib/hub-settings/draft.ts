/**
 * A Settings card's draft (mockup notes, choice 3: each card has its own
 * Save and Discard, with "No changes" or "2 changes" beside them).
 *
 * useCardDraft(server, {guardKey, guardName, count?}) holds what the admin
 * edits, starting from the server's value:
 *
 *   - changes counts the top-level keys whose values differ, or
 *     count(base, draft) when given. The deep-equal is jsonEq (a
 *     JSON.stringify compare): it depends on key order, which is stable for
 *     the Hub's Go-encoded answers and for drafts built by set();
 *   - a server value is new only when it differs (jsonEq) from the last
 *     one seen, so `server` may be an inline object built each render;
 *   - a clean card adopts each refetched server value;
 *   - a dirty card rebases on it: base becomes the new value, and the draft
 *     is the new value with the admin's own value kept for each touched key
 *     (one that differed from the old base). A key the admin never touched
 *     follows the server silently. stale is true only when a touched key
 *     also changed on the server (until Discard or a save): CardFooter then
 *     disables Save, and Discard loads the new values;
 *   - discard() loads the latest value (the last server value or saved());
 *   - saved(fresh) makes fresh the base, the draft and the latest value;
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
  /** true when a key the admin changed also changed on the server meanwhile. */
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

type Rec = Record<string, unknown>;

/** The top-level keys of a and b whose values differ (deep-equal). */
function diffKeys(a: object, b: object): string[] {
  const ra = a as Rec;
  const rb = b as Rec;
  return [...new Set([...Object.keys(ra), ...Object.keys(rb)])].filter((k) => !jsonEq(ra[k], rb[k]));
}

type State<T> = {
  /** The server value last seen (compared by value: jsonEq, identity as the fast path). */
  seen: T | undefined;
  /** What Discard loads: the last server value, or the last saved() one. */
  latest: T | undefined;
  /** The value the draft is compared with. */
  base: T | undefined;
  draft: T | undefined;
  stale: boolean;
};

function clean<T>(seen: T | undefined, v: T | undefined): State<T> {
  return { seen, latest: v, base: v, draft: v, stale: false };
}

/** A dirty draft on a new server value: rebased, touched keys kept. */
function rebase<T extends object>(st: State<T>, server: T): State<T> {
  const base = st.base!;
  const draft = st.draft!;
  const touched = diffKeys(base, draft);
  const next = { ...server } as Rec;
  let conflict = false;
  for (const k of touched) {
    if (!jsonEq((server as Rec)[k], (base as Rec)[k])) conflict = true;
    if (Object.prototype.hasOwnProperty.call(draft, k)) next[k] = (draft as Rec)[k];
    else delete next[k];
  }
  return { seen: server, latest: server, base: server, draft: next as T, stale: st.stale || conflict };
}

export function useCardDraft<T extends object>(server: T | undefined, opts: CardDraftOptions<T>): CardDraft<T> {
  const { guardKey, guardName, count } = opts;
  const countOf = (a: T | undefined, b: T | undefined) =>
    a === undefined || b === undefined ? 0 : count ? count(a, b) : diffKeys(a, b).length;
  const [st, setSt] = React.useState<State<T>>(() => clean(server, server));

  // A new server value (adjusting state while rendering, not in an effect:
  // the card never paints the old value first). New means a different
  // value, not a different object: identity is only the fast path, so an
  // inline `useCardDraft(data && {text: data.text}, …)` never loops.
  let cur = st;
  if (server !== st.seen && !jsonEq(server, st.seen)) {
    const dirty = countOf(st.base, st.draft) > 0;
    if (!dirty) cur = clean(server, server);
    else if (server === undefined) cur = { ...st, seen: server };
    else cur = rebase(st, server);
  }
  const changes = countOf(cur.base, cur.draft);
  // A stale card made clean again by hand adopts the latest value.
  if (changes === 0 && cur.stale) cur = clean(cur.seen, cur.latest);
  if (cur !== st) setSt(cur);

  useLeaveGuard(guardKey, changes > 0, guardName);

  const set = React.useCallback((patch: Partial<T>) => {
    setSt((s) => (s.draft === undefined ? s : { ...s, draft: { ...s.draft, ...patch } }));
  }, []);
  const discard = React.useCallback(() => {
    setSt((s) => clean(s.seen, s.latest));
  }, []);
  const saved = React.useCallback((fresh: T) => {
    setSt((s) => clean(s.seen, fresh));
  }, []);

  return { draft: cur.draft as T, set, changes, stale: cur.stale, discard, saved };
}
