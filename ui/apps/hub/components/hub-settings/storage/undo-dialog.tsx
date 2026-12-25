'use client';

/**
 * <UndoDialog folder>: Undo last fix (was web/folders.js openUndo and its
 * applyPlan; the Storage mockup's "Undo last fix, done"), drawn by
 * <FolderDialogsProvider>.
 *
 * Titled "Undo the last fix of <name>", the sub-line "<id> · <path>":
 * "From snapshot <s> (the apply of <time>)." (the folder's last apply, in
 * Hub time), "Nothing changes until you click Apply.", then the preview
 * (POST …/undo/preview, an empty body) in <PlanView> with "Snapshot: <s>".
 * Apply sends that plan's plan_hash to …/undo/apply and runs exactly as
 * the assignment's (useFolderApply): busy, the progress line, <OpOutcome>
 * ("Undone: … Safety copy: <s>."), a 409 or a failed op → Preview again.
 * Impersonating (R36: the Hub refuses every POST, the preview included)
 * the ⋯ menu's Undo last fix… is off; should the dialog be open anyway, it
 * sends nothing, its plan slot shows READ_ONLY_REASON and Apply is off.
 */
import * as React from 'react';
import { api, unwrap, type AssignPlan, type FolderView, type OpAccepted } from '@portcullis/api';
import { Mono, READ_ONLY_REASON, cn, useCanWrite } from '@portcullis/ui';
import { useFolderPreview } from '../../../lib/hub-settings/storage/queries';
import { shownRefusal } from '../../../lib/hub-settings/refusal';
import { useHubTime } from '../../../lib/time/hub-time';
import { ApplyAction, ApplyStatus, useFolderApply } from './folder-apply';
import { FolderDialog } from './folder-dialog';
import { PlanView } from './plan-view';

export const UNDO_NOTHING = 'Nothing changes until you click Apply.';
const LOADING = 'Loading the preview…';
const WRAP = '[overflow-wrap:anywhere]';

export interface UndoDialogProps {
  folder: FolderView;
  onBusy: (busy: boolean) => void;
  /** An apply ran (its op was accepted). */
  onApplied: () => void;
  onClose: () => void;
}

export function UndoDialog({ folder, onBusy, onApplied, onClose }: UndoDialogProps) {
  const id = folder.id;
  const { short } = useHubTime();
  const canWrite = useCanWrite();
  const q = useFolderPreview(
    'undo',
    id,
    async () => unwrap<AssignPlan>(await api.POST('/api/folders/{id}/undo/preview', { params: { path: { id } }, body: {} })),
    canWrite
  );
  const plan = q.data;
  const previewErr = q.error ? shownRefusal(q.error) : null;
  const a = useFolderApply(id, { onBusy, onApplied });

  /** Preview again: the old plan goes at once; the next answer is a fresh plan (it may be applied once). */
  const preview = () => {
    a.freshPlan();
    q.again();
  };

  const { phase, busy, applyErr } = a;
  const ready = !!plan && plan.plan_hash !== a.spent && phase === 'idle';
  const apply = () => {
    if (!plan || !ready) return;
    const body = { plan_hash: plan.plan_hash };
    void a.apply(body.plan_hash, async () =>
      unwrap<OpAccepted>(await api.POST('/api/folders/{id}/undo/apply', { params: { path: { id } }, body }))
    );
  };
  const repreview = () => {
    a.clearErr();
    preview();
  };
  const previewAfterFailure = () => {
    if (a.backToPreview()) preview();
  };

  const snap = folder.last_apply?.snapshot;
  return (
    <FolderDialog
      title={`Undo the last fix of ${folder.name}`}
      sub={
        <>
          <Mono>{folder.id}</Mono> · <Mono>{folder.path}</Mono>
        </>
      }
      busy={busy}
      onClose={onClose}
      closeLabel={phase === 'idle' && !applyErr ? 'Cancel' : 'Close'}
      actions={<ApplyAction a={a} ready={ready} onApply={apply} onPreviewAgain={previewAfterFailure} />}
    >
      <div className="flex flex-col gap-1 text-sm">
        {snap && folder.last_apply ? (
          <p className={cn('text-text-muted', WRAP)}>
            From snapshot <Mono>{snap}</Mono> (the apply of {short(folder.last_apply.at)}).
          </p>
        ) : null}
        <p className="text-text-muted">{UNDO_NOTHING}</p>
      </div>
      <div data-fd-plan="" className="min-w-0">
        {!canWrite ? (
          <p data-fd-readonly="" className="text-sm text-text-muted">
            {READ_ONLY_REASON}
          </p>
        ) : plan ? (
          <>
            <PlanView plan={plan} />
            {plan.snapshot ? (
              <p className={cn('mt-3 text-sm text-text-muted', WRAP)}>
                Snapshot: <Mono>{plan.snapshot}</Mono>
              </p>
            ) : null}
          </>
        ) : previewErr ? (
          <p role="alert" className={cn('text-sm text-danger-text', WRAP)}>
            {previewErr.text}
          </p>
        ) : (
          <p className="text-sm text-text-muted">{LOADING}</p>
        )}
      </div>
      <ApplyStatus a={a} onRepreview={repreview} />
    </FolderDialog>
  );
}
