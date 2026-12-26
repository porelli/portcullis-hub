'use client';

/**
 * Delete field, behind the typed name (the old field-delete's typed(…);
 * the mockup's delete dialog): Plan 2's typedConfirm, "Delete the field
 * <name>?", the red Delete field (data-act="field-delete"). It sends
 * DELETE /api/directory/fields/<name> {confirm: name}. A refusal keeps the
 * dialog open with an alert: a field a rule uses names its groups from the
 * refusal's `by` (group refs, never parsed from the text), each linked to
 * its page; anything else is the server's text as it is.
 */
import * as React from 'react';
import Link from 'next/link';
import type { QueryClient } from '@tanstack/react-query';
import { api, unwrap, ApiError } from '@portcullis/api';
import { groupHref, invalidateDirectory, toast, typedConfirm } from '@portcullis/ui';
import { refusalText } from './refusal';

/** The group names an in_use refusal names, in its order; null when it names none. */
export function inUseGroups(err: unknown): string[] | null {
  if (!(err instanceof ApiError) || err.kind !== 'in_use' || !err.by) return null;
  const groups = err.by.filter((r) => r.kind === 'group').map((r) => r.id);
  return groups.length ? groups : null;
}

export function DeleteRefusal({ name, err, onGo }: { name: string; err: unknown; onGo: () => void }) {
  const groups = inUseGroups(err);
  if (!groups) {
    return (
      <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
        {refusalText(err)}
      </p>
    );
  }
  return (
    <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
      {name} is used by the rule of{' '}
      {groups.map((g, i) => (
        <React.Fragment key={g}>
          {i ? ', ' : null}
          <Link href={groupHref(g)} className="font-mono underline underline-offset-2" onClick={onGo}>
            {g}
          </Link>
        </React.Fragment>
      ))}
      : change the rule first.
    </p>
  );
}

/** The typed delete of field name: resolves whether it was deleted. */
export function deleteField(name: string, qc: QueryClient): Promise<boolean> {
  return typedConfirm({
    title: `Delete the field ${name}?`,
    body: (
      <>
        Deletes <b className="[overflow-wrap:anywhere]">{name}</b> and its values from everyone. Refused while a rule
        uses it.
      </>
    ),
    expected: name,
    confirmLabel: 'Delete field',
    cancelLabel: 'Cancel',
    danger: true,
    hooks: { approve: 'act=field-delete', id: 'pd-field-delete-typed' },
    // A refusal is never dropped: the dialog ends with the DELETE's answer.
    holdWhileBusy: true,
    refusal: (err, { cancel }) => <DeleteRefusal name={name} err={err} onGo={cancel} />,
    onApprove: async () => {
      try {
        await unwrap(
          await api.DELETE('/api/directory/fields/{name}', { params: { path: { name } }, body: { confirm: name } })
        );
      } finally {
        void invalidateDirectory(qc);
      }
      toast.success(`Field ${name} deleted`);
    },
  });
}
