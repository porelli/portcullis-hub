'use client';

/**
 * <FolderDialogsProvider>: the shared-folder dialogs, mounted once in the
 * Hub shell (next to the leave guard) so the Storage card and 3c's folder
 * setting open the same dialog (was web/folders.js's one #folder-modal and
 * PortcullisFolders.openAssign).
 *
 * - useFolderAssign()(spec) opens the assignment preview for spec.folder:
 *   the folders are read again, the folder's current uses merged with
 *   spec's add and remove (mergeUses), and <AssignDialog> drawn. It
 *   resolves when the dialog closes: {applied: true} after an apply that
 *   ran (ok or failed: something may have changed), and then the folder
 *   lists are read again (invalidateFolders). An unknown folder resolves
 *   {applied: false, missing: true} and toasts nothing (the caller says
 *   "No shared folder <id>." inline); a failed read {applied: false,
 *   error}.
 * - One dialog is open at a time: opening another closes the current one
 *   (resolving it), unless the current one is busy (an apply runs): then
 *   the new one doesn't open and resolves {applied: false}.
 * - useFolderDialogs() is the Storage card's: undo, recheck and remove
 *   (Plan 7c Task 6 builds those dialogs: each becomes another Open kind
 *   drawn in render() below).
 *
 * Without the provider (a component test that doesn't mount it),
 * useFolderAssign resolves {applied: false} at once: nothing opens and
 * nothing changes.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { FolderUse, FolderView } from '@portcullis/api';
import { mergeUses } from '../../../lib/hub-settings/storage/model';
import { fetchFoldersNow, invalidateFolders } from '../../../lib/hub-settings/storage/queries';
import { AssignDialog } from './assign-dialog';

export interface AssignSpec {
  folder: string;
  add?: FolderUse[];
  remove?: { instance: string; key: string }[];
  /** The app (its name) whose Settings opened it: the title and the footer's note say so. */
  from?: string;
  /** That app's setting (its label): the footer's note. */
  setting?: string;
}

export interface AssignResult {
  applied: boolean;
  /** spec.folder is no shared folder (the caller says so inline). */
  missing?: boolean;
  /** The folders couldn't be read: why. */
  error?: string;
}

export interface FolderDialogs {
  undo(id: string): void;
  recheck(id: string): void;
  remove(f: FolderView): void;
}

/** The open dialog. Task 6 adds its undo, recheck and remove kinds. */
type Open = { n: number; kind: 'assign'; folder: FolderView; spec: AssignSpec; uses: FolderUse[] };

interface Ctx {
  assign: (spec: AssignSpec) => Promise<AssignResult>;
  dialogs: FolderDialogs;
}

const FolderDialogsContext = React.createContext<Ctx | null>(null);

const noProvider = (): Promise<AssignResult> => Promise.resolve({ applied: false });

/** Opens the assignment preview; resolves when it closes. */
export function useFolderAssign(): (spec: AssignSpec) => Promise<AssignResult> {
  const c = React.useContext(FolderDialogsContext);
  return c ? c.assign : noProvider;
}

const notYet = (what: string) => () => {
  throw new Error('The ' + what + ' dialog is not built yet (Plan 7c Task 6).');
};
const NO_DIALOGS: FolderDialogs = { undo: notYet('undo'), recheck: notYet('re-check'), remove: notYet('remove') };

/** The Storage card's dialogs. */
export function useFolderDialogs(): FolderDialogs {
  const c = React.useContext(FolderDialogsContext);
  return c ? c.dialogs : NO_DIALOGS;
}

export function FolderDialogsProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const [open, setOpen] = React.useState<Open | null>(null);
  // The open dialog's resolver, whether an apply ran in it, and whether one runs now.
  const cur = React.useRef<{ n: number; resolve: (r: AssignResult) => void; applied: boolean; busy: boolean } | null>(null);
  const seq = React.useRef(0);

  /** Ends the open dialog n (no other): resolves it, then the lists are read again after an apply. */
  const finish = React.useCallback(
    (n: number) => {
      const c = cur.current;
      if (!c || c.n !== n) return;
      if (c.busy) return;
      cur.current = null;
      setOpen((o) => (o && o.n === n ? null : o));
      c.resolve({ applied: c.applied });
      if (c.applied) void invalidateFolders(qc);
    },
    [qc]
  );

  const assign = React.useCallback(
    async (spec: AssignSpec): Promise<AssignResult> => {
      if (cur.current?.busy) return { applied: false };
      const n = ++seq.current;
      let folders: FolderView[];
      try {
        folders = await fetchFoldersNow(qc);
      } catch (e) {
        return { applied: false, error: e instanceof Error ? e.message : String(e) };
      }
      // A later open, or the current dialog started an apply meanwhile.
      if (n !== seq.current || cur.current?.busy) return { applied: false };
      const f = folders.find((x) => x.id === spec.folder);
      if (!f) return { applied: false, missing: true };
      if (cur.current) finish(cur.current.n);
      return new Promise<AssignResult>((resolve) => {
        cur.current = { n, resolve, applied: false, busy: false };
        setOpen({ n, kind: 'assign', folder: f, spec, uses: mergeUses(f, spec) });
      });
    },
    [qc, finish]
  );

  const ctx = React.useMemo<Ctx>(() => ({ assign, dialogs: NO_DIALOGS }), [assign]);

  const onBusy = React.useCallback((n: number, busy: boolean) => {
    if (cur.current && cur.current.n === n) cur.current.busy = busy;
  }, []);
  const onApplied = React.useCallback((n: number) => {
    if (cur.current && cur.current.n === n) cur.current.applied = true;
  }, []);

  return (
    <FolderDialogsContext.Provider value={ctx}>
      {children}
      {open && open.kind === 'assign' ? (
        <AssignDialog
          key={open.n}
          folder={open.folder}
          spec={open.spec}
          uses={open.uses}
          onBusy={(b) => onBusy(open.n, b)}
          onApplied={() => onApplied(open.n)}
          onClose={() => finish(open.n)}
        />
      ) : null}
    </FolderDialogsContext.Provider>
  );
}
