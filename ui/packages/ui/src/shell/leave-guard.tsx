'use client';

/**
 * The leave-unsaved guard (the old UI's leavePageOK): while any registered
 * source holds unsaved work, leaving asks first with the styled "Leave
 * <name>?" confirm (Stay focused). It covers a same-origin link click (the
 * sidebar, the crumbs, the tab strip's links), useGuardedNavigate, the
 * browser's Back/Forward (popstate) and, with the browser's own prompt, a
 * reload or a closed tab (beforeunload).
 *
 * It never traps: with no dirty source nothing is intercepted. Modified
 * clicks (ctrl, meta, shift, alt, a middle click), target=_blank, download
 * links and same-page hash links go through untouched.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { confirm } from '../confirm-dialog';

interface Source {
  dirty: boolean;
  name: string;
  words?: LeaveWords;
}

/** A source's own dialog words (Plan 9c's pending picks), in place of "Leave <name>?". */
export interface LeaveWords {
  title: string;
  body: string;
  /** The leave button's label (not red: nothing saved is lost). */
  leave: string;
}

interface Guard {
  set(key: string, src: Source): void;
  remove(key: string): void;
  clear(): void;
  /** Forgets the sources of instance id only (keys "<part>:<id>"). */
  clearOf(id: string): void;
  /** Records the URL the admin is on (what Stay restores after a pop). */
  snap(): void;
  /**
   * Resolves true when leaving is fine: nothing dirty, or Leave chosen.
   * While a dialog is already open it resolves false (never a second one).
   * kind 'pop': the browser has already moved, so the URL isn't snapped.
   */
  ask(kind?: AskKind): Promise<boolean>;
}

/** What the open dialog asks about: a link or a navigate call, or a Back/Forward. */
type AskKind = 'nav' | 'pop';

const GuardContext = React.createContext<Guard | null>(null);

/** The mounted provider's popstate handler (null while none is mounted). */
interface PopSlot {
  handler: ((e: PopStateEvent) => void) | null;
}

declare global {
  interface Window {
    __pcLeaveGuardPop?: PopSlot;
  }
}

// Registered once, when this module first loads: before the Next router adds
// its own popstate listener (when the app router mounts). A capture listener
// added later doesn't run first: Chromium runs a window's listeners in the
// order they were added, capture or not, and the router's would already
// have moved the page (Task 10's e2e found it). The slot lives on window, so
// a re-evaluated module (a dev hot reload) reuses the one listener.
function popSlot(): PopSlot | null {
  if (typeof window === 'undefined') return null;
  if (!window.__pcLeaveGuardPop) {
    const slot: PopSlot = { handler: null };
    window.addEventListener('popstate', (e) => slot.handler?.(e), true);
    window.__pcLeaveGuardPop = slot;
  }
  return window.__pcLeaveGuardPop;
}
popSlot();

/** The dialog's words: the old UI's 'Leave <name>? Its unsaved changes are lost.' */
function askLeave(name: string, words?: LeaveWords): Promise<boolean> {
  if (words) {
    return confirm({ title: words.title, body: words.body, cancelLabel: 'Stay', confirmLabel: words.leave });
  }
  return confirm({
    title: 'Leave ' + name + '?',
    body: 'Its unsaved changes are lost.',
    cancelLabel: 'Stay',
    confirmLabel: 'Leave',
    danger: true,
  });
}

/** The link a plain click on target would follow, or null when the guard lets it be. */
function guardedLink(e: MouseEvent): HTMLAnchorElement | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const el = e.target instanceof Element ? e.target.closest('a[href]') : null;
  // An SVG <a> (SVGAElement) fails open: it passes through unguarded. The
  // Hub draws none for navigation.
  if (!(el instanceof HTMLAnchorElement)) return null;
  const target = el.getAttribute('target');
  if ((target && target !== '_self') || el.hasAttribute('download')) return null;
  let url: URL;
  try {
    url = new URL(el.href, window.location.href);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  // A same-page hash link (or the page's own URL) leaves nothing.
  if (url.pathname === window.location.pathname && url.search === window.location.search) return null;
  return el;
}

export function LeaveGuardProvider({ children }: { children: React.ReactNode }) {
  const sources = React.useRef(new Map<string, Source>());
  const here = React.useRef<{ href: string; state: unknown } | null>(null);
  const asking = React.useRef<AskKind | null>(null);
  // Set while a Leave replays the click or the pop: the guard stands aside.
  const passing = React.useRef(false);

  const guard = React.useMemo<Guard>(() => {
    const dirtySource = () => {
      for (const s of sources.current.values()) if (s.dirty) return s;
      return null;
    };
    const snap = () => {
      here.current = { href: window.location.href, state: window.history.state };
    };
    return {
      set: (key, src) => {
        sources.current.set(key, src);
      },
      remove: (key) => {
        sources.current.delete(key);
      },
      clear: () => {
        sources.current.clear();
      },
      clearOf: (id) => {
        for (const key of [...sources.current.keys()]) {
          if (key.slice(key.indexOf(':') + 1) === id && key.includes(':')) sources.current.delete(key);
        }
      },
      snap,
      ask: async (kind = 'nav') => {
        // A link or a navigate call: the URL is still the page's own, so
        // this refreshes what Stay restores (unguarded code may have run
        // router.replace without a source re-rendering).
        if (kind === 'nav') snap();
        const src = dirtySource();
        if (src === null) return true;
        if (asking.current) return false;
        asking.current = kind;
        try {
          return await askLeave(src.name, src.words);
        } finally {
          asking.current = null;
        }
      },
    };
  }, []);

  React.useEffect(() => {
    guard.snap();
    const dirty = () => [...sources.current.values()].some((s) => s.dirty);

    const onClick = (e: MouseEvent) => {
      if (passing.current) return;
      const link = dirty() ? guardedLink(e) : null;
      if (!link) {
        // Passing through: the page hasn't moved yet, so refresh the URL
        // Stay restores.
        guard.snap();
        return;
      }
      // Before next/link's own handler (React's, on the root) sees it.
      e.preventDefault();
      e.stopImmediatePropagation();
      if (asking.current) return;
      void guard.ask().then((leave) => {
        if (!leave) return;
        passing.current = true;
        try {
          link.click();
        } finally {
          passing.current = false;
        }
      });
    };

    const onPop = (e: PopStateEvent) => {
      if (passing.current) return;
      if (!dirty()) {
        guard.snap();
        return;
      }
      // The browser has already moved: keep the router from following.
      e.stopImmediatePropagation();
      const back = here.current;
      if (asking.current === 'nav') {
        // A Back while a link's dialog is open: undo the move now, so the
        // URL stays the page's whatever the dialog's answer (on Leave the
        // link still wins).
        if (back) window.history.pushState(back.state, '', back.href);
        return;
      }
      // A second Back while a pop's dialog is open: its Stay restores.
      if (asking.current === 'pop') return;
      void guard.ask('pop').then((leave) => {
        if (!leave) {
          if (back) window.history.pushState(back.state, '', back.href);
          return;
        }
        passing.current = true;
        try {
          window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
        } finally {
          passing.current = false;
        }
        guard.snap();
      });
    };

    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty()) e.preventDefault();
    };

    // Capture on window: ahead of every click handler below (next/link's,
    // React's, on the root). Popstate goes through the module's listener,
    // ahead of the router's.
    window.addEventListener('click', onClick, true);
    const slot = popSlot()!;
    slot.handler = onPop;
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('click', onClick, true);
      if (slot.handler === onPop) slot.handler = null;
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [guard]);

  return <GuardContext.Provider value={guard}>{children}</GuardContext.Provider>;
}

/**
 * Registers a source of unsaved work under key while dirty; it unregisters
 * when clean or unmounted. name is what the dialog says ("Leave <name>?");
 * words, when given, are the dialog's own title, text and leave label.
 * Outside a LeaveGuardProvider it does nothing.
 */
export function useLeaveGuard(key: string, dirty: boolean, name: string, words?: LeaveWords): void {
  const guard = React.useContext(GuardContext);
  const title = words?.title;
  const body = words?.body;
  const leave = words?.leave;
  React.useEffect(() => {
    if (!guard) return;
    if (!dirty) {
      guard.remove(key);
      return;
    }
    const w = title !== undefined && body !== undefined && leave !== undefined ? { title, body, leave } : undefined;
    guard.set(key, { dirty, name, words: w });
    return () => guard.remove(key);
  }, [guard, key, dirty, name, title, body, leave]);
  // Every render of a source: the URL it is on now (router.replace of a
  // tab or a filter re-renders it), what Stay restores after a pop.
  React.useEffect(() => {
    guard?.snap();
  });
}

/** router.push behind the guard: asks first while anything is dirty. Resolves whether it left (false: Stay). */
export function useGuardedNavigate(): (href: string) => Promise<boolean> {
  const guard = React.useContext(GuardContext);
  const router = useRouter();
  return React.useCallback(
    async (href: string) => {
      if (guard && !(await guard.ask())) return false;
      router.push(href);
      return true;
    },
    [guard, router]
  );
}

/**
 * The guard's question on its own, for an in-page switch that isn't a link
 * (the Settings tabs: buttons that replace the URL): resolves true when
 * leaving is fine (nothing dirty, or Leave chosen), false on Stay or while
 * a dialog is already open. Outside a LeaveGuardProvider it resolves true.
 */
export function useLeaveAsk(): () => Promise<boolean> {
  const guard = React.useContext(GuardContext);
  return React.useCallback(async () => (guard ? guard.ask() : true), [guard]);
}

/**
 * A function that forgets every registered source (the missing-instance
 * page: a deleted instance's draft never traps the admin there).
 */
export function useClearLeaveGuards(): () => void {
  const guard = React.useContext(GuardContext);
  return React.useCallback(() => guard?.clear(), [guard]);
}

/**
 * A function that forgets instance id's sources only (their keys end in
 * ":<id>"): a deleted instance's drafts can't be saved anywhere, another
 * instance's still can.
 */
export function useClearLeaveGuardsOf(): (id: string) => void {
  const guard = React.useContext(GuardContext);
  return React.useCallback((id: string) => guard?.clearOf(id), [guard]);
}
