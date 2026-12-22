'use client';

/**
 * <OpSteps record app>: the body of an operation's progress, a pure render
 * of its record (contract §11.7) shared by the progress sheet and the
 * Updates tab's inline batch details: its notes, the forward steps, the
 * "Undo" group (steps keyed `undo:…`), and on failure the error as an alert
 * with the output under "Output".
 */
import * as React from 'react';
import { Check, Circle, Loader2, Square, Undo2, X, type LucideIcon } from 'lucide-react';
import type { OpRecord, OpStep } from '@portcullis/api';
import { cn } from '@portcullis/ui';
import { elapsed } from '../../lib/updates/model';
import { opPhase } from './op-words';

type StepState = OpStep['state'];

/** Each state's icon, colour and words (the old panel's OPP_STATES). */
const STATES: Record<StepState, { icon: LucideIcon; className: string; words: string }> = {
  done: { icon: Check, className: 'text-success', words: 'done' },
  running: { icon: Loader2, className: 'text-accent', words: 'running' },
  waiting: { icon: Circle, className: 'text-text-muted', words: 'waiting' },
  stopped: { icon: Square, className: 'text-warn', words: 'stopped' },
  failed: { icon: X, className: 'text-danger', words: 'failed' },
  undone: { icon: Undo2, className: 'text-text-muted', words: 'undone' },
};

/** A step's percent, clamped to 0–100; null when it has none. */
function percentOf(p: number | undefined): number | null {
  if (p == null || !Number.isFinite(p)) return null;
  return Math.max(0, Math.min(100, Math.round(p)));
}

function StepItem({ step, ended }: { step: OpStep; ended: boolean }) {
  const state = STATES[step.state] ?? STATES.waiting;
  // A step still waiting when its operation ended never ran.
  const notRun = step.state === 'waiting' && ended;
  const Icon = state.icon;
  const pct = percentOf(step.percent);
  const label = step.label || step.key;

  let suffix = '';
  if (step.state === 'stopped') suffix = ' — stopped' + (pct != null ? ` at ${pct}%` : '');
  else if (step.state === 'undone') suffix = ' — undone';
  else if (step.state === 'failed') suffix = ' — failed';
  else if (notRun) suffix = ' — not run';

  let right = '';
  if (step.state === 'done' && step.started_at && step.ended_at) right = elapsed(step.started_at, new Date(step.ended_at));
  else if (step.state === 'running' && pct != null) right = `${pct}%`;

  const detail = step.state === 'waiting' ? '' : (step.detail ?? '').trim();

  return (
    <li className="py-1.5" data-opp-step={step.key}>
      <div className="flex items-start gap-2">
        <Icon
          aria-hidden="true"
          className={cn(
            'mt-0.5 h-4 w-4 shrink-0',
            state.className,
            step.state === 'running' && 'motion-safe:animate-spin'
          )}
        />
        <span className={cn('min-w-0 flex-1', (step.state === 'waiting' || step.state === 'undone') && 'text-text-muted')}>
          <span className="sr-only">{notRun ? 'not run' : state.words}: </span>
          {label}
          {suffix}
        </span>
        {right && <span className="shrink-0 tabular-nums text-text-muted">{right}</span>}
      </div>
      {step.state === 'running' && pct != null && (
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={label}
          className="ml-6 mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2"
        >
          <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
        </div>
      )}
      {/* Task 9b: a pull step's per-image lines (OpStep.images) render here,
          in place of its detail text. The detail string is never parsed. */}
      {detail && <div className="ml-6 mt-1 whitespace-pre-line text-sm text-text-muted">{detail}</div>}
    </li>
  );
}

function Note({ tone, children }: { tone?: 'warn'; children: React.ReactNode }) {
  return (
    <p className={cn('rounded border px-3 py-2 text-sm', tone === 'warn' ? 'border-warn text-text' : 'border-border text-text-muted')}>
      {children}
    </p>
  );
}

/** `app` names the operation's app (Plan 3's notes use it; the update's don't). */
export function OpSteps({ record }: { record: OpRecord; app: string }) {
  const phase = opPhase(record);
  const ended = !record.running;
  const steps = record.steps ?? [];
  const forward = steps.filter((s) => !s.key.startsWith('undo:'));
  const undo = steps.filter((s) => s.key.startsWith('undo:'));
  const showError = phase === 'failed' || phase === 'undo_failed' || phase === 'interrupted';
  // A failed undo step already shows the error as its detail.
  const errorShown = undo.some((s) => s.state === 'failed' && (s.detail ?? '').trim() === (record.error ?? '').trim());

  return (
    <div className="flex flex-col gap-3">
      {phase === 'running' && record.point_of_no_return && <Note tone="warn">past the point of no return — finishing</Note>}
      {phase === 'running' && !record.point_of_no_return && !record.stoppable && steps.length > 0 && (
        <Note>finishing — it can&apos;t be stopped any more</Note>
      )}
      {phase === 'ok' && record.stopped_by && <Note>finished before Stop took effect</Note>}
      {phase === 'interrupted' && (
        <Note tone="warn">
          interrupted: the Hub stopped while this ran.
          {record.stoppable ? ' Stop undoes what it did.' : " It can't be stopped from here."}
        </Note>
      )}

      <ul aria-label="Steps">
        {forward.map((s) => (
          <StepItem key={s.key} step={s} ended={ended} />
        ))}
      </ul>
      {undo.length > 0 && (
        <>
          <div className="border-t border-border pt-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Undo</div>
          <ul aria-label="Undo steps">
            {undo.map((s) => (
              <StepItem key={s.key} step={s} ended={ended} />
            ))}
          </ul>
        </>
      )}
      {phase === 'undo_failed' && (
        <Note tone="warn">
          Not undone yet:{' '}
          {undo
            .filter((s) => s.state !== 'done')
            .map((s) => s.label || s.key)
            .join(', ') || 'see the error'}
          .{record.stoppable ? ' Stop again retries what is left.' : ''}
        </Note>
      )}

      {showError && record.error && !errorShown && (
        <div role="alert" className="rounded border border-danger px-3 py-2 text-sm text-text">
          {record.error}
          {record.rolled_back ? ' — rolled back: the previous state was put back.' : ''}
        </div>
      )}
      {showError && record.hint && <p className="text-sm text-text-muted">{record.hint}</p>}
      {showError && record.output && (
        <details className="text-sm">
          <summary className="cursor-pointer select-none">Output</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 font-mono text-xs">
            {record.output}
          </pre>
        </details>
      )}
    </div>
  );
}
