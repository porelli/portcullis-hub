'use client';

/**
 * Removing a template source (was index.html removeSource, a
 * window.confirm; the mockup's "Remove a source"): removeSource(src, qc)
 * opens confirm() "Remove the source <name>?" with the apps it disables
 * ("Apps from this source are disabled: <apps>. Their data stays.", else
 * the old "Apps from this source will be disabled."), Cancel focused and
 * a red Remove. Remove POSTs /api/sources/remove {name}: success toasts
 * `Source "<name>" removed`; a refusal keeps the dialog open, an in_use
 * one as <InUseNote> (Review Focus 2: the mail provider's source, by
 * instance:stalwart, linked; a link's click closes the dialog before it
 * navigates), anything else its text. Removed or refused, sourcesChanged.
 * The row's Remove… is a write, so this never opens while impersonating.
 */
import type { QueryClient } from '@tanstack/react-query';
import { api, unwrap, type SourceView } from '@portcullis/api';
import { Mono, confirm, toast } from '@portcullis/ui';
import { sourcesChanged } from '../../../lib/hub-settings/sources/queries';
import { isInUse, refusalOf } from '../../../lib/hub-settings/refusal';
import { InUseNote } from '../in-use-note';

export const removeTitle = (name: string) => `Remove the source ${name}?`;

function RemoveBody({ apps }: { apps: readonly string[] }) {
  if (!apps.length) return <p>Apps from this source will be disabled.</p>;
  return (
    <p>
      Apps from this source are disabled:{' '}
      {apps.map((a, i) => (
        <span key={`${i}:${a}`}>
          {i > 0 ? ', ' : null}
          <Mono>{a}</Mono>
        </span>
      ))}
      . Their data stays.
    </p>
  );
}

/** A refusal in the dialog: in_use with its users linked, else its text. */
function RemoveRefusal({ err, onGo }: { err: unknown; onGo: () => void }) {
  const r = refusalOf(err);
  if (isInUse(r)) return <InUseNote refusal={r} onGo={onGo} />;
  return (
    <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
      {r.text}
    </p>
  );
}

/** Asks, then removes src: resolves whether it was removed. */
export function removeSource(src: Pick<SourceView, 'name' | 'apps'>, qc: QueryClient): Promise<boolean> {
  const name = src.name;
  return confirm({
    title: removeTitle(name),
    body: <RemoveBody apps={src.apps || []} />,
    cancelLabel: 'Cancel',
    confirmLabel: 'Remove',
    danger: true,
    refusal: (err, { cancel }) => <RemoveRefusal err={err} onGo={cancel} />,
    onApprove: async () => {
      try {
        await unwrap(await api.POST('/api/sources/remove', { body: { name } }));
      } finally {
        // Removed or refused: the list, the sync status and the catalog may have changed.
        void sourcesChanged(qc);
      }
      toast.success(`Source "${name}" removed`);
    },
  });
}
