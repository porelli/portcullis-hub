'use client';

/**
 * <OpSteps record>: the body of an operation's progress, a pure render
 * of its record (contract §11.7) shared by the progress sheet and the
 * Updates tab's inline batch details: its notes, the forward steps, the
 * "Undo" group (steps keyed `undo:…`), and on failure the error as an alert
 * with the output under "Output". A pull step lists its images one per line
 * (OpStep.images, worded by imageLine); a backup or restore step its
 * volumes (OpStep.volumes, worded by volumeLine). Once the operation ended, a run of
 * not-run steps folds into "… N more steps, not run"; an operation that
 * ended ok lists its result and warnings (<OpResult>). The phase notes are
 * the op-panel mockup's; the hint is <OpHint> (Open Settings only with a
 * hint_action and an instance).
 */
import * as React from 'react';
import { Check, Circle, CircleHelp, Clock, Loader2, Square, Undo2, X, type LucideIcon } from 'lucide-react';
import type { ImagePull, OpRecord, OpStep, VolumeProgress } from '@portcullis/api';
import { cn, Mono } from '@portcullis/ui';
import { volumeLine } from '../../lib/backups/model';
import { elapsed } from '../../lib/updates/format';
import { imageLine, type ImageLine } from '../../lib/updates/images';
import { opPhase } from './op-words';
import { OpHint } from './op-hint';
import { OpResult } from './op-result';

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

/** An image line's tone as text colour (the AA text shades of warn and
 * danger, not their fills). */
const TONE: Record<ImageLine['tone'], string> = {
  default: 'text-text',
  muted: 'text-text-muted',
  warn: 'text-warn-text',
  danger: 'text-danger-text',
};

/** The step states that list their images: a done pull shows only its time. */
const SHOWS_IMAGES: ReadonlySet<StepState> = new Set(['running', 'stopped', 'failed']);

/** One image of a pull step: its ref (truncated, full in `title`), its
 * state in words, and a thin bar while it downloads. */
function ImageItem({ image, running }: { image: ImagePull; running: boolean }) {
  const line = imageLine(image);
  const pct = running ? percentOf(line.percent) : null;
  return (
    <li className="flex min-w-0 items-center gap-2 py-0.5" data-opp-image={line.ref}>
      <Mono className="min-w-0 flex-1 truncate text-xs" title={line.ref}>
        {line.ref}
      </Mono>
      <span className={cn('flex shrink-0 items-center gap-1 tabular-nums', TONE[line.tone])}>
        {image.state === 'backoff' && <Clock aria-hidden="true" className="h-3.5 w-3.5" />}
        {line.text}
      </span>
      {pct != null && (
        <span
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={`Downloading ${line.ref}`}
          className="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-surface-2"
        >
          <span className="block h-full bg-accent" style={{ width: `${pct}%` }} />
        </span>
      )}
    </li>
  );
}

/** One volume of a backup or restore step: its name (truncated, full in
 * `title`), "1.4 of 2.2 GiB" / "done · 180 MiB" / "48.0 MiB copied", and
 * a thin bar while the total is known and not reached (volumeLine). */
function VolumeItem({ volume, running }: { volume: VolumeProgress; running: boolean }) {
  const line = volumeLine(volume);
  const pct = running ? percentOf(line.percent) : null;
  return (
    <li className="flex min-w-0 items-center gap-2 py-0.5" data-opp-volume={volume.volume}>
      <Mono className="min-w-0 flex-1 truncate text-xs" title={volume.volume}>
        {volume.volume}
      </Mono>
      <span className={cn('shrink-0 tabular-nums', line.done ? 'text-success-text' : 'text-text')}>{line.text}</span>
      {pct != null && (
        <span
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={`Copying ${volume.volume}`}
          className="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-surface-2"
        >
          <span className="block h-full bg-accent" style={{ width: `${pct}%` }} />
        </span>
      )}
    </li>
  );
}

/** A state this UI doesn't know: a neutral help icon and the raw word
 * (fail closed: never "waiting" nor "not run"). */
function unknownState(raw: unknown) {
  return { icon: CircleHelp, className: 'text-text-muted', words: `unknown state: ${String(raw || '—')}` };
}

function StepItem({ step, ended }: { step: OpStep; ended: boolean }) {
  const known = Object.prototype.hasOwnProperty.call(STATES, step.state);
  const state = known ? STATES[step.state] : unknownState(step.state);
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
  else if (!known) suffix = ` — ${state.words}`;

  let right = '';
  if (step.state === 'done' && step.started_at && step.ended_at) right = elapsed(step.started_at, new Date(step.ended_at));
  else if (step.state === 'running' && pct != null) right = `${pct}%`;

  const images = SHOWS_IMAGES.has(step.state) ? (step.images ?? []) : [];
  const volumes = SHOWS_IMAGES.has(step.state) ? (step.volumes ?? []) : [];
  // The image and volume lines stand in for the detail text (never parsed).
  const detail = step.state === 'waiting' || images.length > 0 || volumes.length > 0 ? '' : (step.detail ?? '').trim();

  return (
    <li className="min-w-0 py-1.5" data-opp-step={step.key}>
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
      {images.length > 0 && (
        <ul aria-label={`Images of ${label}`} className="ml-6 mt-1 text-sm">
          {images.map((i, n) => (
            <ImageItem key={`${n}:${i.ref}`} image={i} running={step.state === 'running'} />
          ))}
        </ul>
      )}
      {volumes.length > 0 && (
        <ul aria-label={`Volumes of ${label}`} className="ml-6 mt-1 text-sm">
          {volumes.map((v, n) => (
            <VolumeItem key={`${n}:${v.volume}`} volume={v} running={step.state === 'running'} />
          ))}
        </ul>
      )}
      {detail && <div className="ml-6 mt-1 whitespace-pre-line text-sm text-text-muted">{detail}</div>}
    </li>
  );
}

/** A run of not-run steps of an ended operation, folded behind a toggle
 * "… N more steps, not run" that shows and hides them (it stays put, so
 * focus stays on it). */
function FoldedSteps({ steps, ended }: { steps: OpStep[]; ended: boolean }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  return (
    <li className="py-1.5">
      <div className="flex items-center gap-2">
        <Circle aria-hidden="true" className="h-4 w-4 shrink-0 text-text-muted" />
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          data-opp-fold=""
          className="inline-flex min-w-0 items-center text-left text-text-muted underline-offset-2 hover:underline"
          style={{ minHeight: 'var(--pc-touch)' }}
          onClick={() => setOpen((o) => !o)}
        >
          … {steps.length} more steps, not run
        </button>
      </div>
      <ul id={id} aria-label="Steps not run" hidden={!open}>
        {open && steps.map((s) => <StepItem key={s.key} step={s} ended={ended} />)}
      </ul>
    </li>
  );
}

/** Forward steps, with the trailing not-run steps of an ended operation
 * folded after the first of them (two or more; one stays as it is). */
function StepList({ steps, ended, label }: { steps: OpStep[]; ended: boolean; label: string }) {
  let cut = steps.length;
  while (ended && cut > 0 && steps[cut - 1]!.state === 'waiting') cut--;
  const fold = steps.length - cut - 1 >= 2 ? cut + 1 : steps.length;
  return (
    <ul aria-label={label}>
      {steps.slice(0, fold).map((s) => (
        <StepItem key={s.key} step={s} ended={ended} />
      ))}
      {fold < steps.length && <FoldedSteps steps={steps.slice(fold)} ended={ended} />}
    </ul>
  );
}

function Note({ tone, children }: { tone?: 'warn'; children: React.ReactNode }) {
  return (
    <p className={cn('rounded border px-3 py-2 text-sm', tone === 'warn' ? 'border-warn text-text' : 'border-border text-text-muted')}>
      {children}
    </p>
  );
}

/** No step carries the old fleet's `data-upd-now` marker: the page's row
 * (its "now" line, NowLine) does, once per app; the old op panel never
 * carried it either. */
/** The old OPP_UNDO_NOTE: what an op's undo leaves, under its Undo group. */
const UNDO_NOTE: Record<string, string> = {
  enable: 'Only what this enable created is undone. Images already downloaded are kept.',
};

/** The old panel's text for a record the Hub no longer keeps (a 404 by op id). */
export const GONE_NOTE =
  "The Hub no longer keeps this operation's record (it keeps the last 20 per app): its outcome can't be read. Check the app to see where it stands.";

export interface OpStepsProps {
  record: OpRecord;
  /** The instance whose hint's Open Settings opens (the sheet's); none: the hint is text. */
  instance?: string;
  /** Open Settings closes what shows the steps first. */
  onLeave?: () => void;
  /** This sheet sent a Stop (an ok end then says Stop came too late). */
  stopSent?: boolean;
  /** The record is no longer kept (404 by op id): the last one seen, with the note. */
  gone?: boolean;
}

export function OpSteps({ record, instance, onLeave, stopSent, gone }: OpStepsProps) {
  const phase = opPhase(record);
  const ended = !record.running;
  const steps = record.steps ?? [];
  const forward = steps.filter((s) => !s.key.startsWith('undo:'));
  const undo = steps.filter((s) => s.key.startsWith('undo:'));
  const showError = !gone && (phase === 'failed' || phase === 'undo_failed' || phase === 'interrupted');
  const undoNote = UNDO_NOTE[record.op] ?? '';
  const showUndo = undo.length > 0 || (phase === 'stopping' && !!undoNote);
  // The stop of a take-down that keeps the data: the containers go, no volume does.
  const keepsVolumes =
    phase === 'stopping' && undo.some((s) => s.key === 'undo:down') && !undo.some((s) => s.key === 'undo:volumes');
  // A failed undo step already shows the error as its detail.
  const errorShown = undo.some((s) => s.state === 'failed' && (s.detail ?? '').trim() === (record.error ?? '').trim());

  return (
    <div className="flex flex-col gap-3">
      {phase === 'running' && record.point_of_no_return && <Note tone="warn">past the point of no return — finishing</Note>}
      {phase === 'running' && !record.point_of_no_return && !record.stoppable && steps.length > 0 && (
        <Note>finishing — it can&apos;t be stopped any more</Note>
      )}
      {keepsVolumes && <Note>Stopping: the containers are removed, the volumes kept.</Note>}
      {phase === 'ok' && (record.stopped_by || stopSent) && <Note>finished before Stop took effect</Note>}
      {gone && <Note tone="warn">{GONE_NOTE}</Note>}
      {phase === 'interrupted' && (
        <Note tone="warn">
          interrupted: the Hub stopped while this ran.
          {record.stoppable ? ' Stop undoes what it did.' : " It can't be stopped from here."}
        </Note>
      )}

      <StepList steps={forward} ended={ended} label="Steps" />
      {showUndo && (
        <>
          <div className="border-t border-border pt-2 text-xs font-semibold uppercase tracking-wide text-text-muted">Undo</div>
          {undoNote && <Note>{undoNote}</Note>}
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
      {showError && <OpHint record={record} instance={instance} onLeave={onLeave} />}
      {showError && record.output && (
        <details className="text-sm">
          <summary className="cursor-pointer select-none">Output</summary>
          {/* Scrolls inside the sheet: focusable, so the keyboard can scroll it (axe scrollable-region-focusable). */}
          <pre
            tabIndex={0}
            aria-label="Output"
            className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded bg-surface-2 p-2 font-mono text-xs [overflow-wrap:anywhere] focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            {record.output}
          </pre>
        </details>
      )}

      <OpResult record={record} instance={instance} onLeave={onLeave} />
    </div>
  );
}
