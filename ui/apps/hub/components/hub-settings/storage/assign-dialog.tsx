'use client';

/**
 * <AssignDialog folder spec uses>: the assignment preview (was
 * web/folders.js openAssign / drawAssign / previewAssign / applyPlan; the
 * Storage mockup's op_frames), drawn by <FolderDialogsProvider>.
 *
 * - Title "Assign <app> to <folder name>" when spec.from names one app
 *   being added, else "Assign shared folder <name>"; the sub-line
 *   "<id> · <path>".
 * - The uses (data-fd-auses="<instance>/<key>"): <Mono> instance → key, a
 *   subfolder input (data-fd-asub) and, for a use the last plan called
 *   undeclared, *allow writing* (data-fd-awrite). None: "No app will use
 *   this folder.".
 * - The plan (data-fd-plan): "Loading the preview…", <PlanView>, or the
 *   refusal inline.
 * - The op slot (data-fd-op), then the footer (data-fd-actions): the note
 *   "Opened from <app>’s Settings: <setting> → Shared folder." when 3c
 *   opened it, Cancel / Close, and Apply (data-fd-apply, a write).
 *
 * Nothing on disk changes without a preview the admin applied
 * (Review Focus 1): the preview runs on open and 400 ms after the last
 * edit, each with a sequence number; any edit drops the plan (Apply
 * disabled) and every answer but the newest is dropped. Apply is enabled
 * only while the plan answers exactly the uses on screen and was not yet
 * sent; it sends that plan's plan_hash with those uses.
 *
 * While the apply runs (Review Focus 2) the inputs are disabled and the
 * dialog can't close; the progress line counts. Its end shows <OpOutcome>
 * and hides Apply; a failed op offers *Preview again* in the footer (back
 * to the editable uses and a fresh preview; Apply waits for its answer).
 * A refused apply (Review Focus 3) changed nothing: the
 * inputs are editable again, the refusal shows in the op slot and a 409
 * offers *Preview again* (data-fd-repreview), never a silent retry.
 *
 * Impersonating (R36: the Hub refuses every POST, a preview included):
 * the dialog opens, sends nothing, the plan slot shows READ_ONLY_REASON
 * (data-fd-readonly), the uses are disabled and Apply is the disabled
 * write.
 */
import * as React from 'react';
import { api, unwrap, type AssignPlan, type FolderUse, type FolderView, type OpAccepted } from '@portcullis/api';
import { Mono, READ_ONLY_REASON, cn, useCanWrite } from '@portcullis/ui';
import { cleanSub } from '../../../lib/hub-settings/storage/model';
import { shownRefusal, type Refusal } from '../../../lib/hub-settings/refusal';
import { ApplyAction, ApplyStatus, useFolderApply } from './folder-apply';
import { FolderDialog } from './folder-dialog';
import type { AssignSpec } from './folder-dialogs';
import { PlanView } from './plan-view';

export { progressText, UNFOLLOWED } from './folder-apply';

/** The old schedulePreview's wait after the last edit. */
export const PREVIEW_DEBOUNCE_MS = 400;
export const NO_USES = 'No app will use this folder.';
export const LOADING_PREVIEW = 'Loading the preview…';
export const NOTHING_CHANGES = 'Nothing changes until you click Apply. Closing this leaves the folder as it is now.';

const WRAP = '[overflow-wrap:anywhere]';
const keyOf = (u: { instance: string; key: string }) => u.instance + '/' + u.key;

interface Row {
  instance: string;
  key: string;
  /** The subfolder as typed. */
  sub: string;
  write: boolean;
}

const rowsOf = (uses: readonly FolderUse[]): Row[] =>
  uses.map((u) => ({ instance: u.instance, key: u.key, sub: u.subpath || '', write: !!u.write }));

/** The rows as the request's uses (the old readAssignUses). */
function usesOf(rows: readonly Row[]): FolderUse[] {
  return rows.map((r) => {
    const u: FolderUse = { instance: r.instance, key: r.key };
    const sub = cleanSub(r.sub);
    if (sub) u.subpath = sub;
    if (r.write) u.write = true;
    return u;
  });
}

export interface AssignDialogProps {
  folder: FolderView;
  spec: AssignSpec;
  /** mergeUses(folder, spec): the uses the dialog opens with. */
  uses: FolderUse[];
  onBusy: (busy: boolean) => void;
  /** An apply ran (its op was accepted). */
  onApplied: () => void;
  onClose: () => void;
}

export function AssignDialog({ folder, spec, uses: initial, onBusy, onApplied, onClose }: AssignDialogProps) {
  const id = folder.id;
  const [rows, setRows] = React.useState<Row[]>(() => rowsOf(initial));
  // The rows at once (the debounce timer reads them); every edit sets both.
  const rowsRef = React.useRef(rows);
  // The newest plan and the uses it answers (JSON), or none.
  const [plan, setPlan] = React.useState<{ plan: AssignPlan; key: string } | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [previewErr, setPreviewErr] = React.useState<Refusal | null>(null);
  // The uses the last plan called undeclared (their allow writing stays while a new preview runs).
  const [undeclared, setUndeclared] = React.useState<Set<string>>(() => new Set());
  const a = useFolderApply(id, { onBusy, onApplied });
  const { freshPlan } = a;
  const seq = React.useRef(0);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = React.useRef(true);
  // Impersonating, the Hub refuses every POST (R36): nothing is sent, the plan slot says why.
  const canWrite = useCanWrite();

  const preview = React.useCallback(
    async (uses: FolderUse[]) => {
      if (!canWrite) return;
      const n = ++seq.current;
      setPlan(null);
      setLoading(true);
      setPreviewErr(null);
      try {
        const p = await unwrap<AssignPlan>(
          await api.POST('/api/folders/{id}/assign/preview', { params: { path: { id } }, body: { uses } })
        );
        if (!alive.current || n !== seq.current) return;
        setPlan({ plan: p, key: JSON.stringify(uses) });
        // A fresh plan (asked after any apply ended): it may be applied once.
        freshPlan();
        setUndeclared(new Set((p.uses || []).filter((u) => !u.declared).map(keyOf)));
      } catch (err) {
        if (!alive.current || n !== seq.current) return;
        setPreviewErr(shownRefusal(err));
      } finally {
        if (alive.current && n === seq.current) setLoading(false);
      }
    },
    [id, freshPlan, canWrite]
  );

  React.useEffect(() => {
    alive.current = true;
    void preview(usesOf(rowsRef.current));
    const s = seq;
    const t = timer;
    return () => {
      // Gone: any answer in flight is dropped, no preview is pending.
      alive.current = false;
      s.current++;
      if (t.current) clearTimeout(t.current);
    };
  }, [preview]);

  /** An edit: the plan goes at once (an answer in flight with it), a new preview 400 ms after the last. */
  const edit = (i: number, change: Partial<Row>) => {
    if (!a.isIdle()) return;
    const next = rowsRef.current.map((r, j) => (j === i ? { ...r, ...change } : r));
    rowsRef.current = next;
    setRows(next);
    seq.current++;
    setPlan(null);
    setLoading(true);
    setPreviewErr(null);
    a.clearErr();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void preview(usesOf(rowsRef.current));
    }, PREVIEW_DEBOUNCE_MS);
  };

  const { phase, busy, applyErr } = a;
  const current = JSON.stringify(usesOf(rows));
  const ready = canWrite && !!plan && plan.key === current && plan.plan.plan_hash !== a.spent && phase === 'idle';

  const apply = () => {
    if (!plan || !ready || !a.isIdle()) return;
    const body = { plan_hash: plan.plan.plan_hash, uses: JSON.parse(plan.key) as FolderUse[] };
    if (timer.current) clearTimeout(timer.current);
    // A refused apply changed nothing: the uses are editable again (idle).
    void a.apply(body.plan_hash, async () =>
      unwrap<OpAccepted>(await api.POST('/api/folders/{id}/assign/apply', { params: { path: { id } }, body }))
    );
  };

  const repreview = () => {
    a.clearErr();
    void preview(usesOf(rowsRef.current));
  };

  /**
   * After a failed op: back to the preview. The accepted op goes (no more
   * polling), the uses are editable again, and Apply stays disabled (the
   * spent plan is dropped) until the fresh preview answers. The dialog
   * still resolves applied: the failed op may have changed something.
   */
  const previewAfterFailure = () => {
    if (a.backToPreview()) repreview();
  };

  const locked = phase !== 'idle' || !canWrite;
  const adds = spec.add || [];
  const title = spec.from && adds.length === 1 ? `Assign ${spec.from} to ${folder.name}` : `Assign shared folder ${folder.name}`;
  const note = spec.from ? `Opened from ${spec.from}’s Settings: ${spec.setting || adds[0]?.key || spec.remove?.[0]?.key || ''} → Shared folder.` : null;

  return (
    <FolderDialog
      title={title}
      sub={
        <>
          <Mono>{folder.id}</Mono> · <Mono>{folder.path}</Mono>
        </>
      }
      busy={busy}
      onClose={onClose}
      closeLabel={phase === 'idle' && !applyErr ? 'Cancel' : 'Close'}
      note={note}
      actions={<ApplyAction a={a} ready={ready} onApply={apply} onPreviewAgain={previewAfterFailure} />}
    >
      <div className="flex flex-col gap-2">
        {rows.length ? (
          rows.map((r, i) => {
            const k = keyOf(r);
            return (
              <div key={k} data-fd-auses={k} className="flex flex-wrap items-center gap-2 text-sm">
                <span className={cn('min-w-0', WRAP)}>
                  <Mono>{r.instance}</Mono> → {r.key}
                </span>
                <input
                  type="text"
                  data-fd-asub=""
                  aria-label={`${r.instance} → ${r.key}: subfolder`}
                  placeholder="subfolder (optional)"
                  spellCheck={false}
                  value={r.sub}
                  disabled={locked}
                  onChange={(e) => edit(i, { sub: e.target.value })}
                  className="h-10 min-w-0 flex-1 rounded border border-border bg-surface px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50 md:max-w-xs"
                />
                {undeclared.has(k) ? (
                  <label className="inline-flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
                    <input
                      type="checkbox"
                      data-fd-awrite=""
                      checked={r.write}
                      disabled={locked}
                      onChange={(e) => edit(i, { write: e.target.checked })}
                      className="h-4 w-4"
                    />
                    allow writing
                  </label>
                ) : null}
              </div>
            );
          })
        ) : (
          <p className="text-sm text-text-muted">{NO_USES}</p>
        )}
      </div>
      <div data-fd-plan="" className="min-w-0">
        {!canWrite ? (
          <p data-fd-readonly="" className="text-sm text-text-muted">
            {READ_ONLY_REASON}
          </p>
        ) : plan ? (
          <PlanView plan={plan.plan} />
        ) : previewErr ? (
          <p role="alert" className={cn('text-sm text-danger-text', WRAP)}>
            {previewErr.text}
          </p>
        ) : loading ? (
          <p className="text-sm text-text-muted">{LOADING_PREVIEW}</p>
        ) : null}
        {phase === 'idle' && !applyErr ? <p className="mt-3 text-sm text-text-muted">{NOTHING_CHANGES}</p> : null}
      </div>
      <ApplyStatus a={a} onRepreview={repreview} />
    </FolderDialog>
  );
}
