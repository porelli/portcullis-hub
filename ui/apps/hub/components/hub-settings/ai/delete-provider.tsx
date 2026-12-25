'use client';

/**
 * Deleting a model provider (was index.html deleteAIProvider: confirm('Delete
 * model provider ' + (p.label || name) + ' (' + name + ')? Its secrets are
 * removed. Refused while an AI page selects it.'); the mockup's "Delete,
 * refused while selected"). deleteProvider(p, deps) opens one confirm():
 *
 * - Title "Delete the model provider <label> (<name>)?" (label, else the
 *   name; a string, so a hostile label is text: Review Focus 6), the trash
 *   icon and "Its secrets are removed.".
 * - Used (used_by not empty): the red line "Refused while an AI page selects
 *   it: <instances>. Pick another provider in their AI tab first.", no
 *   approve button, the cancel button reads Close. Nothing is sent
 *   (Review Focus 4).
 * - Not used: a red "Delete the provider"; onApprove runs deps.del(name)
 *   (useDeleteProvider's mutateAsync: DELETE /api/ai/providers/{name}, its
 *   invalidation reads the list and the counts again). Done: the toast
 *   "Model provider <name> deleted.". A 409 in_use keeps the dialog open
 *   with <InUseNote> (the instances from by, linked; a link's click closes
 *   the dialog first); any other refusal shows its text there.
 * - A refusal that arrives after the dialog closed (Cancel while the DELETE
 *   ran) goes to deps.onLate: the card shows it in #ai-providers-result.
 *
 * Hooks: data-ai-prov-del-dialog / -go / -cancel = "<name>".
 */
import * as React from 'react';
import { Trash2, XCircle } from 'lucide-react';
import type { ProviderView } from '@portcullis/api';
import { confirm, toast } from '@portcullis/ui';
import { isInUse, refusalOf, type Refusal } from '../../../lib/hub-settings/refusal';
import { InUseNote } from '../in-use-note';
import { PHONE } from '../../ssh/code-dialog';

export const DELETE_BODY = 'Its secrets are removed.';
export const DELETE_GO = 'Delete the provider';

/** The label people see, else the name (the old p.label || name). */
export const providerLabel = (p: Pick<ProviderView, 'name' | 'label'>): string => (p.label || '').trim() || p.name;

export const deleteTitle = (p: Pick<ProviderView, 'name' | 'label'>): string =>
  `Delete the model provider ${providerLabel(p)} (${p.name})?`;

/** The AI pages that select p, each once, in the list's order. */
export const selectorsOf = (p: Pick<ProviderView, 'used_by'>): string[] => [...new Set((p.used_by || []).map((u) => u.instance))];

/** A refusal shown inline: in_use with its users linked, anything else its text. */
export function ProviderRefusal({ refusal, onGo }: { refusal: Refusal; onGo?: () => void }) {
  if (isInUse(refusal)) return <InUseNote refusal={refusal} onGo={onGo} />;
  return (
    <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
      {refusal.text}
    </p>
  );
}

function DeleteBody({ users }: { users: string[] }) {
  return (
    <div className="space-y-2">
      <p className="flex items-start gap-2">
        <span data-ai-del-icon="" className="mt-0.5 shrink-0 text-danger-text">
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </span>
        <span>{DELETE_BODY}</span>
      </p>
      {users.length ? (
        <p role="alert" className="flex items-start gap-1 text-sm text-danger-text [overflow-wrap:anywhere]">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Refused while an AI page selects it: {users.join(', ')}. Pick another provider in their AI tab first.
          </span>
        </p>
      ) : null}
    </div>
  );
}

export interface DeleteProviderDeps {
  /** DELETE /api/ai/providers/{name} (useDeleteProvider().mutateAsync). */
  del: (name: string) => Promise<unknown>;
  /** A refusal that came after the dialog closed. */
  onLate?: (r: Refusal) => void;
}

/** Asks, then deletes p; resolves whether it was deleted while the dialog was open. */
export function deleteProvider(p: ProviderView, deps: DeleteProviderDeps): Promise<boolean> {
  const name = p.name;
  const users = selectorsOf(p);
  let open = true;
  const done = confirm({
    title: deleteTitle(p),
    body: <DeleteBody users={users} />,
    danger: true,
    className: PHONE,
    confirmLabel: users.length ? null : DELETE_GO,
    cancelLabel: users.length ? 'Close' : 'Cancel',
    hooks: {
      dialog: `ai-prov-del-dialog=${name}`,
      approve: `ai-prov-del-go=${name}`,
      cancel: `ai-prov-del-cancel=${name}`,
    },
    refusal: (err, { cancel }) => <ProviderRefusal refusal={refusalOf(err)} onGo={cancel} />,
    onApprove: users.length
      ? undefined
      : async () => {
          try {
            await deps.del(name);
          } catch (err) {
            if (!open) {
              deps.onLate?.(refusalOf(err));
              return;
            }
            throw err;
          }
          toast.success(`Model provider ${name} deleted.`);
        },
  });
  void done.then(() => {
    open = false;
  });
  return done;
}
