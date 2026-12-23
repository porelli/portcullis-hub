'use client';

/**
 * The Overview's drafts (ruling R12): the phone and desktop layouts are two
 * trees, so crossing 768 px remounts every card. What an admin is typing
 * (the label and its result, the host editor) lives here, in OverviewTab,
 * and survives that remount. Outside an <OverviewDrafts> (a card rendered
 * on its own) a draft is the card's own state.
 */
import * as React from 'react';

type Store = Record<string, unknown>;
type SetStore = React.Dispatch<React.SetStateAction<Store>>;

const DraftsContext = React.createContext<[Store, SetStore] | null>(null);

export function OverviewDrafts({ children }: { children: React.ReactNode }) {
  const pair = React.useState<Store>({});
  return <DraftsContext.Provider value={pair}>{children}</DraftsContext.Provider>;
}

/** A draft under key: [value, set], kept across a layout switch inside <OverviewDrafts>. */
export function useDraft<T>(key: string, initial: () => T): [T, (next: T | ((prev: T) => T)) => void] {
  const ctx = React.useContext(DraftsContext);
  const [own, setOwn] = React.useState<T>(initial);
  const store = ctx && ctx[0];
  const setStore = ctx && ctx[1];
  // The latest initial, read only while the key has no draft yet.
  const init = React.useRef(initial);
  React.useEffect(() => {
    init.current = initial;
  });
  const value = store ? (key in store ? (store[key] as T) : initial()) : own;
  const set = React.useCallback(
    (next: T | ((prev: T) => T)) => {
      if (!setStore) {
        setOwn(next);
        return;
      }
      setStore((s) => {
        const prev = (key in s ? s[key] : init.current()) as T;
        const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        return { ...s, [key]: v };
      });
    },
    [setStore, key]
  );
  return [value, set];
}
