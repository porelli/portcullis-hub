'use client';

/**
 * The apply of a shared-folder plan (the old applyPlan), shared by the
 * assignment preview and Undo last fix:
 *
 * - useFolderApply(folder, {onBusy, onApplied}) holds the apply's phase
 *   (idle → sending → running → done), the plan_hash it spent (that plan
 *   never enables Apply again), the refusal of a refused apply and the
 *   accepted op, followed by useFolderOp. apply(hash, send) sends; a
 *   refused apply changed nothing: back to idle with the refusal. The op's
 *   end (or a poll URL it can't follow, or an op useFolderOp gave up on:
 *   the session lost, the reads failing or the record gone) is done:
 *   onApplied, not busy, UNFOLLOWED and Preview again.
 *   backToPreview() after a failed op drops the op (no more polling) and
 *   is idle again; the caller then asks a fresh preview.
 * - <ApplyStatus> is the op slot (data-fd-op): the progress line while it
 *   runs (and under it the last read's error, "Progress can’t be read:
 *   …", while the poll keeps trying), <OpOutcome> at its end, the refusal with *Preview again*
 *   (data-fd-repreview) on a 409.
 * - <ApplyAction> is the footer's button: Apply (data-fd-apply, a write,
 *   only while ready), hidden once done, *Preview again* after a failed op.
 */
import * as React from 'react';
import { Loader2 } from 'lucide-react';
import type { OpAccepted, OpRecord } from '@portcullis/api';
import { Button, cn } from '@portcullis/ui';
import { useFolderOp } from '../../../lib/hub-settings/storage/queries';
import { shownRefusal, type Refusal } from '../../../lib/hub-settings/refusal';
import { isSafePollUrl } from '../../op/op-endpoints';
import { OpOutcome } from './op-outcome';

export const progressText = (s: number) =>
  `Applying… ${s} s: stopping the apps, saving the permissions snapshot, applying and verifying.`;
export const UNFOLLOWED = 'The apply was accepted, but its progress can’t be read here. Settings → Storage shows the folder’s last check.';

/** Under the progress line while the op's record can't be read (the poll keeps trying, then gives up: UNFOLLOWED). */
export const readErrorText = (msg: string) => `Progress can’t be read: ${msg}`;

const WRAP = '[overflow-wrap:anywhere]';

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export type ApplyPhase = 'idle' | 'sending' | 'running' | 'done';

export interface FolderApply {
  phase: ApplyPhase;
  /** The apply is sent or runs: the dialog can't close. */
  busy: boolean;
  /** The plan_hash the last apply sent ('' after a fresh plan). */
  spent: string;
  applyErr: Refusal | null;
  /** The op's elapsed seconds. */
  elapsed: number;
  /** The last op read's error ('' when the last read worked). */
  readErr: string;
  /** The op's end record. */
  ended?: OpRecord;
  /** Accepted, but its poll URL can't be followed. */
  unfollowed: boolean;
  /** Done, and not a success. */
  failed: boolean;
  /** Idle now (not after the next render): edits are allowed. */
  isIdle: () => boolean;
  apply: (hash: string, send: () => Promise<OpAccepted>) => Promise<void>;
  /** A fresh plan answered: it may be applied once. */
  freshPlan: () => void;
  clearErr: () => void;
  /** After a failed op: idle again, the op dropped. False when not done. */
  backToPreview: () => boolean;
}

export function useFolderApply(folder: string, cb: { onBusy: (busy: boolean) => void; onApplied: () => void }): FolderApply {
  const { onBusy, onApplied } = cb;
  const [phase, setPhase] = React.useState<ApplyPhase>('idle');
  const phaseRef = React.useRef<ApplyPhase>('idle');
  const [applyErr, setApplyErr] = React.useState<Refusal | null>(null);
  const [spent, setSpent] = React.useState('');
  const [acc, setAcc] = React.useState<OpAccepted | null>(null);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const setBoth = (p: ApplyPhase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const op = useFolderOp(folder, acc);
  // A poll URL it can't follow, or one it gave up on (M1: the session went, or the reads keep failing).
  const unsafe = !!acc && !isSafePollUrl(acc.poll);
  const unfollowed = unsafe || (!!acc && !!op.lost);
  const ended = op.record;
  React.useEffect(() => {
    if (phaseRef.current !== 'running' || (!ended && !unfollowed)) return;
    phaseRef.current = 'done';
    setPhase('done');
    onApplied();
    onBusy(false);
  }, [ended, unfollowed, onApplied, onBusy]);

  const apply = async (hash: string, send: () => Promise<OpAccepted>) => {
    if (phaseRef.current !== 'idle') return;
    setSpent(hash);
    setApplyErr(null);
    setBoth('sending');
    onBusy(true);
    try {
      const a = await send();
      if (!alive.current) return;
      phaseRef.current = 'running';
      setAcc(a);
      setPhase('running');
    } catch (err) {
      if (!alive.current) return;
      // A refused apply changed nothing.
      onBusy(false);
      setBoth('idle');
      setApplyErr(shownRefusal(err));
    }
  };

  // Stable: a preview callback depends on it.
  const freshPlan = React.useCallback(() => setSpent(''), []);

  const backToPreview = () => {
    if (phaseRef.current !== 'done') return false;
    setAcc(null);
    setApplyErr(null);
    setBoth('idle');
    return true;
  };

  return {
    phase,
    busy: phase === 'sending' || phase === 'running',
    spent,
    applyErr,
    elapsed: op.elapsed,
    readErr: acc && !unsafe && op.error ? errText(op.error) : '',
    ended,
    unfollowed,
    failed: phase === 'done' && (!ended || !ended.ok),
    isIdle: () => phaseRef.current === 'idle',
    apply,
    freshPlan,
    clearErr: () => setApplyErr(null),
    backToPreview,
  };
}

/** The op slot (data-fd-op): progress, the outcome, a refusal with Preview again on a 409. */
export function ApplyStatus({ a, onRepreview, again = 'Preview again' }: { a: FolderApply; onRepreview: () => void; again?: string }) {
  return (
    <div data-fd-op="" className="min-w-0">
      {a.busy ? (
        <p role="status" data-fd-progress="" className="flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
          <span>{progressText(a.elapsed)}</span>
        </p>
      ) : null}
      {a.busy && a.readErr ? (
        <p data-fd-read-err="" className={cn('text-sm text-warn-text', WRAP)}>
          {readErrorText(a.readErr)}
        </p>
      ) : null}
      {a.phase === 'done' && a.ended ? <OpOutcome record={a.ended} /> : null}
      {a.phase === 'done' && !a.ended && a.unfollowed ? (
        <p role="alert" className={cn('text-sm text-danger-text', WRAP)}>
          {UNFOLLOWED}
        </p>
      ) : null}
      {a.applyErr ? <RefusalAgain refusal={a.applyErr} onAgain={onRepreview} again={again} /> : null}
    </div>
  );
}

/** A refused apply inline; a 409 (the setup changed since the preview) offers to ask again, never a silent retry. */
export function RefusalAgain({ refusal, onAgain, again }: { refusal: Refusal; onAgain: () => void; again: string }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p role="alert" className={cn('text-sm text-danger-text', WRAP)}>
        {refusal.text}
      </p>
      {refusal.status === 409 ? (
        <Button type="button" variant="outline" size="sm" data-fd-repreview="" onClick={onAgain}>
          {again}
        </Button>
      ) : null}
    </div>
  );
}

/** The footer's button: Apply while not done, Preview again after a failed op, nothing after a success. */
export function ApplyAction({
  a,
  ready,
  onApply,
  onPreviewAgain,
}: {
  a: FolderApply;
  ready: boolean;
  onApply: () => void;
  onPreviewAgain: () => void;
}) {
  if (a.phase === 'done') {
    return a.failed ? (
      <Button type="button" data-fd-repreview="" onClick={onPreviewAgain}>
        Preview again
      </Button>
    ) : null;
  }
  return (
    <Button write type="button" data-fd-apply="" disabled={!ready} onClick={onApply}>
      Apply
    </Button>
  );
}
