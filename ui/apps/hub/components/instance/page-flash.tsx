'use client';

/**
 * The page flash (the old pageNotice / pageFlash): a notice an instance's
 * page says once, under its header — 3d sets it after a setup, with the
 * setup's warnings. set(id, f) keeps it in memory only (never in storage);
 * the page takes it when it shows id, at once when it is already open.
 */
import * as React from 'react';
import { CheckCircle2 } from 'lucide-react';

export interface PageFlashValue {
  text: React.ReactNode;
  warnings?: string[];
}

export interface PageFlash {
  set(id: string, f: PageFlashValue): void;
  take(id: string): PageFlashValue | undefined;
}

interface Store extends PageFlash {
  subscribe(cb: () => void): () => void;
  /** id's flash, waiting or shown (a pure read for render). */
  peek(id: string): PageFlashValue | undefined;
  /** A page showing id holds its flash: it is no longer waiting. */
  hold(id: string): void;
  /** That page went away: once nothing holds it, the flash is gone. */
  drop(id: string): void;
}

const PageFlashContext = React.createContext<Store | null>(null);

function newStore(): Store {
  const waiting = new Map<string, PageFlashValue>();
  const shown = new Map<string, PageFlashValue>();
  const holders = new Map<string, number>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  return {
    set(id, f) {
      // The page already shows id: it says the new one now, and only now.
      if (holders.get(id)) shown.set(id, f);
      else waiting.set(id, f);
      notify();
    },
    take(id) {
      const f = waiting.get(id) ?? shown.get(id);
      waiting.delete(id);
      shown.delete(id);
      if (f) notify();
      return f;
    },
    peek: (id) => shown.get(id) ?? waiting.get(id),
    hold(id) {
      holders.set(id, (holders.get(id) || 0) + 1);
      const f = waiting.get(id);
      if (f) {
        waiting.delete(id);
        shown.set(id, f);
      }
    },
    drop(id) {
      holders.set(id, (holders.get(id) || 0) - 1);
      // After this tick: Strict Mode's unmount-and-mount holds it again.
      queueMicrotask(() => {
        if (holders.get(id)) return;
        holders.delete(id);
        if (shown.delete(id)) notify();
      });
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
}

export function PageFlashProvider({ children }: { children: React.ReactNode }) {
  const [store] = React.useState(newStore);
  return <PageFlashContext.Provider value={store}>{children}</PageFlashContext.Provider>;
}

export function usePageFlash(): PageFlash {
  const ctx = React.useContext(PageFlashContext);
  if (!ctx) throw new Error('usePageFlash needs a <PageFlashProvider>');
  return ctx;
}

/**
 * id's flash for this mount of its page: the one waiting when the page
 * shows, or one set while it shows; gone once the page unmounts, so the
 * next visit shows none.
 */
export function usePageFlashFor(id: string): PageFlashValue | undefined {
  const ctx = React.useContext(PageFlashContext);
  const f = React.useSyncExternalStore(
    ctx ? ctx.subscribe : noopSubscribe,
    () => ctx?.peek(id),
    () => undefined
  );
  React.useEffect(() => {
    if (!ctx) return;
    ctx.hold(id);
    return () => ctx.drop(id);
  }, [ctx, id]);
  return f;
}

const noopSubscribe = () => () => {};

/** The flash itself (data-page-flash): its notice, then its warnings. */
export function PageFlashNotice({ flash }: { flash: PageFlashValue }) {
  const warnings = flash.warnings || [];
  return (
    <div
      data-page-flash=""
      role="status"
      className="flex gap-2 rounded-md border border-success/50 bg-surface-2 p-3 text-sm"
    >
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <div className="font-semibold">{flash.text}</div>
        {warnings.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5 text-warn-text">
            {warnings.map((w, n) => (
              <li key={n}>{w}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
