'use client';

/**
 * Removing a shared folder (was web/folders.js removePanel / removeFolder,
 * an inline typed row; the Storage mockup's "Remove" and "Remove refused
 * while in use"), from useFolderDialogs().remove:
 *
 * - removeFolder(f, qc), a folder no app uses: Plan 2's typedConfirm,
 *   "Remove the shared folder <name>?", the id typed (trimmed, as the old
 *   trim(): "scans " matches, "scan" doesn't) into #fd-del-<id>
 *   (data-fd-del-input), a red Remove (data-fd-del-go, a write) and Cancel
 *   (data-fd-del-cancel). Remove sends DELETE /api/folders/{id}: success
 *   toasts "Shared folder <id> removed." and reads the lists again; a
 *   refusal stays in the dialog's result slot (data-fd-del-result): an
 *   in_use one as <InUseNote> (its users linked: the list was stale; a
 *   link's click closes the dialog before it navigates), anything else
 *   its text. While the DELETE is in flight nothing closes the dialog
 *   (holdWhileBusy).
 * - <RemoveRefusedDialog folder>, a folder in use: the same title and
 *   words, "Refused while apps use it: <instances>. Remove the uses in
 *   their Settings first." (role="alert") and only Close. Nothing is sent.
 */
import * as React from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { api, unwrap, type FolderView } from '@portcullis/api';
import { toast, typedConfirm } from '@portcullis/ui';
import { invalidateFolders } from '../../../lib/hub-settings/storage/queries';
import { isInUse, refusalOf } from '../../../lib/hub-settings/refusal';
import { InUseNote } from '../in-use-note';
import { PHONE } from '../../ssh/code-dialog';
import { FolderDialog } from './folder-dialog';

export const REMOVE_BODY = 'Only the definition goes: its files and permissions on disk stay as they are.';
export const removeTitle = (f: Pick<FolderView, 'name'>) => `Remove the shared folder ${f.name}?`;

/** The apps that use f, each once, in the list's order. */
const usersOf = (f: Pick<FolderView, 'uses'>) => [...new Set((f.uses || []).map((u) => u.instance))];

/** A refusal in the result slot: in_use with its users linked, else its text. */
function RemoveRefusal({ err, onGo }: { err: unknown; onGo: () => void }) {
  const r = refusalOf(err);
  // Its links close the dialog first (it lives in the shell: it would stay open over the app's page).
  if (isInUse(r)) return <InUseNote refusal={r} onGo={onGo} />;
  return (
    <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
      {r.text}
    </p>
  );
}

/** The typed removal of f (no app uses it, as far as the list knows): resolves whether it was removed. */
export function removeFolder(f: FolderView, qc: QueryClient): Promise<boolean> {
  const id = f.id;
  return typedConfirm({
    title: removeTitle(f),
    body: REMOVE_BODY,
    expected: id,
    trim: true,
    confirmLabel: 'Remove',
    danger: true,
    className: PHONE,
    hooks: {
      input: `fd-del-input=${id}`,
      id: `fd-del-${id}`,
      approve: `fd-del-go=${id}`,
      cancel: `fd-del-cancel=${id}`,
      result: 'fd-del-result',
    },
    // Esc, ✕, Cancel and outside clicks wait for the DELETE: a refusal is never dropped.
    holdWhileBusy: true,
    refusal: (err, { cancel }) => <RemoveRefusal err={err} onGo={cancel} />,
    onApprove: async () => {
      try {
        await unwrap(await api.DELETE('/api/folders/{id}', { params: { path: { id } } }));
      } finally {
        // Removed or refused: the list may have changed either way.
        void invalidateFolders(qc);
      }
      toast.success(`Shared folder ${id} removed.`);
    },
  });
}

/** A folder in use: the refusal with only Close; nothing is sent. */
export function RemoveRefusedDialog({ folder, onClose }: { folder: FolderView; onClose: () => void }) {
  return (
    <FolderDialog title={removeTitle(folder)} busy={false} onClose={onClose}>
      <p className="text-sm">{REMOVE_BODY}</p>
      <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        Refused while apps use it: {usersOf(folder).join(', ')}. Remove the uses in their Settings first.
      </p>
    </FolderDialog>
  );
}
