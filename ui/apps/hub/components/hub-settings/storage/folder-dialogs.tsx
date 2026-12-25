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
 * - useFolderDialogs() is the Storage card's: undo(id) opens <UndoDialog>,
 *   recheck(id) <RecheckDialog> (the folder from the list the card drew),
 *   remove(f) <RemoveRefusedDialog> when the list says apps use f, else
 *   removeFolder's typed confirm (its own dialog, Plan 2's typedConfirm;
 *   the open one here is closed first). The same rule holds: a busy
 *   dialog is never replaced.
 *
 * Without the provider (a component test that doesn't mount it),
 * useFolderAssign resolves {applied: false} at once and useFolderDialogs'
 * calls do nothing: nothing opens and nothing changes.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { FolderUse, FolderView } from '@portcullis/api';
import { mergeUses } from '../../../lib/hub-settings/storage/model';
import { FOLDERS_KEY, fetchFoldersNow, invalidateFolders } from '../../../lib/hub-settings/storage/queries';
import { AssignDialog } from './assign-dialog';
import { RecheckDialog } from './recheck-dialog';
import { RemoveRefusedDialog, removeFolder } from './remove-folder';
import { UndoDialog } from './undo-dialog';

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

/** The open dialog (a folder with no uses is removed through typedConfirm, not here). */
type Open =
  | { n: number; kind: 'assign'; folder: FolderView; spec: AssignSpec; uses: FolderUse[] }
  | { n: number; kind: 'undo' | 'recheck' | 'remove'; folder: FolderView };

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

const nothing = () => {};
/** Without the provider nothing opens. */
const NO_DIALOGS: FolderDialogs = { undo: nothing, recheck: nothing, remove: nothing };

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

  /** Opens an undo, re-check or remove dialog of f (unless a busy one is open). */
  const show = React.useCallback(
    (kind: 'undo' | 'recheck' | 'remove', f: FolderView) => {
      if (cur.current?.busy) return;
      if (cur.current) finish(cur.current.n);
      const n = ++seq.current;
      cur.current = { n, resolve: () => {}, applied: false, busy: false };
      setOpen({ n, kind, folder: f });
    },
    [finish]
  );

  const dialogs = React.useMemo<FolderDialogs>(() => {
    // The card's folder from the list it drew (an id the list lost: its id as the name).
    const byId = (id: string): FolderView =>
      qc.getQueryData<FolderView[]>(FOLDERS_KEY)?.find((f) => f.id === id) ?? {
        id,
        name: id,
        path: '',
        server: '',
        description: '',
        gid: 0,
        adopted: false,
        uses: [],
      };
    return {
      undo: (id) => show('undo', byId(id)),
      recheck: (id) => show('recheck', byId(id)),
      remove: (f) => {
        if (cur.current?.busy) return;
        if ((f.uses || []).length) {
          show('remove', f);
          return;
        }
        if (cur.current) finish(cur.current.n);
        void removeFolder(f, qc);
      },
    };
  }, [qc, show, finish]);

  const ctx = React.useMemo<Ctx>(() => ({ assign, dialogs }), [assign, dialogs]);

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
      {open && open.kind === 'undo' ? (
        <UndoDialog
          key={open.n}
          folder={open.folder}
          onBusy={(b) => onBusy(open.n, b)}
          onApplied={() => onApplied(open.n)}
          onClose={() => finish(open.n)}
        />
      ) : null}
      {open && open.kind === 'recheck' ? (
        <RecheckDialog key={open.n} folder={open.folder} onBusy={(b) => onBusy(open.n, b)} onClose={() => finish(open.n)} />
      ) : null}
      {open && open.kind === 'remove' ? <RemoveRefusedDialog key={open.n} folder={open.folder} onClose={() => finish(open.n)} /> : null}
    </FolderDialogsContext.Provider>
  );
}
